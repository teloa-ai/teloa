import {applicationOAuthServer} from '../../harness-dsh/tests/fixtures/application-oauth-server.ts'
import {WorkError,readApplicationOAuthLoginStatus,readApplicationOAuthStart,type ApplicationConnection,type ApplicationCredential,type ApplicationOAuth} from '@teloa/contract'
import {initializeProjects,ProjectService} from '../src/work/projects.ts'
import {initializeProjectContext} from '../src/work/project-context.ts'
import {initializeProjectRuntime,ProjectRuntimeService} from '../src/work/project-runtime.ts'
import {ProjectEmployeeService} from '../src/work/project-employees.ts'
import test,{before,after} from 'node:test'
import assert from 'node:assert/strict'
import {createHash,createHmac,randomBytes,randomUUID} from 'node:crypto'
import {createServer,type Server} from 'node:http'
import {createServer as createHttpsServer} from 'node:https'
import {get as getHttps} from 'node:https'
import {applicationTestCertificate} from '../../harness-dsh/tests/fixtures/application-tls-certificate.ts'
import {applicationProxyServer} from '../../harness-dsh/tests/fixtures/application-proxy-server.ts'
import {applicationOAuthCallbackServer,applicationUserOAuthServer} from '../../harness-dsh/tests/fixtures/application-user-oauth.ts'
import {discoverApplicationOAuthMetadata} from '../../harness-dsh/src/application-oauth-discovery.ts'
import {createApplicationOAuthLogin} from '../../harness-dsh/src/application-oauth-login.ts'
import {readApplicationProxy,type ApplicationProxy} from '@teloa/contract'
import {readApplicationTls,type ApplicationTls} from '@teloa/contract'
import {PostgreSqlContainer,type StartedPostgreSqlContainer} from '@testcontainers/postgresql'
import {applicationCallToolName,applicationGrantRule,applicationCallAllowed,encodeApplicationTargetReference,encodeEmployeeMention,type EmployeeMentionReference,type ApplicationOperationGrant,type DigitalRole,type WorkTask} from '@teloa/contract'
import {resolveConversationEmployeeMention,bindEmployeeMentionDispatch} from '../src/work/conversation-work-employee-mention.ts'
import {Pool} from './postgres-test-lifecycle.ts'
import {useLocalContainerRuntime} from './testcontainers-env.ts'
import {initializeMarketContents,MarketContentStore} from '../src/market/content-store.ts'
import {MarketLibraryService} from '../src/market/library.ts'
import {ApplicationAccessService,initializeApplicationAccess,validateApplicationGrants,applicationSkillHttpReady,prepareApplicationRunBindings,readReadyApplicationOperations,assertRunApplicationOperations,type ApplicationCaller} from '../src/work/application-access.ts'
import {initializeRoles,RoleService} from '../src/work/roles.ts'
import {initializeTasks,TaskService} from '../src/work/tasks.ts'
import {initializeObjectConversations,ObjectConversationService} from '../src/work/object-conversations.ts'
import {initializeConversationWork,ConversationWorkService,type ConversationWorkReserveInput} from '../src/work/conversation-work.ts'
import {initializeTaskRuns,TaskRunService} from '../src/work/task-runs.ts'
import {initializeRoleLifecycle,RoleLifecycleService} from '../src/work/role-lifecycle.ts'
import {initializeCollaboration} from '../src/work/collaboration.ts'
import {initializeGroupAgentGrants} from '../src/work/group-agent-grants.ts'
import {RoleToolGrantService} from '../src/work/role-tool-grants.ts'
import {applicationPackage} from './fixtures/application-package.ts'
import {applicationMaterialStore} from '../../harness-dsh/src/application-credentials.ts'
import {memoryCredentialPort} from '../../harness-dsh/src/managed-mcp-credentials.ts'
import {executeApplicationCall} from '../../harness-dsh/src/application-tool.ts'
type ToolExecution=Parameters<typeof executeApplicationCall>[1]
import {createApplicationHttpTransport} from '../../harness-dsh/src/application-http.ts'
import {initializeResources} from '../src/capabilities/schema.ts'
import {teamConfigurationHash} from '../src/work/team-configuration-composition.ts'
import {TeamConfigurationRevisionService} from '../src/work/team-configuration-revisions.ts'
import {lockBusinessConfiguration} from '../src/work/business-configuration-lock.ts'
import type {TeamConfigurationRevision} from '@teloa/contract'
import {createTeamConfigurationHandler} from '../../harness-dsh/src/team-configuration.ts'
import {createTeamConfigurationApi} from '../../client/ui-workbench/src/client/team-configuration-api.ts'
import type {ConversationWorkStatus} from '../../harness-dsh/src/conversation-work-dispatch.ts'
import {applicationNativeDispatch} from './fixtures/application-native-dispatch.ts'
import {registerConversationWorkTools,type ConversationWorkToolsPorts} from '../../harness-dsh/src/conversation-work-tools.ts'
import {loopWorkFixture} from '../../harness-dsh/tests/fixtures/native-loop-work-admission.ts'
import type {Conversation} from '@teloa/contract'
import {BusinessSpaceService,initializeBusinessSpaces} from '../src/work/business-spaces.ts'
import {BusinessConversationBindingService,initializeBusinessConversationBindings} from '../src/work/business-conversation-bindings.ts'
import {BusinessReassignmentService,initializeBusinessReassignments} from '../src/work/business-reassignment.ts'
import {fixedReassignmentSnapshot} from '../src/work/business-reassignment-snapshot.ts'
import {BusinessReassignmentDispatch} from '../../harness-dsh/src/business-reassignment-dispatch.ts'
import {registerBusinessReassignmentTools,businessReassignmentToolName} from '../../harness-dsh/src/business-reassignment-tools.ts'

let pool:Pool,container:StartedPostgreSqlContainer,server:Server,origin:string
const identity={id:randomUUID,now:()=>new Date().toISOString()},requests:{authorization:string;path:string;body:string}[]=[],transport=createApplicationHttpTransport()
const localApplicationTransport=()=>({...transport,request:async(...input:Parameters<typeof transport.request>)=>{const [connection,request,...rest]=input;return transport.request({...connection,baseUrl:origin,network:'private'},{...request,url:new URL(request.url.pathname+request.url.search,origin)},...rest)}})
test('员工选用 Skill HTTP 后须配置真实应用操作和账号；启用检查不读取密钥',async()=>{
 const {skillHttpSource}=await import('../../contract/tests/fixtures/application-skill-http.ts'),{httpScope}=await import('../../contract/tests/fixtures/application-http-scope.ts')
 const f=await fixture({publicHttp:true}),source=skillHttpSource(),employee=await f.employee('技能检查员工'),other=await f.employee('可选技能员工'),binding=await f.bind(employee)
 const permission=f.grant(),skillRule={name:'teloa_skill_http',allowed:[{skill:source.skill}]},rules=[applicationGrantRule([permission]),skillRule]
 const saved=await f.grants.change(f.owner,{roleId:employee.id,expectedRoleVersion:employee.version,action:'save',rules}),subject={kind:'employee' as const,id:employee.id}
 let current:typeof source|undefined=source,reads=0
 const lifecycle=new RoleLifecycleService(pool,identity,undefined,async(db,owner,role,skills)=>{assert.equal(owner,f.owner);assert.equal(role.id,employee.id);assert.deepEqual(skills,[source.skill]);await db.query('select 1');reads++;return current?[current]:[]})
 const input={roleId:employee.id,expectedVersion:saved.roleVersion,action:'resume',reason:'应用配置完成'},ready=async(candidate=rules,target=subject)=>{const db=await pool.connect();try{await db.query('begin');return await applicationSkillHttpReady(db,f.owner,target,candidate)}finally{await db.query('rollback');db.release()}}
 f.app.materials.read=async()=>{throw Error('就绪检查不应读取密钥材料')}
 assert.equal(await ready(),true,'命名 HTTP 操作可直接就绪，不需要 URL 映射')
 assert.equal(await ready([skillRule]),false,'技能授权和账号不能代替应用操作权限')
 assert.equal(await ready([applicationGrantRule([{...f.grant('@http'),httpScope:JSON.stringify(httpScope())}]),skillRule]),true,'受限 HTTP 仍需单独授权')
 assert.equal(await ready(rules,{kind:'employee',id:other.id}),false,'不能借用另一名员工的账号绑定')
 current=undefined;await assert.rejects(lifecycle.change(f.owner,input),{code:'teloa/dependency-unavailable'});current=source
 await assert.rejects(f.lifecycle.change(f.owner,input),{code:'teloa/dependency-unavailable'},'未接可信来源核验的后端入口不能绕过')
 const resumed=await lifecycle.change(f.owner,input);assert.equal(resumed.role.state,'active')
 const beforeRetry=reads;assert.equal((await lifecycle.change(f.owner,input)).appliedVersion,resumed.appliedVersion);assert.equal(reads,beforeRetry,'原恢复请求只读取已有回执')
 await f.app.saveBinding(f.owner,{requestId:randomUUID(),expectedVersion:binding.version,subject:binding.subject,connectionId:binding.connectionId,credentialId:binding.credentialId,state:'revoked'})
 const paused=await lifecycle.change(f.owner,{roleId:employee.id,expectedVersion:resumed.role.version,action:'pause',reason:'重新检查'})
 await assert.rejects(lifecycle.change(f.owner,{...input,expectedVersion:paused.role.version}),{code:'teloa/dependency-unavailable'})
 const beforeOptional=reads;assert.equal((await lifecycle.change(f.owner,{roleId:other.id,expectedVersion:other.version,action:'resume',reason:'未选用可选 HTTP 能力'})).role.state,'active');assert.equal(reads,beforeOptional)
})
before(async()=>{
 useLocalContainerRuntime();container=await new PostgreSqlContainer('postgres@sha256:18cfe3ef5e6815560c98237d6216d1e5119702fb0f3894c8785dd58b8bbe5d73').start();pool=new Pool({connectionString:container.getConnectionUri()})
 await initializeMarketContents(pool);await initializeApplicationAccess(pool);await initializeRoles(pool);await initializeCollaboration(pool);await initializeGroupAgentGrants(pool);await initializeTasks(pool);await initializeObjectConversations(pool);await initializeTaskRuns(pool);await initializeRoleLifecycle(pool)
 await initializeResources(pool);await initializeProjects(pool);await initializeProjectContext(pool);await initializeProjectRuntime(pool)
 server=createServer(async(req,res)=>{let body='';for await(const chunk of req)body+=chunk.toString();requests.push({authorization:req.headers.authorization??'',path:req.url??'',body});if(req.url==='/drop'){req.socket.destroy();return}res.setHeader('content-type','application/json');res.end(JSON.stringify({result:'ok',authorization:req.headers.authorization,body}))})
 await new Promise<void>(resolve=>server.listen(0,'127.0.0.1',resolve));origin='http://127.0.0.1:'+(server.address() as {port:number}).port
},{timeout:180000})
after(async()=>{transport.dispose();server?.closeAllConnections();await new Promise<void>(resolve=>server?server.close(()=>resolve()):resolve());await pool?.end();await container?.stop()})
async function fixture(options:{publicHttp?:boolean;baseUrl?:string;tls?:ApplicationTls;proxy?:ApplicationProxy;oauth?:ApplicationOAuth;basic?:boolean;signed?:boolean;login?:(app:ApplicationAccessService,owner:string,c:ApplicationConnection)=>Promise<ApplicationCredential>}={}){
 const owner=randomUUID(),market=new MarketContentStore(pool,identity),library=new MarketLibraryService(pool,market,identity),materials=applicationMaterialStore(memoryCredentialPort()),app=new ApplicationAccessService(pool,market,materials,identity),pack=applicationPackage({skill:false,oauth:!!options.oauth,signed:!!options.signed})
 assert.equal(pack.definition.capabilities.kind,'http');if(pack.definition.capabilities.kind!=='http')throw Error()
 if(options.basic)pack.definition.authentication={kind:'basic'}
 pack.definition.capabilities.operations.push({id:'remove',title:'删除记录',description:'删除指定记录',effect:'write',method:'DELETE',path:'/records/{record}',parameters:[{name:'record',title:'记录编号',type:'string',required:true,in:'path',target:'record'}]},{id:'uncertain',title:'模拟不确定写入',description:'返回前连接中断',effect:'write',method:'POST',path:'/drop',parameters:[]})
 pack.files.find(row=>row.path==='app.json')!.bytes=new TextEncoder().encode(JSON.stringify(pack.definition))
 const {content}=await market.import({ownerId:owner,kind:'human'},{kind:'industry-template',requestId:randomUUID(),source:{kind:'upload',name:'应用验收'},manifestPath:'teloa.json',files:pack.files,references:[]})
 const entry=(await library.install(owner,{requestId:randomUUID(),contentId:content.id,contentHash:content.hash,resourceIds:['app']})).resources[0]!.entry
 const connection=await app.saveConnection(owner,{requestId:randomUUID(),expectedVersion:0,libraryEntryId:entry.id,name:'日志服务',environment:'验收',baseUrl:options.baseUrl??(options.publicHttp?'https://logs.example.com':origin),network:options.publicHttp?'public':'private',...(options.tls?{tls:options.tls}:{}),...(options.proxy?{proxy:options.proxy}:{}),...(options.oauth?{oauth:options.oauth}:{}),state:'active'})
 const key=options.signed?randomBytes(32).toString('base64'):'teloa-test-'+randomUUID()
 const material=options.oauth?{clientSecret:key}:options.basic?{username:'team-reader',password:key}:options.signed?{key}:{token:key}
 const credential=options.login?await options.login(app,owner,connection):await app.saveCredential(owner,{requestId:randomUUID(),expectedVersion:0,connectionId:connection.id,name:'共享只读账号',upstreamSubject:'team-account',action:'replace',accountConfirmed:true,material})
 const roles=new RoleService(pool,identity),lifecycle=new RoleLifecycleService(pool,identity),grants=new RoleToolGrantService(pool,identity.now,(db,owner,role,rules)=>validateApplicationGrants(db,owner,{kind:'employee',id:role.id},rules))
 const employee=async(name:string,scopes=['general'])=>{const created=await roles.create(owner,{requestId:randomUUID(),fields:{name,kind:'employee',scopes,duty:'核对日志',dataScope:'已授权日志',executionScope:'明确操作',skills:[],knowledge:[],runtimeConfig:{agentPresetId:'security-analyst'},responsibility:{triggers:[],autonomousActions:[],confirmationPoints:[],escalationRules:[],deliveryChecks:[]}}});return (await lifecycle.change(owner,{roleId:created.id,expectedVersion:created.version,action:'pause',reason:'配置应用身份'})).role}
 const bind=(role:DigitalRole)=>app.saveBinding(owner,{requestId:randomUUID(),expectedVersion:0,subject:{kind:'employee',id:role.id},connectionId:connection.id,credentialId:credential.id,state:'active'})
 const grant=(operation='search',parameterLimits='{}',connectionId=connection.id):ApplicationOperationGrant=>({application:'example.apps/logs',connectionId,operation,parameterLimits,confirmation:'never'})
 const enable=async(role:DigitalRole,operations:ApplicationOperationGrant[])=>{const saved=await grants.change(owner,{roleId:role.id,expectedRoleVersion:role.version,action:'save',rules:[applicationGrantRule(operations)]});return (await lifecycle.change(owner,{roleId:role.id,expectedVersion:saved.roleVersion,action:'resume',reason:'配置完成'})).role}
 const prepare=async(role:DigitalRole,projectIds:string[]=[],claim=true,beforeValidate?:()=>Promise<void>,beforePrepare?:(task:WorkTask)=>Promise<void>)=>{
  const task=await new TaskService(pool,identity).create(owner,{requestId:randomUUID(),fields:{title:'应用验收',goal:'按许可查询日志',scope:'general'},assignee:{roleId:role.id,expectedVersion:role.version}}),sessionId=randomUUID(),conversationId=randomUUID(),inspect=async()=>({id:conversationId,ownerId:owner,sessionId,status:'ready'})
  await new ObjectConversationService(pool,inspect,identity.now).change(owner,{requestId:randomUUID(),kind:'task',objectId:task.id,expectedObjectVersion:task.version,sessionId,expectedLinkVersion:0,action:'link'})
  for(const projectId of projectIds){const projects=new ProjectService(pool,identity),project=(await projects.list(owner,{scope:'general'})).find(p=>p.id===projectId)!;const {id,ownerId,version,createdAt,updatedAt,...fields}=project;await projects.edit(owner,{projectId,expectedVersion:version,fields:{...fields,links:[...fields.links,{kind:'task',id:task.id}]}})}
  await beforePrepare?.(task)
  const runs=new TaskRunService(pool,identity,inspect,{allowedTools:[],roleGrants:{validate:async(rules,_knowledge,context)=>{await beforeValidate?.();await validateApplicationGrants(context.db,owner,{kind:'employee',id:role.id},rules)},recheck:async()=>{}}})
  const run=await runs.prepare(owner,{requestId:randomUUID(),taskId:task.id,expectedTaskVersion:task.version,roleId:role.id,expectedRoleVersion:role.version,sessionId,expectedLinkVersion:1});if(claim)await runs.claim(owner,{runId:run.id})
  const caller=async(_exec:ToolExecution,args:unknown)=>{const policy=await runs.toolPolicy(owner,{sessionId});if(!policy?.allowedTools.includes(applicationCallToolName)||!applicationCallAllowed(policy.argumentRules,args))throw Object.assign(Error('denied'),{code:'teloa/forbidden'});return {id:run.id,roleId:run.roleId,sessionId}}
  const execute=(operation='search',parameters:Record<string,unknown>={query:'allowed'},id=randomUUID())=>executeApplicationCall({owner,service:async()=>app,caller},{name:applicationCallToolName,callId:id,arguments:{application:'example.apps/logs',operation,parameters:JSON.stringify(parameters)},signal:new AbortController().signal} as ToolExecution,transport)
  return {task,run,runs,execute}
 }
 return {owner,app,entry,connection,credential,key,employee,bind,grant,enable,prepare,lifecycle,roles,grants}
}

function configuration(revision:TeamConfigurationRevision){assert.equal(revision.snapshot.format,'teloa.team-configuration/v4');if(revision.snapshot.format!=='teloa.team-configuration/v4')throw Error('missing application configuration');return revision.snapshot.applications}
function connectionChange(f:Awaited<ReturnType<typeof fixture>>,patch:Record<string,unknown>={}){const {definition:_,authorizationVersion:_authorizationVersion,version,...connection}=f.connection;return {requestId:randomUUID(),...connection,expectedVersion:version,...patch}}
test('OAuth 用户登录贯通授权服务器发现、真实回调、员工执行与刷新轮换',async t=>{
 const certificate=await applicationTestCertificate(t),clientSecret='client-'+randomUUID()
 const provider=await applicationUserOAuthServer(certificate,clientSecret),callback=await applicationOAuthCallbackServer()
 t.after(async()=>{await provider.close();await callback.close()})
 const tls=readApplicationTls({caBundle:certificate.cert})
 const metadata=await discoverApplicationOAuthMetadata({issuer:provider.origin,grant:'authorization_code',network:'private',tls},()=>{})
 assert.deepEqual(provider.metadataReads,['/.well-known/oauth-authorization-server'])
 assert.ok(metadata.authorizationEndpoint&&metadata.accountEndpoint)
 const oauth:ApplicationOAuth={
  grant:'authorization_code',issuer:metadata.issuer,authorizationEndpoint:metadata.authorizationEndpoint,
  tokenEndpoint:metadata.tokenEndpoint,accountEndpoint:metadata.accountEndpoint,
  clientId:provider.clientId,subjectField:'sub',network:'private',clientAuthentication:'client_secret_basic',tls,
 }
 let login:ReturnType<typeof createApplicationOAuthLogin>,current=true
 const assertBrowser=()=>{if(!current)throw new WorkError('teloa/forbidden','浏览器授权已失效。')}
 const begin=async(c:ApplicationConnection,credential?:ApplicationCredential)=>{
  const started=readApplicationOAuthStart(await login.handle('applications/oauth/start',{connectionId:c.id,expectedConnectionVersion:c.version,expectedCredentialVersion:credential?.version??0,...(credential?{credentialId:credential.id}:{}),name:'用户账号',clientSecret},assertBrowser,assertBrowser))
  const launch=await fetch(started.startUrl,{redirect:'manual'});assert.equal(launch.status,302);await launch.body?.cancel()
  const cookie=launch.headers.get('set-cookie')!.split(';')[0]!
  const authorization=await new Promise<string>((resolve,reject)=>{getHttps(launch.headers.get('location')!,{ca:certificate.cert},res=>{res.resume();if(res.statusCode===302&&res.headers.location)resolve(res.headers.location);else reject(Error('authorization failed'))}).on('error',reject)})
  const status=async()=>readApplicationOAuthLoginStatus(await login.handle('applications/oauth/status',{state:started.state},assertBrowser,assertBrowser))
  return {authorization,cookie,status,finish:()=>fetch(authorization,{headers:{cookie},redirect:'manual'})}
 }
 const f=await fixture({oauth,tls,baseUrl:provider.origin,login:async(app,owner,c)=>{
  login=createApplicationOAuthLogin(owner,async()=>app,callback.web);t.after(()=>login.dispose())
  const publicLogin=createApplicationOAuthLogin(owner,async()=>app,{...callback.web,register:()=>()=>{}},'https://platform.example//other.example/oauth/callback')
  try{
   const publicRedirect=(await publicLogin.handle('applications/oauth/redirect',{issuer:oauth.issuer},assertBrowser,assertBrowser) as {redirectUri:string}).redirectUri
   assert.equal(new URL(publicRedirect).origin,'https://platform.example')
   const other=(await publicLogin.handle('applications/oauth/redirect',{issuer:'https://different.example'},assertBrowser,assertBrowser) as {redirectUri:string}).redirectUri
   assert.notEqual(new URL(other).pathname,new URL(publicRedirect).pathname)
  }finally{publicLogin.dispose()}
  provider.control.redirectUri=(await login.handle('applications/oauth/redirect',{issuer:oauth.issuer},assertBrowser,assertBrowser) as {redirectUri:string}).redirectUri
  await assert.rejects(app.saveCredential(owner,{requestId:randomUUID(),expectedVersion:0,connectionId:c.id,name:'伪造身份',upstreamSubject:provider.control.subject,action:'replace',accountConfirmed:true,material:{accessToken:'fake-token',expiresAt:'0',clientSecret}}),{code:'teloa/forbidden'})
  const wrong=await begin(c),wrongIssuer=new URL(wrong.authorization);wrongIssuer.searchParams.set('iss','https://wrong.example')
  assert.equal((await fetch(wrongIssuer,{headers:{cookie:wrong.cookie}})).status,400)
  assert.deepEqual(await wrong.status(),{state:'failed',reason:'provider'});assert.deepEqual(provider.grants,[])
  const expiredBrowser=await begin(c);current=false
  assert.equal((await expiredBrowser.finish()).status,400);current=true;assert.deepEqual(provider.grants,[])
  const flow=await begin(c)
  assert.equal((await fetch(flow.authorization)).status,400,'回调必须携带发起浏览器 Cookie')
  const otherCallback=new URL(flow.authorization);otherCallback.pathname=otherCallback.pathname.slice(0,-1)+'g'
  assert.equal((await fetch(otherCallback,{headers:{cookie:flow.cookie}})).status,400,'发行者专属回调地址必须匹配')
  assert.deepEqual(await flow.status(),{state:'waiting'})
  const success=await flow.finish();assert.equal(success.status,200);assert.equal(success.headers.get('referrer-policy'),'no-referrer')
  assert.equal((await success.text()).includes(new URL(flow.authorization).searchParams.get('code')!),false)
  assert.equal((await flow.finish()).status,400);assert.deepEqual(provider.grants,['authorization_code'])
  const status=await flow.status();assert.equal(status.state,'saved')
  const view=await app.list(owner,{})
  assert.equal(view.bindings.length,0);assert.equal(view.ownerPermissions.length,0);assert.equal(view.credentials[0]!.upstreamSubject,provider.control.subject)
  return view.credentials[0]!
 }})
 const employee=await f.employee('OAuth 用户身份员工')
 await assert.rejects(f.enable(employee,[f.grant()]),{code:'teloa/dependency-unavailable'})
 await f.bind(employee)
 const work=await f.prepare(await f.enable(employee,[f.grant()]))
 const results=[await work.execute()]
 assert.match(results[0]!,/user-oauth-result/)
 provider.control.rejectBusiness=true
 assert.equal(JSON.parse(await work.execute()).status,401);assert.equal(provider.business.length,2)
 assert.deepEqual(provider.grants,['authorization_code'],'401 不自动重放业务操作')
 provider.control.rejectBusiness=false
 results.push(...await Promise.all([work.execute(),work.execute()]))
 assert.deepEqual(provider.grants,['authorization_code','refresh_token']);assert.equal(provider.business.at(-1),provider.issued[1]!.accessToken)
 assert.deepEqual(provider.accountReads,[f.credential.upstreamSubject,f.credential.upstreamSubject])
 provider.control.subject='another-account'
 const wrongAccount=await begin(f.connection,f.credential);assert.equal((await wrongAccount.finish()).status,400)
 assert.deepEqual(await wrongAccount.status(),{state:'failed',reason:'account-changed'})
 assert.deepEqual((await f.app.list(f.owner,{})).credentials,[f.credential])
 provider.control.subject=f.credential.upstreamSubject
 const sameAccount=await begin(f.connection,f.credential);assert.equal((await sameAccount.finish()).status,200)
 assert.deepEqual(await sameAccount.status(),{state:'saved',credentialId:f.credential.id})
 const saved=(await f.app.list(f.owner,{})).credentials[0]!
 assert.equal(saved.materialRevision,2);assert.equal(saved.authorizationVersion,f.credential.authorizationVersion)
 results.push(await work.execute());assert.equal(provider.business.at(-1),provider.issued.at(-1)!.accessToken)
 const evidence=JSON.stringify({results,view:await f.app.list(f.owner,{}),audits:(await pool.query('select * from teloa_application_call_audit where owner_id=$1',[f.owner])).rows,runs:(await pool.query('select value from teloa_application_run_bindings where owner_id=$1',[f.owner])).rows})
 for(const secret of [clientSecret,...provider.issued.flatMap(row=>[row.accessToken,row.refreshToken])])assert.equal(evidence.includes(secret),false)
 provider.control.rejectBusiness=true;assert.equal(JSON.parse(await work.execute()).status,401);provider.control.rejectBusiness=false
 provider.control.dropNextRefresh=true
 const refreshes=provider.grants.filter(grant=>grant==='refresh_token').length
 await assert.rejects(work.execute(),{code:'teloa/dependency-unavailable'})
 await assert.rejects(work.execute(),{code:'teloa/dependency-unavailable',details:{reason:'application-oauth-login-required'}})
 assert.equal(provider.grants.filter(grant=>grant==='refresh_token').length,refreshes+1,'失去轮换结果后不得重用旧刷新令牌')
 const late=await begin(f.connection,saved),accounts=provider.accountReads.length
 let enter!:()=>void,release!:()=>void
 const entered=new Promise<void>(resolve=>{enter=resolve}),hold=new Promise<void>(resolve=>{release=resolve})
 provider.control.beforeTokenReply=async()=>{enter();await hold}
 const completion=late.finish()
 try{
  await Promise.race([entered,completion.then(()=>{throw Error('回调未到达令牌端点')})])
  await f.app.saveCredential(f.owner,{requestId:randomUUID(),id:saved.id,expectedVersion:saved.version,connectionId:f.connection.id,name:saved.name,upstreamSubject:saved.upstreamSubject,action:'revoke'})
 }finally{delete provider.control.beforeTokenReply;release()}
 assert.equal((await completion).status,400);assert.equal(provider.accountReads.length,accounts)
 assert.deepEqual(await late.status(),{state:'failed',reason:'authorization-changed'})
 assert.equal((await f.app.list(f.owner,{})).credentials[0]!.state,'revoked')
 const count=provider.business.length;await assert.rejects(work.execute(),{code:'teloa/dependency-unavailable'});assert.equal(provider.business.length,count)
})

test('应用签名适配器按员工绑定签署真实 HTTPS 请求，Skill 只取得脱敏结果',async t=>{
 const {skillHttpSource}=await import('../../contract/tests/fixtures/application-skill-http.ts')
 const {httpScope,httpInput}=await import('../../contract/tests/fixtures/application-http-scope.ts')
 const {createSkillHttpApplicationPreparer}=await import('../../harness-dsh/src/application-skill-http.ts')
 const certificate=await applicationTestCertificate(t),seen=new Set<string>(),received:{path:string;body:string;signature:string;nonce:string}[]=[]
 let target='',key=''
 const upstream=createHttpsServer(certificate,async(req,res)=>{
  const chunks:Buffer[]=[]
  for await(const chunk of req)chunks.push(Buffer.from(chunk))
  const body=Buffer.concat(chunks),digest='sha-256=:'+createHash('sha256').update(body).digest('base64')+':'
  const input=String(req.headers['signature-input']??''),signature=String(req.headers.signature??'')
  const signedHeaders=['accept','accept-encoding','content-digest','content-type',...(req.headers['x-tenant']?['x-tenant']:[])]
  const covered='("@method" "@target-uri" '+signedHeaders.map(name=>'"'+name+'"').join(' ')+')'
  const fields=/^;created=(\d+);expires=(\d+);nonce="([a-f0-9-]{36})";keyid="team-account";alg="hmac-sha256"$/.exec(input.slice(5+covered.length))
  const now=Math.floor(Date.now()/1000),nonce=fields?.[3]??''
  const base=[`"@method": ${req.method}`,`"@target-uri": ${target}${req.url}`,...signedHeaders.map(name=>`"${name}": ${req.headers[name]}`),`"@signature-params": ${input.slice(5)}`].join('\n')
  const expected='sig1=:'+createHmac('sha256',Buffer.from(key,'base64')).update(base).digest('base64')+':'
  const valid=input.startsWith('sig1='+covered)&&fields&&Number(fields[1])<=now&&Number(fields[2])>=now&&Number(fields[2])-Number(fields[1])===60&&!seen.has(nonce)&&req.headers['content-digest']===digest&&signature===expected&&!req.headers.authorization
  received.push({path:req.url!,body:body.toString('utf8'),signature:signature.slice(6,-1),nonce});seen.add(nonce)
  res.writeHead(valid?200:401,{'content-type':'application/json'})
  res.end(JSON.stringify({result:valid?'verified':'invalid',key,signature,signatureInput:input}))
 })
 await new Promise<void>(resolve=>upstream.listen(0,'127.0.0.1',resolve));t.after(()=>{upstream.closeAllConnections();return new Promise<void>(resolve=>upstream.close(()=>resolve()))})
 target='https://127.0.0.1:'+(upstream.address() as {port:number}).port
 const f=await fixture({signed:true,baseUrl:target,tls:readApplicationTls({caBundle:certificate.cert})});key=f.key
 const replace={expectedVersion:0,connectionId:f.connection.id,name:'签名验证',upstreamSubject:'bad-account',action:'replace',accountConfirmed:true}
 await assert.rejects(f.app.saveCredential(f.owner,{...replace,requestId:randomUUID(),material:{key:'not-a-signing-key'}}),{code:'teloa/invalid-input'})
 await assert.rejects(f.app.saveCredential(f.owner,{...replace,requestId:randomUUID(),upstreamSubject:'密钥标识',material:{key}}),{code:'teloa/invalid-input'})
 const a=await f.employee('签名调用员工'),b=await f.employee('签名 Skill 员工')
 await assert.rejects(f.enable(a,[f.grant()]),{code:'teloa/dependency-unavailable'})
 assert.equal(received.length,0)
 const binding=await f.bind(a);await f.bind(b)
 const direct=await f.prepare(await f.enable(a,[f.grant(),{...f.grant('@http'),httpScope:JSON.stringify(httpScope())}]))
 const skill=await f.prepare(await f.enable(b,[f.grant('search','{"query":["安全"]}')]))
 const source=skillHttpSource(),caller={id:skill.run.id,roleId:skill.run.roleId,sessionId:skill.run.sessionId!}
 const ports={owner:f.owner,service:async()=>f.app,source:async()=>assert.fail('员工应使用任务固定的 Skill'),skillCaller:async()=>({sessionId:caller.sessionId,runId:caller.id,roleId:caller.roleId!,source}),caller:async()=>caller,visible:async()=>true,approvalPolicy:()=> 'ask'}
 const invoke=(query:string)=>executeApplicationCall({...ports,prepare:createSkillHttpApplicationPreparer(ports)},{name:'teloa_skill_http',callId:randomUUID(),arguments:{skill:source.skill,application:'example.apps/logs',operation:'search',parameters:JSON.stringify({query})},signal:AbortSignal.timeout(5000)} as ToolExecution,transport)
 const requestId=randomUUID(),result=await direct.execute('search',{query:'直接调用'},requestId)
 assert.equal(await direct.execute('search',{query:'直接调用'},requestId),result)
 const restrictedResult=await direct.execute('@http',httpInput())
 await assert.rejects(invoke('越权'),{code:'teloa/invalid-input'})
 const skillResult=await invoke('安全')
 assert.deepEqual(received.map(row=>JSON.parse(row.body)),[{query:'直接调用'},httpInput().body,{query:'安全'}]);assert.equal(seen.size,3)
 assert.equal(received[1]!.path,'/search/jobs?format=json')
 const audits=(await pool.query('select * from teloa_application_call_audit where owner_id=$1',[f.owner])).rows
 const saved=JSON.stringify({audits,view:await f.app.list(f.owner,{})})
 for(const output of [result,restrictedResult,skillResult])assert.equal(JSON.parse(output).status,200)
 for(const value of [key,...received.flatMap(row=>[row.signature,row.nonce])])for(const output of [result,restrictedResult,skillResult,saved])assert.equal(output.includes(value),false)
 await f.app.saveBinding(f.owner,{requestId:randomUUID(),expectedVersion:binding.version,subject:binding.subject,connectionId:binding.connectionId,credentialId:binding.credentialId,state:'revoked'})
 await assert.rejects(direct.execute(),{code:'teloa/forbidden'});assert.equal(received.length,3)
 assert.equal(JSON.parse(await invoke('安全')).status,200);assert.equal(seen.size,4)
})

test('OAuth 客户端凭据贯通真实员工工作，缓存、轮换、撤销和固定账号均由平台执行',async t=>{
 const certificate=await applicationTestCertificate(t),oauth=await applicationOAuthServer(certificate);t.after(()=>oauth.close())
 const config:ApplicationOAuth={grant:'client_credentials',tokenEndpoint:oauth.url,network:'private',clientAuthentication:'client_secret_basic',tls:readApplicationTls({caBundle:certificate.cert})},f=await fixture({oauth:config}),worker=await f.employee('OAuth 员工'),binding=await f.bind(worker)
 oauth.accounts.set('team-account',{secret:f.key,scopes:['logs.read']});assert.equal(oauth.requests.length,0)
 const role=await f.enable(worker,[f.grant(),f.grant('uncertain')]),work=await f.prepare(role),out=await Promise.all([work.execute(),work.execute()]);assert.equal(oauth.requests.length,1)
 assert.ok(out.every(value=>!value.includes(oauth.issued[0]!.token)&&!value.includes(f.key)))
 const history=await new TeamConfigurationRevisionService(pool).current({ownerId:f.owner,scopeIds:['general']},{scope:'general'});assert.deepEqual(configuration(history!.revision!).connections[0]!.oauth,config)
 const snapshots=(await pool.query('select value from teloa_application_run_bindings where owner_id=$1',[f.owner])).rows;assert.ok(JSON.stringify(snapshots).includes(oauth.url));assert.equal(JSON.stringify(snapshots).includes(f.key),false)
 const changed=await f.app.saveConnection(f.owner,connectionChange(f,{name:'OAuth 改名'}));await work.execute();assert.equal(oauth.requests.length,1)
 await assert.rejects(f.app.saveConnection(f.owner,connectionChange(f,{expectedVersion:changed.version,oauth:{...config,tokenEndpoint:oauth.url+'/other'}})),{code:'teloa/conflict'})
 await assert.rejects(f.app.saveCredential(f.owner,{requestId:randomUUID(),id:f.credential.id,expectedVersion:f.credential.version,connectionId:f.connection.id,name:f.credential.name,upstreamSubject:'different-client',action:'replace',accountConfirmed:true,material:{clientSecret:f.key}}),{code:'teloa/conflict'})
 const rotate=(version:number,secret:string)=>f.app.saveCredential(f.owner,{requestId:randomUUID(),id:f.credential.id,expectedVersion:version,connectionId:f.connection.id,name:f.credential.name,upstreamSubject:'team-account',action:'replace',accountConfirmed:true,material:{clientSecret:secret}})
 const rotatedSecret='oauth-rotated-'+randomUUID(),rotated=await rotate(f.credential.version,rotatedSecret);oauth.accounts.get('team-account')!.secret=rotatedSecret;await work.execute();assert.equal(oauth.requests.length,2)
 const callId=randomUUID(),beforeUnknown=requests.length;await assert.rejects(work.execute('uncertain',{},callId));transport.oauth!.invalidate(oauth.issued.at(-1)!.token);const tokenRequests=oauth.requests.length;assert.equal(JSON.parse(await work.execute('uncertain',{},callId)).outcome,'unknown');assert.equal(oauth.requests.length,tokenRequests,'原调用回执不能重新交换令牌');assert.equal(requests.length,beforeUnknown+1,'未知业务结果不能因 OAuth 自动重试')
 const revoked=await f.app.saveCredential(f.owner,{requestId:randomUUID(),id:f.credential.id,expectedVersion:rotated.version,connectionId:f.connection.id,name:f.credential.name,upstreamSubject:'team-account',action:'revoke'});await assert.rejects(work.execute(),{code:'teloa/dependency-unavailable'})
 const restored=await rotate(revoked.version,rotatedSecret);await assert.rejects(work.execute(),{code:'teloa/version-conflict'});const next=await f.prepare(role);await next.execute();assert.equal(oauth.requests.length,3)
 const beforeRevoke=requests.length;await rotate(restored.version,rotatedSecret);oauth.control.beforeReply=async()=>{delete oauth.control.beforeReply;await f.app.saveBinding(f.owner,{requestId:randomUUID(),expectedVersion:binding.version,subject:binding.subject,connectionId:f.connection.id,credentialId:f.credential.id,state:'revoked'})}
 await assert.rejects(next.execute());assert.equal(requests.length,beforeRevoke,'令牌等待期间撤权不向业务服务发请求')
 const audits=(await pool.query('select * from teloa_application_call_audit where owner_id=$1',[f.owner])).rows,stored=JSON.stringify({view:await f.app.list(f.owner,{}),audits,snapshots})
 for(const secret of [f.key,rotatedSecret,...oauth.issued.map(row=>row.token)])assert.equal(stored.includes(secret),false)
 assert.ok(oauth.requests.every(row=>row.clientId==='team-account'))
})
test('内网 HTTPS 证书经保存、历史和真实员工运行保留；改名不更换信任，替换须新建连接',async t=>{
 const certificate=await applicationTestCertificate(t),received:string[]=[],secure=createHttpsServer(certificate,(req,res)=>{received.push(req.headers.authorization??'');req.resume();res.setHeader('content-type','application/json');res.end(JSON.stringify({ok:true,authorization:req.headers.authorization}))})
 await new Promise<void>(resolve=>secure.listen(0,'127.0.0.1',resolve));t.after(async()=>{secure.closeAllConnections();await new Promise<void>(resolve=>secure.close(()=>resolve()))})
 const tls=readApplicationTls({caBundle:certificate.cert}),f=await fixture({baseUrl:'https://127.0.0.1:'+(secure.address() as {port:number}).port,tls}),worker=await f.employee('证书员工')
 await f.bind(worker);const work=await f.prepare(await f.enable(worker,[f.grant()])),out=await work.execute()
 assert.equal(out.includes(f.key),false);assert.deepEqual(received,['Bearer '+f.key]);assert.deepEqual((await f.app.list(f.owner,{})).connections[0]!.tls,tls)
 const history=await new TeamConfigurationRevisionService(pool).current({ownerId:f.owner,scopeIds:['general']},{scope:'general'})
 assert.ok(history?.revision&&'applications'in history.revision.snapshot);assert.deepEqual(history.revision.snapshot.applications.connections[0]!.tls,tls)
 const pinned=(await pool.query('select value from teloa_application_run_bindings where owner_id=$1 and run_id=$2',[f.owner,work.run.id])).rows[0].value
 assert.ok(JSON.stringify(pinned).includes(JSON.stringify(tls.caBundle)))
 const changed=await f.app.saveConnection(f.owner,connectionChange(f,{name:'HTTPS 新名称'}));await work.execute();assert.equal(changed.authorizationVersion,f.connection.authorizationVersion)
 await assert.rejects(f.app.saveConnection(f.owner,connectionChange(f,{expectedVersion:changed.version,tls:undefined})),{code:'teloa/conflict'})
 const other=await applicationTestCertificate(t)
 await assert.rejects(f.app.saveConnection(f.owner,connectionChange(f,{expectedVersion:changed.version,tls:{caBundle:other.cert}})),{code:'teloa/conflict'})
 await assert.rejects(f.app.saveConnection(f.owner,connectionChange(f,{expectedVersion:changed.version,tls:{caBundle:'-----BEGIN CERTIFICATE-----\nYWJjZA==\n-----END CERTIFICATE-----'}})),{code:'teloa/invalid-input'})
 assert.deepEqual((await pool.query('select value from teloa_application_run_bindings where owner_id=$1 and run_id=$2',[f.owner,work.run.id])).rows[0].value,pinned)
 await f.app.saveConnection(f.owner,connectionChange(f,{expectedVersion:changed.version,state:'disabled'}));await assert.rejects(work.execute(),{code:'teloa/version-conflict'});assert.equal(received.length,2)
})
test('代理随连接保存到团队历史与运行快照；真实员工经 HTTPS 代理调用，改名保留隧道且停用立即生效',async t=>{
 const targetCert=await applicationTestCertificate(t,'DNS:proxy-only.invalid'),proxyCert=await applicationTestCertificate(t),proxy=await applicationProxyServer(proxyCert),received:string[]=[]
 const server=createHttpsServer(targetCert,(req,res)=>{received.push(req.headers.authorization??'');req.resume();res.setHeader('content-type','application/json');res.end(JSON.stringify({ok:true,authorization:req.headers.authorization}))})
 await new Promise<void>(resolve=>server.listen(0,'127.0.0.1',resolve));proxy.targets.set('proxy-only.invalid:443',{host:'127.0.0.1',port:(server.address() as {port:number}).port})
 t.after(async()=>{await proxy.close();server.closeAllConnections();await new Promise<void>(resolve=>server.close(()=>resolve()))})
 const config=readApplicationProxy({url:proxy.url,network:'private',tls:{caBundle:proxyCert.cert}}),f=await fixture({baseUrl:'https://proxy-only.invalid',tls:readApplicationTls({caBundle:targetCert.cert}),proxy:config}),worker=await f.employee('代理员工')
 await f.bind(worker);const work=await f.prepare(await f.enable(worker,[f.grant()])),out=await work.execute()
 assert.equal(out.includes(f.key),false);assert.deepEqual(received,['Bearer '+f.key]);assert.deepEqual((await f.app.list(f.owner,{})).connections[0]!.proxy,config)
 assert.equal(proxy.requests[0]!.headers.authorization,undefined)
 const history=await new TeamConfigurationRevisionService(pool).current({ownerId:f.owner,scopeIds:['general']},{scope:'general'})
 assert.ok(history?.revision&&'applications'in history.revision.snapshot);assert.deepEqual(history.revision.snapshot.applications.connections[0]!.proxy,config)
 const pinned=(await pool.query('select value from teloa_application_run_bindings where owner_id=$1 and run_id=$2',[f.owner,work.run.id])).rows[0].value
 assert.deepEqual(pinned[0].connection.proxy,config)
 const changed=await f.app.saveConnection(f.owner,connectionChange(f,{name:'代理新名称'}));await work.execute();assert.equal(proxy.requests.length,1)
 for(const replacement of [undefined,{...config,url:'http://127.0.0.1:7890',tls:undefined},{...config,tls:undefined}])await assert.rejects(f.app.saveConnection(f.owner,connectionChange(f,{expectedVersion:changed.version,proxy:replacement})),{code:'teloa/conflict'})
 await assert.rejects(f.app.saveConnection(f.owner,connectionChange(f,{expectedVersion:changed.version,proxy:{...config,tls:{caBundle:'-----BEGIN CERTIFICATE-----\nYWJjZA==\n-----END CERTIFICATE-----'}}})),{code:'teloa/invalid-input'})
 assert.deepEqual((await pool.query('select value from teloa_application_run_bindings where owner_id=$1 and run_id=$2',[f.owner,work.run.id])).rows[0].value,pinned)
 await f.app.saveConnection(f.owner,connectionChange(f,{expectedVersion:changed.version,state:'disabled'}));await assert.rejects(work.execute(),{code:'teloa/version-conflict'});assert.equal(received.length,2)
})
test('代理密码独立保存、确认和同账号轮换；撤销后旧运行不能复活，代理身份不混入业务认证',async t=>{
 let echo='proxy-password-one'
 const proxy=await applicationProxyServer(),received:{auth:string;proxy:unknown}[]=[],server=createServer((req,res)=>{received.push({auth:req.headers.authorization??'',proxy:req.headers['proxy-authorization']});req.resume();res.setHeader('content-type','application/json');res.end(JSON.stringify({auth:req.headers.authorization,echo}))})
 await new Promise<void>(resolve=>server.listen(0,'127.0.0.1',resolve));t.after(async()=>{await proxy.close();server.closeAllConnections();await new Promise<void>(resolve=>server.close(()=>resolve()))});proxy.targets.set('proxy-only.invalid:8089',{host:'127.0.0.1',port:(server.address() as {port:number}).port})
 const f=await fixture({baseUrl:'http://proxy-only.invalid:8089',proxy:{url:proxy.url,network:'private',authentication:{kind:'basic',username:'proxy-user'}}}),worker=await f.employee('代理认证员工')
 await f.bind(worker)
 await assert.rejects(f.enable(worker,[f.grant()]),{code:'teloa/dependency-unavailable'})
 const save=(expectedVersion:number,password:string,accountConfirmed=true)=>({requestId:randomUUID(),connectionId:f.connection.id,expectedVersion,action:'replace',accountConfirmed,material:{username:'proxy-user',password}})
 const first=save(0,'proxy-password-one',false);let currentChecks=0
 await assert.rejects(f.app.saveProxyCredential(f.owner,first,()=>{if(++currentChecks===2)throw Error('验收：提交前页面已失效')}),{code:'teloa/storage-unavailable'})
 assert.equal((await f.app.list(f.owner,{})).proxyCredentials,undefined,'材料写入后事务失败不留下已配置状态')
 const pending=await f.app.saveProxyCredential(f.owner,first)
 assert.equal(pending.state,'pending');assert.deepEqual(await f.app.saveProxyCredential(f.owner,first),pending)
 await assert.rejects(f.app.saveProxyCredential(f.owner,{...first,material:{username:'proxy-user',password:'different'}}),{code:'teloa/conflict'})
 await assert.rejects(f.enable(worker,[f.grant()]),{code:'teloa/dependency-unavailable'})
 const confirmed=await f.app.saveProxyCredential(f.owner,{requestId:randomUUID(),connectionId:f.connection.id,expectedVersion:pending.version,action:'confirm'})
 const basic=(password:string)=>'Basic '+Buffer.from('proxy-user:'+password).toString('base64');proxy.requireAuthorization(basic(first.material.password))
 const role=await f.enable(worker,[f.grant()]),work=await f.prepare(role),out=await work.execute()
 assert.equal(out.includes(first.material.password),false);assert.equal(proxy.requests[0]!.headers['proxy-authorization'],basic(first.material.password));assert.equal(proxy.requests[0]!.headers.authorization,undefined)
 const next=await f.app.saveProxyCredential(f.owner,save(confirmed.version,'proxy-password-two'));proxy.requireAuthorization(basic('proxy-password-two'));echo='proxy-password-two';await work.execute()
 assert.equal(proxy.requests.length,2);assert.equal(proxy.requests[1]!.headers['proxy-authorization'],basic('proxy-password-two'))
 const view=await f.app.list(f.owner,{});assert.equal(view.connections[0]!.authorizationVersion,f.connection.authorizationVersion);assert.equal(view.credentials[0]!.materialRevision,1)
 const snapshots=(await pool.query('select value from teloa_application_run_bindings where owner_id=$1 and run_id=$2',[f.owner,work.run.id])).rows[0].value
 const stored=(await pool.query('select value from teloa_application_proxy_credentials where owner_id=$1',[f.owner])).rows,changes=(await pool.query('select * from teloa_application_changes where owner_id=$1',[f.owner])).rows,audit=(await pool.query('select * from teloa_application_call_audit where owner_id=$1 order by created_at',[f.owner])).rows
 assert.deepEqual(audit.map(row=>row.proxy_material_revision),[1,2])
 for(const data of [view,snapshots,stored,changes,audit])for(const secret of ['proxy-password-one','proxy-password-two',basic('proxy-password-one')])assert.equal(JSON.stringify(data).includes(secret),false)
 const revoked=await f.app.saveProxyCredential(f.owner,{requestId:randomUUID(),connectionId:f.connection.id,expectedVersion:next.version,action:'revoke'})
 await assert.rejects(work.execute(),{code:'teloa/version-conflict'});await f.app.saveProxyCredential(f.owner,save(revoked.version,'proxy-password-three'));proxy.requireAuthorization(basic('proxy-password-three'));echo='proxy-password-three'
 await assert.rejects(work.execute(),{code:'teloa/version-conflict'});await(await f.prepare(role)).execute();assert.equal(proxy.requests.at(-1)!.headers['proxy-authorization'],basic('proxy-password-three'))
 await assert.rejects(f.app.saveProxyCredential(f.owner,{...save(revoked.version+1,'bad'),material:{username:'different-user',password:'bad'}}),{code:'teloa/invalid-input'})
 assert.equal(received.length,3);assert.ok(received.every(row=>row.auth==='Bearer '+f.key&&row.proxy===undefined))
})
test('旧连接版本作为授权起点：改名保留固定 HTTP 身份，启停断点不能被改名回放复活',async()=>{
 const f=await fixture()
 await pool.query("update teloa_application_connections set version=5,value=(value-'authorizationVersion')||'{\"version\":5}'::jsonb where owner_id=$1 and id=$2",[f.owner,f.connection.id])
 const worker=await f.employee('旧连接员工');await f.bind(worker);const work=await f.prepare(await f.enable(worker,[f.grant()]));await work.execute()
 const before=(await pool.query('select value from teloa_application_run_bindings where owner_id=$1 and run_id=$2',[f.owner,work.run.id])).rows[0].value
 const command=connectionChange(f,{expectedVersion:5,name:'新显示名称'}),renamed=await f.app.saveConnection(f.owner,command)
 assert.equal(renamed.version,6);assert.equal(renamed.authorizationVersion,5);await work.execute()
 await assert.rejects(f.app.saveConnection(f.owner,{...connectionChange(f,{expectedVersion:6,state:'disabled'}),authorizationVersion:5}),{code:'teloa/invalid-input'})
 const disabled=await f.app.saveConnection(f.owner,connectionChange(f,{expectedVersion:6,name:renamed.name,state:'disabled'})),enabled=await f.app.saveConnection(f.owner,connectionChange(f,{expectedVersion:disabled.version,name:renamed.name,state:'active'}))
 assert.equal(enabled.authorizationVersion,7);await assert.rejects(work.execute(),{code:'teloa/version-conflict'})
 assert.deepEqual(await f.app.saveConnection(f.owner,command),renamed);assert.equal((await f.app.list(f.owner,{})).connections[0]!.authorizationVersion,7)
 assert.deepEqual((await pool.query('select value from teloa_application_run_bindings where owner_id=$1 and run_id=$2',[f.owner,work.run.id])).rows[0].value,before)
})
test('旧v3历史不被应用初始化或读取重写，首次真实变化追加v4观察基线及当前配置',async()=>{
 const f=await fixture(),history=new TeamConfigurationRevisionService(pool),actor={ownerId:f.owner,scopeIds:['SOC']},current=()=>history.current(actor,{scope:'SOC'})
 const snapshot={format:'teloa.team-configuration/v3' as const,packages:[],skills:[],businessConfiguration:null,employees:[],knowledge:{resources:[],packages:[],employees:[]}},body={ownerId:f.owner,scope:'SOC',version:1,parentHash:null,snapshot,snapshotHash:teamConfigurationHash(snapshot),change:{kind:'observed' as const,requestId:null},createdAt:identity.now()},original={...body,hash:teamConfigurationHash(body)}
 await pool.query('insert into teloa_team_configuration_revisions values($1,$2,1,null,$3,$4,$5,$6,$7)',[f.owner,'SOC',JSON.stringify(snapshot),body.snapshotHash,JSON.stringify(body.change),original.hash,body.createdAt])
 await pool.query('insert into teloa_team_configuration_heads values($1,$2,1,$3)',[f.owner,'SOC',original.hash])
 await initializeApplicationAccess(pool);assert.deepEqual(await current(),{revision:original,matchesCurrent:false});assert.deepEqual(await current(),{revision:original,matchesCurrent:false})
 const role=await f.employee('新员工',['SOC']),baseline=await history.get(actor,{scope:'SOC',version:2}),changed=await current()
 assert.equal(baseline.change.kind,'observed');assert.deepEqual(configuration(baseline),{connections:[],employees:[]});assert.equal(changed.revision!.version,3)
 assert.deepEqual(await history.get(actor,{scope:'SOC',version:1}),original)
 await f.bind(role);assert.equal((await current()).revision!.version,4)
 const api=createTeamConfigurationApi(createTeamConfigurationHandler(f.owner,async()=>actor.scopeIds,async()=>history),f.owner),page=await api.history('SOC')
 assert.equal(page.items[0]?.applicationConnections,1);assert.equal(page.items.at(-1)?.applicationConnections,undefined);assert.equal(page.items.at(-1)?.coverage.at(-1),'knowledge-adoptions')
 assert.deepEqual(await api.get('SOC',1),original)
})
test('团队修订记录共享应用的实际使用方，改名同步两域，凭据、撤权与停用不进入可恢复配置',async()=>{
 const f=await fixture(),history=new TeamConfigurationRevisionService(pool),actor={ownerId:f.owner,scopeIds:['SOC','AppSec']},current=(scope:string)=>history.current(actor,{scope})
 assert.equal((await current('SOC')).revision,null,'仅配置个人空间连接不产生团队采用')
 const a=await f.employee('SOC员工',['SOC']),b=await f.employee('应用员工',['AppSec']),first=await current('SOC')
 assert.deepEqual(configuration(first.revision!),{connections:[],employees:[]})
 const bindingA=await f.bind(a);await f.bind(b)
 const before=await Promise.all(actor.scopeIds.map(current));assert.equal(before[0]!.revision!.version,first.revision!.version+1)
 assert.deepEqual(configuration(before[0]!.revision!).employees,[{roleId:a.id,connections:[f.connection.id],defaults:[]}])
 const command=connectionChange(f,{name:'共享调查日志'}),renamed=await f.app.saveConnection(f.owner,command)
 const after=await Promise.all(actor.scopeIds.map(current))
 for(let index=0;index<2;index++){assert.equal(after[index]!.revision!.version,before[index]!.revision!.version+1);assert.equal(after[index]!.matchesCurrent,true);assert.equal(configuration(after[index]!.revision!).connections[0]?.name,'共享调查日志')}
 assert.equal(after[0]!.revision!.change.requestId,after[1]!.revision!.change.requestId)
 await f.app.saveConnection(f.owner,command);assert.deepEqual(await Promise.all(actor.scopeIds.map(current)),after)
 await f.app.saveBinding(f.owner,{requestId:randomUUID(),expectedVersion:bindingA.version,subject:{kind:'employee',id:a.id},connectionId:f.connection.id,credentialId:f.credential.id,state:'revoked'})
 await f.app.saveCredential(f.owner,{requestId:randomUUID(),id:f.credential.id,connectionId:f.connection.id,expectedVersion:f.credential.version,name:f.credential.name,upstreamSubject:f.credential.upstreamSubject,action:'replace',accountConfirmed:true,material:{token:'rotated-test-token'}})
 await f.app.saveConnection(f.owner,connectionChange(f,{expectedVersion:renamed.version,name:renamed.name,state:'disabled'}))
 assert.deepEqual(await Promise.all(actor.scopeIds.map(current)),after)
 const serialized=JSON.stringify(after)
 for(const secret of [f.key,f.credential.id,f.credential.upstreamSubject,'rotated-test-token','credentialId','materialRevision','authorizationVersion'])assert.ok(!serialized.includes(secret),secret)
 const api=createTeamConfigurationApi(createTeamConfigurationHandler(f.owner,async()=>actor.scopeIds,async()=>history),f.owner)
 assert.deepEqual(await api.get('SOC',after[0]!.revision!.version),after[0]!.revision);assert.equal((await api.history('SOC')).items[0]?.applicationConnections,1)
 await assert.rejects(history.get({...actor,scopeIds:['AppSec']},{scope:'SOC',version:1}),{code:'teloa/forbidden'})
})
test('员工默认连接选择产生配置修订，同一选择与旧请求不重复记账，当前授权仍独立检查',async()=>{
 const f=await fixture(),role=await f.employee('默认连接员工',['SOC']),history=new TeamConfigurationRevisionService(pool),actor={ownerId:f.owner,scopeIds:['SOC']},current=()=>history.current(actor,{scope:'SOC'})
 await f.bind(role)
 const other=await f.app.saveConnection(f.owner,{requestId:randomUUID(),expectedVersion:0,libraryEntryId:f.entry.id,name:'另一个环境',environment:'测试',baseUrl:origin,network:'private',state:'active'}),credential=await f.app.saveCredential(f.owner,{requestId:randomUUID(),expectedVersion:0,connectionId:other.id,name:'测试账号',upstreamSubject:'test-account',action:'replace',accountConfirmed:true,material:{token:'test-identity'}})
 await f.app.saveBinding(f.owner,{requestId:randomUUID(),expectedVersion:0,subject:{kind:'employee',id:role.id},connectionId:other.id,credentialId:credential.id,state:'active'})
 const before=await current(),subject={kind:'employee' as const,id:role.id}
 await assert.rejects(f.app.saveDefault(f.owner,{requestId:randomUUID(),expectedVersion:0,subject,connectionId:f.connection.id}),{code:'teloa/forbidden'})
 assert.deepEqual(await current(),before)
 const grants=await f.grants.change(f.owner,{roleId:role.id,expectedRoleVersion:role.version,action:'save',rules:[applicationGrantRule([f.grant(),f.grant('search','{}',other.id)])]})
 assert.deepEqual(await current(),before,'工具授权版本不进入组合')
 const request={requestId:randomUUID(),expectedVersion:0,subject,connectionId:f.connection.id},first=await f.app.saveDefault(f.owner,request),saved=await current()
 assert.equal(saved.revision!.version,before.revision!.version+1);assert.equal(configuration(saved.revision!).employees[0]?.defaults[0]?.connectionId,f.connection.id)
 await f.app.saveDefault(f.owner,request);const same=await f.app.saveDefault(f.owner,{...request,requestId:randomUUID(),expectedVersion:first.version});assert.deepEqual(await current(),saved)
 await f.app.saveDefault(f.owner,{requestId:randomUUID(),expectedVersion:same.version,subject,connectionId:other.id})
 const switched=await current();assert.equal(switched.revision!.version,saved.revision!.version+1);assert.equal(configuration(switched.revision!).employees[0]?.defaults[0]?.connectionId,other.id)
 await f.grants.change(f.owner,{roleId:role.id,expectedRoleVersion:grants.roleVersion,action:'revoke',rules:[]});assert.deepEqual(await current(),switched)
 assert.deepEqual(await history.get(actor,{scope:'SOC',version:saved.revision!.version}),saved.revision)
})
test('共享连接任一团队记账失败时，连接、请求回执与所有团队历史同时回滚',async()=>{
 const f=await fixture(),a=await f.employee('甲',['SOC']),b=await f.employee('乙',['AppSec']);await f.bind(a);await f.bind(b)
 const history=new TeamConfigurationRevisionService(pool),actor={ownerId:f.owner,scopeIds:['AppSec','SOC']},current=()=>Promise.all(actor.scopeIds.map(scope=>history.current(actor,{scope}))),before=await current(),command=connectionChange(f,{name:'失败的改名'})
 await pool.query(`create sequence application_journal_failure_reached;
  create function reject_application_team_change() returns trigger language plpgsql as $$ begin if new.owner_id='${f.owner}' and new.scope='SOC' and new.change->>'kind'='application-configuration' then perform nextval('application_journal_failure_reached'); raise exception 'injected application journal failure'; end if; return new; end $$;
  create trigger reject_application_team_change before insert on teloa_team_configuration_revisions for each row execute function reject_application_team_change()`)
 try{await assert.rejects(f.app.saveConnection(f.owner,command),{code:'teloa/storage-unavailable'});assert.equal((await pool.query('select is_called from application_journal_failure_reached')).rows[0].is_called,true)}finally{await pool.query('drop trigger reject_application_team_change on teloa_team_configuration_revisions; drop function reject_application_team_change(); drop sequence application_journal_failure_reached')}
 assert.deepEqual((await f.app.list(f.owner,{})).connections,[f.connection]);assert.deepEqual(await current(),before)
 assert.equal((await pool.query('select count(*)::int n from teloa_application_changes where owner_id=$1 and request_id=$2',[f.owner,command.requestId])).rows[0].n,0)
 await f.app.saveConnection(f.owner,command);assert.ok((await current()).every((row,index)=>row.matchesCurrent&&row.revision!.version===before[index]!.revision!.version+1))
 await assert.rejects(pool.query('delete from teloa_team_configuration_connection_refs where owner_id=$1',[f.owner]),/immutable/)
})
test('共享连接更新先等待团队锁，等待时尚未占用应用写锁，解除后沿同一请求提交',async()=>{
 const f=await fixture(),role=await f.employee('等待员工',['SOC']);await f.bind(role)
 const blocker=await pool.connect(),observer=await pool.connect();let pending:ReturnType<ApplicationAccessService['saveConnection']>|undefined
 try{
  await blocker.query('begin');await lockBusinessConfiguration(blocker,f.owner,'SOC');const pid=(await blocker.query('select pg_backend_pid() pid')).rows[0].pid
  pending=f.app.saveConnection(f.owner,connectionChange(f,{name:'等待之后'}));void pending.catch(()=>{})
  const deadline=Date.now()+10000;let waiting=false
  while(Date.now()<deadline){waiting=(await observer.query('select exists(select 1 from pg_stat_activity where $1=any(pg_blocking_pids(pid))) waiting',[pid])).rows[0].waiting;if(waiting)break;await new Promise(resolve=>setTimeout(resolve,10))}
  assert.ok(waiting,'连接更新实际等待团队锁');await observer.query('begin');assert.equal((await observer.query('select pg_try_advisory_xact_lock(hashtextextended($1,0)) acquired',['applications:'+f.owner])).rows[0].acquired,true)
  await observer.query('commit');await blocker.query('commit');assert.equal((await pending).name,'等待之后')
 }finally{await observer.query('rollback');observer.release();await blocker.query('rollback');blocker.release();await pending?.catch(()=>{})}
})

test('等待共享连接更新期间新增其他团队使用方，旧范围拒绝提交且原请求可重新读取后重试',async()=>{
 const f=await fixture(),a=await f.employee('已有使用方',['SOC']),b=await f.employee('新增使用方',['AppSec']);await f.bind(a)
 const history=new TeamConfigurationRevisionService(pool),actor={ownerId:f.owner,scopeIds:['SOC','AppSec']},current=()=>Promise.all(actor.scopeIds.map(scope=>history.current(actor,{scope}))),before=await current(),command=connectionChange(f,{name:'跨团队新名称'}),blocker=await pool.connect()
 // 独立服务实例模拟另一进程；数据库锁是跨进程串行的依据，不能只靠进程内队列。
 const otherPool=new Proxy(pool,{get(target,key){const value=Reflect.get(target,key);return typeof value==='function'?value.bind(target):value}}),other=new ApplicationAccessService(otherPool,f.app.market,f.app.materials,identity)
 let pending:ReturnType<ApplicationAccessService['saveConnection']>|undefined
 try{
  await blocker.query('begin');await lockBusinessConfiguration(blocker,f.owner,'SOC');const pid=(await blocker.query('select pg_backend_pid() pid')).rows[0].pid
  pending=f.app.saveConnection(f.owner,command);void pending.catch(()=>{})
  const deadline=Date.now()+10000;let waiting=false
  while(Date.now()<deadline){waiting=(await pool.query('select exists(select 1 from pg_stat_activity where $1=any(pg_blocking_pids(pid))) waiting',[pid])).rows[0].waiting;if(waiting)break;await new Promise(resolve=>setTimeout(resolve,10))}
  assert.ok(waiting)
  await other.saveBinding(f.owner,{requestId:randomUUID(),expectedVersion:0,subject:{kind:'employee',id:b.id},connectionId:f.connection.id,credentialId:f.credential.id,state:'active'})
  await blocker.query('commit');await assert.rejects(pending,{code:'teloa/version-conflict'})
 }finally{await blocker.query('rollback');blocker.release();await pending?.catch(()=>{})}
 const after=await current();assert.deepEqual(after[0],before[0]);assert.equal(after[1]!.revision!.version,before[1]!.revision!.version+1)
 assert.deepEqual((await f.app.list(f.owner,{})).connections,[f.connection]);assert.equal((await pool.query('select count(*)::int n from teloa_application_changes where owner_id=$1 and request_id=$2',[f.owner,command.requestId])).rows[0].n,0)
 await f.app.saveConnection(f.owner,command);assert.ok((await current()).every((row,index)=>row.matchesCurrent&&row.revision!.version===after[index]!.revision!.version+1))
})

test('纯撤销绑定与停用连接不等待团队配置锁，安全状态提交后历史保持不变',async()=>{
 const f=await fixture(),role=await f.employee('停用员工',['SOC']),binding=await f.bind(role),history=new TeamConfigurationRevisionService(pool),actor={ownerId:f.owner,scopeIds:['SOC']},before=await history.current(actor,{scope:'SOC'}),blocker=await pool.connect()
 let pending:Promise<void>|undefined,timer:ReturnType<typeof setTimeout>|undefined
 try{
  await blocker.query('begin');await lockBusinessConfiguration(blocker,f.owner,'SOC')
  pending=(async()=>{
   const revoked=await f.app.saveBinding(f.owner,{requestId:randomUUID(),expectedVersion:binding.version,subject:{kind:'employee',id:role.id},connectionId:f.connection.id,credentialId:f.credential.id,state:'revoked'});assert.equal(revoked.state,'revoked')
   assert.equal((await f.app.saveConnection(f.owner,connectionChange(f,{state:'disabled'}))).state,'disabled')
  })();void pending.catch(()=>{})
  assert.equal(await Promise.race([pending.then(()=>true),new Promise<boolean>(resolve=>{timer=setTimeout(()=>resolve(false),5000)})]),true,'团队锁仍被其他事务持有时，撤销及停用已完成')
 }finally{clearTimeout(timer);await blocker.query('rollback');blocker.release();await pending?.catch(()=>{})}
 assert.deepEqual(await history.current(actor,{scope:'SOC'}),before)
})

test('真实任务准备固定应用身份；同一 Key 的两名员工按各自命名操作及参数许可执行',async()=>{
 const f=await fixture(),a=await f.employee('只读分析员'),b=await f.employee('处理员');await f.bind(a);await f.bind(b)
 const ra=await f.prepare(await f.enable(a,[f.grant('search','{"query":["allowed"]}')])),rb=await f.prepare(await f.enable(b,[f.grant('search'),f.grant('remove')]))
 const before=requests.length,output=await ra.execute();assert.equal(JSON.parse(output).status,200);assert.ok(!output.includes(f.key));assert.match(output,/已隐藏/)
 await assert.rejects(ra.execute('search',{query:'outside'}),{code:'teloa/forbidden'});await assert.rejects(ra.execute('remove',{record:'7'}),{code:'teloa/forbidden'})
 await rb.execute('remove',{record:'7'});assert.equal(requests.length,before+2);assert.ok(requests.slice(before).every(row=>row.authorization==='Bearer '+f.key));assert.equal(requests.at(-1)!.path,'/records/7')
 const view=await f.app.list(f.owner,{});assert.equal(view.bindings.length,2);assert.ok(!JSON.stringify(view).includes(f.key))
 const metadata=await pool.query('select result from teloa_application_changes where owner_id=$1',[f.owner]);assert.ok(!JSON.stringify(metadata.rows).includes(f.key));assert.ok(!JSON.stringify((await pool.query('select * from teloa_application_call_audit where owner_id=$1',[f.owner])).rows).includes(f.key))
 assert.match((await f.app.hint(f.owner,ra.run.id))!,/"parameters"/);assert.ok(!(await f.app.hint(f.owner,ra.run.id))!.includes('"id":"remove"'))
})

test('项目工作可查询已授权应用，外部写入无法保留来源权限时拒绝发送',async()=>{
 const f=await fixture(),employee=await f.employee('项目日志分析员');await f.bind(employee)
 const active=await f.enable(employee,[f.grant('search'),f.grant('remove')])
 const projects=new ProjectService(pool,identity),project=await projects.create(f.owner,{requestId:randomUUID(),
  fields:{scope:'general',title:'项目日志调查',goal:'核对受限资料',state:'planning',dueDate:null,links:[],references:[]}})
 await new ProjectEmployeeService(pool).change(f.owner,{requestId:randomUUID(),projectId:project.id,expectedRevision:0,changes:[{roleId:active.id,state:'active'}]})
 const scoped=await f.prepare(active,[project.id]),ordinary=await f.prepare(active),before=requests.length
 const ref={record:'7'}
 await assert.rejects(scoped.execute('remove',ref),{code:'teloa/forbidden',details:{reason:'output-source-restricted'}})
 assert.equal(requests.length,before)
 assert.equal(JSON.parse(await scoped.execute()).status,200)
 assert.equal(JSON.parse(await ordinary.execute('remove',ref)).status,200)
 assert.equal(requests.length,before+2)
 assert.equal(requests.at(-1)?.path,'/records/7')
})

test('同账号人工确认的密钥轮换继续旧运行；未确认轮换先停止，确认后使用新材料',async()=>{
 const f=await fixture(),a=await f.employee('轮换员工');await f.bind(a);const work=await f.prepare(await f.enable(a,[f.grant()])),next='rotated-'+randomUUID()
 const pending=await f.app.saveCredential(f.owner,{requestId:randomUUID(),id:f.credential.id,expectedVersion:f.credential.version,connectionId:f.connection.id,name:f.credential.name,upstreamSubject:f.credential.upstreamSubject,action:'replace',accountConfirmed:false,material:{token:next}})
 const before=requests.length;await assert.rejects(work.execute(),{code:'teloa/dependency-unavailable'});assert.equal(requests.length,before)
 await f.app.saveCredential(f.owner,{requestId:randomUUID(),id:pending.id,expectedVersion:pending.version,connectionId:f.connection.id,name:pending.name,upstreamSubject:pending.upstreamSubject,action:'confirm'})
 const output=await work.execute();assert.ok(!output.includes(next));assert.equal(requests.at(-1)!.authorization,'Bearer '+next)
 await assert.rejects(f.app.saveCredential(f.owner,{requestId:randomUUID(),id:pending.id,expectedVersion:pending.version+1,connectionId:f.connection.id,name:pending.name,upstreamSubject:'different-account',action:'replace',accountConfirmed:true,material:{token:'another-key'}}),{code:'teloa/conflict'})
})

test('Basic 密码可按原登录名轮换，换登录名必须新建身份并重新准备运行',async()=>{
 const f=await fixture({basic:true}),employee=await f.employee('Basic 轮换员工'),binding=await f.bind(employee)
 const active=await f.enable(employee,[f.grant()]),work=await f.prepare(active),password='rotated-'+randomUUID()
 const basic=(username:string,password:string)=>'Basic '+Buffer.from(username+':'+password).toString('base64')
 const replace={id:f.credential.id,expectedVersion:f.credential.version,connectionId:f.connection.id,name:f.credential.name,upstreamSubject:f.credential.upstreamSubject,action:'replace',accountConfirmed:true}
 await work.execute();assert.equal(requests.at(-1)?.authorization,basic('team-reader',f.key))
 const invalid={...replace,requestId:randomUUID(),material:{username:'another-user',password}}
 await assert.rejects(f.app.saveCredential(f.owner,invalid),{code:'teloa/conflict'})
 assert.deepEqual((await f.app.list(f.owner,{})).credentials,[f.credential])
 const rotated=await f.app.saveCredential(f.owner,{...replace,requestId:randomUUID(),material:{username:'team-reader',password}})
 assert.equal(rotated.authorizationVersion,f.credential.authorizationVersion)
 await work.execute();assert.equal(requests.at(-1)?.authorization,basic('team-reader',password))
 const changed=await f.app.saveCredential(f.owner,{requestId:randomUUID(),expectedVersion:0,connectionId:f.connection.id,name:'新登录账号',upstreamSubject:'new-team-account',action:'replace',accountConfirmed:true,material:{username:'another-user',password}})
 const paused=(await f.lifecycle.change(f.owner,{roleId:active.id,expectedVersion:active.version,action:'pause',reason:'明确更换账号'})).role
 await f.app.saveBinding(f.owner,{requestId:randomUUID(),expectedVersion:binding.version,subject:binding.subject,connectionId:binding.connectionId,credentialId:changed.id,state:'active'})
 const resumed=(await f.lifecycle.change(f.owner,{roleId:paused.id,expectedVersion:paused.version,action:'resume',reason:'新账号已准备'})).role
 const calls=requests.length
 await assert.rejects(f.app.authorize(f.owner,{id:work.run.id,roleId:active.id,sessionId:work.run.sessionId},{application:'example.apps/logs',operation:'search',parameters:{query:'allowed'}}),{code:'teloa/version-conflict'})
 await assert.rejects(work.execute(),{code:'teloa/forbidden'});assert.equal(requests.length,calls)
 await (await f.prepare(resumed)).execute();assert.equal(requests.at(-1)?.authorization,basic('another-user',password))
})

test('撤销单个员工绑定不影响共享 Key 的其他员工，重新绑定也不能复活旧运行',async()=>{
 const f=await fixture(),a=await f.employee('撤销对象'),b=await f.employee('保留对象'),ba=await f.bind(a);await f.bind(b)
 const active=await f.enable(a,[f.grant()]),ra=await f.prepare(active),rb=await f.prepare(await f.enable(b,[f.grant()]))
 await f.app.saveBinding(f.owner,{requestId:randomUUID(),expectedVersion:ba.version,subject:ba.subject,connectionId:ba.connectionId,credentialId:ba.credentialId,state:'revoked'})
 await assert.rejects(ra.execute(),{code:'teloa/forbidden'});await rb.execute()
 await assert.rejects(f.app.saveBinding(f.owner,{requestId:randomUUID(),expectedVersion:ba.version+1,subject:ba.subject,connectionId:ba.connectionId,credentialId:ba.credentialId,state:'active'}),{code:'teloa/conflict'})
 const paused=(await f.lifecycle.change(f.owner,{roleId:a.id,expectedVersion:active.version,action:'pause',reason:'重新配置'})).role
 await f.app.saveBinding(f.owner,{requestId:randomUUID(),expectedVersion:ba.version+1,subject:ba.subject,connectionId:ba.connectionId,credentialId:ba.credentialId,state:'active'})
 await f.lifecycle.change(f.owner,{roleId:a.id,expectedVersion:paused.version,action:'resume',reason:'恢复'});await assert.rejects(ra.execute(),{code:'teloa/forbidden'})
})

test('停用共享凭据立即阻止调用；恢复材料不恢复原授权代次',async()=>{
 const f=await fixture(),a=await f.employee('账号停用');await f.bind(a);const work=await f.prepare(await f.enable(a,[f.grant()]))
 const revoked=await f.app.saveCredential(f.owner,{requestId:randomUUID(),id:f.credential.id,expectedVersion:f.credential.version,connectionId:f.connection.id,name:f.credential.name,upstreamSubject:f.credential.upstreamSubject,action:'revoke'})
 await assert.rejects(work.execute(),{code:'teloa/dependency-unavailable'})
 await f.app.saveCredential(f.owner,{requestId:randomUUID(),id:revoked.id,expectedVersion:revoked.version,connectionId:revoked.connectionId,name:revoked.name,upstreamSubject:revoked.upstreamSubject,action:'replace',accountConfirmed:true,material:{token:'restored-material'}})
 await assert.rejects(work.execute(),{code:'teloa/version-conflict'})
})

test('写入返回前断线只发送一次，重复原工具调用不会重放；成功调用也按原回执返回',async()=>{
 const f=await fixture(),a=await f.employee('外部写入');await f.bind(a);const work=await f.prepare(await f.enable(a,[f.grant(),f.grant('uncertain')])),id=randomUUID(),before=requests.length
 await assert.rejects(work.execute('uncertain',{},id),{code:'teloa/dependency-unavailable'});const retry=JSON.parse(await work.execute('uncertain',{},id));assert.equal(retry.outcome,'unknown');assert.equal(requests.length,before+1)
 const successId=randomUUID(),one=await work.execute('search',{query:'allowed'},successId),two=await work.execute('search',{query:'allowed'},successId);assert.equal(one,two);assert.equal(requests.length,before+2)
 await assert.rejects(work.execute('search',{query:'changed'},successId),{code:'teloa/conflict'})
})

test('保存请求幂等但不能改密钥；跨本人读取及借用连接均被拒绝',async()=>{
 const f=await fixture(),request={requestId:randomUUID(),expectedVersion:0,connectionId:f.connection.id,name:'独立身份',upstreamSubject:'another-user',action:'replace',accountConfirmed:true,material:{token:'private-value'}}
 const saved=await f.app.saveCredential(f.owner,request);assert.deepEqual(await f.app.saveCredential(f.owner,request),saved)
 await assert.rejects(f.app.saveCredential(f.owner,{...request,material:{token:'different-value'}}),{code:'teloa/conflict'})
 const other=randomUUID();assert.deepEqual((await f.app.list(other,{})).connections,[])
 await assert.rejects(f.app.saveBinding(other,{requestId:randomUUID(),expectedVersion:0,subject:{kind:'owner'},connectionId:f.connection.id,credentialId:f.credential.id,state:'active'}),{code:'teloa/dependency-unavailable'})
 assert.equal((await f.app.list(f.owner,{})).bindings.length,0)
})

test('多连接没有默认值就不猜测；更改默认值不改已准备的目标，失效默认不回退',async()=>{
 const f=await fixture(),a=await f.employee('多环境');await f.bind(a)
 let second=await f.app.saveConnection(f.owner,{requestId:randomUUID(),expectedVersion:0,libraryEntryId:f.entry.id,name:'生产',environment:'生产',baseUrl:origin,network:'private',state:'active'})
 const credential=await f.app.saveCredential(f.owner,{requestId:randomUUID(),expectedVersion:0,connectionId:second.id,name:'生产账号',upstreamSubject:'prod-account',action:'replace',accountConfirmed:true,material:{token:'production-secret'}})
 await f.app.saveBinding(f.owner,{requestId:randomUUID(),expectedVersion:0,subject:{kind:'employee',id:a.id},connectionId:second.id,credentialId:credential.id,state:'active'})
 const active=await f.enable(a,[f.grant(),f.grant('search','{}',second.id)])
 const needsTarget=(error:unknown)=>error instanceof WorkError&&error.code==='teloa/conflict'&&
  error.details?.reason==='application-target-required'&&error.details.application==='example.apps/logs'
 await assert.rejects(f.prepare(active,[],false,undefined,async task=>{
  const runs=new TaskRunService(pool,identity,async()=>assert.fail('执行预检不应创建或读取新会话'),{allowedTools:[],roleGrants:{validate:()=>{},recheck:async()=>{}}})
  await assert.rejects(runs.preparationTarget(f.owner,{taskId:task.id,expectedTaskVersion:task.version}),needsTarget)
 }),needsTarget)
 second=await f.app.saveConnection(f.owner,connectionChange({...f,connection:second},{state:'disabled'}))
 const only=await f.prepare(active)
 assert.deepEqual(only.run.argumentRules,[applicationGrantRule([f.grant()])])
 await only.execute();assert.equal(requests.at(-1)!.authorization,'Bearer '+f.key)
 second=await f.app.saveConnection(f.owner,connectionChange({...f,connection:second},{state:'active'}))
 const initial=await f.app.saveDefault(f.owner,{requestId:randomUUID(),expectedVersion:0,subject:{kind:'employee',id:a.id},connectionId:f.connection.id}),old=await f.prepare(active)
 await f.app.saveDefault(f.owner,{requestId:randomUUID(),expectedVersion:initial.version,subject:{kind:'employee',id:a.id},connectionId:second.id});await old.execute();assert.equal(requests.at(-1)!.authorization,'Bearer '+f.key)
 const fresh=await f.prepare(active);await fresh.execute();assert.equal(requests.at(-1)!.authorization,'Bearer production-secret')
 await f.app.saveConnection(f.owner,{requestId:randomUUID(),id:second.id,expectedVersion:second.version,libraryEntryId:second.libraryEntryId,name:second.name,environment:second.environment,baseUrl:second.baseUrl,network:second.network,state:'disabled'})
 await assert.rejects(f.prepare(active),error=>error instanceof WorkError&&error.code==='teloa/dependency-unavailable'&&error.details?.configuredTarget==='default')
 await old.execute();assert.equal(requests.at(-1)!.authorization,'Bearer '+f.key)
})

test('脚本需求逐项核对实际选定连接；其他连接同名授权及后来默认值不补齐旧工作',async()=>{
 const f=await fixture(),role=await f.employee('脚本依赖员工'),binding=await f.bind(role),subject=binding.subject
 const second=await f.app.saveConnection(f.owner,{requestId:randomUUID(),expectedVersion:0,libraryEntryId:f.entry.id,name:'另一个环境',environment:'另一环境',baseUrl:origin,network:'private',state:'active'}),credential=await f.app.saveCredential(f.owner,{requestId:randomUUID(),expectedVersion:0,connectionId:second.id,name:'另一账号',upstreamSubject:'other-account',action:'replace',accountConfirmed:true,material:{token:'synthetic-other-account'}})
 await f.app.saveBinding(f.owner,{requestId:randomUUID(),expectedVersion:0,subject,connectionId:second.id,credentialId:credential.id,state:'active'})
 const grants=[f.grant(),f.grant('remove','{}',second.id)],active=await f.enable(role,grants),initial=await f.app.saveDefault(f.owner,{requestId:randomUUID(),expectedVersion:0,subject,connectionId:f.connection.id}),original=(await f.prepare(active)).run
 f.app.materials.read=async()=>{throw Error('就绪核对不得读取密钥')}
 const application='example.apps/logs',search={application,operation:'search'},remove={application,operation:'remove'},db=await pool.connect()
 try{
  assert.deepEqual(await readReadyApplicationOperations(db,f.owner,subject,[applicationGrantRule(grants)]),[search])
  await assertRunApplicationOperations(db,f.owner,original,[search])
  await assert.rejects(assertRunApplicationOperations(db,f.owner,original,[remove]),{code:'teloa/dependency-unavailable'})
  await f.app.saveDefault(f.owner,{requestId:randomUUID(),expectedVersion:initial.version,subject,connectionId:second.id})
  assert.deepEqual(await readReadyApplicationOperations(db,f.owner,subject,[applicationGrantRule(grants)]),[remove])
  await assertRunApplicationOperations(db,f.owner,original,[search]);await assert.rejects(assertRunApplicationOperations(db,f.owner,original,[remove]),{code:'teloa/dependency-unavailable'})
  const fresh=(await f.prepare(active)).run;await assertRunApplicationOperations(db,f.owner,fresh,[remove])
  await assert.rejects(assertRunApplicationOperations(db,randomUUID(),fresh,[remove]),{code:'teloa/dependency-unavailable'})
  await assert.rejects(assertRunApplicationOperations(db,f.owner,{...fresh,roleId:randomUUID()},[remove]),{code:'teloa/storage-corrupt'})
 }finally{db.release()}
})
test('脚本固定应用需求在身份撤销后失效，重新绑定不能复活旧工作',async()=>{
 const f=await fixture(),role=await f.employee('脚本撤权员工'),binding=await f.bind(role),active=await f.enable(role,[f.grant()]),run=(await f.prepare(active)).run,required=[{application:'example.apps/logs',operation:'search'}],db=await pool.connect()
 try{
  await assertRunApplicationOperations(db,f.owner,run,required)
  const revoke=await f.app.saveBinding(f.owner,{requestId:randomUUID(),expectedVersion:binding.version,subject:binding.subject,connectionId:binding.connectionId,credentialId:binding.credentialId,state:'revoked'})
  assert.deepEqual(await readReadyApplicationOperations(db,f.owner,binding.subject,run.argumentRules??[]),[])
  await assert.rejects(assertRunApplicationOperations(db,f.owner,run,required))
  const paused=(await f.lifecycle.change(f.owner,{roleId:active.id,expectedVersion:active.version,action:'pause',reason:'重新绑定应用身份'})).role
  await f.app.saveBinding(f.owner,{requestId:randomUUID(),expectedVersion:revoke.version,subject:binding.subject,connectionId:binding.connectionId,credentialId:binding.credentialId,state:'active'})
  await assert.rejects(assertRunApplicationOperations(db,f.owner,run,required),{code:'teloa/version-conflict'})
  const resumed=(await f.lifecycle.change(f.owner,{roleId:paused.id,expectedVersion:paused.version,action:'resume',reason:'应用身份已就绪'})).role
  await assertRunApplicationOperations(db,f.owner,(await f.prepare(resumed)).run,required)
 }finally{db.release()}
})
test('续办应用绑定沿原账号和目标，默认连接改变及同账号材料轮换不重选；撤销或跨任务拒绝',async()=>{
 const f=await fixture(),role=await f.employee('续办账号'),binding=await f.bind(role)
 const second=await f.app.saveConnection(f.owner,{requestId:randomUUID(),expectedVersion:0,libraryEntryId:f.entry.id,name:'另一环境',environment:'另一环境',baseUrl:origin,network:'private',state:'active'}),credential=await f.app.saveCredential(f.owner,{requestId:randomUUID(),expectedVersion:0,connectionId:second.id,name:'另一账号',upstreamSubject:'other-account',action:'replace',accountConfirmed:true,material:{token:'other-account-material'}})
 await f.app.saveBinding(f.owner,{requestId:randomUUID(),expectedVersion:0,subject:binding.subject,connectionId:second.id,credentialId:credential.id,state:'active'})
 const active=await f.enable(role,[f.grant(),f.grant('search','{}',second.id)]),initial=await f.app.saveDefault(f.owner,{requestId:randomUUID(),expectedVersion:0,subject:binding.subject,connectionId:f.connection.id}),original=(await f.prepare(active)).run
 const originalBinding=(await pool.query('select value from teloa_application_run_bindings where owner_id=$1 and run_id=$2',[f.owner,original.id])).rows[0].value
 await f.app.saveDefault(f.owner,{requestId:randomUUID(),expectedVersion:initial.version,subject:binding.subject,connectionId:second.id})
 await f.app.saveCredential(f.owner,{requestId:randomUUID(),id:f.credential.id,expectedVersion:f.credential.version,connectionId:f.connection.id,name:f.credential.name,upstreamSubject:f.credential.upstreamSubject,action:'replace',accountConfirmed:true,material:{token:'rotated-continuation-material'}})
 const save=async(patch:Partial<typeof original>={})=>{const db=await pool.connect(),next={...original,id:randomUUID(),...patch};try{await db.query('begin');await prepareApplicationRunBindings(db,f.owner,next,original);await db.query('commit');return next}catch(error){await db.query('rollback');throw error}finally{db.release()}}
 const continued=await save(),saved=(await pool.query('select value from teloa_application_run_bindings where owner_id=$1 and run_id=$2',[f.owner,continued.id])).rows[0].value
 assert.deepEqual(saved,originalBinding);assert.equal(saved[0].connection.id,f.connection.id);assert.equal(saved[0].credentialId,f.credential.id)
 for(const patch of [{taskId:randomUUID()},{sessionId:'another-session'},{roleId:randomUUID()},{argumentRules:[applicationGrantRule([f.grant('remove')])]}])await assert.rejects(save(patch),{code:'teloa/storage-corrupt'})
 await f.app.saveBinding(f.owner,{requestId:randomUUID(),expectedVersion:binding.version,subject:binding.subject,connectionId:binding.connectionId,credentialId:binding.credentialId,state:'revoked'})
 const before=(await pool.query('select count(*)::int n from teloa_application_run_bindings where owner_id=$1',[f.owner])).rows[0].n
 await assert.rejects(save(),{code:'teloa/forbidden'});assert.equal((await pool.query('select count(*)::int n from teloa_application_run_bindings where owner_id=$1',[f.owner])).rows[0].n,before)
})

async function ownerFixture(options:{publicHttp?:boolean}={}){
 const f=await fixture(options),token='owner-key-'+randomUUID(),credential=await f.app.saveCredential(f.owner,{requestId:randomUUID(),expectedVersion:0,connectionId:f.connection.id,name:'本人账号',upstreamSubject:'owner-account',action:'replace',accountConfirmed:true,material:{token}})
 const binding=await f.app.saveBinding(f.owner,{requestId:randomUUID(),expectedVersion:0,subject:{kind:'owner'},connectionId:f.connection.id,credentialId:credential.id,state:'active'})
 await f.app.saveOwnerPermissions(f.owner,{requestId:randomUUID(),expectedVersion:0,grants:[f.grant('search','{"query":["allowed"]}')]})
 const input=()=>({sessionId:randomUUID(),conversation:{messageId:randomUUID(),seq:1,contextFingerprint:'a'.repeat(64)}})
 const execute=(caller:ApplicationCaller,callId=randomUUID(),params={query:'allowed'},beforeSend?:()=>Promise<void>)=>executeApplicationCall({owner:f.owner,service:async()=>f.app,caller:async()=>caller},{name:applicationCallToolName,callId,signal:AbortSignal.timeout(5000),arguments:{application:'example.apps/logs',operation:'search',parameters:JSON.stringify(params)}} as ToolExecution,beforeSend?{...transport,request:async(...args)=>{await beforeSend();return transport.request(...args)}}:transport)
 return {...f,ownerCredential:credential,ownerToken:token,ownerBinding:binding,input,execute}
}

async function projectTargetFixture(){
 const f=await fixture(),employee=await f.employee('项目应用执行人');await f.bind(employee)
 const second=await f.app.saveConnection(f.owner,{requestId:randomUUID(),expectedVersion:0,libraryEntryId:f.entry.id,name:'项目生产连接',environment:'生产',baseUrl:origin,network:'private',state:'active'})
 const credential=await f.app.saveCredential(f.owner,{requestId:randomUUID(),expectedVersion:0,connectionId:second.id,name:'项目生产身份',upstreamSubject:'project-prod',action:'replace',accountConfirmed:true,material:{token:'project-production-material'}})
 await f.app.saveBinding(f.owner,{requestId:randomUUID(),expectedVersion:0,subject:{kind:'employee',id:employee.id},connectionId:second.id,credentialId:credential.id,state:'active'})
 const active=await f.enable(employee,[f.grant(),f.grant('search','{}',second.id)]),projects=new ProjectService(pool,identity),members=new ProjectEmployeeService(pool)
 const project=await projects.create(f.owner,{requestId:randomUUID(),fields:{scope:'general',title:'项目应用目标',goal:'固定本次工作环境',state:'planning',dueDate:null,links:[],references:[]}})
 const change=(expectedVersion:number,connectionId:string|null)=>({requestId:randomUUID(),projectId:project.id,expectedVersion,targets:connectionId?[{application:'example.apps/logs',connectionId}]:[]})
 return {...f,active,second,secondCredential:credential,projects,members,project,change}
}
test('项目默认配置只选择已授权目标：手动成员、本人隔离、版本冲突和原回执恢复',async()=>{
 const f=await projectTargetFixture(),read=()=>f.app.projectTargets(f.owner,{projectId:f.project.id})
 assert.equal((await read()).candidates.length,0,'相同业务和员工账号不等于项目成员')
 await assert.rejects(f.app.saveProjectTargets(f.owner,f.change(0,f.second.id)),{code:'teloa/dependency-unavailable'})
 await f.members.change(f.owner,{requestId:randomUUID(),projectId:f.project.id,expectedRevision:0,changes:[{roleId:f.active.id,state:'active'}]})
 assert.equal((await read()).candidates.length,2)
 const facts=await f.app.list(f.owner,{}),role=await f.roles.get(f.owner,f.active.id),request=f.change(0,f.second.id)
 const [first,retry]=await Promise.all([f.app.saveProjectTargets(f.owner,request),f.app.saveProjectTargets(f.owner,request)]);assert.deepEqual(first,retry)
 assert.equal((await read()).configuration.version,1);assert.deepEqual(await f.app.list(f.owner,{}),facts);assert.deepEqual(await f.roles.get(f.owner,f.active.id),role)
 await assert.rejects(f.app.saveProjectTargets(f.owner,{...request,targets:[]}),{code:'teloa/conflict'})
 await assert.rejects(f.app.projectTargets(randomUUID(),{projectId:f.project.id}),{code:'teloa/not-found'})
 await assert.rejects(f.app.saveProjectTargets(f.owner,{...f.change(1,f.connection.id),subject:{kind:'owner'}}),{code:'teloa/invalid-input'})
 const race=await Promise.allSettled([f.app.saveProjectTargets(f.owner,f.change(1,f.connection.id)),f.app.saveProjectTargets(f.owner,f.change(1,null))]);assert.equal(race.filter(r=>r.status==='fulfilled').length,1);assert.equal((race.find(r=>r.status==='rejected') as PromiseRejectedResult).reason.code,'teloa/version-conflict')
 const cleared=await f.app.saveProjectTargets(f.owner,f.change(2,null));assert.equal(cleared.version,3)
 await initializeApplicationAccess(pool);assert.equal((await read()).configuration.version,3)
 assert.deepEqual(await f.app.saveProjectTargets(f.owner,request),first);assert.equal((await read()).configuration.version,3,'迟到原回执不覆盖后续选择')
 const {id,ownerId,version,createdAt,updatedAt,...fields}=f.project;await f.projects.edit(f.owner,{projectId:id,expectedVersion:version,fields:{...fields,state:'archived'}})
 await assert.rejects(f.app.saveProjectTargets(f.owner,f.change(3,f.connection.id)),{code:'teloa/conflict'});assert.deepEqual(await f.app.saveProjectTargets(f.owner,request),first)
})
test('真实任务按项目默认固定账号：变更仅影响新运行、无权与失效目标不回退、成员撤回仍生效',async()=>{
 const f=await projectTargetFixture()
 await f.members.change(f.owner,{requestId:randomUUID(),projectId:f.project.id,expectedRevision:0,changes:[{roleId:f.active.id,state:'active'}]})
 await f.app.saveDefault(f.owner,{requestId:randomUUID(),expectedVersion:0,subject:{kind:'employee',id:f.active.id},connectionId:f.connection.id})
 await f.app.saveProjectTargets(f.owner,f.change(0,f.second.id))
 const old=await f.prepare(f.active,[f.project.id],false)
 assert.deepEqual(old.run.argumentRules?.find(r=>r.name===applicationCallToolName)?.allowed.map(g=>g.connectionId),[f.second.id])
 await f.app.saveProjectTargets(f.owner,f.change(1,f.connection.id));await old.runs.claim(f.owner,{runId:old.run.id});await old.execute();assert.equal(requests.at(-1)!.authorization,'Bearer project-production-material')
 const fresh=await f.prepare(f.active,[f.project.id]);await fresh.execute();assert.equal(requests.at(-1)!.authorization,'Bearer '+f.key)
 const limited=await f.employee('只有基础连接的成员');await f.bind(limited);const limitedActive=await f.enable(limited,[f.grant()])
 await f.members.change(f.owner,{requestId:randomUUID(),projectId:f.project.id,expectedRevision:1,changes:[{roleId:limitedActive.id,state:'active'}]})
 await f.app.saveProjectTargets(f.owner,f.change(2,f.second.id));await assert.rejects(f.prepare(limitedActive,[f.project.id]),{code:'teloa/dependency-unavailable'})
 await f.app.saveConnection(f.owner,{requestId:randomUUID(),id:f.second.id,expectedVersion:f.second.version,libraryEntryId:f.second.libraryEntryId,name:f.second.name,environment:f.second.environment,baseUrl:f.second.baseUrl,network:f.second.network,state:'disabled'})
 await assert.rejects(f.prepare(f.active,[f.project.id]),{code:'teloa/dependency-unavailable'});await fresh.execute();assert.equal(requests.at(-1)!.authorization,'Bearer '+f.key)
 await assert.rejects(old.execute(),{code:'teloa/version-conflict'})
 await f.members.change(f.owner,{requestId:randomUUID(),projectId:f.project.id,expectedRevision:2,changes:[{roleId:f.active.id,state:'removed'}]})
 await assert.rejects(fresh.execute(),{code:'teloa/forbidden'})
})
test('任务明确连接优先于项目默认；修改配置与原请求恢复不改已准备和续办账号',async()=>{
 const f=await projectTargetFixture();await f.members.change(f.owner,{requestId:randomUUID(),projectId:f.project.id,expectedRevision:0,changes:[{roleId:f.active.id,state:'active'}]})
 await f.app.saveDefault(f.owner,{requestId:randomUUID(),expectedVersion:0,subject:{kind:'employee',id:f.active.id},connectionId:f.connection.id});await f.app.saveProjectTargets(f.owner,f.change(0,f.connection.id))
 let request:Record<string,unknown>={}
 const old=await f.prepare(f.active,[f.project.id],false,undefined,async task=>{request={requestId:randomUUID(),taskId:task.id,expectedTaskVersion:task.version,expectedVersion:0,targets:[{application:'example.apps/logs',connectionId:f.second.id}]};await f.app.saveTaskTargets(f.owner,request)})
 const taskBefore=(await new TaskService(pool,identity).list(f.owner,{})).find(t=>t.id===old.task.id)!,accessBefore=await f.app.list(f.owner,{})
 await f.app.saveTaskTargets(f.owner,{...request,requestId:randomUUID(),expectedVersion:1,targets:[{application:'example.apps/logs',connectionId:f.connection.id}]})
 assert.deepEqual((await new TaskService(pool,identity).list(f.owner,{})).find(t=>t.id===old.task.id),taskBefore);assert.deepEqual(await f.app.list(f.owner,{}),accessBefore)
 assert.equal((await f.app.saveTaskTargets(f.owner,request)).version,1);assert.equal((await f.app.taskTargets(f.owner,{taskId:old.task.id})).configuration.version,2)
 await old.runs.claim(f.owner,{runId:old.run.id});await old.execute();assert.equal(requests.at(-1)!.authorization,'Bearer project-production-material')
 const db=await pool.connect(),continuation={...old.run,id:randomUUID()}
 try{await db.query('begin');await prepareApplicationRunBindings(db,f.owner,continuation,old.run);await db.query('commit')}catch(error){await db.query('rollback');throw error}finally{db.release()}
 const fixed=(await pool.query('select value from teloa_application_run_bindings where owner_id=$1 and run_id=$2',[f.owner,continuation.id])).rows[0].value;assert.equal(fixed[0].connection.id,f.second.id)
 const targetBasis=(await pool.query('select run_id,value from teloa_task_run_application_targets where owner_id=$1 and run_id=any($2::uuid[])',[f.owner,[old.run.id,continuation.id]])).rows
 assert.equal(targetBasis.length,2);for(const item of targetBasis)assert.deepEqual(item.value,{taskId:old.task.id,version:1,targets:[{application:'example.apps/logs',connectionId:f.second.id}]})
 await f.app.saveProjectTargets(f.owner,f.change(1,f.second.id))
 const next=await f.prepare(f.active,[f.project.id],true,undefined,async task=>{await f.app.saveTaskTargets(f.owner,{requestId:randomUUID(),taskId:task.id,expectedTaskVersion:task.version,expectedVersion:0,targets:[{application:'example.apps/logs',connectionId:f.connection.id}]})});await next.execute();assert.equal(requests.at(-1)!.authorization,'Bearer '+f.key)
})
test('任务目标仅使用当前负责人许可，过期任务页面及失效明确目标不能借默认连接执行',async()=>{
 const f=await projectTargetFixture(),limited=await f.employee('仅基础连接');await f.bind(limited);const role=await f.enable(limited,[f.grant()]),tasks=new TaskService(pool,identity)
 const task=await tasks.create(f.owner,{requestId:randomUUID(),fields:{title:'任务目标授权',goal:'读取获准日志',scope:'general'},assignee:{roleId:role.id,expectedVersion:role.version}}),view=await f.app.taskTargets(f.owner,{taskId:task.id})
 assert.deepEqual(view.candidates.map(c=>c.id),[f.connection.id]);assert.equal(view.taskVersion,task.version)
 const input={requestId:randomUUID(),taskId:task.id,expectedTaskVersion:task.version,expectedVersion:0,targets:[{application:'example.apps/logs',connectionId:f.second.id}]}
 await assert.rejects(f.app.saveTaskTargets(f.owner,input),{code:'teloa/dependency-unavailable'});await assert.rejects(f.app.taskTargets(randomUUID(),{taskId:task.id}),{code:'teloa/not-found'})
 await tasks.edit(f.owner,{taskId:task.id,expectedVersion:task.version,fields:{goal:'更新后的日志目标'}})
 await assert.rejects(f.app.saveTaskTargets(f.owner,{...input,targets:[{application:'example.apps/logs',connectionId:f.connection.id}]}),{code:'teloa/version-conflict'})
 await f.members.change(f.owner,{requestId:randomUUID(),projectId:f.project.id,expectedRevision:0,changes:[{roleId:f.active.id,state:'active'}]});await f.app.saveProjectTargets(f.owner,f.change(0,f.connection.id))
 await assert.rejects(f.prepare(f.active,[f.project.id],true,undefined,async task=>{
  await f.app.saveTaskTargets(f.owner,{requestId:randomUUID(),taskId:task.id,expectedTaskVersion:task.version,expectedVersion:0,targets:[{application:'example.apps/logs',connectionId:f.second.id}]})
  await f.app.saveConnection(f.owner,{requestId:randomUUID(),id:f.second.id,expectedVersion:f.second.version,libraryEntryId:f.second.libraryEntryId,name:f.second.name,environment:f.second.environment,baseUrl:f.second.baseUrl,network:f.second.network,state:'disabled'})
 }),{code:'teloa/dependency-unavailable'})
 assert.equal((await pool.query('select count(*)::int n from teloa_task_runs where owner_id=$1',[f.owner])).rows[0].n,0,'失效明确目标不能落成默认环境的 Run')
})
test('本人任务明确目标沿本人账号执行；并发保存仅一份成功，清空与旧回执不恢复历史目标',async()=>{
 await initializeConversationWork(pool)
 const f=await ownerFixture(),tasks=new TaskService(pool,identity),source={sessionId:randomUUID(),messageId:randomUUID(),messageSeq:1,requestId:randomUUID()},work=new ConversationWorkService(pool,identity.now,async()=>({ownerId:f.owner,sessionId:source.sessionId,status:'ready',submitted:true}))
 await work.reserve(f.owner,{...source,sourceText:'查询本人获准的日志',kind:'task',executor:'general',scope:'general',title:'本人日志任务',goal:'核对指定环境'})
 const task=await tasks.createForConversation(f.owner,{sessionId:source.sessionId,requestId:source.requestId,executor:'general'}),second=await f.app.saveConnection(f.owner,{requestId:randomUUID(),expectedVersion:0,libraryEntryId:f.entry.id,name:'本人生产',environment:'生产',baseUrl:origin,network:'private',state:'active'})
 const credential=await f.app.saveCredential(f.owner,{requestId:randomUUID(),expectedVersion:0,connectionId:second.id,name:'本人生产账号',upstreamSubject:'owner-production',action:'replace',accountConfirmed:true,material:{token:'owner-target-material'}})
 await f.app.saveBinding(f.owner,{requestId:randomUUID(),expectedVersion:0,subject:{kind:'owner'},connectionId:second.id,credentialId:credential.id,state:'active'})
 const grants=[f.grant(),f.grant('search','{}',second.id)];await f.app.saveOwnerPermissions(f.owner,{requestId:randomUUID(),expectedVersion:1,grants})
 const sessionId=randomUUID(),conversationId=randomUUID(),inspect=async()=>({id:conversationId,ownerId:f.owner,sessionId,status:'ready'})
 const runs=new TaskRunService(pool,identity,inspect,{allowedTools:[],ownerApplications:true})
 await assert.rejects(runs.preparationTarget(f.owner,{taskId:task.id,expectedTaskVersion:task.version}),error=>error instanceof WorkError&&error.details?.reason==='application-target-required')
 await f.app.saveDefault(f.owner,{requestId:randomUUID(),expectedVersion:0,subject:{kind:'owner'},connectionId:f.connection.id})
 assert.deepEqual(new Set((await f.app.taskTargets(f.owner,{taskId:task.id})).candidates.map(c=>c.id)),new Set([f.connection.id,second.id]))
 const unassigned=await tasks.create(f.owner,{requestId:randomUUID(),fields:{title:'未交办任务',goal:'不借本人授权',scope:'general'}});assert.deepEqual((await f.app.taskTargets(f.owner,{taskId:unassigned.id})).candidates,[])
 const input={requestId:randomUUID(),taskId:task.id,expectedTaskVersion:task.version,expectedVersion:0,targets:[{application:'example.apps/logs',connectionId:second.id}]},commands=[input,{...input,requestId:randomUUID()}],races=await Promise.allSettled(commands.map(command=>f.app.saveTaskTargets(f.owner,command)))
 assert.equal(races.filter(r=>r.status==='fulfilled').length,1);const lost=races.find(r=>r.status==='rejected');assert.equal(lost?.status==='rejected'?lost.reason.code:undefined,'teloa/version-conflict')
 await new ObjectConversationService(pool,inspect,identity.now).change(f.owner,{requestId:randomUUID(),kind:'task',objectId:task.id,expectedObjectVersion:task.version,sessionId,expectedLinkVersion:0,action:'link'})
 const run=await runs.prepareOwner(f.owner,{requestId:randomUUID(),taskId:task.id,expectedTaskVersion:task.version,executor:task.executor,sessionId,expectedLinkVersion:1},{agentPresetId:'teloa-standard',allowedTools:[],argumentRules:[]})
 assert.deepEqual(run.argumentRules,[applicationGrantRule([grants[1]!])])
 const cleared=await f.app.saveTaskTargets(f.owner,{...input,requestId:randomUUID(),expectedVersion:1,targets:[]});assert.equal(cleared.version,2)
 await runs.claim(f.owner,{runId:run.id});await f.execute({id:run.id,roleId:null,sessionId});assert.equal(requests.at(-1)!.authorization,'Bearer owner-target-material')
 const winning=commands[races.findIndex(r=>r.status==='fulfilled')]!
 assert.equal((await f.app.saveTaskTargets(f.owner,winning)).version,1);assert.deepEqual((await f.app.taskTargets(f.owner,{taskId:task.id})).configuration,cleared)
 await assert.rejects(f.app.saveTaskTargets(f.owner,{...input,requestId:randomUUID()}),{code:'teloa/version-conflict'})
})
test('准备期间并发改项目默认，当前准备保持同一目标且配置保存不等待员工任务',{timeout:20000},async t=>{
 const f=await projectTargetFixture();await f.members.change(f.owner,{requestId:randomUUID(),projectId:f.project.id,expectedRevision:0,changes:[{roleId:f.active.id,state:'active'}]})
 await f.app.saveProjectTargets(f.owner,f.change(0,f.second.id))
 let reached:()=>void=()=>{},release:()=>void=()=>{};const entered=new Promise<void>(resolve=>{reached=resolve}),hold=new Promise<void>(resolve=>{release=resolve});t.after(()=>release())
 const preparing=f.prepare(f.active,[f.project.id],false,async()=>{reached();await hold})
 await entered
 try{await f.app.saveProjectTargets(f.owner,f.change(1,f.connection.id))}finally{release()}
 const work=await preparing;await work.runs.claim(f.owner,{runId:work.run.id});await work.execute();assert.equal(requests.at(-1)!.authorization,'Bearer project-production-material')
 const next=await f.prepare(f.active,[f.project.id]);await next.execute();assert.equal(requests.at(-1)!.authorization,'Bearer '+f.key)
})
test('本人项目会话使用本人的项目目标身份，改默认不使已准备项目上下文换代',async t=>{
 const f=await ownerFixture(),projects=new ProjectService(pool,identity),project=await projects.create(f.owner,{requestId:randomUUID(),fields:{scope:'general',title:'本人项目',goal:'核对连接',state:'planning',dueDate:null,links:[],references:[]}})
 const second=await f.app.saveConnection(f.owner,{requestId:randomUUID(),expectedVersion:0,libraryEntryId:f.entry.id,name:'本人项目连接',environment:'生产',baseUrl:origin,network:'private',state:'active'}),credential=await f.app.saveCredential(f.owner,{requestId:randomUUID(),expectedVersion:0,connectionId:second.id,name:'本人项目账号',upstreamSubject:'owner-project',action:'replace',accountConfirmed:true,material:{token:'owner-project-material'}})
 await f.app.saveBinding(f.owner,{requestId:randomUUID(),expectedVersion:0,subject:{kind:'owner'},connectionId:second.id,credentialId:credential.id,state:'active'});await f.app.saveOwnerPermissions(f.owner,{requestId:randomUUID(),expectedVersion:1,grants:[f.grant(),f.grant('search','{}',second.id)]})
 await f.app.saveDefault(f.owner,{requestId:randomUUID(),expectedVersion:0,subject:{kind:'owner'},connectionId:f.connection.id})
 const runtime=new ProjectRuntimeService(pool,identity,{inspect:async(_owner,sessionId)=>({sessionId,title:'本人会话',scope:'general',scopes:['general'],submitted:false,running:false,kind:'ordinary'})});t.after(()=>runtime.dispose())
 const input=f.input();await runtime.bind(f.owner,{requestId:randomUUID(),sessionId:input.sessionId,projectId:project.id,expectedVersion:0,memoryMode:'off'})
 const prepared=await runtime.prepare(f.owner,{sessionId:input.sessionId,messageId:input.conversation.messageId,query:'核对项目'});assert.ok(prepared)
 const save=(expectedVersion:number,connectionId:string|null)=>f.app.saveProjectTargets(f.owner,{requestId:randomUUID(),projectId:project.id,expectedVersion,targets:connectionId?[{application:'example.apps/logs',connectionId}]:[]})
 await save(0,second.id);const caller=await f.app.prepareConversation(f.owner,input)
 await save(1,null);runtime.assertPreparedCurrentSync(f.owner,prepared);await runtime.assertCurrent(f.owner,{sessionId:prepared.binding.sessionId,projectId:prepared.binding.projectId,bindingVersion:prepared.binding.version,generation:prepared.binding.generation,contextVersion:prepared.binding.contextVersion,settingsVersion:prepared.binding.settingsVersion})
 await f.execute(await f.app.prepareConversation(f.owner,input));assert.equal(requests.at(-1)!.authorization,'Bearer owner-project-material')
 const next=await f.app.prepareConversation(f.owner,{...input,conversation:{...input.conversation,messageId:randomUUID(),seq:2}});await f.execute(next);assert.equal(requests.at(-1)!.authorization,'Bearer '+f.ownerToken)
 await save(2,second.id);await f.app.saveCredential(f.owner,{requestId:randomUUID(),id:credential.id,expectedVersion:credential.version,connectionId:second.id,name:credential.name,upstreamSubject:credential.upstreamSubject,action:'revoke'})
 const unavailable=await f.app.prepareConversation(f.owner,{...input,conversation:{...input.conversation,messageId:randomUUID(),seq:3}});await assert.rejects(f.execute(unavailable),{code:'teloa/dependency-unavailable'});await assert.rejects(f.execute(caller),{code:'teloa/dependency-unavailable'})
})

test('本人普通对话有独立快照与账号，目录按需展开且不暴露密钥，重复调用沿原回执返回',async()=>{
 const f=await ownerFixture(),employee=await f.employee('不能借用的员工');await f.bind(employee)
 const input=f.input(),[caller,retry]=await Promise.all([f.app.prepareConversation(f.owner,input),f.app.prepareConversation(f.owner,input)])
 assert.deepEqual(caller,retry);assert.equal(caller.roleId,null)
 const index=await f.app.describeConversation(f.owner,caller,{}),operations=await f.app.describeConversation(f.owner,caller,{application:'example.apps/logs'}),detail=await f.app.describeConversation(f.owner,caller,{application:'example.apps/logs',operation:'search'})
 assert.ok(!JSON.stringify(index).includes('parameters'));assert.ok(!JSON.stringify(operations).includes('parameters'));assert.match(JSON.stringify(detail),/"parameterLimits":\{"query":\["allowed"\]\}/)
 assert.ok(!JSON.stringify([index,operations,detail]).includes(f.ownerToken));assert.ok(!JSON.stringify([index,operations,detail]).includes('remove'))
 const callId=randomUUID(),before=requests.length,first=await f.execute(caller,callId),second=await f.execute(caller,callId)
 assert.equal(first,second);assert.equal(requests.length,before+1);assert.equal(requests.at(-1)!.authorization,'Bearer '+f.ownerToken);assert.ok(!first.includes(f.ownerToken))
 await assert.rejects(f.execute(caller,randomUUID(),{query:'outside'}),{code:'teloa/invalid-input'})
 await assert.rejects(f.app.authorize(f.owner,{id:caller.id,roleId:caller.roleId,sessionId:caller.sessionId},{application:'example.apps/logs',operation:'search',parameters:{query:'allowed'}}),{code:'teloa/forbidden'})
 await assert.rejects(f.app.describeConversation(randomUUID(),caller,{}),{code:'teloa/forbidden'})
 const audit=(await pool.query('select * from teloa_application_call_audit where owner_id=$1',[f.owner])).rows
 assert.equal(audit[0].run_id,caller.id);assert.equal(audit[0].credential_id,f.ownerCredential.id);assert.ok(!JSON.stringify(audit).includes(f.ownerToken))
})

test('本人应用授权撤回后重授不能复活旧指令；业务或项目切换不能重建同指令快照',async()=>{
 const f=await ownerFixture(),input=f.input(),caller=await f.app.prepareConversation(f.owner,input)
 await assert.rejects(f.app.prepareConversation(f.owner,{...input,conversation:{...input.conversation,contextFingerprint:'b'.repeat(64)}}),{code:'teloa/version-conflict'})
 await f.app.saveOwnerPermissions(f.owner,{requestId:randomUUID(),expectedVersion:1,grants:[]})
 await assert.rejects(f.execute(caller),{code:'teloa/version-conflict'});await assert.rejects(f.app.describeConversation(f.owner,caller,{}),{code:'teloa/version-conflict'})
 await f.app.saveOwnerPermissions(f.owner,{requestId:randomUUID(),expectedVersion:2,grants:[f.grant()]})
 await assert.rejects(f.app.prepareConversation(f.owner,input),{code:'teloa/version-conflict'})
 const fresh=await f.app.prepareConversation(f.owner,{...input,conversation:{...input.conversation,messageId:randomUUID(),seq:2}});await f.execute(fresh)
 assert.notEqual(fresh.id,caller.id)
})

test('本人同账号材料轮换继续原指令，改绑账号或队列发送前撤权不会发送请求',async()=>{
 const f=await ownerFixture(),caller=await f.app.prepareConversation(f.owner,f.input()),next='owner-rotated-'+randomUUID()
 await f.app.saveCredential(f.owner,{requestId:randomUUID(),id:f.ownerCredential.id,expectedVersion:1,connectionId:f.connection.id,name:f.ownerCredential.name,upstreamSubject:f.ownerCredential.upstreamSubject,action:'replace',accountConfirmed:true,material:{token:next}})
 await f.execute(caller);assert.equal(requests.at(-1)!.authorization,'Bearer '+next)
 await f.app.saveBinding(f.owner,{requestId:randomUUID(),expectedVersion:1,subject:{kind:'owner'},connectionId:f.connection.id,credentialId:f.credential.id,state:'active'})
 const before=requests.length;await assert.rejects(f.execute(caller),{code:'teloa/version-conflict'});assert.equal(requests.length,before)
 const fresh=await f.app.prepareConversation(f.owner,f.input())
 await assert.rejects(f.execute(fresh,randomUUID(),{query:'allowed'},async()=>{await f.app.saveOwnerPermissions(f.owner,{requestId:randomUUID(),expectedVersion:1,grants:[]})}),{code:'teloa/version-conflict'})
 assert.equal(requests.length,before)
 assert.equal((await pool.query("select outcome from teloa_application_call_audit where owner_id=$1 and run_id=$2",[f.owner,fresh.id])).rows[0].outcome,'not-sent')
})

test('本人多连接须选择默认目标；无配置快照不因后补配置扩权，旧指令不随默认目标变化',async()=>{
 const f=await ownerFixture(),second=await f.app.saveConnection(f.owner,{requestId:randomUUID(),expectedVersion:0,libraryEntryId:f.entry.id,name:'第二环境',environment:'生产',baseUrl:origin,network:'private',state:'active'})
 const key=await f.app.saveCredential(f.owner,{requestId:randomUUID(),expectedVersion:0,connectionId:second.id,name:'生产身份',upstreamSubject:'prod-owner',action:'replace',accountConfirmed:true,material:{token:'owner-production-key'}})
 await f.app.saveBinding(f.owner,{requestId:randomUUID(),expectedVersion:0,subject:{kind:'owner'},connectionId:second.id,credentialId:key.id,state:'active'})
 await f.app.saveOwnerPermissions(f.owner,{requestId:randomUUID(),expectedVersion:1,grants:[f.grant(),f.grant('search','{}',second.id)]})
 const input=f.input(),unconfigured=await f.app.prepareConversation(f.owner,input)
 assert.match(JSON.stringify(await f.app.describeConversation(f.owner,unconfigured,{})),/选择应用目标.*设置默认连接/)
 const initial=await f.app.saveDefault(f.owner,{requestId:randomUUID(),expectedVersion:0,subject:{kind:'owner'},connectionId:f.connection.id})
 await assert.rejects(f.execute(await f.app.prepareConversation(f.owner,input)),{code:'teloa/dependency-unavailable'})
 const fixed=await f.app.prepareConversation(f.owner,f.input())
 await f.app.saveDefault(f.owner,{requestId:randomUUID(),expectedVersion:initial.version,subject:{kind:'owner'},connectionId:second.id})
 await f.execute(fixed);assert.equal(requests.at(-1)!.authorization,'Bearer '+f.ownerToken)
 await f.execute(await f.app.prepareConversation(f.owner,f.input()));assert.equal(requests.at(-1)!.authorization,'Bearer owner-production-key')
 await f.app.saveConnection(f.owner,{requestId:randomUUID(),id:second.id,expectedVersion:1,libraryEntryId:second.libraryEntryId,name:second.name,environment:second.environment,baseUrl:second.baseUrl,network:second.network,state:'disabled'})
 const unavailable=await f.app.prepareConversation(f.owner,f.input());await assert.rejects(f.execute(unavailable),{code:'teloa/dependency-unavailable'})
 await f.execute(fixed);assert.equal(requests.at(-1)!.authorization,'Bearer '+f.ownerToken)
})

test('真实员工仅有 search 不能代发 HTTP；单独授权后按路径、方法和请求字段执行',async()=>{
 const {httpScope,httpInput}=await import('../../contract/tests/fixtures/application-http-scope.ts')
 const f=await fixture(),a=await f.employee('命名操作员工'),b=await f.employee('受限接口员工');await f.bind(a);await f.bind(b)
 const named=await f.prepare(await f.enable(a,[f.grant()])),permission={...f.grant('@http'),httpScope:JSON.stringify(httpScope())},raw=await f.prepare(await f.enable(b,[permission]))
 const before=requests.length
 await assert.rejects(named.execute('@http',httpInput()),{code:'teloa/forbidden'})
 const result=await raw.execute('@http',httpInput());assert.equal(JSON.parse(result).status,200);assert.equal(requests.at(-1)!.authorization,'Bearer '+f.key);assert.equal(requests.at(-1)!.path,'/search/jobs?format=json');assert.equal(JSON.parse(requests.at(-1)!.body).index,'security')
 for(const params of [{...httpInput(),path:'/search-other'},{...httpInput(),method:'DELETE'},{...httpInput(),query:{format:'xml'}},{...httpInput(),body:{index:'other',query:'x'}}])await assert.rejects(raw.execute('@http',params),{code:'teloa/forbidden'})
 assert.equal(requests.length,before+1);assert.match((await f.app.hint(f.owner,raw.run.id))!,/"id":"@http"/);assert.match((await f.app.hint(f.owner,raw.run.id))!,/"scope"/)
 const audit=(await pool.query('select operation,request_metadata from teloa_application_call_audit where owner_id=$1 and run_id=$2',[f.owner,raw.run.id])).rows
 assert.deepEqual(audit,[{operation:'@http',request_metadata:{method:'POST',path:'/search/jobs'}}])
 await raw.execute('@http',{...httpInput(),path:'/search/'+f.key})
 const redacted=(await pool.query('select request_metadata from teloa_application_call_audit where owner_id=$1 and run_id=$2',[f.owner,raw.run.id])).rows
 assert.ok(!JSON.stringify(redacted).includes(f.key));assert.match(JSON.stringify(redacted),/已隐藏/)
})

test('本人受限 HTTP 与命名操作分别授予；空范围不能保存，撤权立即阻止旧快照',async()=>{
 const {httpScope,httpInput}=await import('../../contract/tests/fixtures/application-http-scope.ts')
 const f=await ownerFixture(),permission={...f.grant('@http'),httpScope:JSON.stringify(httpScope())}
 await assert.rejects(f.app.saveOwnerPermissions(f.owner,{requestId:randomUUID(),expectedVersion:1,grants:[{...permission,httpScope:'{"rules":[]}'}]}),{code:'teloa/forbidden'})
 await f.app.saveOwnerPermissions(f.owner,{requestId:randomUUID(),expectedVersion:1,grants:[permission]})
 const caller=await f.app.prepareConversation(f.owner,f.input()),httpId=randomUUID(),exec={name:applicationCallToolName,callId:httpId,arguments:{application:'example.apps/logs',operation:'@http',parameters:JSON.stringify(httpInput())},signal:AbortSignal.timeout(5000)} as ToolExecution,ports={owner:f.owner,service:async()=>f.app,caller:async()=>caller}
 const before=requests.length,first=await executeApplicationCall(ports,exec,transport);assert.equal(await executeApplicationCall(ports,exec,transport),first);assert.equal(requests.length,before+1)
 assert.equal(requests.at(-1)!.authorization,'Bearer '+f.ownerToken)
 const detail=JSON.stringify(await f.app.describeConversation(f.owner,caller,{application:'example.apps/logs',operation:'@http'}));assert.match(detail,/"scope"/);assert.ok(!detail.includes(f.ownerToken))
 await assert.rejects(f.execute(caller),{code:'teloa/forbidden'})
 await f.app.saveOwnerPermissions(f.owner,{requestId:randomUUID(),expectedVersion:2,grants:[f.grant()]})
 await assert.rejects(executeApplicationCall(ports,{...exec,callId:randomUUID() as ToolExecution['callId']},transport),{code:'teloa/version-conflict'});assert.equal(requests.length,before+1)
})

test('Skill HTTP 直接调用命名操作，受限 HTTP 单独授权，审计记录安装来源且发送前复核',async()=>{
 const {skillHttpSource}=await import('../../contract/tests/fixtures/application-skill-http.ts'),{httpScope,httpInput}=await import('../../contract/tests/fixtures/application-http-scope.ts'),{createSkillHttpApplicationPreparer}=await import('../../harness-dsh/src/application-skill-http.ts')
 const f=await ownerFixture();let source=skillHttpSource()
 const firstRun=await f.app.prepareConversation(f.owner,f.input()),ports=(run:ApplicationCaller)=>({owner:f.owner,service:async()=>f.app,source:async()=>source,skillCaller:async()=>({sessionId:run.sessionId}),caller:async()=>run,visible:async()=>true,approvalPolicy:()=> 'ask'})
 const selected=ports(firstRun),firstPorts={...selected,prepare:createSkillHttpApplicationPreparer(selected)},args={skill:source.skill,application:'example.apps/logs',operation:'search',parameters:'{"query":"allowed"}'},exec={name:'teloa_skill_http',callId:randomUUID(),arguments:args,signal:AbortSignal.timeout(10000)} as ToolExecution
 const before=requests.length,result=await executeApplicationCall(firstPorts,exec,transport)
 assert.equal(await executeApplicationCall(firstPorts,exec,transport),result);assert.equal(requests.length,before+1);assert.equal(requests.at(-1)!.authorization,'Bearer '+f.ownerToken);assert.ok(!result.includes(f.ownerToken))
 const audit=(await pool.query('select request_metadata from teloa_application_call_audit where owner_id=$1 and run_id=$2',[f.owner,firstRun.id])).rows[0].request_metadata
 assert.deepEqual(audit.source,source)
 const httpArgs={...args,operation:'@http',parameters:JSON.stringify(httpInput())}
 await assert.rejects(executeApplicationCall(firstPorts,{...exec,callId:randomUUID(),arguments:httpArgs} as ToolExecution,transport),{code:'teloa/forbidden'})
 await f.app.saveOwnerPermissions(f.owner,{requestId:randomUUID(),expectedVersion:1,grants:[{...f.grant('@http'),httpScope:JSON.stringify(httpScope())}]})
 await assert.rejects(executeApplicationCall(firstPorts,{...exec,callId:randomUUID()} as ToolExecution,transport),{code:'teloa/version-conflict'})
 const run=await f.app.prepareConversation(f.owner,f.input()),next=ports(run),nextPorts={...next,prepare:createSkillHttpApplicationPreparer(next)},httpExec={...exec,callId:randomUUID(),arguments:httpArgs} as ToolExecution
 await executeApplicationCall(nextPorts,httpExec,transport);assert.equal(requests.length,before+2)
 await assert.rejects(executeApplicationCall(nextPorts,{...httpExec,callId:randomUUID(),arguments:{...httpArgs,parameters:JSON.stringify({...httpInput(),method:'DELETE'})}} as ToolExecution,transport),{code:'teloa/forbidden'})
 const changeBeforeSend={...transport,request:async(...input:Parameters<typeof transport.request>)=>{source={...source,installationId:randomUUID()};return transport.request(...input)}}
 await assert.rejects(executeApplicationCall(nextPorts,{...httpExec,callId:randomUUID()} as ToolExecution,changeBeforeSend),{code:'teloa/version-conflict'});assert.equal(requests.length,before+2)
})

test('员工 Skill 调用使用各自应用操作范围；共享账号不扩大权限，撤销只影响对应绑定',async()=>{
 const {skillHttpSource}=await import('../../contract/tests/fixtures/application-skill-http.ts'),{createSkillHttpApplicationPreparer}=await import('../../harness-dsh/src/application-skill-http.ts')
 const f=await fixture(),source=skillHttpSource(),a=await f.employee('技能调用员工 A'),b=await f.employee('技能调用员工 B'),binding=await f.bind(a);await f.bind(b)
 const ra=await f.prepare(await f.enable(a,[f.grant()])),rb=await f.prepare(await f.enable(b,[f.grant('search','{"query":["safe"]}')]))
 const call=async(run:typeof ra.run,query:string)=>{
  const caller={id:run.id,roleId:run.roleId,sessionId:run.sessionId!},ports={owner:f.owner,service:async()=>f.app,source:async()=>assert.fail('员工不读取全局同名安装'),skillCaller:async()=>({sessionId:caller.sessionId,runId:caller.id,roleId:caller.roleId!,source}),caller:async()=>caller,visible:async()=>true,approvalPolicy:()=> 'ask'}
  return executeApplicationCall({...ports,prepare:createSkillHttpApplicationPreparer(ports)},{name:'teloa_skill_http',callId:randomUUID(),arguments:{skill:source.skill,application:'example.apps/logs',operation:'search',parameters:JSON.stringify({query})},signal:AbortSignal.timeout(5000)} as ToolExecution,transport)
 }
 const before=requests.length
 await call(ra.run,'any');await assert.rejects(call(rb.run,'any'),{code:'teloa/invalid-input'});await call(rb.run,'safe');assert.equal(requests.length,before+2)
 assert.equal(requests.at(-1)!.authorization,'Bearer '+f.key)
 await f.app.saveBinding(f.owner,{requestId:randomUUID(),expectedVersion:binding.version,subject:binding.subject,connectionId:binding.connectionId,credentialId:binding.credentialId,state:'revoked'})
 await assert.rejects(call(ra.run,'any'),{code:'teloa/forbidden'});await call(rb.run,'safe');assert.equal(requests.length,before+3)
})

async function instructionTargetFixture(){
 const f=await ownerFixture(),second=await f.app.saveConnection(f.owner,{requestId:randomUUID(),expectedVersion:0,libraryEntryId:f.entry.id,name:'本人生产连接',environment:'生产',baseUrl:origin,network:'private',state:'active'})
 const credential=await f.app.saveCredential(f.owner,{requestId:randomUUID(),expectedVersion:0,connectionId:second.id,name:'本人生产账号',upstreamSubject:'owner-instruction-production',action:'replace',accountConfirmed:true,material:{token:'instruction-production-material'}})
 const binding=await f.app.saveBinding(f.owner,{requestId:randomUUID(),expectedVersion:0,subject:{kind:'owner'},connectionId:second.id,credentialId:credential.id,state:'active'})
 await f.app.saveOwnerPermissions(f.owner,{requestId:randomUUID(),expectedVersion:1,grants:[f.grant(),f.grant('search','{}',second.id)]})
 const select=(sessionId:string,connectionId:string,employee?:EmployeeMentionReference)=>f.app.selectConversationTarget(f.owner,{requestId:randomUUID(),sessionId,...(employee?{employee}:{}),target:{application:'example.apps/logs',connectionId}})
 return {...f,second,secondCredential:credential,secondBinding:binding,select}
}
async function instructionTask(f:Awaited<ReturnType<typeof instructionTargetFixture>>,source:ReturnType<typeof f.input>,refs:string[],role?:DigitalRole,employee?:EmployeeMentionReference){
 await initializeConversationWork(pool)
 const request:ConversationWorkReserveInput={requestId:randomUUID(),sessionId:source.sessionId,messageId:source.conversation.messageId,messageSeq:source.conversation.seq,sourceText:(employee?encodeEmployeeMention(employee)+' ':'')+'请按所选连接核对日志 '+refs.map(encodeApplicationTargetReference).join(' '),kind:'task',scope:'general',title:'原指令应用目标',goal:'查询指定环境',...(role?{roleId:role.id,expectedRoleVersion:role.version}:{executor:'general'})}
 const work=new ConversationWorkService(pool,identity.now,async()=>({ownerId:f.owner,sessionId:source.sessionId,status:'ready',submitted:true})),tasks=new TaskService(pool,identity)
 await work.reserve(f.owner,request)
 const parent={sessionId:source.sessionId,requestId:request.requestId,...(role?{roleId:role.id}:{executor:'general' as const})}
 return {work,tasks,request,parent,create:()=>tasks.createForConversation(f.owner,parent)}
}
async function instructionReport(f:Awaited<ReturnType<typeof instructionTargetFixture>>,source:ReturnType<typeof f.input>,refs:string[],roles:DigitalRole[]){
 await initializeConversationWork(pool)
 const expectedReportTargets=roles.map(role=>({roleId:role.id,roleVersion:role.version,name:role.name,scope:'general',unavailable:null})).sort((a,b)=>a.roleId.localeCompare(b.roleId))
 const request:ConversationWorkReserveInput={requestId:randomUUID(),sessionId:source.sessionId,messageId:source.conversation.messageId,messageSeq:source.conversation.seq,sourceText:'请所有同事按所选连接核对日志 '+refs.map(encodeApplicationTargetReference).join(' '),kind:'report',scope:'general',title:'指定连接汇报',goal:'各自核对真实资料',expectedReportTargets}
 const work=new ConversationWorkService(pool,identity.now,async()=>({ownerId:f.owner,sessionId:source.sessionId,status:'ready',submitted:true})),tasks=new TaskService(pool,identity)
 await work.reserve(f.owner,request)
 return {work,tasks,request,create:(index:number)=>tasks.createForConversation(f.owner,{sessionId:source.sessionId,requestId:request.requestId,roleId:roles[index]!.id})}
}
async function prepareInstructionTask(f:Awaited<ReturnType<typeof instructionTargetFixture>>,task:WorkTask,role?:DigitalRole){
 const sessionId=randomUUID(),conversationId=randomUUID(),inspect=async()=>({id:conversationId,ownerId:f.owner,sessionId,status:'ready'})
 await new ObjectConversationService(pool,inspect,identity.now).change(f.owner,{requestId:randomUUID(),kind:'task',objectId:task.id,expectedObjectVersion:task.version,sessionId,expectedLinkVersion:0,action:'link'})
 const runs=new TaskRunService(pool,identity,inspect,{allowedTools:[],roleGrants:{validate:async(rules,_knowledge,context)=>validateApplicationGrants(context.db,f.owner,{kind:'employee',id:role!.id},rules),recheck:async()=>{}}})
 const request={requestId:randomUUID(),taskId:task.id,expectedTaskVersion:task.version,sessionId,expectedLinkVersion:1}
 const prepare=async()=>role?runs.prepare(f.owner,{...request,roleId:role.id,expectedRoleVersion:role.version}):runs.prepareOwner(f.owner,{...request,executor:task.executor},{agentPresetId:'teloa-standard',allowedTools:[applicationCallToolName],argumentRules:[applicationGrantRule((await f.app.list(f.owner,{})).ownerPermissions)]})
 return {runs,prepare,sessionId,request}
}
async function legacyInstructionFixture(kind:'owner'|'employee'|'report',references=true){
 const f=await instructionTargetFixture(),source=f.input(),selected=await f.select(source.sessionId,f.second.id)
 let role:DigitalRole|undefined,targetToken='instruction-production-material',targetBinding=f.secondBinding
 if(kind!=='owner'){
  const employee=await f.employee('旧交办执行员工');await f.bind(employee)
  targetToken='legacy-employee-'+employee.id
  const credential=await f.app.saveCredential(f.owner,{requestId:randomUUID(),expectedVersion:0,connectionId:f.second.id,name:'旧交办员工账号',upstreamSubject:'legacy-employee-'+employee.id,action:'replace',accountConfirmed:true,material:{token:targetToken}})
  targetBinding=await f.app.saveBinding(f.owner,{requestId:randomUUID(),expectedVersion:0,subject:{kind:'employee',id:employee.id},connectionId:f.second.id,credentialId:credential.id,state:'active'})
  role=await f.enable(employee,[f.grant(),f.grant('search','{}',f.second.id)])
 }
 await f.app.saveDefault(f.owner,{requestId:randomUUID(),expectedVersion:0,subject:role?{kind:'employee',id:role.id}:{kind:'owner'},connectionId:f.connection.id})
 const work=kind==='report'?await instructionReport(f,source,references?[selected.requestId]:[],[role!]):await instructionTask(f,source,references?[selected.requestId]:[],role)
 const create=()=>work.create(0),task=await create()
 return {...f,source,selected,role,work,create,task,targetToken,targetBinding}
}
for(const kind of ['owner','employee','report'] as const)test('旧原交办缺少目标依据不得默认准备，手动确认后只对新运行生效：'+kind,async()=>{
 const f=await legacyInstructionFixture(kind),{task}=f,before=requests.length
 await pool.query('delete from teloa_task_application_targets where owner_id=$1 and task_id=$2',[f.owner,task.id])
 assert.equal((await f.create()).id,task.id)
 const prepared=await prepareInstructionTask(f,task,f.role)
 await assert.rejects(prepared.runs.preparationTarget(f.owner,{taskId:task.id,expectedTaskVersion:task.version}),{code:'teloa/dependency-unavailable'})
 await assert.rejects(prepared.prepare(),{code:'teloa/dependency-unavailable'})
 assert.equal((await pool.query('select count(*)::int n from teloa_task_runs where owner_id=$1',[f.owner])).rows[0].n,0);assert.equal(requests.length,before)
 await f.app.saveTaskTargets(f.owner,{requestId:randomUUID(),taskId:task.id,expectedTaskVersion:task.version,expectedVersion:0,targets:[f.selected.target]})
 await prepared.runs.preparationTarget(f.owner,{taskId:task.id,expectedTaskVersion:task.version})
 const run=await prepared.prepare();await prepared.runs.claim(f.owner,{runId:run.id});await f.execute({id:run.id,roleId:f.role?.id??null,sessionId:run.sessionId})
 assert.equal(requests.at(-1)!.authorization,'Bearer '+f.targetToken);assert.equal(requests.length,before+1)
})
for(const kind of ['owner','employee','report'] as const)for(const state of ['prepared','claimed','empty-proof'] as const)test('旧原交办错误固定账号不能执行或被后来配置复活：'+kind+'/'+state,async()=>{
 const f=await legacyInstructionFixture(kind),{task}=f
 // 用真实准备获得固定默认账号，再去掉当年未保存的目标依据，保留原指令、Run 输入与账号绑定。
 await f.app.saveTaskTargets(f.owner,{requestId:randomUUID(),taskId:task.id,expectedTaskVersion:task.version,expectedVersion:1,targets:[]})
 const prepared=await prepareInstructionTask(f,task,f.role);let run=await prepared.prepare()
 if(state==='claimed')run=(await prepared.runs.claim(f.owner,{runId:run.id})).run
 await pool.query('delete from teloa_task_application_targets where owner_id=$1 and task_id=$2',[f.owner,task.id])
 if(state==='empty-proof')await pool.query('update teloa_task_run_application_targets set value=$3 where owner_id=$1 and run_id=$2',[f.owner,run.id,JSON.stringify({taskId:task.id,version:0,targets:[]})])
 else await pool.query('delete from teloa_task_run_application_targets where owner_id=$1 and run_id=$2',[f.owner,run.id])
 const original=(await pool.query('select * from teloa_application_run_bindings where owner_id=$1 and run_id=$2',[f.owner,run.id])).rows,before=requests.length,caller={id:run.id,roleId:f.role?.id??null,sessionId:run.sessionId}
 assert.equal(original[0].value[0].connection.id,f.connection.id)
 assert.deepEqual(await prepared.prepare(),run);assert.deepEqual(await prepared.runs.get(f.owner,{runId:run.id}),run)
 await assert.rejects(prepared.runs.executionAdmission(f.owner,run.id),{code:'teloa/dependency-unavailable'})
 if(state==='claimed')await assert.rejects(prepared.runs.toolPolicy(f.owner,{sessionId:run.sessionId}),{code:'teloa/dependency-unavailable'})
 else await assert.rejects(prepared.runs.claim(f.owner,{runId:run.id}),{code:'teloa/dependency-unavailable'})
 await assert.rejects(f.execute(caller),{code:'teloa/dependency-unavailable'});assert.equal(requests.length,before)
 const current=await f.create()
 await f.app.saveTaskTargets(f.owner,{requestId:randomUUID(),taskId:task.id,expectedTaskVersion:current.version,expectedVersion:0,targets:[f.selected.target]})
 await assert.rejects(f.execute(caller),{code:'teloa/dependency-unavailable'})
 await assert.rejects(prepared.runs.executionAdmission(f.owner,run.id),{code:'teloa/dependency-unavailable'})
 assert.deepEqual((await pool.query('select * from teloa_application_run_bindings where owner_id=$1 and run_id=$2',[f.owner,run.id])).rows,original)
 if(state==='claimed'){
  const stopped=await prepared.runs.requestStop(f.owner,{runId:run.id});assert.ok(stopped.stopRequestedAt);assert.equal(stopped.inputText,run.inputText);return
 }
 await prepared.runs.withdraw(f.owner,{runId:run.id})
 const fresh=await prepareInstructionTask(f,current,f.role),next=await fresh.prepare()
 await f.app.saveTaskTargets(f.owner,{requestId:randomUUID(),taskId:task.id,expectedTaskVersion:current.version,expectedVersion:1,targets:[]})
 assert.equal((await fresh.runs.claim(f.owner,{runId:next.id})).dispatch,true)
 await f.execute({id:next.id,roleId:f.role?.id??null,sessionId:next.sessionId});assert.equal(requests.at(-1)!.authorization,'Bearer '+f.targetToken);assert.equal(requests.length,before+1)
 assert.equal((await prepared.runs.get(f.owner,{runId:run.id})).inputText,run.inputText)
})
for(const kind of ['owner','employee','report'] as const)test('旧原交办固定账号与原指令吻合时继续使用原身份，仍服从撤权：'+kind,async()=>{
 const f=await legacyInstructionFixture(kind),{task}=f,prepared=await prepareInstructionTask(f,task,f.role),run=await prepared.prepare(),before=requests.length
 await pool.query('delete from teloa_task_run_application_targets where owner_id=$1 and run_id=$2',[f.owner,run.id])
 await f.app.saveTaskTargets(f.owner,{requestId:randomUUID(),taskId:task.id,expectedTaskVersion:task.version,expectedVersion:1,targets:[]})
 const claimed=(await pool.query('select conversation_id from teloa_application_conversation_target_references where owner_id=$1 and id=$2',[f.owner,f.selected.requestId])).rows[0].conversation_id
 await prepared.runs.executionAdmission(f.owner,run.id);assert.equal((await prepared.runs.claim(f.owner,{runId:run.id})).dispatch,true)
 const caller={id:run.id,roleId:f.role?.id??null,sessionId:run.sessionId};await f.execute(caller);assert.equal(requests.at(-1)!.authorization,'Bearer '+f.targetToken)
 await f.app.saveBinding(f.owner,{requestId:randomUUID(),expectedVersion:f.targetBinding.version,subject:f.targetBinding.subject,connectionId:f.targetBinding.connectionId,credentialId:f.targetBinding.credentialId,state:'revoked'})
 await assert.rejects(f.execute(caller),{code:'teloa/forbidden'});assert.equal(requests.length,before+1)
 assert.equal((await pool.query('select 1 from teloa_task_run_application_targets where owner_id=$1 and run_id=$2',[f.owner,run.id])).rowCount,0)
 assert.equal((await pool.query('select conversation_id from teloa_application_conversation_target_references where owner_id=$1 and id=$2',[f.owner,f.selected.requestId])).rows[0].conversation_id,claimed)
 assert.equal((await prepared.runs.get(f.owner,{runId:run.id})).inputText,run.inputText)
})
for(const kind of ['owner','employee','report'] as const)test('旧原交办没有明确目标时保留固定默认账号，不回填或按新选择切换：'+kind,async()=>{
 const f=await legacyInstructionFixture(kind,false),{task}=f,prepared=await prepareInstructionTask(f,task,f.role),run=await prepared.prepare(),before=requests.length
 await pool.query('delete from teloa_task_run_application_targets where owner_id=$1 and run_id=$2',[f.owner,run.id])
 await f.app.saveTaskTargets(f.owner,{requestId:randomUUID(),taskId:task.id,expectedTaskVersion:task.version,expectedVersion:0,targets:[f.selected.target]})
 await prepared.runs.claim(f.owner,{runId:run.id});await f.execute({id:run.id,roleId:f.role?.id??null,sessionId:run.sessionId})
 assert.equal(requests.at(-1)!.authorization,'Bearer '+(f.role?f.key:f.ownerToken));assert.equal(requests.length,before+1)
 assert.equal((await pool.query('select 1 from teloa_task_run_application_targets where owner_id=$1 and run_id=$2',[f.owner,run.id])).rowCount,0)
})
for(const invalid of ['missing','unclaimed','foreign-instruction','corrupt'] as const)test('旧原交办目标引用无法核验时拒绝原账号，不改占用：'+invalid,async()=>{
 const f=await legacyInstructionFixture('owner'),{task}=f,prepared=await prepareInstructionTask(f,task),run=await prepared.prepare(),before=requests.length
 await pool.query('delete from teloa_task_run_application_targets where owner_id=$1 and run_id=$2',[f.owner,run.id])
 if(invalid==='missing')await pool.query('delete from teloa_application_conversation_target_references where owner_id=$1 and id=$2',[f.owner,f.selected.requestId])
 else if(invalid==='unclaimed')await pool.query('update teloa_application_conversation_target_references set conversation_id=null where owner_id=$1 and id=$2',[f.owner,f.selected.requestId])
 else if(invalid==='foreign-instruction')await pool.query('update teloa_application_conversation_target_references set conversation_id=$3 where owner_id=$1 and id=$2',[f.owner,f.selected.requestId,randomUUID()])
 else await pool.query('update teloa_application_conversation_target_references set value=jsonb_set(value,\'{sessionId}\',\'"wrong-session"\') where owner_id=$1 and id=$2',[f.owner,f.selected.requestId])
 const refs=(await pool.query('select * from teloa_application_conversation_target_references where owner_id=$1 and id=$2',[f.owner,f.selected.requestId])).rows,code=invalid==='missing'?'teloa/forbidden':invalid==='unclaimed'?'teloa/dependency-unavailable':invalid==='foreign-instruction'?'teloa/conflict':'teloa/storage-corrupt'
 await assert.rejects(prepared.runs.executionAdmission(f.owner,run.id),{code});await assert.rejects(f.execute({id:run.id,roleId:null,sessionId:run.sessionId}),{code});assert.equal(requests.length,before)
 assert.deepEqual((await pool.query('select * from teloa_application_conversation_target_references where owner_id=$1 and id=$2',[f.owner,f.selected.requestId])).rows,refs)
})
test('原指令转员工任务只传连接：与本人共用目标，实际 HTTP 使用员工专属账号',async()=>{
 const f=await instructionTargetFixture(),source=f.input(),selected=await f.select(source.sessionId,f.second.id),employee=await f.employee('接收指令目标员工');await f.bind(employee)
 const credential=await f.app.saveCredential(f.owner,{requestId:randomUUID(),expectedVersion:0,connectionId:f.second.id,name:'执行员工专属',upstreamSubject:'employee-target-account',action:'replace',accountConfirmed:true,material:{token:'employee-target-material'}})
 await f.app.saveBinding(f.owner,{requestId:randomUUID(),expectedVersion:0,subject:{kind:'employee',id:employee.id},connectionId:f.second.id,credentialId:credential.id,state:'active'})
 const active=await f.enable(employee,[f.grant(),f.grant('search','{}',f.second.id)])
 await f.app.saveDefault(f.owner,{requestId:randomUUID(),expectedVersion:0,subject:{kind:'employee',id:active.id},connectionId:f.connection.id})
 const caller=await f.app.prepareConversation(f.owner,{...source,conversation:{...source.conversation,targetReferences:[selected.requestId]}});await f.execute(caller);assert.equal(requests.at(-1)!.authorization,'Bearer instruction-production-material')
 const work=await instructionTask(f,source,[selected.requestId],active),task=await work.create(),configuration=(await f.app.taskTargets(f.owner,{taskId:task.id})).configuration
 assert.deepEqual(configuration,{taskId:task.id,version:1,targets:[selected.target]})
 const prepared=await prepareInstructionTask(f,task,active),run=await prepared.prepare();await prepared.runs.claim(f.owner,{runId:run.id});await f.execute({id:run.id,roleId:active.id,sessionId:prepared.sessionId})
 assert.equal(requests.at(-1)!.authorization,'Bearer employee-target-material')
 const fixed=(await pool.query('select value from teloa_application_run_bindings where owner_id=$1 and run_id=$2',[f.owner,run.id])).rows[0].value
 assert.equal(fixed[0].credentialId,credential.id);assert.equal(fixed[0].connection.id,f.second.id)
 assert.ok(!JSON.stringify(configuration).includes('credential'),'目标配置不携带账号或凭据')
})
test('原指令本人任务并发创建只保存一次；修改目标和丢回包重试不覆盖当前配置或已准备运行',async()=>{
 const f=await instructionTargetFixture(),source=f.input(),selected=await f.select(source.sessionId,f.second.id),work=await instructionTask(f,source,[selected.requestId])
 const [task,replay]=await Promise.all([work.create(),work.create()]);assert.equal(task.id,replay.id)
 const prepared=await prepareInstructionTask(f,task),run=await prepared.prepare()
 const next=await f.app.saveTaskTargets(f.owner,{requestId:randomUUID(),taskId:task.id,expectedTaskVersion:task.version,expectedVersion:1,targets:[{application:'example.apps/logs',connectionId:f.connection.id}]})
 assert.equal((await work.create()).id,task.id);assert.deepEqual((await f.app.taskTargets(f.owner,{taskId:task.id})).configuration,next)
 await prepared.runs.claim(f.owner,{runId:run.id});await f.execute({id:run.id,roleId:null,sessionId:prepared.sessionId});assert.equal(requests.at(-1)!.authorization,'Bearer instruction-production-material')
 assert.equal((await prepared.prepare()).id,run.id)
 const caller=await f.app.prepareConversation(f.owner,{...source,conversation:{...source.conversation,targetReferences:[selected.requestId]}});await f.execute(caller);assert.equal(requests.at(-1)!.authorization,'Bearer instruction-production-material','任务先创建，原指令随后准备也使用同一引用身份')
})
test('明确任务目标缺少员工许可或绑定时保留待配置任务，不忽略目标也不借本人默认账号',async()=>{
 for(const missing of ['permission','binding'] as const){
  const f=await instructionTargetFixture(),source=f.input(),selected=await f.select(source.sessionId,f.second.id),employee=await f.employee('尚待配置目标员工');await f.bind(employee)
  const binding=await f.app.saveBinding(f.owner,{requestId:randomUUID(),expectedVersion:0,subject:{kind:'employee',id:employee.id},connectionId:f.second.id,credentialId:f.secondCredential.id,state:'active'})
  // 无应用权限仍可就绪；有其他连接权限不能把本条明确目标改成该连接。
  const active=missing==='permission'?(await f.lifecycle.change(f.owner,{roleId:employee.id,expectedVersion:employee.version,action:'resume',reason:'只执行已有能力'})).role:await f.enable(employee,[f.grant(),f.grant('search','{}',f.second.id)])
  if(missing==='binding')await f.app.saveBinding(f.owner,{requestId:randomUUID(),expectedVersion:binding.version,subject:binding.subject,connectionId:binding.connectionId,credentialId:binding.credentialId,state:'revoked'})
  const work=await instructionTask(f,source,[selected.requestId],active),task=await work.create(),before=requests.length,prepared=await prepareInstructionTask(f,task,active)
  if(missing==='permission')await assert.rejects(prepared.runs.preparationTarget(f.owner,{taskId:task.id,expectedTaskVersion:task.version}),{code:'teloa/dependency-unavailable'})
  await assert.rejects(prepared.prepare(),{code:missing==='permission'?'teloa/dependency-unavailable':'teloa/forbidden'});assert.equal(requests.length,before)
  assert.deepEqual((await f.app.taskTargets(f.owner,{taskId:task.id})).configuration.targets,[selected.target]);assert.equal((await work.create()).id,task.id)
  assert.equal((await pool.query('select count(*)::int n from teloa_task_runs where owner_id=$1',[f.owner])).rows[0].n,0)
 }
})
test('本人任务的明确目标不能在执行工具清单为空时被忽略',async()=>{
 const f=await instructionTargetFixture(),source=f.input(),selected=await f.select(source.sessionId,f.second.id),work=await instructionTask(f,source,[selected.requestId]),task=await work.create(),prepared=await prepareInstructionTask(f,task)
 await assert.rejects(prepared.runs.prepareOwner(f.owner,{...prepared.request,executor:task.executor},{allowedTools:[],argumentRules:[]}),{code:'teloa/dependency-unavailable'})
 assert.equal((await pool.query('select count(*)::int n from teloa_task_runs where owner_id=$1',[f.owner])).rows[0].n,0)
})
test('原生批量汇报携带同一明确目标，各员工使用专属账号，缺失绑定独立失败且不回退',{timeout:60000},async t=>{
 const f=await instructionTargetFixture(),native=await loopWorkFixture(t,true),source=native.agent
 await initializeConversationWork(pool)
 const employees:Array<{role:DigitalRole;credentialId:string;token:string;binding:Awaited<ReturnType<typeof f.bind>>}>=[]
 for(let i=0;i<3;i++){
  const employee=await f.employee('汇报员工'+i);await f.bind(employee)
  const token='report-employee-'+i,credential=await f.app.saveCredential(f.owner,{requestId:randomUUID(),expectedVersion:0,connectionId:f.second.id,name:'汇报专属账号'+i,upstreamSubject:'report-account-'+i,action:'replace',accountConfirmed:true,material:{token}})
  const binding=await f.app.saveBinding(f.owner,{requestId:randomUUID(),expectedVersion:0,subject:{kind:'employee',id:employee.id},connectionId:f.second.id,credentialId:credential.id,state:'active'})
  const role=await f.enable(employee,[f.grant(),f.grant('search','{}',f.second.id)])
  await f.app.saveDefault(f.owner,{requestId:randomUUID(),expectedVersion:0,subject:{kind:'employee',id:role.id},connectionId:f.connection.id})
  employees.push({role,credentialId:credential.id,token,binding})
 }
 const unavailable=employees[2]!
 await f.app.saveBinding(f.owner,{requestId:randomUUID(),expectedVersion:unavailable.binding.version,subject:unavailable.binding.subject,connectionId:f.second.id,credentialId:unavailable.credentialId,state:'revoked'})
 const selected=await f.select(source.id,f.second.id),text='请所有同事分别通过所选生产连接核对最新日志并汇报依据 '+encodeApplicationTargetReference(selected.requestId)
 native.stageUserInstruction(text)
 const locks=new Pool({connectionString:pool.options.connectionString,max:1});t.after(()=>locks.end())
 const sessionIds=new Map<string,string>(),inspect=async(actor:string,sessionId:string)=>{if(!sessionIds.has(sessionId))sessionIds.set(sessionId,randomUUID());return {ownerId:actor,sessionId,id:sessionIds.get(sessionId)!,status:'ready'}}
 const work=new ConversationWorkService(pool,identity.now,async(actor,sessionId)=>({...await inspect(actor,sessionId),submitted:true}),undefined,async()=>['general'],locks),tasks=new TaskService(pool,identity),links=new ObjectConversationService(pool,inspect,identity.now)
 const runs=new TaskRunService(pool,identity,inspect,{allowedTools:[],roleGrants:{validate:(rules,_knowledge,context)=>validateApplicationGrants(context.db,f.owner,{kind:'employee',id:context.role.id},rules),recheck:async()=>{}}})
 let allowed=false,claims=0;const approvals:string[]=[]
 native.ctx.provide('approval',{request:async(input:{reason:string})=>{approvals.push(input.reason);return allowed?'allowed-once':'rejected'}})
 const dispatch=applicationNativeDispatch({owner:f.owner,work,tasks,runs,links,now:identity.now,onClaim:()=>claims++})
 const ports:ConversationWorkToolsPorts={owner:f.owner,conversation:async sessionId=>({ownerId:f.owner,sessionId,status:'ready'}),readTaskPolicy:async()=>null,isRoleConversation:async()=>false,context:async()=>null,freeze:async()=>null,scopes:async()=>['general'],roles:()=>f.roles.list(f.owner,{}),dispatch:(input,signal,revalidate)=>dispatch.dispatch(input,signal,revalidate),status:(sessionId,requestId)=>requestId?dispatch.status(sessionId,requestId):dispatch.list(sessionId),stop:(sessionId,requestId,signal)=>dispatch.stop(sessionId,requestId,signal),facts:async()=>({}),data:async()=>({}),now:identity.now}
 registerConversationWorkTools(native.ctx,ports)
 const call=()=>native.callTool('teloa_work_collect_reports',{scope:'general',title:'核对指定生产连接',goal:'每位员工核对并给出依据'},AbortSignal.timeout(20000))
 const before=requests.length
 assert.equal((await call()).isError,true);assert.equal((await tasks.list(f.owner,{})).length,0)
 assert.equal((await pool.query('select conversation_id from teloa_application_conversation_target_references where owner_id=$1 and id=$2',[f.owner,selected.requestId])).rows[0].conversation_id,null)
 assert.ok(approvals[0]!.includes(encodeApplicationTargetReference(selected.requestId)))
 allowed=true
 const accepted=await call();assert.equal(accepted.isError,false,JSON.stringify(accepted))
 const status=JSON.parse(accepted.value as string) as ConversationWorkStatus
 assert.equal(status.members.length,3);assert.equal(status.counts.failed,1);assert.equal(claims,2);assert.equal(requests.length,before)
 assert.equal(status.members.find(member=>member.roleId===unavailable.role.id)!.status,'failed')
 const fixed=(await work.get(f.owner,{sessionId:source.id,requestId:status.requestId}))!;assert.equal(fixed.sourceText,text)
 for(const member of status.members){
  assert.ok(member.task)
  const targets=(await f.app.taskTargets(f.owner,{taskId:member.task.id})).configuration
  assert.deepEqual(targets.targets,[selected.target]);assert.equal(targets.version,1);assert.ok(!JSON.stringify(targets).includes('credential'))
  if(member.roleId===unavailable.role.id){assert.equal(member.run,undefined);continue}
  assert.ok(member.run)
  const who=employees.find(item=>item.role.id===member.roleId)!,caller={id:member.run.id,roleId:member.roleId,sessionId:member.run.sessionId}
  await f.execute(caller);assert.equal(requests.at(-1)!.authorization,'Bearer '+who.token)
  const binding=(await pool.query('select value from teloa_application_run_bindings where owner_id=$1 and run_id=$2',[f.owner,member.run.id])).rows[0].value[0]
  assert.equal(binding.connection.id,f.second.id);assert.equal(binding.credentialId,who.credentialId)
 }
 const saved=await tasks.list(f.owner,{}),replayed=await call();assert.equal(replayed.isError,false,JSON.stringify(replayed));assert.deepEqual(await tasks.list(f.owner,{}),saved);assert.equal(claims,2);assert.equal(requests.length,before+2)
 const revoked=employees[0]!,member=status.members.find(member=>member.roleId===revoked.role.id)!
 await f.app.saveBinding(f.owner,{requestId:randomUUID(),expectedVersion:revoked.binding.version,subject:revoked.binding.subject,connectionId:f.second.id,credentialId:revoked.credentialId,state:'revoked'})
 await assert.rejects(f.execute({id:member.run!.id,roleId:member.roleId,sessionId:member.run!.sessionId}),{code:'teloa/forbidden'});assert.equal(requests.length,before+2,'已准备的汇报也必须遵守当前撤权，不切回默认连接')
 assert.equal(native.adapter.requests.length,0,'只验证原生交办、实际准备领取和HTTP身份，不声称模型已完成汇报')
})
for(const mode of ['inherit','select','cleared','not-created','missing-binding','missing-permission','legacy','legacy-select','legacy-cleared','legacy-not-created','legacy-missing-binding','legacy-missing-permission','legacy-existing','legacy-prepared','legacy-claimed','legacy-manual','legacy-no-targets'] as const)test('原生改派应用目标和实际员工HTTP身份：'+mode,{timeout:60000},async t=>{
 const legacy=mode.startsWith('legacy'),cleared=mode.endsWith('cleared'),notCreated=mode.endsWith('not-created'),missing=mode.includes('missing'),noTargets=mode==='legacy-no-targets'
 const f=await instructionTargetFixture(),native=await loopWorkFixture(t,true),scope='SOC',newSessionId=native.agent.id,oldSessionId='original-'+randomUUID()
 await initializeBusinessSpaces(pool);await new BusinessSpaceService(pool,identity).ensurePersonal(f.owner);await initializeBusinessConversationBindings(pool);await initializeBusinessReassignments(pool)
 const people:Array<{role:DigitalRole;production:Awaited<ReturnType<typeof f.bind>>;tokens:Map<string,string>}>=[]
 for(const name of ['原目标员工','改派接手员工']){
  const employee=await f.employee(name,[scope]),tokens=new Map<string,string>();let production:Awaited<ReturnType<typeof f.bind>>|undefined
  for(const connection of [f.connection,f.second]){
   const token='reassignment-'+employee.id+'-'+connection.id,credential=await f.app.saveCredential(f.owner,{requestId:randomUUID(),expectedVersion:0,connectionId:connection.id,name,upstreamSubject:employee.id+'-account',action:'replace',accountConfirmed:true,material:{token}})
   const binding=await f.app.saveBinding(f.owner,{requestId:randomUUID(),expectedVersion:0,subject:{kind:'employee',id:employee.id},connectionId:connection.id,credentialId:credential.id,state:'active'});tokens.set(connection.id,token)
   if(connection.id===f.second.id)production=binding
  }
  const role=await f.enable(employee,mode.endsWith('missing-permission')&&name==='改派接手员工'?[f.grant()]:[f.grant(),f.grant('search','{}',f.second.id)])
  await f.app.saveDefault(f.owner,{requestId:randomUUID(),expectedVersion:0,subject:{kind:'employee',id:role.id},connectionId:f.connection.id})
  people.push({role,production:production!,tokens})
 }
 const old=people[0]!,next=people[1]!,sessions=new Map<string,Conversation>(),locks=new Pool({connectionString:pool.options.connectionString,max:1});t.after(()=>locks.end())
 const runIds=new Map<string,string>(),inspect=async(actor:string,sessionId:string)=>{if(!runIds.has(sessionId))runIds.set(sessionId,randomUUID());return {ownerId:actor,sessionId,id:runIds.get(sessionId)!,status:'ready'}}
 for(const sessionId of [oldSessionId,newSessionId]){
  const requestId=randomUUID(),now=identity.now(),conversation:Conversation={id:randomUUID(),ownerId:f.owner,title:'日常核对',scopeIds:['general'],version:1,status:'ready',sessionId,requestedSessionId:sessionId,requestId,createdAt:now};sessions.set(sessionId,conversation);runIds.set(sessionId,conversation.id)
  await pool.query('insert into teloa_conversation_work_contexts values($1,$2,$3,null,1,true)',[f.owner,sessionId,scope])
  await pool.query("insert into teloa_business_conversation_bindings(owner_id,request_id,kind,title,scope_id,session_id,created_at,updated_at) values($1,$2,'daily',$3,$4,$5,$6,$6)",[f.owner,requestId,conversation.title,scope,sessionId,now])
 }
 const work=new ConversationWorkService(pool,identity.now,async(actor,sessionId)=>({...await inspect(actor,sessionId),submitted:true}),undefined,async()=>[scope],locks),tasks=new TaskService(pool,identity)
 const bindings=new BusinessConversationBindingService(pool,identity,{drafts:{begin:async()=>assert.fail('日常会话不创建搭建草稿'),get:async()=>assert.fail('日常会话不读取搭建草稿')},conversations:{bySession:async(actor,id)=>{assert.equal(actor,f.owner);const current=sessions.get(id);assert.equal(current?.status,'ready');return {...current!,status:'ready' as const}}},contexts:work})
 const service=new BusinessReassignmentService(pool,identity.now,work,bindings),oldEmployee={roleId:old.role.id,roleVersion:old.role.version},selected=await f.select(oldSessionId,f.second.id,oldEmployee),oldRequestId=randomUUID()
 const original=await work.reserve(f.owner,{requestId:oldRequestId,sessionId:oldSessionId,messageId:randomUUID(),messageSeq:1,kind:'task',scope,title:'核对指定日志',goal:'保留依据',sourceText:encodeEmployeeMention(oldEmployee)+' 请核对 '+(noTargets?'获准日志':encodeApplicationTargetReference(selected.requestId)),roleId:old.role.id,expectedRoleVersion:old.role.version})
 const oldTask=notCreated?undefined:await tasks.createForConversation(f.owner,{sessionId:oldSessionId,requestId:oldRequestId,roleId:old.role.id})
 if(cleared)await f.app.saveTaskTargets(f.owner,{requestId:randomUUID(),taskId:oldTask!.id,expectedTaskVersion:oldTask!.version,expectedVersion:1,targets:[]})
 let currentRequestId=oldRequestId,currentSessionId=oldSessionId,legacyHash:string|undefined,existingTask:WorkTask|undefined
 let existingExecution:Awaited<ReturnType<typeof prepareInstructionTask>>|undefined,existingRun:Awaited<ReturnType<TaskRunService['prepare']>>|undefined
 if(legacy){
  const instruction={requestId:randomUUID(),sessionId:newSessionId,messageId:randomUUID(),messageSeq:1,sourceText:'旧本人改派',selection:{oldRequestId,newRoleId:next.role.id,expectedNewRoleVersion:next.role.version}},input={oldRequestId,instruction},approved=await service.prepare(f.owner,input,async()=>{})
  await work.stop(f.owner,{sessionId:oldSessionId,requestId:oldRequestId});await service.commit(f.owner,input,approved,async()=>{})
  if(['legacy-existing','legacy-prepared','legacy-claimed','legacy-manual','legacy-no-targets'].includes(mode)){
   existingTask=await tasks.createForConversation(f.owner,{sessionId:newSessionId,requestId:instruction.requestId,roleId:next.role.id})
   if(mode!=='legacy-existing'){
    existingExecution=await prepareInstructionTask(f,existingTask,next.role);existingRun=await existingExecution.prepare()
    if(mode==='legacy-claimed')existingRun=(await existingExecution.runs.claim(f.owner,{runId:existingRun.id})).run
   }
   // 构造旧格式已有 Task：当时未记录明确目标，不修改正文或原请求指纹。
   await pool.query('delete from teloa_task_application_targets where owner_id=$1 and task_id=$2',[f.owner,existingTask.id])
   if(existingRun)await pool.query('delete from teloa_task_run_application_targets where owner_id=$1 and run_id=$2',[f.owner,existingRun.id])
  }
  const {applicationTargets,snapshotHash,...body}=approved,record=fixedReassignmentSnapshot(body)
  await pool.query('update teloa_conversation_work_successors set snapshot=$3,snapshot_hash=$4 where owner_id=$1 and new_request_id=$2',[f.owner,instruction.requestId,JSON.stringify(record),record.snapshotHash])
  if(notCreated)await pool.query('update teloa_application_conversation_target_references set conversation_id=null where owner_id=$1 and id=$2',[f.owner,selected.requestId])
  legacyHash=record.snapshotHash;currentRequestId=instruction.requestId;currentSessionId=newSessionId
  const replay=()=>tasks.createForConversation(f.owner,{sessionId:currentSessionId,requestId:currentRequestId,roleId:next.role.id})
  if(existingTask){
   assert.equal((await replay()).id,existingTask.id,'已有 Task 回执保留，但不能因此取得新的执行许可')
   if(existingExecution&&existingRun){
    const priorBindings=(await pool.query('select * from teloa_application_run_bindings where owner_id=$1 and run_id=$2',[f.owner,existingRun.id])).rows,before=requests.length,caller={id:existingRun.id,roleId:next.role.id,sessionId:existingRun.sessionId}
    assert.deepEqual(await existingExecution.prepare(),existingRun,'同请求只读原 Run，不重建或改写输入')
    if(noTargets){
     await existingExecution.runs.executionAdmission(f.owner,existingRun.id);assert.equal((await existingExecution.runs.claim(f.owner,{runId:existingRun.id})).dispatch,true)
     await f.execute(caller);assert.equal(requests.length,before+1);assert.equal(requests.at(-1)!.authorization,'Bearer '+next.tokens.get(f.connection.id))
     assert.equal((await f.app.taskTargets(f.owner,{taskId:existingTask.id})).configuration.version,0)
     assert.equal((await pool.query('select 1 from teloa_task_run_application_targets where owner_id=$1 and run_id=$2',[f.owner,existingRun.id])).rowCount,0,'旧无目标记录不静默回填')
     assert.equal((await service.readReceiptForRequest(f.owner,currentRequestId))!.snapshotHash,legacyHash);return
    }
    await assert.rejects(existingExecution.runs.executionAdmission(f.owner,existingRun.id),{code:'teloa/dependency-unavailable'})
    if(existingRun.state==='prepared')await assert.rejects(existingExecution.runs.claim(f.owner,{runId:existingRun.id}),{code:'teloa/dependency-unavailable'})
    else await assert.rejects(existingExecution.runs.toolPolicy(f.owner,{sessionId:existingRun.sessionId}),{code:'teloa/dependency-unavailable'})
    await assert.rejects(f.execute(caller),{code:'teloa/dependency-unavailable'});assert.equal(requests.length,before)
    assert.deepEqual(await existingExecution.runs.get(f.owner,{runId:existingRun.id}),existingRun);assert.deepEqual((await pool.query('select * from teloa_application_run_bindings where owner_id=$1 and run_id=$2',[f.owner,existingRun.id])).rows,priorBindings)
    if(mode==='legacy-manual'){
     await f.app.saveTaskTargets(f.owner,{requestId:randomUUID(),taskId:existingTask.id,expectedTaskVersion:existingTask.version,expectedVersion:0,targets:[selected.target]})
     await assert.rejects(existingExecution.runs.claim(f.owner,{runId:existingRun.id}),{code:'teloa/dependency-unavailable'});await assert.rejects(f.execute(caller),{code:'teloa/dependency-unavailable'})
     await existingExecution.runs.withdraw(f.owner,{runId:existingRun.id})
     const fresh=await prepareInstructionTask(f,existingTask,next.role);await fresh.runs.preparationTarget(f.owner,{taskId:existingTask.id,expectedTaskVersion:existingTask.version});const run=await fresh.prepare()
     const evidence=(await pool.query('select value from teloa_task_run_application_targets where owner_id=$1 and run_id=$2',[f.owner,run.id])).rows[0].value
     assert.deepEqual(evidence,{taskId:existingTask.id,version:1,targets:[selected.target]})
     await f.app.saveTaskTargets(f.owner,{requestId:randomUUID(),taskId:existingTask.id,expectedTaskVersion:existingTask.version,expectedVersion:1,targets:[{application:selected.target.application,connectionId:f.connection.id}]})
     assert.equal((await fresh.runs.claim(f.owner,{runId:run.id})).dispatch,true)
     await f.execute({id:run.id,roleId:next.role.id,sessionId:run.sessionId});assert.equal(requests.at(-1)!.authorization,'Bearer '+next.tokens.get(f.second.id));assert.equal(requests.length,before+1)
     assert.equal((await existingExecution.runs.get(f.owner,{runId:existingRun.id})).inputText,existingRun.inputText)
     assert.equal((await service.readReceiptForRequest(f.owner,currentRequestId))!.snapshotHash,legacyHash)
     await pool.query('update teloa_task_run_application_targets set value=jsonb_set(value,\'{taskId}\',to_jsonb($3::text)) where owner_id=$1 and run_id=$2',[f.owner,run.id,randomUUID()])
     await assert.rejects(fresh.runs.executionAdmission(f.owner,run.id),{code:'teloa/storage-corrupt'});await assert.rejects(f.execute({id:run.id,roleId:next.role.id,sessionId:run.sessionId}),{code:'teloa/storage-corrupt'});assert.equal(requests.length,before+1)
     return
    }
    if(mode==='legacy-claimed'){
     await f.app.saveTaskTargets(f.owner,{requestId:randomUUID(),taskId:oldTask!.id,expectedTaskVersion:oldTask!.version,expectedVersion:1,targets:[]})
     await assert.rejects(f.execute(caller),{code:'teloa/dependency-unavailable'});assert.equal(requests.length,before,'清空当前来源配置不能复活缺少依据的旧 Run')
     const stopped=await existingExecution.runs.requestStop(f.owner,{runId:existingRun.id});assert.ok(stopped.stopRequestedAt);assert.equal(stopped.inputText,existingRun.inputText)
     const nextInstruction={...instruction,requestId:randomUUID(),messageId:randomUUID(),messageSeq:2,sourceText:'本人确认重新准备',selection:{...instruction.selection,oldRequestId:currentRequestId}},nextInput={oldRequestId:currentRequestId,instruction:nextInstruction},fixed=await service.prepare(f.owner,nextInput,async()=>{})
     await work.stop(f.owner,{sessionId:currentSessionId,requestId:currentRequestId});await assert.rejects(service.commit(f.owner,nextInput,fixed,async()=>{}),{code:'teloa/conflict'})
     assert.equal(await service.readReceiptForRequest(f.owner,nextInstruction.requestId),null,'在途资源尚无结清证明，重新确认不能绕过')
     return
    }
   }else{
    const prepared=await prepareInstructionTask(f,existingTask,next.role)
    await assert.rejects(prepared.runs.preparationTarget(f.owner,{taskId:existingTask.id,expectedTaskVersion:existingTask.version}),{code:'teloa/dependency-unavailable'})
    await assert.rejects(prepared.prepare(),{code:'teloa/dependency-unavailable'})
    assert.equal((await prepared.runs.list(f.owner,{taskId:existingTask.id})).length,0)
   }
  }else await assert.rejects(replay(),{code:'teloa/dependency-unavailable'})
 }
 const override=mode.endsWith('select')?await f.select(newSessionId,f.connection.id):undefined
 native.stageUserInstruction((legacy?'请核对旧改派当前可验证的应用目标，保留改派接手员工重新准备工作':'请把原任务改派给改派接手员工')+(override?'，改用本次选择的连接 '+encodeApplicationTargetReference(override.requestId):'，保留原任务的连接配置'))
 if(mode.endsWith('missing-binding'))await f.app.saveBinding(f.owner,{requestId:randomUUID(),expectedVersion:next.production.version,subject:next.production.subject,connectionId:f.second.id,credentialId:next.production.credentialId,state:'revoked'})
 const runs=new TaskRunService(pool,identity,inspect,{allowedTools:[],roleGrants:{validate:(rules,_knowledge,context)=>validateApplicationGrants(context.db,f.owner,{kind:'employee',id:context.role.id},rules),recheck:async()=>{}}}),links=new ObjectConversationService(pool,inspect,identity.now)
 let claims=0,allowed=false;const approvals:string[]=[]
 const dispatch=applicationNativeDispatch({owner:f.owner,work,tasks,runs,links,now:identity.now,onClaim:()=>claims++}),reassignment=new BusinessReassignmentDispatch({owner:f.owner,reassignments:service,work:dispatch,attestReassignmentRuns:async(_owner,targets)=>{for(const run of targets.targets[0]!.runs)assert.equal((await runs.get(f.owner,{runId:run.id})).state,'withdrawn')},dispatch:(...args)=>dispatch.dispatch(...args)})
 native.ctx.provide('approval',{request:async(input:{reason:string})=>{approvals.push(input.reason);return allowed?'allowed-once':'rejected'}})
 registerBusinessReassignmentTools(native.ctx,{owner:f.owner,conversation:async sessionId=>({ownerId:f.owner,sessionId,status:'ready'}),readTaskPolicy:async()=>null,isRoleConversation:async()=>false,isTaskConversation:async()=>false,isBuilder:async()=>false,isPendingDaily:async()=>false,prepare:(input,revalidate)=>service.prepare(f.owner,input,revalidate),supersede:(...args)=>reassignment.supersede(...args)})
 const call=()=>native.callTool(businessReassignmentToolName,{oldRequestId:currentRequestId,newRoleId:next.role.id,expectedNewRoleVersion:next.role.version},AbortSignal.timeout(20000)),before=requests.length
 const historicalTasks=(oldTask?1:0)+(existingTask?1:0)
 assert.equal((await call()).isError,true);assert.equal((await tasks.list(f.owner,{})).length,historicalTasks);assert.equal((await work.get(f.owner,{sessionId:currentSessionId,requestId:currentRequestId}))!.stoppedAt,null)
 assert.ok(approvals[0]!.includes('applicationTargets'));if(!cleared)assert.ok(approvals[0]!.includes(f.second.id));if(legacy){assert.ok(approvals[0]!.includes('旧改派未保存应用目标依据'));assert.ok(approvals[0]!.includes('不修改旧回执'))}if(override){assert.ok(approvals[0]!.includes(f.connection.id));assert.equal((await pool.query('select conversation_id from teloa_application_conversation_target_references where owner_id=$1 and id=$2',[f.owner,override.requestId])).rows[0].conversation_id,null)}
 if(!oldTask)assert.equal((await pool.query('select conversation_id from teloa_application_conversation_target_references where owner_id=$1 and id=$2',[f.owner,selected.requestId])).rows[0].conversation_id,null)
 allowed=true;const response=await call();assert.equal(response.isError,false,JSON.stringify(response))
 const status=JSON.parse(response.value as string) as ConversationWorkStatus,member=status.members[0]!,target=override?.target??selected.target,expectedTargets=cleared?[]:[target],connectionId=cleared?f.connection.id:target.connectionId
 assert.ok(member.task);assert.equal(member.roleId,next.role.id);assert.deepEqual((await f.app.taskTargets(f.owner,{taskId:member.task.id})).configuration.targets,expectedTargets)
 if(oldTask)assert.deepEqual((await f.app.taskTargets(f.owner,{taskId:oldTask.id})).configuration.targets,cleared?[]:[selected.target]);assert.equal((await work.get(f.owner,{sessionId:oldSessionId,requestId:oldRequestId}))!.sourceText,original.sourceText)
 if(legacy)assert.equal((await service.readReceiptForRequest(f.owner,currentRequestId))!.snapshotHash,legacyHash)
 if(existingRun){const withdrawn=await runs.get(f.owner,{runId:existingRun.id});assert.equal(withdrawn.state,'withdrawn');assert.equal(withdrawn.inputText,existingRun.inputText)}
 assert.equal(requests.length,before)
 if(missing){assert.equal(member.status,'failed');assert.equal(member.run,undefined);assert.equal(claims,0)}
 else{
  assert.ok(member.run);assert.equal(claims,1)
  await f.execute({id:member.run.id,roleId:next.role.id,sessionId:member.run.sessionId});assert.equal(requests.at(-1)!.authorization,'Bearer '+next.tokens.get(connectionId))
  const fixed=(await pool.query('select value from teloa_application_run_bindings where owner_id=$1 and run_id=$2',[f.owner,member.run.id])).rows[0].value[0];assert.equal(fixed.connection.id,connectionId)
 }
 const saved=await tasks.list(f.owner,{}),replay=await call();assert.equal(replay.isError,false,JSON.stringify(replay));assert.deepEqual(await tasks.list(f.owner,{}),saved);assert.equal(saved.length,historicalTasks+1);assert.equal(claims,missing?0:1)
 assert.equal(native.adapter.requests.length,0)
})
test('同一汇报的并发子任务共享原指令目标；重试不覆盖后来选择，另一条消息不能复用引用',async()=>{
 const f=await instructionTargetFixture(),roles:DigitalRole[]=[]
 for(const name of ['并发汇报甲','并发汇报乙']){const role=await f.employee(name);await f.bind(role);roles.push(await f.enable(role,[f.grant()]))}
 const source=f.input(),selected=await f.select(source.sessionId,f.second.id),report=await instructionReport(f,source,[selected.requestId],roles),before=requests.length
 const [first,second,replay]=await Promise.all([report.create(0),report.create(1),report.create(1)])
 assert.notEqual(first.id,second.id);assert.equal(replay.id,second.id)
 for(const task of [first,second])assert.deepEqual((await f.app.taskTargets(f.owner,{taskId:task.id})).configuration,{taskId:task.id,version:1,targets:[selected.target]})
 const claim=(await pool.query('select conversation_id from teloa_application_conversation_target_references where owner_id=$1 and id=$2',[f.owner,selected.requestId])).rows[0].conversation_id;assert.ok(claim)
 const changed=await f.app.saveTaskTargets(f.owner,{requestId:randomUUID(),taskId:first.id,expectedTaskVersion:first.version,expectedVersion:1,targets:[{application:'example.apps/logs',connectionId:f.connection.id}]})
 assert.equal((await report.create(0)).id,first.id);assert.deepEqual((await f.app.taskTargets(f.owner,{taskId:first.id})).configuration,changed)
 assert.deepEqual((await f.app.taskTargets(f.owner,{taskId:second.id})).configuration.targets,[selected.target])
 const next={...source,conversation:{...source.conversation,messageId:randomUUID(),seq:2}},other=await instructionReport(f,next,[selected.requestId],roles)
 await assert.rejects(other.create(0),{code:'teloa/conflict'})
 assert.equal((await pool.query('select conversation_id from teloa_application_conversation_target_references where owner_id=$1 and id=$2',[f.owner,selected.requestId])).rows[0].conversation_id,claim)
 assert.equal((await report.tasks.list(f.owner,{})).length,2);assert.equal(requests.length,before)
})
test('汇报目标冲突、跨会话或引用缺失时子任务与目标占用一起回滚，不产生无目标任务',async()=>{
 for(const mode of ['conflict','foreign','missing'] as const){
  const f=await instructionTargetFixture(),roles:DigitalRole[]=[]
  for(const name of ['失败汇报甲','失败汇报乙']){const role=await f.employee(name);await f.bind(role);roles.push(await f.enable(role,[f.grant()]))}
  const source=f.input(),selected=await f.select(mode==='foreign'?randomUUID():source.sessionId,f.second.id),second=mode==='conflict'?await f.select(source.sessionId,f.connection.id):undefined
  const refs=mode==='missing'?[randomUUID()]:second?[selected.requestId,second.requestId]:[selected.requestId],report=await instructionReport(f,source,refs,roles),before=requests.length
  for(let i=0;i<roles.length;i++)await assert.rejects(report.create(i),{code:mode==='conflict'?'teloa/conflict':'teloa/forbidden'})
  assert.equal((await report.tasks.list(f.owner,{})).length,0)
  assert.equal((await pool.query('select count(*)::int n from teloa_task_application_targets where owner_id=$1',[f.owner])).rows[0].n,0)
  assert.ok((await pool.query('select conversation_id from teloa_application_conversation_target_references where owner_id=$1',[f.owner])).rows.every(row=>row.conversation_id===null))
  assert.equal(requests.length,before)
 }
})
test('跨消息竞争同一引用只允许一个来源；冲突引用与任务创建在同一事务回滚',async()=>{
 const f=await instructionTargetFixture(),source=f.input(),selected=await f.select(source.sessionId,f.second.id),a=await instructionTask(f,source,[selected.requestId]),other={...source,conversation:{...source.conversation,messageId:randomUUID(),seq:2}},b=await instructionTask(f,other,[selected.requestId])
 const results=await Promise.allSettled([a.create(),b.create()]);assert.equal(results.filter(r=>r.status==='fulfilled').length,1)
 const rejected=results.find(r=>r.status==='rejected');assert.equal(rejected?.status==='rejected'?rejected.reason.code:null,'teloa/conflict')
 assert.equal((await pool.query('select count(*)::int n from teloa_tasks where owner_id=$1',[f.owner])).rows[0].n,1)
 const fresh=f.input(),one=await f.select(fresh.sessionId,f.connection.id),two=await f.select(fresh.sessionId,f.second.id),conflict=await instructionTask(f,fresh,[one.requestId,two.requestId])
 await assert.rejects(conflict.create(),{code:'teloa/conflict'})
 assert.ok((await pool.query('select conversation_id from teloa_application_conversation_target_references where owner_id=$1 and id=any($2::uuid[])',[f.owner,[one.requestId,two.requestId]])).rows.every(r=>r.conversation_id===null))
 assert.equal((await pool.query('select count(*)::int n from teloa_tasks where owner_id=$1',[f.owner])).rows[0].n,1)
 const cross=await instructionTask(f,f.input(),[one.requestId]);await assert.rejects(cross.create(),{code:'teloa/forbidden'})
 const missing=await instructionTask(f,f.input(),[randomUUID()]);await assert.rejects(missing.create(),{code:'teloa/forbidden'})
})
test('本人对话准备与另一条指令的任务创建竞争引用，只有一条指令成功且不会覆盖归属',async()=>{
 const f=await instructionTargetFixture(),source=f.input(),selected=await f.select(source.sessionId,f.second.id),work=await instructionTask(f,{...source,conversation:{...source.conversation,messageId:randomUUID(),seq:2}},[selected.requestId])
 const [conversation,task]=await Promise.allSettled([f.app.prepareConversation(f.owner,{...source,conversation:{...source.conversation,targetReferences:[selected.requestId]}}),work.create()])
 assert.equal([conversation,task].filter(r=>r.status==='fulfilled').length,1)
 const failed=[conversation,task].find(r=>r.status==='rejected');assert.equal(failed?.status==='rejected'?failed.reason.code:null,'teloa/conflict')
 const claim=(await pool.query('select conversation_id from teloa_application_conversation_target_references where owner_id=$1 and id=$2',[f.owner,selected.requestId])).rows[0].conversation_id
 if(conversation.status==='fulfilled')assert.equal(claim,conversation.value.id)
 else{assert.equal(task.status,'fulfilled');assert.deepEqual((await work.create()).id,task.status==='fulfilled'?task.value.id:null)}
})
test('单条指令目标优先于项目和本人默认；排队、并发重试及更改默认不串账号',async t=>{
 const f=await instructionTargetFixture(),input=f.input(),projects=new ProjectService(pool,identity),project=await projects.create(f.owner,{requestId:randomUUID(),fields:{scope:'general',title:'指令目标项目',goal:'验证实际调用身份',state:'planning',dueDate:null,links:[],references:[]}})
 const runtime=new ProjectRuntimeService(pool,identity,{inspect:async(_owner,sessionId)=>({sessionId,title:'本人会话',scope:'general',scopes:['general'],submitted:false,running:false,kind:'ordinary'})});t.after(()=>runtime.dispose())
 await runtime.bind(f.owner,{requestId:randomUUID(),sessionId:input.sessionId,projectId:project.id,expectedVersion:0,memoryMode:'off'})
 await f.app.saveProjectTargets(f.owner,{requestId:randomUUID(),projectId:project.id,expectedVersion:0,targets:[{application:'example.apps/logs',connectionId:f.second.id}]})
 const initial=await f.app.saveDefault(f.owner,{requestId:randomUUID(),expectedVersion:0,subject:{kind:'owner'},connectionId:f.second.id})
 const first=await f.select(input.sessionId,f.connection.id),second=await f.select(input.sessionId,f.second.id),explicit={...input,conversation:{...input.conversation,targetReferences:[first.requestId]}}
 assert.deepEqual(await f.app.selectConversationTarget(f.owner,first),first)
 await assert.rejects(f.app.selectConversationTarget(f.owner,{...first,target:second.target}),{code:'teloa/conflict'})
 const [caller,retry]=await Promise.all([f.app.prepareConversation(f.owner,explicit),f.app.prepareConversation(f.owner,explicit)]);assert.deepEqual(caller,retry)
 const queued=await f.app.prepareConversation(f.owner,{...input,conversation:{...input.conversation,messageId:randomUUID(),seq:2,targetReferences:[second.requestId]}})
 await f.app.saveDefault(f.owner,{requestId:randomUUID(),expectedVersion:initial.version,subject:{kind:'owner'},connectionId:f.connection.id})
 await f.execute(caller);assert.equal(requests.at(-1)!.authorization,'Bearer '+f.ownerToken)
 await f.execute(queued);assert.equal(requests.at(-1)!.authorization,'Bearer instruction-production-material')
 const next=await f.app.prepareConversation(f.owner,{...input,conversation:{...input.conversation,messageId:randomUUID(),seq:3}});await f.execute(next);assert.equal(requests.at(-1)!.authorization,'Bearer instruction-production-material','下一条无选择的消息读取项目默认')
 await assert.rejects(f.app.prepareConversation(f.owner,{...explicit,conversation:{...explicit.conversation,targetReferences:[second.requestId]}}),{code:'teloa/version-conflict'})
 await assert.rejects(f.app.prepareConversation(f.owner,{...explicit,conversation:{...explicit.conversation,messageId:randomUUID(),seq:4}}),{code:'teloa/conflict'})
 await assert.rejects(f.app.prepareConversation(f.owner,{...explicit,sessionId:randomUUID()}),{code:'teloa/forbidden'})
 await assert.rejects(f.app.prepareConversation(randomUUID(),explicit),{code:'teloa/forbidden'})
 const rows=(await pool.query('select * from teloa_application_conversation_target_references where owner_id=$1',[f.owner])).rows;assert.equal(rows.length,2);assert.deepEqual(new Set(rows.map(row=>row.conversation_id)),new Set([caller.id,queued.id]));assert.ok(!JSON.stringify(rows).includes(f.ownerToken))
})
test('明确目标只能选当前本人获准连接；冲突不部分固定，失效后不回退可用默认',async()=>{
 const f=await instructionTargetFixture(),input=f.input(),materialRead=f.app.materials.read
 f.app.materials.read=async()=>{throw Error('目标目录不能读取密钥')}
 assert.deepEqual(new Set((await f.app.conversationTargetCandidates(f.owner,{sessionId:input.sessionId})).candidates.map(c=>c.id)),new Set([f.connection.id,f.second.id]))
 const first=await f.select(input.sessionId,f.connection.id),second=await f.select(input.sessionId,f.second.id)
 f.app.materials.read=materialRead
 const conflict={...input,conversation:{...input.conversation,targetReferences:[first.requestId,second.requestId]}}
 await assert.rejects(f.app.prepareConversation(f.owner,conflict),{code:'teloa/conflict'})
 assert.equal((await pool.query('select count(*)::int n from teloa_application_conversation_contexts where owner_id=$1',[f.owner])).rows[0].n,0)
 assert.ok((await pool.query('select conversation_id from teloa_application_conversation_target_references where owner_id=$1',[f.owner])).rows.every(row=>row.conversation_id===null))
 await f.app.saveDefault(f.owner,{requestId:randomUUID(),expectedVersion:0,subject:{kind:'owner'},connectionId:f.connection.id})
 await f.app.saveCredential(f.owner,{requestId:randomUUID(),id:f.secondCredential.id,expectedVersion:f.secondCredential.version,connectionId:f.second.id,name:f.secondCredential.name,upstreamSubject:f.secondCredential.upstreamSubject,action:'revoke'})
 const chosen={...input,conversation:{...input.conversation,targetReferences:[second.requestId]}},caller=await f.app.prepareConversation(f.owner,chosen),before=requests.length
 assert.match(JSON.stringify(await f.app.describeConversation(f.owner,caller,{})),/unavailable/);await assert.rejects(f.execute(caller),{code:'teloa/dependency-unavailable'});assert.equal(requests.length,before)
 assert.deepEqual((await f.app.conversationTargetCandidates(f.owner,{sessionId:input.sessionId})).candidates.map(c=>c.id),[f.connection.id])
 await assert.rejects(f.select(input.sessionId,f.second.id),{code:'teloa/dependency-unavailable'})
 const good=await f.app.prepareConversation(f.owner,{...input,conversation:{...input.conversation,messageId:randomUUID(),seq:2,targetReferences:[first.requestId]}});await f.execute(good);assert.equal(requests.at(-1)!.authorization,'Bearer '+f.ownerToken)
 await f.app.saveOwnerPermissions(f.owner,{requestId:randomUUID(),expectedVersion:2,grants:[]})
 await assert.rejects(f.execute(good),{code:'teloa/version-conflict'});assert.deepEqual((await f.app.conversationTargetCandidates(f.owner,{sessionId:input.sessionId})).candidates,[])
})


async function employeeInstructionFixture(){
 const f=await instructionTargetFixture(),employee=await f.employee('原生选择员工');await f.bind(employee)
 const credential=await f.app.saveCredential(f.owner,{requestId:randomUUID(),expectedVersion:0,connectionId:f.second.id,name:'所选员工专属账号',upstreamSubject:'selected-employee',action:'replace',accountConfirmed:true,material:{token:'selected-employee-material'}})
 const binding=await f.app.saveBinding(f.owner,{requestId:randomUUID(),expectedVersion:0,subject:{kind:'employee',id:employee.id},connectionId:f.second.id,credentialId:credential.id,state:'active'})
 const active=await f.enable(employee,[f.grant('search','{}',f.second.id)]),reference={roleId:active.id,roleVersion:active.version}
 return {...f,active,reference,employeeBinding:binding}
}
test('员工应用候选取选用与授权交集，不合并本人或其他员工连接，也不读取密钥',async()=>{
 const f=await employeeInstructionFixture(),sessionId=randomUUID(),other=await f.employee('另一位员工');await f.bind(other)
 const second=await f.enable(other,[f.grant()]),context={sessionId,employee:f.reference}
 f.app.materials.read=async()=>{throw Error('候选、选择与输入准入不应读取密钥')}
 assert.deepEqual((await f.app.conversationTargetCandidates(f.owner,context)).candidates.map(row=>row.id),[f.second.id])
 assert.deepEqual((await f.app.conversationTargetCandidates(f.owner,{sessionId,employee:{roleId:second.id,roleVersion:second.version}})).candidates.map(row=>row.id),[f.connection.id])
 assert.equal((await f.app.conversationTargetCandidates(f.owner,{sessionId})).candidates.length,2)
 await f.app.saveOwnerPermissions(f.owner,{requestId:randomUUID(),expectedVersion:2,grants:[]})
 const selected=await f.select(sessionId,f.second.id,f.reference);await f.app.validateConversationTargetInput(f.owner,sessionId,[selected.requestId],f.reference)
 assert.deepEqual((await f.app.conversationTargetCandidates(f.owner,{sessionId})).candidates,[])
 await assert.rejects(f.select(sessionId,f.connection.id,f.reference),{code:'teloa/dependency-unavailable'})
 await assert.rejects(f.app.conversationTargetCandidates(f.owner,{sessionId,employee:{...f.reference,roleVersion:f.reference.roleVersion+1}}),{code:'teloa/version-conflict'})
 await assert.rejects(f.app.conversationTargetCandidates(randomUUID(),context),{code:'teloa/forbidden'})
 const unconfigured=await f.employee('未授权员工');assert.deepEqual((await f.app.conversationTargetCandidates(f.owner,{sessionId,employee:{roleId:unconfigured.id,roleVersion:unconfigured.version}})).candidates,[])
 const retired=await f.lifecycle.change(f.owner,{roleId:unconfigured.id,expectedVersion:unconfigured.version,action:'retire',reason:'离职验证'})
 await assert.rejects(f.app.conversationTargetCandidates(f.owner,{sessionId,employee:{roleId:retired.role.id,roleVersion:retired.role.version}}),{code:'teloa/forbidden'})
})
test('员工选择固定原输入与任务接手人，去掉或换掉员工不能占用引用或留下部分任务',async()=>{
 const f=await employeeInstructionFixture(),source=f.input(),selected=await f.select(source.sessionId,f.second.id,f.reference),other=await f.employee('不能替换的员工');await f.bind(other)
 const alternate=await f.enable(other,[f.grant()])
 for(const employee of [undefined,{roleId:alternate.id,roleVersion:alternate.version},{...f.reference,roleVersion:f.reference.roleVersion+1}])await assert.rejects(f.app.validateConversationTargetInput(f.owner,source.sessionId,[selected.requestId],employee),{code:'teloa/conflict'})
 await assert.rejects(f.app.prepareConversation(f.owner,{...source,conversation:{...source.conversation,targetReferences:[selected.requestId]}}),{code:'teloa/conflict'})
 for(const role of [undefined,alternate]){
  const attempt=await instructionTask(f,source,[selected.requestId],role,f.reference);await assert.rejects(attempt.create(),{code:'teloa/forbidden'})
 }
 const removed=await instructionTask(f,source,[selected.requestId],f.active);await assert.rejects(removed.create(),{code:'teloa/conflict'})
 assert.equal((await pool.query('select count(*)::int n from teloa_tasks where owner_id=$1',[f.owner])).rows[0].n,0)
 assert.equal((await pool.query('select count(*)::int n from teloa_task_application_targets where owner_id=$1',[f.owner])).rows[0].n,0)
 assert.equal((await pool.query('select conversation_id from teloa_application_conversation_target_references where owner_id=$1 and id=$2',[f.owner,selected.requestId])).rows[0].conversation_id,null)
 const work=await instructionTask(f,source,[selected.requestId],f.active,f.reference),task=await work.create()
 assert.deepEqual((await f.app.taskTargets(f.owner,{taskId:task.id})).configuration.targets,[selected.target]);assert.equal(task.assigneeRoleId,f.active.id)
})
test('员工组合输入固定员工专属账号；选择后撤销绑定阻止新输入及原运行，不回退本人连接',async()=>{
 const f=await employeeInstructionFixture(),source=f.input(),selected=await f.select(source.sessionId,f.second.id,f.reference),pending=await f.select(source.sessionId,f.second.id,f.reference)
 const work=await instructionTask(f,source,[selected.requestId],f.active,f.reference),task=await work.create(),prepared=await prepareInstructionTask(f,task,f.active),run=await prepared.prepare()
 await prepared.runs.claim(f.owner,{runId:run.id});const caller={id:run.id,roleId:f.active.id,sessionId:prepared.sessionId}
 await f.execute(caller);assert.equal(requests.at(-1)!.authorization,'Bearer selected-employee-material');const sent=requests.length
 await f.app.saveBinding(f.owner,{requestId:randomUUID(),expectedVersion:f.employeeBinding.version,subject:f.employeeBinding.subject,connectionId:f.second.id,credentialId:f.employeeBinding.credentialId,state:'revoked'})
 assert.deepEqual((await f.app.conversationTargetCandidates(f.owner,{sessionId:source.sessionId,employee:f.reference})).candidates,[])
 await assert.rejects(f.select(source.sessionId,f.second.id,f.reference),{code:'teloa/dependency-unavailable'})
 assert.deepEqual(await f.app.selectConversationTarget(f.owner,selected),selected,'旧保存回执不授予新的输入许可')
 const fresh=await f.select(source.sessionId,f.connection.id)
 await assert.rejects(f.app.validateConversationTargetInput(f.owner,source.sessionId,[fresh.requestId],f.reference),{code:'teloa/conflict'})
 await assert.rejects(f.app.validateConversationTargetInput(f.owner,source.sessionId,[pending.requestId],f.reference),{code:'teloa/dependency-unavailable'})
 await assert.rejects(f.app.validateConversationTargetInput(f.owner,source.sessionId,[selected.requestId],f.reference),{code:'teloa/conflict'})
 await assert.rejects(f.execute(caller),{code:'teloa/forbidden'});assert.equal(requests.length,sent)
})

for(const mentioned of [false,true])test(`浏览器原生${mentioned?'@员工组合':'本人'}输入选择目标，经真实工具交办与任务准备后，HTTP 使用实际执行人账号`,{timeout:90000},async t=>{
 const [{build},{fileURLToPath},{controllerAdmissionFixture,promptRequest},{createNativeProducerAdmissions},{createApplicationAccessHandler},{createOwnerApplicationCaller,applicationTargetInputBoundary},{createEmployeeMentionInputPreflight}]=await Promise.all([import('vite'),import('node:url'),import('../../harness-dsh/tests/fixtures/native-controller-admission.ts'),import('../../harness-dsh/src/native-producer-admission.ts'),import('../../harness-dsh/src/application-access.ts'),import('../../harness-dsh/src/application-conversation.ts'),import('../../harness-dsh/src/employee-mention-input.ts')])
 // @ts-expect-error 使用仓库已配置的浏览器驱动。
 const {loadPlaywright,launchOptions}=await import('../../client/ui-workbench/tests/fixtures/load-playwright.mjs')
 const f=await instructionTargetFixture(),native=await controllerAdmissionFixture(t),sessionId=native.agent.session.id
 const employee=await f.employee('浏览器指令接手人'),credential=await f.app.saveCredential(f.owner,{requestId:randomUUID(),expectedVersion:0,connectionId:f.second.id,name:'浏览器接手人账号',upstreamSubject:'browser-dispatch-employee',action:'replace',accountConfirmed:true,material:{token:'browser-employee-material'}})
 await f.app.saveBinding(f.owner,{requestId:randomUUID(),expectedVersion:0,subject:{kind:'employee',id:employee.id},connectionId:f.second.id,credentialId:credential.id,state:'active'})
 const active=await f.enable(employee,[f.grant('search','{}',f.second.id)]),reference={roleId:active.id,roleVersion:active.version}
 if(mentioned)await f.app.saveOwnerPermissions(f.owner,{requestId:randomUUID(),expectedVersion:2,grants:[f.grant()]})
 const resolveEmployee=(id:string,text:string)=>resolveConversationEmployeeMention({owner:f.owner,role:roleId=>f.roles.get(f.owner,roleId),context:async sessionId=>({sessionId,scopeId:'general',eligible:sessionId===id,fingerprint:'browser-scope'})},id,text)
 const ports={authorization:{owner:f.owner,conversation:async()=>({ownerId:f.owner,sessionId,status:'ready' as const}),readTaskPolicy:async()=>null,isRoleConversation:async()=>false,isTaskConversation:async()=>false,binding:async()=>undefined,context:async()=>null,scopes:async()=>[]},service:async()=>f.app,eligible:async()=>true,employeeMention:async()=>null,project:async()=>null}
 const exec={agent:native.agent,signal:AbortSignal.timeout(60000)},caller=createOwnerApplicationCaller(ports),handler=createApplicationAccessHandler(f.owner,async()=>f.app,undefined,async context=>{assert.equal(context.sessionId,sessionId);return applicationTargetInputBoundary(ports,exec,context.employee,resolveEmployee)})
 native.ctx.provide('teloaApplicationTargetInput',{prepare:async(_agent,ids,employee)=>{await applicationTargetInputBoundary(ports,exec,employee,resolveEmployee);await f.app.validateConversationTargetInput(f.owner,sessionId,ids,employee)}})
 native.ctx.provide('teloaEmployeeMentionInput',createEmployeeMentionInputPreflight({applies:async()=>true,resolve:resolveEmployee}))
 native.controller.requireInputAdmission();native.controller.installInputAdmission(createNativeProducerAdmissions({async withNewInput(_agent,_message,_binding,dispatch){dispatch()}}).controller)
 await f.app.saveDefault(f.owner,{requestId:randomUUID(),expectedVersion:0,subject:{kind:'owner'},connectionId:f.connection.id})
 const root=fileURLToPath(new URL('../../../',import.meta.url)),source=fileURLToPath(new URL('../../client/ui-workbench/src/client/application-target-source.ts',import.meta.url)),entryId=source.replace('application-target-source.ts','__instruction_target_fixture.ts')
 const [{createRequire},{readFile,readdir},{dirname,join,resolve},{dshFrontendBootStart,DSH_VERSION}]=await Promise.all([import('node:module'),import('node:fs/promises'),import('node:path'),import('../../client/ui-workbench/tests/fixtures/dsh-official.ts')])
 const clientRequire=createRequire(new URL('../../client/ui-workbench/package.json',import.meta.url)),official=createRequire(createRequire(join(root,'package.json')).resolve('@deepseek-ai/dsh/package.json')),frontend=join(dirname(official.resolve('@deepseek-ai/dsh-web-frontend/package.json')),'dist/assets')
 const frontendSource=await readFile(join(frontend,(await readdir(frontend)).find(name=>/^index-.*\.js$/.test(name))!),'utf8'),factory=frontendSource.match(/staticModules:([A-Za-z_$][\w$]*)\(\)/)?.[1],boot=dshFrontendBootStart(frontendSource);assert.ok(factory&&boot>0)
 const seedSource=frontendSource.slice(0,boot)+'\nexport const staticSeeds='+factory+'();',seedId='\0application-target-seeds',nativeModule=dirname(clientRequire.resolve('@deepseek-ai/dsh-client-ui-input-trigger/package.json'))
 assert.equal(JSON.parse(await readFile(join(nativeModule,'package.json'),'utf8')).version,DSH_VERSION)
 const nativeCode=await readFile(join(nativeModule,'lib/client.js'),'utf8')
 const entry=`import {staticSeeds as seeds} from 'application-target-static-seeds';import {applicationTargetSource} from ${JSON.stringify(source)};
 window.__ModuleLoader__={load:({id,factory})=>{seeds[id]=factory(id=>seeds[id])}};${nativeCode}
 const {Context}=seeds['@deepseek-ai/cordis'],{InputTriggerController}=seeds['@deepseek-ai/dsh-client-ui-input-trigger'];
 const sessionId=${JSON.stringify(sessionId)},ctx=new Context();let current=sessionId,selected,revision=0,generation=1,draft='';
 const call=async(endpoint,input)=>{const result=await window.invokeApplicationTarget(endpoint,input);if(!result.ok)throw Object.assign(Error(result.message),{code:result.code});return result.value};
 const source=applicationTargetSource({call,currentSession:()=>current,generation:()=>generation,draft:()=>draft}),controller=new InputTriggerController({actx:ctx,sessionId,roster:{sources:()=>[source],all:()=>[source]}});
 ctx.on('slash/input-insert-reference',request=>{selected=request.reference;return true});
 window.nativeTargets={track:text=>{draft=text;controller.track(text,text.length,{tier:'plain'},++revision)},clear:()=>{draft=''},menu:()=>controller.menu.getSnapshot(),pick:index=>controller.pick(source.name,index),selection:()=>selected,serialize:()=>controller.serializeReference(source.name,selected.ref,new AbortController().signal),change:()=>{current='another-session';generation++}};`
 const built=await build({configFile:false,root,logLevel:'error',plugins:[{name:'instruction-target-fixture',enforce:'pre',resolveId:(id,importer)=>id.endsWith('instruction-target-fixture')?entryId:id==='application-target-static-seeds'?seedId:importer===seedId&&id.startsWith('.')?resolve(frontend,id):null,load:id=>id===entryId?entry:id===seedId?seedSource:null}],define:{'process.env.NODE_ENV':'"development"'},build:{write:false,minify:false,target:'esnext',rollupOptions:{external:(id:string)=>id.startsWith('node:'),treeshake:{moduleSideEffects:false},output:{inlineDynamicImports:true}},lib:{entry:'instruction-target-fixture',name:'InstructionTargets',formats:['iife']}}}),bundle=Array.isArray(built)?built[0]:built;assert.ok(bundle&&'output'in bundle)
 const browser=await loadPlaywright().chromium.launch(launchOptions());t.after(()=>browser.close());const page=await browser.newPage();page.setDefaultTimeout(10000)
 const calls:{endpoint:string;input:any}[]=[],replies:string[]=[],errors:string[]=[];let drop=true
 page.on('pageerror',(error:Error)=>errors.push(error.message))
 await page.exposeFunction('invokeApplicationTarget',async(endpoint:string,input:unknown)=>{calls.push({endpoint,input});try{const value=await handler(endpoint,input,()=>{});replies.push(JSON.stringify(value));if(endpoint.endsWith('/select')&&drop){drop=false;throw Error('选择已保存但回包丢失')}return {ok:true,value}}catch(error){return {ok:false,message:(error as Error).message,code:(error as {code?:string}).code}}})
 await page.route('**/*',(route:any)=>route.fulfill({contentType:'text/html',body:'<!doctype html><html><meta charset="utf-8"><body>原生应用目标输入协议验收</body></html>'}));await page.goto('http://127.0.0.1:49318/instruction-targets')
 await page.addScriptTag({content:bundle.output.find(output=>output.type==='chunk')!.code})
 const prefix=mentioned?encodeEmployeeMention(reference)+' ':''
 assert.equal(calls.length,0,'未打开应用目标菜单前不读取目录');await page.evaluate((text:string)=>{(window as any).nativeTargets.track(text)},prefix+'@生产');await page.waitForFunction(()=>(window as any).nativeTargets.menu().groups.some((group:any)=>group.items.length===1))
 assert.match(await page.evaluate(()=>(window as any).nativeTargets.menu().groups[0].items[0].name),/本人生产连接/)
 await page.evaluate((text:string)=>{(window as any).nativeTargets.track(text)},prefix+'@生产连');await page.waitForFunction(()=>(window as any).nativeTargets.menu().groups[0]?.status==='ready')
 assert.equal(calls.filter(call=>call.endpoint.endsWith('/list')).length,1,'连续输入共享候选读取')
 await page.evaluate(()=>{(window as any).nativeTargets.pick(0)});assert.ok(await page.evaluate(()=>(window as any).nativeTargets.selection()))
 if(mentioned){assert.deepEqual(calls[0]!.input.employee,reference);await page.evaluate(()=>{(window as any).nativeTargets.clear()})}
 await assert.rejects(page.evaluate(()=>(window as any).nativeTargets.serialize()),/回包丢失/)
 const text=await page.evaluate(()=>(window as any).nativeTargets.serialize());assert.deepEqual(calls.filter(call=>call.endpoint.endsWith('/select')).map(call=>call.input.requestId),[calls.at(-1)!.input.requestId,calls.at(-1)!.input.requestId])
 await native.controller.prompt(promptRequest(native.agent,'browser-instruction-target',prefix+'查询生产 '+text),exec.signal)
 const instruction=native.agent.inbox.nextTurn[0]!;native.agent.session.append('turn/start',{turn:1});native.agent.session.append('user/message',instruction,{surfaceOp:'append'})
 if(mentioned)await assert.rejects(caller(exec),{code:'teloa/forbidden'})
 else{const fixed=await caller(exec);await f.execute(fixed);assert.equal(requests.at(-1)!.authorization,'Bearer instruction-production-material')}
 const [{registerConversationWorkTools},{ConversationWorkDispatch}]=await Promise.all([import('../../harness-dsh/src/conversation-work-tools.ts'),import('../../harness-dsh/src/conversation-work-dispatch.ts')])
 const tasks=new TaskService(pool,identity),ids=new Map<string,string>()
 const inspect=async(_owner:string,id:string)=>{if(!ids.has(id))ids.set(id,randomUUID());return {id:ids.get(id)!,ownerId:f.owner,sessionId:id,status:'ready'}}
 await initializeConversationWork(pool)
 const locks=new Pool({connectionString:container.getConnectionUri()});t.after(()=>locks.end())
 const work=new ConversationWorkService(pool,identity.now,async(owner,id)=>({...await inspect(owner,id),submitted:true}),undefined,undefined,locks),links=new ObjectConversationService(pool,inspect,identity.now),runs=new TaskRunService(pool,identity,inspect,{allowedTools:[],roleGrants:{validate:async(rules,_knowledge,context)=>validateApplicationGrants(context.db,f.owner,{kind:'employee',id:active.id},rules),recheck:async()=>{}}})
 const dispatch=new ConversationWorkDispatch({owner:f.owner,requests:work,tasks,boundTasks:{request:input=>tasks.requestForConversation(f.owner,input),create:input=>tasks.createForConversation(f.owner,input)},now:identity.now,
  link:input=>links.change(f.owner,{requestId:input.requestId,kind:'task',objectId:input.taskId,expectedObjectVersion:input.expectedTaskVersion,sessionId:input.sessionId,expectedLinkVersion:0,action:'link',sourceOnly:true}),runs:taskId=>runs.list(f.owner,{taskId}),result:async()=>undefined,publish:async()=>{},
  run:async(endpoint,input,signal)=>{
   signal.throwIfAborted()
   if(endpoint==='task-runs/prepare'){
    const request=input as {requestId:string;taskId:string;expectedTaskVersion:number},sessionId='task-run-'+request.requestId
    await links.change(f.owner,{requestId:randomUUID(),kind:'task',objectId:request.taskId,expectedObjectVersion:request.expectedTaskVersion,sessionId,expectedLinkVersion:0,action:'link'})
    return runs.prepare(f.owner,{...request,roleId:active.id,expectedRoleVersion:active.version,sessionId,expectedLinkVersion:1})
   }
   if(endpoint==='task-runs/start'){
    const claimed=await runs.claim(f.owner,input);if(claimed.dispatch)await f.execute({id:claimed.run.id,roleId:active.id,sessionId:claimed.run.sessionId})
    return claimed.run
   }
   assert.equal(endpoint,'task-runs/reconcile');return runs.get(f.owner,input)
  },
 })
 let approvals=0
 native.ctx.provide('approval',{request:async()=>{approvals++;return 'allowed-once'}})
 registerConversationWorkTools(native.ctx,{owner:f.owner,conversation:async()=>({ownerId:f.owner,sessionId,status:'ready'}),readTaskPolicy:async()=>null,isRoleConversation:async()=>false,isTaskConversation:async()=>false,context:async()=>null,freeze:async()=>null,scopes:async()=>['general'],roles:async()=>[active],now:identity.now,employeeDispatch:async(id,text,input)=>{const selection=await resolveEmployee(id,text);return selection?bindEmployeeMentionDispatch(selection,input):null},dispatch:(input,signal,verify)=>dispatch.dispatch(input,signal,verify),status:(id,requestId)=>requestId?dispatch.status(id,requestId):dispatch.list(id),stop:(id,requestId,signal)=>dispatch.stop(id,requestId,signal),facts:async()=>({}),data:async()=>({})})
 const delegate=()=>native.ctx.tools.execute({...exec,name:'teloa_work_dispatch',arguments:{scope:'general',title:'由指定员工查询生产',goal:'核对所选连接日志',...(mentioned?{}:{roleId:active.id,expectedRoleVersion:active.version})},callId:randomUUID() as never})
 const accepted=await delegate();assert.equal(accepted.isError,false,JSON.stringify(accepted));const receipt=JSON.parse(accepted.value as string)
 assert.equal(approvals,1);assert.equal(receipt.counts.failed,0,JSON.stringify(receipt));assert.equal(receipt.members.length,1);assert.equal(requests.at(-1)!.authorization,'Bearer browser-employee-material')
 const taskId=receipt.members[0].task.id;assert.deepEqual((await f.app.taskTargets(f.owner,{taskId})).configuration.targets,[{application:'example.apps/logs',connectionId:f.second.id}])
 const beforeRetry=requests.length;assert.equal((await delegate()).isError,false);assert.equal(requests.length,beforeRetry);assert.equal((await runs.list(f.owner,{taskId})).length,1)
 assert.ok(!replies.some(reply=>reply.includes('instruction-production-material')||reply.includes('browser-employee-material')||reply.includes(f.ownerToken)))
 await page.evaluate(()=>{(window as any).nativeTargets.change()});await assert.rejects(page.evaluate(()=>(window as any).nativeTargets.serialize()),/会话或连接已变化/)
 assert.deepEqual(errors,[])
})


test('不同数据库连接并发争用同一消息选择时仅一条指令占用，败者不留下快照',async t=>{
 const f=await instructionTargetFixture(),input=f.input(),selected=await f.select(input.sessionId,f.second.id),otherPool=new Pool({connectionString:container.getConnectionUri()});t.after(()=>otherPool.end())
 const other=new ApplicationAccessService(otherPool,new MarketContentStore(otherPool,identity),f.app.materials,identity),inputs=[input,{...input,conversation:{...input.conversation,messageId:randomUUID(),seq:2}}].map(row=>({...row,conversation:{...row.conversation,targetReferences:[selected.requestId]}}))
 const results=await Promise.allSettled([f.app.prepareConversation(f.owner,inputs[0]!),other.prepareConversation(f.owner,inputs[1]!)])
 assert.equal(results.filter(row=>row.status==='fulfilled').length,1);const loser=results.find(row=>row.status==='rejected');assert.equal(loser?.status==='rejected'?loser.reason.code:undefined,'teloa/conflict')
 const winner=results.find(row=>row.status==='fulfilled');assert.ok(winner?.status==='fulfilled');await f.execute(winner.value);assert.equal(requests.at(-1)!.authorization,'Bearer instruction-production-material')
 assert.equal((await pool.query('select count(*)::int n from teloa_application_conversation_contexts where owner_id=$1',[f.owner])).rows[0].n,1)
 assert.equal((await pool.query('select count(*)::int n from teloa_application_run_bindings where owner_id=$1',[f.owner])).rows[0].n,1)
})


test('Skill HTTP 共用单次指令明确目标，受独立 HTTP 范围与当前绑定约束',async()=>{
 const {skillHttpSource}=await import('../../contract/tests/fixtures/application-skill-http.ts'),{httpScope}=await import('../../contract/tests/fixtures/application-http-scope.ts'),{createSkillHttpApplicationPreparer}=await import('../../harness-dsh/src/application-skill-http.ts')
 const f=await ownerFixture({publicHttp:true}),source=skillHttpSource(),second=await f.app.saveConnection(f.owner,{requestId:randomUUID(),expectedVersion:0,libraryEntryId:f.entry.id,name:'技能指定生产连接',environment:'生产',baseUrl:f.connection.baseUrl,network:'public',state:'active'})
 const credential=await f.app.saveCredential(f.owner,{requestId:randomUUID(),expectedVersion:0,connectionId:second.id,name:'技能本人生产账号',upstreamSubject:'owner-skill-production',action:'replace',accountConfirmed:true,material:{token:'skill-instruction-material'}}),binding=await f.app.saveBinding(f.owner,{requestId:randomUUID(),expectedVersion:0,subject:{kind:'owner'},connectionId:second.id,credentialId:credential.id,state:'active'})
 await f.app.saveOwnerPermissions(f.owner,{requestId:randomUUID(),expectedVersion:1,grants:[f.connection,second].map(c=>({...f.grant('@http','{}',c.id),httpScope:JSON.stringify(httpScope())}))})
 await f.app.saveDefault(f.owner,{requestId:randomUUID(),expectedVersion:0,subject:{kind:'owner'},connectionId:f.connection.id})
 const input=f.input(),selected=await f.app.selectConversationTarget(f.owner,{requestId:randomUUID(),sessionId:input.sessionId,target:{application:'example.apps/logs',connectionId:second.id}}),run=await f.app.prepareConversation(f.owner,{...input,conversation:{...input.conversation,targetReferences:[selected.requestId]}})
 const args={skill:source.skill,application:'example.apps/logs',operation:'@http',parameters:JSON.stringify({method:'POST',path:'/search/jobs',query:{format:'json'},headers:{'x-tenant':'security'},body:{index:'security',query:'severity=high'}})},exec={name:'teloa_skill_http',callId:randomUUID(),arguments:args,signal:AbortSignal.timeout(10000)} as ToolExecution
 const ports={owner:f.owner,service:async()=>f.app,source:async()=>source,skillCaller:async()=>({sessionId:run.sessionId}),caller:async()=>run,visible:async()=>true,approvalPolicy:()=> 'ask'},prepare=createSkillHttpApplicationPreparer(ports),routed=localApplicationTransport()
 await executeApplicationCall({...ports,prepare},exec,routed);assert.equal(requests.at(-1)!.authorization,'Bearer skill-instruction-material')
 const before=requests.length;await assert.rejects(executeApplicationCall({...ports,prepare},{...exec,callId:randomUUID(),arguments:{...args,parameters:JSON.stringify({...JSON.parse(args.parameters),method:'DELETE'})}} as ToolExecution,routed),{code:'teloa/forbidden'})
 await f.app.saveBinding(f.owner,{requestId:randomUUID(),expectedVersion:binding.version,subject:binding.subject,connectionId:binding.connectionId,credentialId:binding.credentialId,state:'revoked'})
 await assert.rejects(executeApplicationCall({...ports,prepare},{...exec,callId:randomUUID()} as ToolExecution,routed),{code:'teloa/forbidden'});assert.equal(requests.length,before)
})
