import test,{before,after} from 'node:test'
import assert from 'node:assert/strict'
import {mkdtemp,readFile,rm,realpath} from 'node:fs/promises'
import {join} from 'node:path'
import {randomBytes,randomUUID} from 'node:crypto'
import {execFile} from 'node:child_process'
import {promisify} from 'node:util'
import {createServer} from 'node:http'
import {PostgreSqlContainer} from '@testcontainers/postgresql'
import {SkillRegistry} from '@deepseek-ai/dsh-skill'
import {createUserMessage} from '@deepseek-ai/dsh-llm'
import {startExecutorService} from '@teloa/executor/service'
import {DockerEngine} from '../../executor/src/docker.ts'
import {skillProgramToolName} from '@teloa/contract'
import {Pool,stopTestContainer} from '../../backend/tests/postgres-test-lifecycle.ts'
import {useLocalContainerRuntime} from '../../backend/tests/testcontainers-env.ts'
import {initializeTeloaDatabase} from '../../backend/src/work/initialize-database.ts'
import {MarketContentStore} from '../../backend/src/market/content-store.ts'
import {MarketLibraryService} from '../../backend/src/market/library.ts'
import {SkillInstallSource} from '../../backend/src/market/skill-install-source.ts'
import {SkillInstallationService,readInstalledSkillInstallation} from '../../backend/src/market/skill-installations.ts'
import {SkillProgramPermissionService} from '../../backend/src/market/skill-program-permissions.ts'
import {IndustryLoadService} from '../../backend/src/work/industry-loads.ts'
import {createIndustryLoadSource} from '../../backend/src/work/industry-load-source.ts'
import {ApplicationAccessService} from '../../backend/src/work/application-access.ts'
import {applicationPackage} from '../../backend/tests/fixtures/application-package.ts'
import {applicationMaterialStore} from '../src/application-credentials.ts'
import {memoryCredentialPort} from '../src/managed-mcp-credentials.ts'
import {registerApplicationTool} from '../src/application-tool.ts'
import {createApplicationHttpTransport} from '../src/application-http.ts'
import {createApplicationMcpRuntime} from '../src/application-mcp.ts'
import {createOwnerApplicationCaller,ownerApplicationBoundary} from '../src/application-conversation.ts'
import {createSkillProgramApplicationBridge} from '../src/skill-program-applications.ts'
import {registerSkillProgramTool} from '../src/skill-program-tool.ts'
import {registerOwnerSkillProgramContext} from '../src/skill-program-conversation.ts'
import {loadSkillProgram} from '../src/skill-program-source.ts'
import {ManagedSkillFiles} from '../src/managed-skill-files.ts'
import {inspectNativeSkillDirectory,registerManagedSkills} from '../src/managed-skills-native.ts'
import {isManagedSkillWinner} from '../src/skill-secrets.ts'
import {autoReviewCausalityFixture} from './fixtures/native-auto-review-causality.ts'
import {applicationMcpServer} from './fixtures/application-mcp-server.ts'
import {toolResponse,textResponse} from '../../../tests/native-auto-review-fixture.mjs'

const exec=promisify(execFile),executorInstallation=randomUUID(),token=randomBytes(32).toString('hex'),identity={id:randomUUID,now:()=>new Date().toISOString()}
let dir,engine,executor,container,pool
const filters=encodeURIComponent(JSON.stringify({label:['ai.teloa.executor.installation='+executorInstallation]})),containers=()=>engine.request('GET','/containers/json?all=1&filters='+filters)
before(async()=>{
 useLocalContainerRuntime();dir=await realpath(await mkdtemp('/tmp/teloa-script-owner-'))
 const host=process.env.DOCKER_HOST??(await exec('docker',['context','inspect','--format','{{.Endpoints.docker.Host}}'],{timeout:15000})).stdout.trim();assert.ok(host.startsWith('unix://'));const socketPath=host.slice(7)
 engine=new DockerEngine(socketPath);const image=(await readFile(new URL('../../../Dockerfile',import.meta.url),'utf8')).match(/^FROM (\S+)/)[1]
 if(!await engine.request('GET','/images/'+encodeURIComponent(image)+'/json',undefined,AbortSignal.timeout(15000),true))await exec('docker',['--host',host,'pull',image],{timeout:180000,maxBuffer:1024*1024})
 executor=await startExecutorService({socketPath,image,installationId:executorInstallation,token,controlSocket:join(dir,'control.sock')})
 container=await new PostgreSqlContainer('postgres:17-alpine').start();pool=new Pool({connectionString:container.getConnectionUri()});await initializeTeloaDatabase(pool)
},{timeout:240000})
after(async()=>{try{await executor?.close();if(engine){assert.deepEqual(await containers(),[]);assert.deepEqual((await engine.request('GET','/volumes?filters='+filters)).Volumes??[],[])}}finally{await pool?.end();await stopTestContainer(container);if(dir)await rm(dir,{recursive:true,force:true})}})

// 实际模型由确定性 adapter 提供；代码安装、原生解析、本人指令、PG 许可、容器和 HTTP 处于同一执行链。
async function fixture(t,scenario){
 const owner=randomUUID(),policy=async()=>null,native=await autoReviewCausalityFixture(t,policy,{sessionIdPrefix:owner}),{ctx,agent}=native,root=join(dir,owner)
 const remote=scenario==='mcp-rotation'?await applicationMcpServer():undefined,application=remote?'example.apps/remote':'example.apps/logs'
 if(remote)t.after(()=>remote.close())
 await ctx.plugin(SkillRegistry)
 const market=new MarketContentStore(pool,identity),library=new MarketLibraryService(pool,market,identity),loads=new IndustryLoadService(pool,identity,createIndustryLoadSource(market)),source=new SkillInstallSource(market,loads)
 const files=new ManagedSkillFiles(join(root,'skills'),directory=>inspectNativeSkillDirectory(ctx,directory),()=>{}),installs=new SkillInstallationService(pool,identity,source,files)
 const program=`export default async function(input,api){const result=await api.callApplication(${JSON.stringify(application)},'search',{query:input.query});return JSON.parse(result)}`
 const texts={'SKILL.md':'---\nname: owner-check\ndescription: 按授权核对日志\n---\n\n使用 main 脚本核对日志。\n','teloa.skill-program.json':JSON.stringify({format:'teloa.skill-program/v1',runtime:'node',scripts:[{id:'main',entry:'main.mjs',applications:[{application,operation:'search'}]}]}),'main.mjs':program}
 const imported=await market.import({ownerId:owner,kind:'human'},{kind:'atomic-skill',requestId:randomUUID(),source:{kind:'upload',name:'本人脚本'},metadata:{id:'owner-check',title:'本人脚本',version:'1.0.0',categories:[]},files:Object.entries(texts).map(([path,text])=>({path,bytes:Buffer.from(text)}))}),input={kind:'atomic',contentId:imported.content.id},bundle=await source.read(owner,input)
 const installed=(await installs.install(owner,{requestId:randomUUID(),source:input,expectedBundleHash:bundle.bundleHash,expectedTrustHash:bundle.trustHash})).installation,permissions=new SkillProgramPermissionService(pool,identity.now)
 const changeProgram=async action=>{const view=await permissions.get(owner,{installationId:installed.id});return permissions.change(owner,{requestId:randomUUID(),installationId:installed.id,digest:view.definition.digest,expectedVersion:view.permission?.version??0,action})}
 if(scenario!=='before-tool-grant')await changeProgram('grant')
 const registry=registerManagedSkills(ctx,files.root,{initial:[{installationId:installed.id,installationState:'installed',installationVersion:installed.version,availability:'enabled',availabilityVersion:1,selectionVersion:1,native:installed.native}]});t.after(()=>registry.dispose())
 const managed={managedFiles:files,getInstallation:async(id,db)=>{const installation=db?await readInstalledSkillInstallation(db,owner,id):await installs.get(owner,{installationId:id});await source.assertModelsReady(owner,installation.source);return installation},readSource:input=>source.read(owner,input)}
 const requests=[],key='synthetic-owner-'+randomUUID()
 let baseUrl=remote?.url
 if(remote)remote.accounts.set(key,{tools:[{name:'search',inputSchema:{type:'object',properties:{query:{type:'string'}},required:['query'],additionalProperties:false}}]})
 else{
  const upstream=createServer(async(req,res)=>{let body='';for await(const chunk of req)body+=chunk;requests.push({authorization:req.headers.authorization,path:req.url,body});if(scenario==='unknown'){req.socket.destroy();return}res.setHeader('content-type','application/json');res.end(JSON.stringify({value:'owner-result',authorization:req.headers.authorization}))})
  await new Promise(resolve=>upstream.listen(0,'127.0.0.1',resolve));t.after(async()=>{upstream.closeAllConnections();await new Promise(resolve=>upstream.close(resolve))})
  baseUrl='http://127.0.0.1:'+upstream.address().port
 }
 const app=new ApplicationAccessService(pool,market,applicationMaterialStore(memoryCredentialPort()),identity),pack=applicationPackage({skill:false,mcp:!!remote}),content=(await market.import({ownerId:owner,kind:'human'},{kind:'industry-template',requestId:randomUUID(),source:{kind:'upload',name:'日志应用'},manifestPath:'teloa.json',files:pack.files,references:[]})).content
 const entry=(await library.install(owner,{requestId:randomUUID(),contentId:content.id,contentHash:content.hash,resourceIds:['app']})).resources[0].entry
 const connection=await app.saveConnection(owner,{requestId:randomUUID(),expectedVersion:0,libraryEntryId:entry.id,name:'日志',environment:'集成验收',baseUrl,network:'private',state:'active'})
 const credential=await app.saveCredential(owner,{requestId:randomUUID(),expectedVersion:0,connectionId:connection.id,name:'测试账号',upstreamSubject:'owner-account',action:'replace',accountConfirmed:true,material:{token:key}})
 const binding=await app.saveBinding(owner,{requestId:randomUUID(),expectedVersion:0,subject:{kind:'owner'},connectionId:connection.id,credentialId:credential.id,state:'active'})
 const mcp=remote?createApplicationMcpRuntime(owner,async()=>app):undefined
 if(mcp)t.after(()=>mcp.dispose())
 const catalog=await mcp?.discover({requestId:randomUUID(),subject:binding.subject,connectionId:connection.id}),tool=catalog?.tools[0]
 await app.saveOwnerPermissions(owner,{requestId:randomUUID(),expectedVersion:0,grants:[{application,connectionId:connection.id,operation:'search',parameterLimits:'{}',confirmation:'always',...(tool?{toolHash:tool.hash,toolRevision:tool.revision}:{})}]})
 const ports={authorization:{owner,conversation:async sessionId=>({ownerId:owner,sessionId,status:'ready'}),readTaskPolicy:policy,isRoleConversation:async()=>false,isTaskConversation:async()=>false,binding:async()=>undefined,context:async()=>null,scopes:async()=>[]},service:async()=>app,eligible:async exec=>exec.agent===agent&&ctx.agents.get(agent.session.id)===agent,employeeMention:async()=>null,project:async()=>null}
 const caller=createOwnerApplicationCaller(ports),bridge=createSkillProgramApplicationBridge(ctx,caller),transport=createApplicationHttpTransport();t.after(()=>transport.dispose())
 registerApplicationTool(ctx,{owner,service:async()=>app,caller,prepare:bridge.prepare,approvalPolicy:exec=>ctx.approval.overrideOf(exec.agent.session),transport,mcp})
 const authorize=registerOwnerSkillProgramContext(ctx,{owner,policy,boundary:exec=>ownerApplicationBoundary(ports,exec),caller,service:async()=>app,visible:async(exec,source)=>source.installationId===installed.id&&isManagedSkillWinner(await ctx.skills.get(source.skill,{cwd:agent.session.header.cwd,scope:agent,signal:exec.signal}),files.path(installed.id))})
 let codeReads=0
 registerSkillProgramTool(ctx,{executor:async()=>({controlSocket:join(dir,'control.sock'),token}),authorize,program:(source,script,signal)=>{codeReads++;return loadSkillProgram(owner,source,script,managed,signal)},application:(parent,request)=>bridge.invoke(parent,request)})
 return {owner,native,app,binding,connection,credential,key,changeProgram,requests,remote,caller,get codeReads(){return codeReads}}
}

for(const scenario of ['allow','credential-rotation','mcp-rotation','reject','program-regrant','binding-regrant','before-tool-regrant','before-tool-grant','unknown'])test(`真实本人脚本指令、原生审核与容器贯通：${scenario}`,{timeout:120000},async t=>{
 const f=await fixture(t,scenario),{native}=f,{ctx,agent,adapter}=native
 const rotated=scenario==='credential-rotation'||!!f.remote,success=scenario==='allow'||rotated,sent=success||scenario==='unknown',key=rotated?'rotated-owner-'+randomUUID():f.key
 let asks=0
 ctx.on('approval/request',async()=>{
  asks++
  if(scenario==='program-regrant'){await f.changeProgram('revoke');await f.changeProgram('grant')}
  if(scenario==='binding-regrant'){const revoked=await f.app.saveBinding(f.owner,{requestId:randomUUID(),expectedVersion:f.binding.version,subject:f.binding.subject,connectionId:f.connection.id,credentialId:f.credential.id,state:'revoked'});await f.app.saveBinding(f.owner,{requestId:randomUUID(),expectedVersion:revoked.version,subject:revoked.subject,connectionId:f.connection.id,credentialId:f.credential.id,state:'active'})}
  if(rotated){const c=f.credential;if(f.remote)f.remote.accounts.set(key,f.remote.accounts.get(f.key));await f.app.saveCredential(f.owner,{id:c.id,expectedVersion:c.version,requestId:randomUUID(),connectionId:c.connectionId,name:c.name,upstreamSubject:c.upstreamSubject,action:'replace',accountConfirmed:true,material:{token:key}})}
  return scenario==='reject'?'rejected':'allowed-once'
 })
 if(scenario.startsWith('before-tool-')){
  const stream=adapter.stream.bind(adapter);let first=true
  adapter.stream=async function*(options){if(first){first=false;assert.equal((await pool.query('select count(*) from teloa_skill_program_conversation_permits where owner_id=$1',[f.owner])).rows[0].count,'1');if(scenario==='before-tool-regrant')await f.changeProgram('revoke');await f.changeProgram('grant')}yield* stream(options)}
 }
 const response=toolResponse(skillProgramToolName,'owner-script'),args=JSON.stringify({skill:'owner-check',script:'main',parameters:'{"query":"error"}'});response[1].argumentsDelta=args;response[2].block.arguments=args
 adapter.scripts.push(response,...(scenario.startsWith('before-tool-')?[]:[textResponse('{"risk":"low","decision":"allow"}'),textResponse('{"risk":"low","decision":"allow"}')]),textResponse('done'))
 const requestId=randomUUID(),message=createUserMessage({source:{kind:'user',rpcId:requestId},content:[{type:'text',text:'请使用 owner-check 的 main 脚本查询 error 日志'}]})
 await native.work.withNewInput(agent,message,{producer:'prompt',identity:requestId},()=>agent.followup(message));await agent.whenIdle()
 const events=agent.session.snapshotEvents(),result=events.find(event=>event.type==='tool/result'&&event.data.message.toolCallId==='owner-script')
 assert.ok(result,JSON.stringify(events));assert.equal(result.data.message.isError,!success,JSON.stringify(result.data.message));assert.equal(asks,scenario.startsWith('before-tool-')?0:1,JSON.stringify(result.data.message))
 assert.equal(f.codeReads,scenario.startsWith('before-tool-')?0:1)
 if(f.remote){assert.deepEqual(f.remote.counts.calls,[{token:key,name:'search',arguments:{query:'error'}}]);assert.equal(f.remote.counts.list,2)}
 else{assert.equal(f.requests.length,sent?1:0);if(sent)assert.deepEqual(f.requests,[{authorization:'Bearer '+key,path:'/search',body:'{"query":"error"}'}])}
 const contexts=(await pool.query('select * from teloa_skill_program_conversation_permits where owner_id=$1',[f.owner])).rows,audit=(await pool.query('select * from teloa_application_call_audit where owner_id=$1',[f.owner])).rows
 assert.equal(contexts.length,1);assert.equal(contexts[0].value.programs.length,scenario==='before-tool-grant'?0:1)
 assert.equal(audit.length,sent?1:0)
 if(sent){assert.equal(audit[0].run_id,contexts[0].context_id);assert.equal(audit[0].connection_id,f.connection.id);assert.equal(audit[0].credential_id,f.credential.id);assert.equal(audit[0].material_revision,rotated?2:1);assert.equal(audit[0].outcome,success?'complete':'unknown')}
 if(success)assert.match(JSON.stringify(result),f.remote?/ok/:/owner-result/)
 const evidenceText=JSON.stringify({events,audit,contexts});assert.ok(!evidenceText.includes(f.key)&&!evidenceText.includes(key),'真实回显、原生日志、审计和固定许可不泄露密钥')
 assert.deepEqual(await containers(),[])
})
