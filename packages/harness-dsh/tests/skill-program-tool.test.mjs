import test,{before,after} from 'node:test'
import assert from 'node:assert/strict'
import {mkdtemp,readFile,rm} from 'node:fs/promises'
import {join} from 'node:path'
import {randomBytes,randomUUID} from 'node:crypto'
import {execFile} from 'node:child_process'
import {promisify} from 'node:util'
import {createServer} from 'node:http'
import {startExecutorService} from '@teloa/executor/service'
import {DockerEngine} from '../../executor/src/docker.ts'
import {WorkError,applicationCallAllowed,applicationGrantRule,readApplicationConnection,skillProgramToolName,skillProgramGrantRule} from '@teloa/contract'
import {registerApplicationTool} from '../src/application-tool.ts'
import {createSkillProgramApplicationBridge} from '../src/skill-program-applications.ts'
import {registerSkillProgramTool} from '../src/skill-program-tool.ts'
import {createTaskSkillProgramAuthorizer} from '../src/skill-program-authorization.ts'
import {loadSkillProgram} from '../src/skill-program-source.ts'
import {scriptFixture} from './fixtures/skill-program.ts'
import {autoReviewCausalityFixture} from './fixtures/native-auto-review-causality.ts'
import {applicationDefinition} from '../../backend/tests/fixtures/application-package.ts'
import {toolResponse,textResponse} from '../../../tests/native-auto-review-fixture.mjs'

const exec=promisify(execFile),installationId=randomUUID(),token=randomBytes(32).toString('hex')
let dir,engine,executor
const filters=encodeURIComponent(JSON.stringify({label:['ai.teloa.executor.installation='+installationId]})),containers=()=>engine.request('GET','/containers/json?all=1&filters='+filters)
before(async()=>{
 dir=await mkdtemp('/tmp/teloa-script-native-')
 const host=process.env.DOCKER_HOST??(await exec('docker',['context','inspect','--format','{{.Endpoints.docker.Host}}'],{timeout:15000})).stdout.trim();assert.ok(host.startsWith('unix://'));const socketPath=host.slice(7)
 engine=new DockerEngine(socketPath);const image=(await readFile(new URL('../../../Dockerfile',import.meta.url),'utf8')).match(/^FROM (\S+)/)[1]
 if(!await engine.request('GET','/images/'+encodeURIComponent(image)+'/json',undefined,AbortSignal.timeout(15000),true))await exec('docker',['--host',host,'pull',image],{timeout:180000,maxBuffer:1024*1024})
 executor=await startExecutorService({socketPath,image,installationId,token,controlSocket:join(dir,'control.sock')})
},{timeout:240000})
after(async()=>{try{await executor?.close();if(engine){assert.deepEqual(await containers(),[]);assert.deepEqual((await engine.request('GET','/volumes?filters='+filters)).Volumes??[],[])}}finally{if(dir)await rm(dir,{recursive:true,force:true})}})

// 正式原生 Loop/Tools/工作因果/审批守卫和 Docker；员工逐项授权及应用存储使用明确夹具，不能计作生产员工接线验收。
for(const scenario of ['allow','read','parallel','reject','revoked','cancel','complete-replay','unknown-replay','not-sent-replay','not-granted','changed-before-send'])test(`脚本经真实容器和原生子工具审批执行应用：${scenario}`,{timeout:90000},async t=>{
 let rules=[]
 const policy=async()=>({nativeRequestId:'program-request',allowedTools:[skillProgramToolName,'teloa_application_call'],argumentRules:rules})
 const f=await autoReviewCausalityFixture(t,policy),{ctx,agent,adapter}=f
 const fixture=scriptFixture("export default async function(input,api){const result=await api.callApplication('example.apps/logs','search',{query:input.query});return JSON.parse(result)}"),run={id:fixture.authority.runId,roleId:fixture.authority.subject.id,sessionId:agent.session.id},connection=readApplicationConnection({id:randomUUID(),version:1,libraryEntryId:randomUUID(),name:'日志',environment:'脚本验收',baseUrl:'https://fixture.example',network:'public',state:'active',definition:applicationDefinition()})
 const otherRun={id:randomUUID(),roleId:randomUUID(),sessionId:f.other.id},actualRun=exec=>{assert.ok(exec.agent===agent||scenario==='parallel'&&exec.agent===f.other);return exec.agent===agent?run:otherRun}
 let current=true,asks=0,sends=0,files=0;const audit=[],requests=[],nested=[],permission={application:'example.apps/logs',connectionId:connection.id,operation:'search',parameterLimits:'{}',confirmation:scenario==='read'?'never':'always'}
 const upstream=createServer((req,res)=>{requests.push(req.headers);assert.equal(req.headers.authorization,'Bearer synthetic-script-key');res.setHeader('content-type','application/json');res.end('{"value":"approved-result"}')})
 await new Promise(resolve=>upstream.listen(0,'127.0.0.1',resolve));t.after(async()=>{upstream.closeAllConnections();await new Promise(resolve=>upstream.close(resolve))});const base='http://127.0.0.1:'+upstream.address().port
 rules=[skillProgramGrantRule([{...fixture.source,script:'main'}]),applicationGrantRule([permission])]
 const caller=async(exec,args)=>{if(!applicationCallAllowed((await policy()).argumentRules,args))throw new WorkError('teloa/forbidden','应用操作未授权');return actualRun(exec)},bridge=createSkillProgramApplicationBridge(ctx,caller)
 const service={materials:{read:async()=>({token:'synthetic-script-key'})},authorize:async()=>({fixed:{connection,bindingId:'binding'},credential:null,materialId:'material',grant:permission}),beginCall:async(_owner,event)=>{audit.push(event);return scenario.endsWith('-replay')?{send:false,outcome:scenario==='complete-replay'?'complete':scenario==='unknown-replay'?'unknown':'not-sent',result:scenario==='complete-replay'?'{"value":"approved-result"}':'{"outcome":"unknown"}'}:{send:true}},finishCall:async(_owner,id,value)=>{audit.push({id,value})}}
 registerApplicationTool(ctx,{owner:fixture.bundle.ownerId,service:async()=>service,caller,prepare:bridge.prepare,approvalPolicy:exec=>ctx.approval.overrideOf(exec.agent.session),transport:{request:async(_connection,request,signal,_identity,beforeSend)=>{if(scenario==='changed-before-send')current=false;await beforeSend();sends++;return fetch(base+request.url.pathname,{method:request.method,headers:request.headers,...request.body!==undefined?{body:request.body}:{},signal})},dispose(){}}})
 registerSkillProgramTool(ctx,{executor:async()=>({controlSocket:join(dir,'control.sock'),token}),authorize:createTaskSkillProgramAuthorizer({owner:fixture.bundle.ownerId,
  eligible:exec=>exec.agent===agent||scenario==='parallel'&&exec.agent===f.other,policy,
  run:async sessionId=>{const fixed=sessionId===run.sessionId?run:sessionId===otherRun.sessionId?otherRun:null;return fixed?{...fixed,nativeRequestId:'program-request',state:'active',stopRequestedAt:null,argumentRules:rules,skills:[{name:fixture.source.skill,provider:'teloa-market',managed:{installationId:fixture.source.installationId,bundleHash:fixture.source.bundleHash}}]}:null},
  permits:async()=>{if(!current||scenario==='not-granted')throw new WorkError('teloa/forbidden','固定脚本许可已失效');return [{source:fixture.source,digest:fixture.prepared.digest,permissionVersion:1,availabilityVersion:1}]},
 }),program:async(source,script,signal)=>{files++;return loadSkillProgram(fixture.bundle.ownerId,source,script,{getInstallation:async()=>({id:fixture.source.installationId,ownerId:fixture.bundle.ownerId,state:'installed',bundleHash:fixture.bundle.bundleHash,source:fixture.bundle.source,native:{name:source.skill,modelInvocable:true}}),readSource:async()=>fixture.bundle},signal)},application:(exec,request)=>bridge.invoke(exec,request)})
 ctx.on('tools/pre-execute',async(exec,next)=>{if(exec.name==='teloa_application_call')nested.push({parent:exec.parent,callId:exec.callId,rootCallId:exec.rootCallId});return next()})
 const entered=Promise.withResolvers(),release=Promise.withResolvers();t.after(()=>release.resolve())
 ctx.on('approval/request',async()=>{asks++;if(scenario==='parallel'&&asks===1){entered.resolve();await release.promise}if(scenario==='revoked')current=false;if(scenario==='cancel')agent.cancel();return scenario==='reject'?'rejected':'allowed-once'})
 const response=toolResponse(skillProgramToolName,'script-call'),args=JSON.stringify({skill:fixture.source.skill,script:'main',parameters:'{"query":"error"}'});response[1].argumentsDelta=args;response[2].block.arguments=args
 const script=[response,textResponse('{"risk":"low","decision":"allow"}'),textResponse('{"risk":"low","decision":"allow"}')]
 adapter.scripts.push(...script,...(scenario==='parallel'?[]:[textResponse('done')]))
 await f.send('program-request')
 if(scenario==='parallel'){
  await Promise.race([entered.promise,agent.whenIdle().then(()=>{throw Error('第一员工未进入等待确认')})])
  ctx.permissionPresets.set(f.other.session,'auto');adapter.scripts.push(...structuredClone(script),textResponse('done'))
  await f.send('program-request',f.other);await f.other.whenIdle()
  const result=f.other.session.snapshotEvents().find(event=>event.type==='tool/result'&&event.data.message.toolCallId==='script-call');assert.ok(result);assert.equal(result.data.message.isError,false,JSON.stringify(result))
  adapter.scripts.push(textResponse('done'));release.resolve()
 }
 await agent.whenIdle()
 const success=['allow','read','parallel','complete-replay'].includes(scenario),results=agent.session.snapshotEvents().filter(event=>event.type==='tool/result'),root=results.find(event=>event.data.message.toolCallId==='script-call')
 if(scenario!=='cancel'){assert.ok(root,JSON.stringify(results));assert.equal(root.data.message.isError,!success,JSON.stringify(root.data.message))}
 assert.equal(sends,scenario==='parallel'?2:success&&scenario!=='complete-replay'?1:0);assert.equal(requests.length,sends);assert.equal(asks,scenario==='parallel'?2:['read','not-granted'].includes(scenario)?0:1,'脚本的 Auto 允许不能替代应用单次确认')
 if(scenario==='not-granted'){assert.equal(files,0);assert.equal(nested.length,0)}else{assert.equal(files,scenario==='parallel'?2:1);assert.equal(nested.length,files);for(const child of nested){assert.equal(typeof child.parent,'symbol');assert.equal(child.rootCallId,'script-call');assert.equal(child.callId,'script-call/skill/1')}}
 if(scenario==='parallel'){assert.equal(new Set(nested.map(child=>child.parent)).size,2);assert.deepEqual(new Set(audit.filter(item=>item.runId).map(item=>item.runId)),new Set([run.id,otherRun.id]))}
 if(scenario!=='not-granted'&&scenario!=='cancel'){const events=agent.session.snapshotEvents();assert.equal(events.filter(event=>event.type==='tool/ptc-dispatch-start').length,1);assert.equal(events.filter(event=>event.type==='tool/ptc-dispatch').length,1)}
 if(success){assert.deepEqual(audit[0].requestMetadata.source,fixture.source);assert.match(JSON.stringify(root),/approved-result/)}
 assert.doesNotMatch(JSON.stringify(audit),/synthetic-script-key/);assert.doesNotMatch(JSON.stringify(results),/synthetic-script-key/);assert.deepEqual(await containers(),[])
})
