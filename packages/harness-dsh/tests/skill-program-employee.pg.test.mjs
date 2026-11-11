import test,{before,after} from 'node:test'
import assert from 'node:assert/strict'
import {mkdtemp,readFile,rm,realpath} from 'node:fs/promises'
import {join} from 'node:path'
import {createHash,randomBytes,randomUUID} from 'node:crypto'
import {execFile} from 'node:child_process'
import {promisify} from 'node:util'
import {createServer} from 'node:http'
import {createServer as createHttpsServer} from 'node:https'
import {PostgreSqlContainer} from '@testcontainers/postgresql'
import {SkillRegistry} from '@deepseek-ai/dsh-skill'
import {createUserMessage} from '@deepseek-ai/dsh-llm'
import {startExecutorService} from '@teloa/executor/service'
import {executorRuntime} from '@teloa/executor/client'
import {DockerEngine} from '../../executor/src/docker.ts'
import {WorkError,applicationCallToolName,applicationCallAllowed,applicationGrantRule,applicationProgramDigest,readApplicationTls,readApplicationProxy,skillProgramToolName,skillProgramGrantRule} from '@teloa/contract'
import {applicationProxyServer} from './fixtures/application-proxy-server.ts'
import {applicationTestCertificate} from './fixtures/application-tls-certificate.ts'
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
import {ApplicationAccessService,validateApplicationGrants} from '../../backend/src/work/application-access.ts'
import {RoleService} from '../../backend/src/work/roles.ts'
import {RoleLifecycleService} from '../../backend/src/work/role-lifecycle.ts'
import {RoleToolGrantService} from '../../backend/src/work/role-tool-grants.ts'
import {roleSkillProgramCandidates} from '../../backend/src/work/role-skill-programs.ts'
import {TaskService} from '../../backend/src/work/tasks.ts'
import {TaskRunService} from '../../backend/src/work/task-runs.ts'
import {ObjectConversationService} from '../../backend/src/work/object-conversations.ts'
import {assertCurrentSkillProgramRun,readSkillProgramRunPermits} from '../../backend/src/work/skill-program-runs.ts'
import {testRoleResponsibility} from '../../backend/tests/role-test-fixture.ts'
import {applicationPackage} from '../../backend/tests/fixtures/application-package.ts'
import {localMcpCatalogProgram} from '../../backend/tests/fixtures/local-mcp-catalog-program.ts'
import {applicationMaterialStore} from '../src/application-credentials.ts'
import {memoryCredentialPort} from '../src/managed-mcp-credentials.ts'
import {registerApplicationTool} from '../src/application-tool.ts'
import {createApplicationHttpTransport} from '../src/application-http.ts'
import {createApplicationMcpRuntime} from '../src/application-mcp.ts'
import {createApplicationLocalMcpRuntime} from '../src/application-mcp-local.ts'
import {createSkillProgramApplicationBridge} from '../src/skill-program-applications.ts'
import {registerSkillProgramTool} from '../src/skill-program-tool.ts'
import {createTaskSkillProgramAuthorizer} from '../src/skill-program-authorization.ts'
import {loadSkillProgram} from '../src/skill-program-source.ts'
import {ManagedSkillFiles} from '../src/managed-skill-files.ts'
import {inspectNativeSkillDirectory} from '../src/managed-skills-native.ts'
import {resolveManagedRunSkillsByInstallation} from '../src/managed-run-skills.ts'
import {employeeTaskRunToolRules,validateReferenceToolRules} from '../src/role-tool-grants.ts'
import {observeTaskRun} from '../src/task-run-observation.ts'
import {autoReviewCausalityFixture} from './fixtures/native-auto-review-causality.ts'
import {toolResponse,textResponse} from '../../../tests/native-auto-review-fixture.mjs'

const exec=promisify(execFile),executorInstallation=randomUUID(),token=randomBytes(32).toString('hex'),identity={id:randomUUID,now:()=>new Date().toISOString()}
let dir,engine,executor,container,pool
const filters=encodeURIComponent(JSON.stringify({label:['ai.teloa.executor.installation='+executorInstallation]})),containers=()=>engine.request('GET','/containers/json?all=1&filters='+filters)
before(async()=>{
 useLocalContainerRuntime();dir=await realpath(await mkdtemp('/tmp/teloa-script-employee-'))
 const host=process.env.DOCKER_HOST??(await exec('docker',['context','inspect','--format','{{.Endpoints.docker.Host}}'],{timeout:15000})).stdout.trim();assert.ok(host.startsWith('unix://'));const socketPath=host.slice(7)
 engine=new DockerEngine(socketPath);const image=(await readFile(new URL('../../../Dockerfile',import.meta.url),'utf8')).match(/^FROM (\S+)/)[1]
 if(!await engine.request('GET','/images/'+encodeURIComponent(image)+'/json',undefined,AbortSignal.timeout(15000),true))await exec('docker',['--host',host,'pull',image],{timeout:180000,maxBuffer:1024*1024})
 executor=await startExecutorService({socketPath,image,installationId:executorInstallation,token,controlSocket:join(dir,'control.sock')})
 container=await new PostgreSqlContainer('postgres:17-alpine').start();pool=new Pool({connectionString:container.getConnectionUri()});await initializeTeloaDatabase(pool)
},{timeout:240000})
after(async()=>{try{await executor?.close();if(engine){assert.deepEqual(await containers(),[]);assert.deepEqual((await engine.request('GET','/volumes?filters='+filters)).Volumes??[],[])}}finally{await pool?.end();await stopTestContainer(container);if(dir)await rm(dir,{recursive:true,force:true})}})

// 同一次运行使用真实 PG、市场内容/安装/原生解析、员工/账号/Run、原生 Loop/Auto 与 Docker/HTTP。
// 公网模型由确定性 adapter 代替，密钥提供方只保存测试材料；不启动或修改已有 Teloa 实例。
async function fixture(t,scenario){
 const owner=randomUUID(),localMcp=scenario.startsWith('mcp-rotation'),signed=scenario==='signed-http',application=localMcp?'example.apps/local':'example.apps/logs';let runs
 const proxied=scenario.startsWith('proxied-')
 const policy=async(sessionId,signal)=>{signal?.throwIfAborted();return runs?runs.toolPolicy(owner,{sessionId}):null}
 const native=await autoReviewCausalityFixture(t,policy,{sessionIdPrefix:owner}),{ctx,agent}=native,root=join(dir,owner)
 await ctx.plugin(SkillRegistry)
 const market=new MarketContentStore(pool,identity),library=new MarketLibraryService(pool,market,identity),loads=new IndustryLoadService(pool,identity,createIndustryLoadSource(market)),source=new SkillInstallSource(market,loads)
 const files=new ManagedSkillFiles(join(root,'skills'),directory=>inspectNativeSkillDirectory(ctx,directory),()=>{}),installs=new SkillInstallationService(pool,identity,source,files)
 const program=proxied?`import {networkInterfaces} from 'node:os';
 export default async function(input,api){
  let direct=false;
  try{await fetch(input.target,{signal:AbortSignal.timeout(500)});direct=true}catch{}
  const result=JSON.parse(await api.callApplication(${JSON.stringify(application)},'search',{query:input.query}));
  return {...result,network:!direct&&Object.keys(networkInterfaces()).every(name=>name==='lo')?'isolated-network':'direct-network'};
 }`:`export default async function(input,api){const result=await api.callApplication(${JSON.stringify(application)},'search',{query:input.query});return JSON.parse(result)}`
 const texts={'SKILL.md':'---\nname: employee-check\ndescription: 按授权核对日志\n---\n\n使用 main 脚本核对日志。\n','teloa.skill-program.json':JSON.stringify({format:'teloa.skill-program/v1',runtime:'node',scripts:[{id:'main',entry:'main.mjs',applications:[{application,operation:'search'}]}]}),'main.mjs':program}
 const imported=await market.import({ownerId:owner,kind:'human'},{kind:'atomic-skill',requestId:randomUUID(),source:{kind:'upload',name:'员工脚本'},metadata:{id:'employee-check',title:'员工脚本',version:'1.0.0',categories:[]},files:Object.entries(texts).map(([path,text])=>({path,bytes:Buffer.from(text)}))}),input={kind:'atomic',contentId:imported.content.id},bundle=await source.read(owner,input)
 const installed=(await installs.install(owner,{requestId:randomUUID(),source:input,expectedBundleHash:bundle.bundleHash,expectedTrustHash:bundle.trustHash})).installation,permissions=new SkillProgramPermissionService(pool,identity.now)
 const changeProgram=async action=>{const view=await permissions.get(owner,{installationId:installed.id});return permissions.change(owner,{requestId:randomUUID(),installationId:installed.id,digest:view.definition.digest,expectedVersion:view.permission?.version??0,action})}
 const managed={managedFiles:files,getInstallation:async(id,db)=>{const installation=db?await readInstalledSkillInstallation(db,owner,id):await installs.get(owner,{installationId:id});await source.assertModelsReady(owner,installation.source);return installation},readSource:input=>source.read(owner,input)}
 const requests=[],discoveries=[],key=signed?randomBytes(32).toString('base64'):'synthetic-employee-'+randomUUID()
 let network
 if(proxied){
  const [sourceCertificate,proxyCertificate]=await Promise.all([applicationTestCertificate(t),applicationTestCertificate(t)])
  const proxy=await applicationProxyServer(proxyCertificate),username='skill-proxy',password='proxy-'+randomUUID(),authorization='Basic '+Buffer.from(username+':'+password).toString('base64')
  proxy.requireAuthorization(authorization);t.after(()=>proxy.close())
  let outsideHits=0
  const outside=createServer((_req,res)=>{outsideHits++;res.end('outside')})
  await new Promise(resolve=>outside.listen(0,'127.0.0.1',resolve));t.after(async()=>{outside.closeAllConnections();await new Promise(resolve=>outside.close(resolve))})
  network={proxy,sourceCertificate,proxyCertificate,username,password,authorization,outsideUrl:'http://127.0.0.1:'+outside.address().port+'/outside',outsideHits:()=>outsideHits}
 }
 const handle=async(req,res)=>{
  res.setHeader('content-type','application/json')
  if(localMcp&&req.method==='GET'&&req.url==='/catalog'){
   const authorization=req.headers.authorization;discoveries.push(authorization)
   const name=scenario==='mcp-rotation-withdrawn'&&authorization!=='Bearer '+key?'other_search':'search'
   res.end(JSON.stringify([{name,inputSchema:{type:'object',properties:{query:{type:'string'}},required:['query'],additionalProperties:false}}]));return
  }
  let body='';for await(const chunk of req)body+=chunk
  requests.push({authorization:req.headers.authorization,path:req.url,body,...(signed?{signature:req.headers.signature,signatureInput:req.headers['signature-input']}:{}),...(network?{proxyAuthorization:req.headers['proxy-authorization']}:{})})
  if(scenario==='unknown'){req.socket.destroy();return}
  if(scenario==='proxied-redirect'){res.writeHead(307,{location:network.outsideUrl});res.end();return}
  res.end(JSON.stringify({value:'employee-result',authorization:req.headers.authorization,...(signed?{signature:req.headers.signature,signatureInput:req.headers['signature-input'],key}:{})}))
 }
 const upstream=network?createHttpsServer(network.sourceCertificate,handle):createServer(handle)
 await new Promise(resolve=>upstream.listen(0,'127.0.0.1',resolve));t.after(async()=>{upstream.closeAllConnections();await new Promise(resolve=>upstream.close(resolve))})
 const app=new ApplicationAccessService(pool,market,applicationMaterialStore(memoryCredentialPort()),identity),pack=applicationPackage({skill:false,stdio:localMcp,signed}),content=(await market.import({ownerId:owner,kind:'human'},{kind:'industry-template',requestId:randomUUID(),source:{kind:'upload',name:'日志应用'},manifestPath:'teloa.json',files:pack.files,references:[]})).content
 const entry=(await library.install(owner,{requestId:randomUUID(),contentId:content.id,contentHash:content.hash,resourceIds:['app']})).resources[0].entry
 const port=upstream.address().port,authority='127.0.0.1:'+port
 if(network)network.proxy.targets.set(authority,{host:'127.0.0.1',port})
 const connection=await app.saveConnection(owner,{requestId:randomUUID(),expectedVersion:0,libraryEntryId:entry.id,name:'日志',environment:'集成验收',baseUrl:(network?'https://':'http://')+authority,network:'private',state:'active',...(network?{tls:readApplicationTls({caBundle:network.sourceCertificate.cert}),proxy:readApplicationProxy({url:network.proxy.url,network:'private',tls:{caBundle:network.proxyCertificate.cert},authentication:{kind:'basic',username:network.username}})}:{})})
 if(network)await app.saveProxyCredential(owner,{requestId:randomUUID(),connectionId:connection.id,expectedVersion:0,action:'replace',accountConfirmed:true,material:{username:network.username,password:network.password}})
 const credential=await app.saveCredential(owner,{requestId:randomUUID(),expectedVersion:0,connectionId:connection.id,name:'测试账号',upstreamSubject:'employee-account',action:'replace',accountConfirmed:true,material:signed?{key}:{token:key}})
 const roles=new RoleService(pool,identity),lifecycle=new RoleLifecycleService(pool,identity,undefined,undefined,undefined,undefined,undefined,async()=>{await executorRuntime({controlSocket:join(dir,'control.sock'),token},AbortSignal.timeout(5000));return {state:'ready'}})
 let role=await roles.create(owner,{requestId:randomUUID(),fields:{name:'受管脚本员工',kind:'employee',scopes:['general'],duty:'核对日志',dataScope:'授权日志',executionScope:'main 脚本',skills:['employee-check'],knowledge:[],responsibility:testRoleResponsibility,runtimeConfig:{agentPresetId:'security-analyst'}}})
 role=(await lifecycle.change(owner,{roleId:role.id,expectedVersion:role.version,action:'pause',reason:'配置能力'})).role
 const binding=await app.saveBinding(owner,{requestId:randomUUID(),expectedVersion:0,subject:{kind:'employee',id:role.id},connectionId:connection.id,credentialId:credential.id,state:'active'})
 let mcp,tool
 if(localMcp){
  await app.saveProgramPermission(owner,{requestId:randomUUID(),connectionId:connection.id,expectedVersion:0,digest:applicationProgramDigest(connection),action:'grant'})
  const program=localMcpCatalogProgram(),prepared={digest:createHash('sha256').update(program).digest('hex'),files:[{path:'fixture.mjs',content:Buffer.from(program)}],entry:'fixture.mjs',args:[]}
  const local=createApplicationLocalMcpRuntime(owner,async()=>app,async(expected,signal)=>{await app.programSource(owner,expected);signal.throwIfAborted();return {executor:{controlSocket:join(dir,'control.sock'),token},prepared}})
  mcp=createApplicationMcpRuntime(owner,async()=>app,undefined,local);t.after(()=>mcp.dispose())
  const catalog=await mcp.discover({requestId:randomUUID(),subject:binding.subject,connectionId:connection.id});tool=catalog.tools[0]
 }
 const grant={application,connectionId:connection.id,operation:'search',parameterLimits:'{}',confirmation:'always',...(tool?{toolHash:tool.hash,toolRevision:tool.revision}:{})},programSource={skill:'employee-check',installationId:installed.id,bundleHash:bundle.bundleHash},rules=[skillProgramGrantRule([{...programSource,script:'main'}]),applicationGrantRule([grant])]
 const grants=new RoleToolGrantService(pool,identity.now,async(db,owner,role,rules)=>{validateReferenceToolRules(rules,[skillProgramGrantRule(await roleSkillProgramCandidates(db,owner,role)),{name:applicationCallToolName,anyArguments:true,allowed:[]}]);await validateApplicationGrants(db,owner,{kind:'employee',id:role.id},rules)})
 const saved=await grants.change(owner,{roleId:role.id,expectedRoleVersion:role.version,action:'save',rules}),enable={roleId:role.id,expectedVersion:saved.roleVersion,action:'resume',reason:'配置完成'}
 await assert.rejects(lifecycle.change(owner,enable),{code:'teloa/dependency-unavailable'},'安装和员工使用授权不能代替程序许可')
 await changeProgram('grant');role=(await lifecycle.change(owner,enable)).role
 const sessionId=agent.session.id,conversationId=randomUUID(),inspect=async(actor,requested)=>{assert.equal(actor,owner);assert.equal(requested,sessionId);return {id:conversationId,sessionId,ownerId:owner,status:'ready'}}
 const task=await new TaskService(pool,identity).create(owner,{requestId:randomUUID(),fields:{title:'员工脚本验收',goal:'按权限读取应用日志',scope:'general'},assignee:{roleId:role.id,expectedVersion:role.version}})
 await new ObjectConversationService(pool,inspect,identity.now).change(owner,{requestId:randomUUID(),kind:'task',objectId:task.id,expectedObjectVersion:task.version,sessionId,expectedLinkVersion:0,action:'link'})
 runs=new TaskRunService(pool,identity,inspect,{allowedTools:[],roleGrants:{narrow:async rules=>rules,validate:async rules=>validateReferenceToolRules(rules,employeeTaskRunToolRules([])),recheck:async run=>validateReferenceToolRules(run.argumentRules??[],employeeTaskRunToolRules([]))}})
 const run=await runs.prepare(owner,{requestId:randomUUID(),taskId:task.id,expectedTaskVersion:task.version,roleId:role.id,expectedRoleVersion:role.version,sessionId,expectedLinkVersion:1},async(_session,_role,db)=>resolveManagedRunSkillsByInstallation(owner,agent,[installed.id],new AbortController().signal,managed,db),undefined,undefined,async()=> 'security-analyst')
 assert.equal((await runs.claim(owner,{runId:run.id})).dispatch,true)
 const caller=async(exec,args)=>{const current=await policy(exec.agent.session.id,exec.signal);if(!current?.allowedTools.includes(applicationCallToolName)||!applicationCallAllowed(current.argumentRules,args))throw new WorkError('teloa/forbidden','应用操作未获准');const fixed=await runs.skillScope(owner,{sessionId:exec.agent.session.id});if(!fixed)throw new WorkError('teloa/forbidden','没有固定工作');return {id:fixed.id,roleId:fixed.roleId,sessionId:fixed.sessionId}}
 const bridge=createSkillProgramApplicationBridge(ctx,caller),transport=createApplicationHttpTransport();t.after(()=>transport.dispose())
 registerApplicationTool(ctx,{owner,service:async()=>app,caller,prepare:bridge.prepare,approvalPolicy:exec=>ctx.approval.overrideOf(exec.agent.session),transport,mcp})
 const currentPermits=async(run,signal)=>{const db=await pool.connect();try{await db.query('begin');signal?.throwIfAborted();const permits=await assertCurrentSkillProgramRun(db,owner,run);await db.query('commit');return permits}catch(error){await db.query('rollback');throw error}finally{db.release()}}
 registerSkillProgramTool(ctx,{executor:async()=>({controlSocket:join(dir,'control.sock'),token}),authorize:createTaskSkillProgramAuthorizer({owner,eligible:exec=>exec.agent===agent&&ctx.agents.get(sessionId)===agent,policy,run:sessionId=>runs.skillScope(owner,{sessionId}),permits:currentPermits}),program:(source,script,signal)=>loadSkillProgram(owner,source,script,managed,signal),application:(parent,request)=>bridge.invoke(parent,request)})
 return {owner,native,run,runs,role,grants,app,binding,connection,credential,key,programSource,permissions,changeProgram,currentPermits,requests,policy,mcp,discoveries,localMcp,network}
}

for(const scenario of ['allow','signed-http','proxied-http','proxied-redirect','credential-rotation','mcp-rotation','mcp-rotation-withdrawn','reject','program-regrant','binding-regrant','employee-revoke','unknown'])test(`真实员工脚本、应用身份与容器贯通：${scenario}`,{timeout:120000},async t=>{
 const f=await fixture(t,scenario),{native,run}=f,{ctx,agent,adapter}=native
 const rotated=scenario==='credential-rotation'||f.localMcp,success=['allow','signed-http','proxied-http','credential-rotation','mcp-rotation'].includes(scenario),sent=success||scenario==='unknown'||scenario==='proxied-redirect',key=rotated?'rotated-employee-'+randomUUID():f.key
 const original=await f.currentPermits(run),snapshots=(await pool.query('select value from teloa_application_run_bindings where owner_id=$1 and run_id=$2',[f.owner,run.id])).rows
 assert.equal(original.length,1);assert.equal(snapshots.length,1)
 let asks=0
 ctx.on('approval/request',async()=>{
  asks++
  if(scenario==='program-regrant'){await f.changeProgram('revoke');await f.changeProgram('grant')}
  if(scenario==='binding-regrant'){const revoked=await f.app.saveBinding(f.owner,{requestId:randomUUID(),expectedVersion:f.binding.version,subject:f.binding.subject,connectionId:f.connection.id,credentialId:f.credential.id,state:'revoked'});await f.app.saveBinding(f.owner,{requestId:randomUUID(),expectedVersion:revoked.version,subject:revoked.subject,connectionId:f.connection.id,credentialId:f.credential.id,state:'active'})}
  if(scenario==='employee-revoke')await f.grants.change(f.owner,{roleId:f.role.id,expectedRoleVersion:f.role.version,action:'revoke',rules:[]})
  if(rotated){
   const c=f.credential,identity={id:c.id,connectionId:c.connectionId,name:c.name,upstreamSubject:c.upstreamSubject}
   const pending=await f.app.saveCredential(f.owner,{...identity,expectedVersion:c.version,requestId:randomUUID(),action:'replace',accountConfirmed:!f.localMcp,material:{token:key}})
   if(f.localMcp){
    await assert.rejects(f.currentPermits(run),{code:'teloa/dependency-unavailable'})
    await f.app.saveCredential(f.owner,{...identity,expectedVersion:pending.version,requestId:randomUUID(),action:'confirm'})
   }
  }
  return scenario==='reject'?'rejected':'allowed-once'
 })
 const response=toolResponse(skillProgramToolName,'employee-script'),args=JSON.stringify({skill:'employee-check',script:'main',parameters:JSON.stringify({query:'error',...(f.network?{target:f.network.outsideUrl}:{})})});response[1].argumentsDelta=args;response[2].block.arguments=args
 adapter.scripts.push(response,textResponse('{"risk":"low","decision":"allow"}'),textResponse('{"risk":"low","decision":"allow"}'),textResponse('done'))
 // 原生受理使用 DB 固定的真正指令与 nativeRequestId，不由测试另造一条“相似”工作。
 const message=createUserMessage({source:{kind:'user',rpcId:run.nativeRequestId},content:[{type:'text',text:run.inputText}]})
 await native.work.withNewInput(agent,message,{producer:'prompt',identity:run.nativeRequestId},()=>agent.followup(message));await agent.whenIdle()
 const events=agent.session.snapshotEvents(),result=events.find(event=>event.type==='tool/result'&&event.data.message.toolCallId==='employee-script')
 assert.ok(result,JSON.stringify(events));assert.equal(result.data.message.isError,!success,JSON.stringify(result.data.message));assert.equal(asks,1,JSON.stringify(result.data.message))
 assert.equal(f.requests.length,sent?1:0)
 if(scenario==='signed-http'){
  const {signature,signatureInput,...request}=f.requests[0]
  assert.deepEqual(request,{authorization:undefined,path:'/search',body:'{"query":"error"}'})
  assert.match(signature,/^sig1=:[A-Za-z0-9+/]{43}=:$/)
  assert.match(signatureInput,/;keyid="employee-account";alg="hmac-sha256"$/)
 }else if(f.network){
  assert.deepEqual(f.requests,[{authorization:'Bearer '+key,path:'/search',body:'{"query":"error"}',proxyAuthorization:undefined}])
  assert.equal(f.network.outsideHits(),0)
  assert.ok(f.network.proxy.requests.length>0&&f.network.proxy.requests.every(row=>row.authority===new URL(f.connection.baseUrl).host&&row.headers['proxy-authorization']===f.network.authorization&&row.headers.authorization===undefined))
  if(success)assert.match(JSON.stringify(result),/isolated-network/)
 }else if(sent)assert.deepEqual(f.requests,[{authorization:'Bearer '+key,path:f.localMcp?'/call':'/search',body:f.localMcp?'':'{"query":"error"}'}])
 const audit=(await pool.query('select * from teloa_application_call_audit where owner_id=$1',[f.owner])).rows
 assert.equal(audit.length,sent?1:0)
 if(sent){assert.equal(audit[0].run_id,run.id);assert.equal(audit[0].connection_id,f.connection.id);assert.equal(audit[0].credential_id,f.credential.id);assert.equal(audit[0].material_revision,rotated?2:1);assert.equal(audit[0].outcome,success?'complete':'unknown')}
 if(success)assert.match(JSON.stringify(result),f.localMcp?/called/:/employee-result/)
 if(scenario.endsWith('-regrant')){await assert.rejects(f.currentPermits(run));const db=await pool.connect();try{assert.deepEqual(await readSkillProgramRunPermits(db,f.owner,run),original)}finally{db.release()}}
 if(scenario==='employee-revoke')assert.deepEqual((await f.policy(run.sessionId)).allowedTools,[])
 const evidenceText=JSON.stringify({events,audit,snapshots});assert.ok(!evidenceText.includes(f.key)&&!evidenceText.includes(key),'应用回显、原生日志、DB 审计与固定快照不泄露密钥')
 if(f.network)assert.ok(!evidenceText.includes(f.network.password)&&!evidenceText.includes(f.network.authorization))
 if(scenario==='signed-http')assert.equal(evidenceText.includes(f.requests[0].signature.slice(6,-1)),false)
 if(f.localMcp){
  assert.deepEqual(f.discoveries,['Bearer '+f.key,'Bearer '+f.key,'Bearer '+key])
  const catalog=(await f.app.list(f.owner,{})).catalogs.find(row=>row.bindingId===f.binding.id)
  assert.equal(catalog.state,'ready');assert.equal(catalog.materialRevision,2)
  assert.equal(catalog.tools.find(tool=>tool.name==='search').available,success)
  await f.mcp.dispose()
 }
 assert.deepEqual(await containers(),[])
 const evidence=observeTaskRun(events,run.nativeRequestId);assert.equal(evidence.state,'ended')
 const ended=await f.runs.record(f.owner,{runId:run.id,sessionId:run.sessionId,nativeRequestId:run.nativeRequestId,evidence});assert.equal(ended.state,'ended')
})
