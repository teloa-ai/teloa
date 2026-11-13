import {applicationOAuthServer} from '../../harness-dsh/tests/fixtures/application-oauth-server.ts'
import type {ApplicationOAuth} from '@teloa/contract'
import {initializeProjects,ProjectService} from '../src/work/projects.ts'
import {ProjectEmployeeService} from '../src/work/project-employees.ts'
import test,{before,after,type TestContext} from 'node:test'
import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {setTimeout as delay} from 'node:timers/promises'
import {PostgreSqlContainer,type StartedPostgreSqlContainer} from '@testcontainers/postgresql'
import {applicationCallAllowed,applicationCallToolName,applicationGrantRule,encodedForms,WorkError,type ApplicationOperationGrant,type DigitalRole,type ApplicationMcpCatalog,type WorkTask} from '@teloa/contract'
import {Pool} from './postgres-test-lifecycle.ts'
import {useLocalContainerRuntime} from './testcontainers-env.ts'
import {initializeMarketContents,MarketContentStore} from '../src/market/content-store.ts'
import {MarketLibraryService} from '../src/market/library.ts'
import {ApplicationAccessService,initializeApplicationAccess,validateApplicationGrants,applicationGrantCandidates} from '../src/work/application-access.ts'
import {initializeRoles,RoleService} from '../src/work/roles.ts'
import {initializeTasks,TaskService} from '../src/work/tasks.ts'
import {initializeObjectConversations,ObjectConversationService} from '../src/work/object-conversations.ts'
import {initializeTaskRuns,TaskRunService} from '../src/work/task-runs.ts'
import {initializeRoleLifecycle,RoleLifecycleService} from '../src/work/role-lifecycle.ts'
import {initializeCollaboration} from '../src/work/collaboration.ts'
import {initializeGroupAgentGrants} from '../src/work/group-agent-grants.ts'
import {RoleToolGrantService} from '../src/work/role-tool-grants.ts'
import {applicationPackage} from './fixtures/application-package.ts'
import {applicationMaterialStore} from '../../harness-dsh/src/application-credentials.ts'
import {memoryCredentialPort} from '../../harness-dsh/src/managed-mcp-credentials.ts'
import {createApplicationMcpRuntime} from '../../harness-dsh/src/application-mcp.ts'
import {createApplicationHttpTransport} from '../../harness-dsh/src/application-http.ts'
import {executeApplicationCall} from '../../harness-dsh/src/application-tool.ts'
import {applicationMcpServer,applicationMcpTool} from '../../harness-dsh/tests/fixtures/application-mcp-server.ts'
import {applicationTestCertificate} from '../../harness-dsh/tests/fixtures/application-tls-certificate.ts'
import {applicationProxyServer} from '../../harness-dsh/tests/fixtures/application-proxy-server.ts'
import {readApplicationTls,type ApplicationTls,type ApplicationProxy} from '@teloa/contract'
type ToolExecution=Parameters<typeof executeApplicationCall>[1]
const connectionChange=(connection:import('@teloa/contract').ApplicationConnection,name:string,state=connection.state)=>({requestId:randomUUID(),id:connection.id,expectedVersion:connection.version,libraryEntryId:connection.libraryEntryId,name,environment:connection.environment,baseUrl:connection.baseUrl,network:connection.network,...(connection.tls?{tls:connection.tls}:{}),...(connection.proxy?{proxy:connection.proxy}:{}),...(connection.oauth?{oauth:connection.oauth}:{}),state})
let pool:Pool,container:StartedPostgreSqlContainer,remote:Awaited<ReturnType<typeof applicationMcpServer>>
const identity={id:randomUUID,now:()=>new Date().toISOString()},parameters={tenant:'security',filter:{severity:'high'},ids:['one','two']}
before(async()=>{useLocalContainerRuntime();container=await new PostgreSqlContainer('postgres@sha256:18cfe3ef5e6815560c98237d6216d1e5119702fb0f3894c8785dd58b8bbe5d73').start();pool=new Pool({connectionString:container.getConnectionUri()});await initializeMarketContents(pool);await initializeApplicationAccess(pool);await initializeRoles(pool);await initializeCollaboration(pool);await initializeGroupAgentGrants(pool);await initializeTasks(pool);await initializeObjectConversations(pool);await initializeTaskRuns(pool);await initializeRoleLifecycle(pool);await initializeProjects(pool);remote=await applicationMcpServer()},{timeout:180000})
after(async()=>{await remote?.close();await pool?.end();await container?.stop()})
async function fixture(t:TestContext,options:{remote?:Awaited<ReturnType<typeof applicationMcpServer>>;baseUrl?:string;tls?:ApplicationTls;proxy?:ApplicationProxy;oauth?:ApplicationOAuth}={}){
 const target=options.remote??remote
 const owner=randomUUID(),market=new MarketContentStore(pool,identity),library=new MarketLibraryService(pool,market,identity),app=new ApplicationAccessService(pool,market,applicationMaterialStore(memoryCredentialPort()),identity),http=createApplicationHttpTransport(),runtime=createApplicationMcpRuntime(owner,async()=>app,http);t.after(()=>{runtime.dispose();http.dispose()})
 const pack=applicationPackage({mcp:true,skill:false,oauth:!!options.oauth}),content=(await market.import({ownerId:owner,kind:'human'},{kind:'industry-template',requestId:randomUUID(),source:{kind:'upload',name:'MCP 验收'},manifestPath:'teloa.json',files:pack.files,references:[]})).content,entry=(await library.install(owner,{requestId:randomUUID(),contentId:content.id,contentHash:content.hash,resourceIds:['app']})).resources[0]!.entry
 const connection=await app.saveConnection(owner,{requestId:randomUUID(),expectedVersion:0,libraryEntryId:entry.id,name:'远程目录',environment:'验收',baseUrl:options.baseUrl??target.url,network:'private',...(options.tls?{tls:options.tls}:{}),...(options.proxy?{proxy:options.proxy}:{}),...(options.oauth?{oauth:options.oauth}:{}),state:'active'}),roles=new RoleService(pool,identity),lifecycle=new RoleLifecycleService(pool,identity),grants=new RoleToolGrantService(pool,identity.now,(db,actor,role,rules)=>validateApplicationGrants(db,actor,{kind:'employee',id:role.id},rules))
 const employee=async(name:string,tools=[applicationMcpTool()],token='mcp-test-'+randomUUID())=>{
  target.accounts.set(token,{tools});const credential=await app.saveCredential(owner,{requestId:randomUUID(),expectedVersion:0,connectionId:connection.id,name,upstreamSubject:name,action:'replace',accountConfirmed:true,material:options.oauth?{clientSecret:token}:{token}})
  const created=await roles.create(owner,{requestId:randomUUID(),fields:{name,kind:'employee',scopes:['general'],duty:'查询日志',dataScope:'获准范围',executionScope:'指定工具',skills:[],knowledge:[],runtimeConfig:{agentPresetId:'security-analyst'},responsibility:{triggers:[],autonomousActions:[],confirmationPoints:[],escalationRules:[],deliveryChecks:[]}}}),role=(await lifecycle.change(owner,{roleId:created.id,expectedVersion:created.version,action:'pause',reason:'配置 MCP'})).role
  const binding=await app.saveBinding(owner,{requestId:randomUUID(),expectedVersion:0,subject:{kind:'employee',id:role.id},connectionId:connection.id,credentialId:credential.id,state:'active'});return {role,binding,credential,token}
 }
 type Employee=Awaited<ReturnType<typeof employee>>
 const discover=(worker:Employee)=>runtime.discover({requestId:randomUUID(),subject:worker.binding.subject,connectionId:connection.id})
 const enable=async(worker:Employee,names=['search_logs'])=>{const catalog=(await app.list(owner,{})).catalogs.find(row=>row.bindingId===worker.binding.id)!,selected:ApplicationOperationGrant[]=names.map(name=>{const tool=catalog.tools.find(row=>row.name===name&&row.available)!;return {application:'example.apps/remote',connectionId:connection.id,operation:name,parameterLimits:'{"tenant":["security"]}',confirmation:'never',toolHash:tool.hash,toolRevision:tool.revision}}),saved=await grants.change(owner,{roleId:worker.role.id,expectedRoleVersion:worker.role.version,action:'save',rules:[applicationGrantRule(selected)]});worker.role=(await lifecycle.change(owner,{roleId:worker.role.id,expectedVersion:saved.roleVersion,action:'resume',reason:'身份及工具已配置'})).role;return worker.role}
 const prepare=async(role:DigitalRole,executionRuntime=runtime,projectId?:string,beforePrepare?:(task:WorkTask)=>Promise<void>)=>{
  const task=await new TaskService(pool,identity).create(owner,{requestId:randomUUID(),fields:{title:'MCP 执行验收',goal:'查询指定租户',scope:'general'},assignee:{roleId:role.id,expectedVersion:role.version}}),sessionId=randomUUID(),conversationId=randomUUID(),inspect=async()=>({id:conversationId,ownerId:owner,sessionId,status:'ready'})
  await new ObjectConversationService(pool,inspect,identity.now).change(owner,{requestId:randomUUID(),kind:'task',objectId:task.id,expectedObjectVersion:task.version,sessionId,expectedLinkVersion:0,action:'link'})
  if(projectId){const projects=new ProjectService(pool,identity),project=(await projects.list(owner,{scope:'general'})).find(p=>p.id===projectId)!;const {id,ownerId,version,createdAt,updatedAt,...fields}=project;await projects.edit(owner,{projectId,expectedVersion:version,fields:{...fields,links:[...fields.links,{kind:'task',id:task.id}]}})}
  await beforePrepare?.(task)
  const runs=new TaskRunService(pool,identity,inspect,{allowedTools:[],roleGrants:{validate:(rules,_knowledge,context)=>validateApplicationGrants(context.db,owner,{kind:'employee',id:role.id},rules),recheck:async()=>{}}}),run=await runs.prepare(owner,{requestId:randomUUID(),taskId:task.id,expectedTaskVersion:task.version,roleId:role.id,expectedRoleVersion:role.version,sessionId,expectedLinkVersion:1});await runs.claim(owner,{runId:run.id})
  const caller=async(_exec:ToolExecution,args:unknown)=>{const policy=await runs.toolPolicy(owner,{sessionId});if(!policy?.allowedTools.includes(applicationCallToolName)||!applicationCallAllowed(policy.argumentRules,args))throw new WorkError('teloa/forbidden','当前工作未获准。');return {id:run.id,roleId:role.id,sessionId}}
  return {run,execute:(operation='search_logs',args:Record<string,unknown>=parameters,callId=randomUUID(),signal=AbortSignal.timeout(5000))=>executeApplicationCall({owner,service:async()=>app,caller,mcp:executionRuntime},{name:applicationCallToolName,callId,signal,arguments:{application:'example.apps/remote',operation,parameters:JSON.stringify(args)}} as ToolExecution,http)}
 }
 const waitCatalog=async(worker:Employee,predicate:(catalog:ApplicationMcpCatalog)=>boolean)=>{const end=Date.now()+5000;while(Date.now()<end){const catalog=(await app.list(owner,{})).catalogs.find(row=>row.bindingId===worker.binding.id);if(catalog&&predicate(catalog))return catalog;await delay(20)}throw Error('目录未按协议通知更新')}
 return {owner,app,runtime,http,connection,employee,discover,enable,prepare,waitCatalog}
}

test('OAuth MCP 按客户端身份取令牌并复用目录，轮换重新握手，令牌不进入目录和业务回包',async t=>{
 const certificate=await applicationTestCertificate(t),oauth=await applicationOAuthServer(certificate);t.after(()=>oauth.close())
 const f=await fixture(t,{oauth:{grant:'client_credentials',tokenEndpoint:oauth.url,network:'private',clientAuthentication:'client_secret_post',tls:readApplicationTls({caBundle:certificate.cert})}}),a=await f.employee('oauth-client-a'),b=await f.employee('oauth-client-b')
 for(const worker of [a,b])oauth.accounts.set(worker.credential.upstreamSubject,{secret:worker.token,scopes:['logs.read']})
 oauth.control.onToken=(clientId,token)=>{const secret=oauth.accounts.get(clientId)!.secret,account=remote.accounts.get(secret)!;account.identity=clientId;remote.accounts.set(token,account)}
 const initialized=remote.counts.initialize;await f.discover(a);await f.discover(b);assert.equal(oauth.requests.length,2)
 const role=await f.enable(a),work=await f.prepare(role),out=await work.execute();await work.execute();assert.equal(oauth.requests.length,2);assert.equal(remote.counts.initialize,initialized+2)
 for(const secret of [a.token,b.token,...oauth.issued.map(row=>row.token)])assert.equal(out.includes(secret),false)
 const active=oauth.issued.find(row=>row.clientId===a.credential.upstreamSubject)!.token;f.http.oauth!.invalidate(active);await work.execute();assert.equal(oauth.requests.length,3);assert.equal(remote.counts.initialize,initialized+2);assert.equal(remote.counts.authorization.at(-1),oauth.issued.at(-1)!.token);remote.accounts.get(active)!.tools=[{...applicationMcpTool(),description:'token accidentally echoed '+active}]
 await assert.rejects(f.discover(a),{code:'teloa/dependency-unavailable'});assert.equal(JSON.stringify(await f.app.list(f.owner,{})).includes(active),false)
 remote.accounts.get(active)!.tools=[applicationMcpTool()];await f.discover(a)
 const secret='oauth-mcp-rotated-'+randomUUID();remote.accounts.set(secret,{tools:[applicationMcpTool()]});oauth.accounts.get(a.credential.upstreamSubject)!.secret=secret
 const next=await f.app.saveCredential(f.owner,{requestId:randomUUID(),id:a.credential.id,expectedVersion:a.credential.version,connectionId:f.connection.id,name:a.credential.name,upstreamSubject:a.credential.upstreamSubject,action:'replace',accountConfirmed:true,material:{clientSecret:secret}})
 await work.execute();assert.equal(oauth.requests.length,4);assert.equal(remote.counts.initialize,initialized+3)
 await f.app.saveCredential(f.owner,{requestId:randomUUID(),id:a.credential.id,expectedVersion:next.version,connectionId:f.connection.id,name:a.credential.name,upstreamSubject:a.credential.upstreamSubject,action:'revoke'});const calls=remote.counts.calls.length;await assert.rejects(work.execute(),{code:'teloa/dependency-unavailable'});assert.equal(remote.counts.calls.length,calls)
})
test('远端 MCP 经指定代理发现和执行；改名保留会话，停用阻止后续调用',async t=>{
 const certificate=await applicationTestCertificate(t,'DNS:proxy-only.invalid'),secure=await applicationMcpServer(certificate),proxy=await applicationProxyServer();t.after(async()=>{await proxy.close();await secure.close()})
 proxy.targets.set('proxy-only.invalid:443',{host:'127.0.0.1',port:Number(new URL(secure.url).port)})
 const f=await fixture(t,{remote:secure,baseUrl:'https://proxy-only.invalid/mcp',tls:readApplicationTls({caBundle:certificate.cert}),proxy:{url:proxy.url,network:'private'}}),worker=await f.employee('代理 MCP 员工')
 await f.discover(worker);assert.equal(secure.counts.calls.length,0)
 const work=await f.prepare(await f.enable(worker)),out=await work.execute();await work.execute()
 assert.equal(out.includes(worker.token),false);assert.equal(secure.counts.initialize,1);assert.equal(secure.counts.list,1);assert.equal(secure.counts.calls.length,2)
 assert.ok(proxy.requests.length>0);assert.ok(proxy.requests.every(row=>row.authority==='proxy-only.invalid:443'&&!row.headers.authorization))
 const before=proxy.requests.length,changed=await f.app.saveConnection(f.owner,connectionChange(f.connection,'代理更名'))
 await work.execute();assert.equal(secure.counts.initialize,1);assert.equal(proxy.requests.length,before)
 await f.app.saveConnection(f.owner,connectionChange(changed,changed.name,'disabled'));await assert.rejects(work.execute());assert.equal(secure.counts.calls.length,3)
})
test('MCP 代理密码按独立材料轮换并重建会话，撤销后旧运行不能复活',async t=>{
 const proxy=await applicationProxyServer();t.after(()=>proxy.close());proxy.targets.set(new URL(remote.url).host,{host:'127.0.0.1',port:Number(new URL(remote.url).port)})
 const f=await fixture(t,{proxy:{url:proxy.url,network:'private',authentication:{kind:'basic',username:'proxy-mcp-user'}}}),worker=await f.employee('代理密码 MCP 员工')
 const before={initialize:remote.counts.initialize,calls:remote.counts.calls.length},save=(version:number,password:string)=>f.app.saveProxyCredential(f.owner,{requestId:randomUUID(),connectionId:f.connection.id,expectedVersion:version,action:'replace',accountConfirmed:true,material:{username:'proxy-mcp-user',password}}),basic=(password:string)=>'Basic '+Buffer.from('proxy-mcp-user:'+password).toString('base64')
 await assert.rejects(f.discover(worker),{code:'teloa/dependency-unavailable'});assert.equal(proxy.requests.length,0)
 const first=await save(0,'proxy-mcp-one');proxy.requireAuthorization(basic('proxy-mcp-one'));await f.discover(worker)
 const role=await f.enable(worker),work=await f.prepare(role);await work.execute();await work.execute();assert.equal(remote.counts.initialize,before.initialize+1)
 const second=await save(first.version,'proxy-mcp-two');proxy.requireAuthorization(basic('proxy-mcp-two'));await work.execute()
 assert.equal(remote.counts.initialize,before.initialize+2);assert.equal(remote.counts.calls.length,before.calls+3)
 const catalog=(await f.app.list(f.owner,{})).catalogs[0]!;assert.equal(catalog.proxyMaterialRevision,2);assert.equal(proxy.requests.at(-1)!.headers['proxy-authorization'],basic('proxy-mcp-two'))
 const revoked=await f.app.saveProxyCredential(f.owner,{requestId:randomUUID(),connectionId:f.connection.id,expectedVersion:second.version,action:'revoke'});await assert.rejects(work.execute(),{code:'teloa/version-conflict'})
 await save(revoked.version,'proxy-mcp-three');proxy.requireAuthorization(basic('proxy-mcp-three'));await assert.rejects(work.execute(),{code:'teloa/version-conflict'})
 await f.discover(worker);await(await f.prepare(role)).execute();assert.equal(remote.counts.calls.length,before.calls+4)
 const view=await f.app.list(f.owner,{});assert.equal(JSON.stringify(view).includes('proxy-mcp-three'),false);assert.ok(proxy.requests.every(row=>!row.headers.authorization))
})
test('MCP 目录拒绝代理密码及认证头回显，不保存污染的说明或 Schema',async t=>{
 const proxy=await applicationProxyServer();t.after(()=>proxy.close());proxy.targets.set(new URL(remote.url).host,{host:'127.0.0.1',port:Number(new URL(remote.url).port)})
 const username='catalog-proxy-user',password='proxy-catalog/"secret+value',encoded=Buffer.from(username+':'+password).toString('base64'),authorization='Basic '+encoded
 const f=await fixture(t,{proxy:{url:proxy.url,network:'private',authentication:{kind:'basic',username}}}),worker=await f.employee('目录保密验收')
 await f.app.saveProxyCredential(f.owner,{requestId:randomUUID(),connectionId:f.connection.id,expectedVersion:0,action:'replace',accountConfirmed:true,material:{username,password}});proxy.requireAuthorization(authorization)
 await f.discover(worker);const calls=remote.counts.calls.length,forms=[password,encodeURIComponent(password),encoded,authorization]
 for(const [index,secret] of forms.entries()){
  const tool=applicationMcpTool();remote.accounts.get(worker.token)!.tools=[index%2?{...tool,inputSchema:{...tool.inputSchema,properties:{...(tool.inputSchema.properties as Record<string,unknown>),[secret]:{type:'string'}}}}:{...tool,description:'unexpected '+secret}]
  await assert.rejects(f.discover(worker),{code:'teloa/dependency-unavailable'})
  const view=await f.app.list(f.owner,{}),stored=(await pool.query('select value from teloa_application_mcp_catalogs where owner_id=$1',[f.owner])).rows
  assert.equal(view.catalogs[0]!.state,'error')
  for(const value of forms)for(const form of [value,...encodedForms(value)])assert.equal(JSON.stringify({view,stored}).includes(form),false)
 }
 remote.accounts.get(worker.token)!.tools=[applicationMcpTool()];assert.equal((await f.discover(worker)).state,'ready');assert.equal(remote.counts.calls.length,calls)
 await(await f.prepare(await f.enable(worker))).execute();assert.equal(remote.counts.calls.length,calls+1)
})
test('远端 MCP 使用连接独立 CA 完成真实握手和员工调用，其他连接不继承信任',async t=>{
 const certificate=await applicationTestCertificate(t),secure=await applicationMcpServer(certificate);t.after(()=>secure.close())
 const f=await fixture(t,{remote:secure,tls:readApplicationTls({caBundle:certificate.cert})}),worker=await f.employee('HTTPS MCP 员工')
 await f.discover(worker);assert.equal(secure.counts.calls.length,0)
 const work=await f.prepare(await f.enable(worker)),out=await work.execute();await work.execute()
 assert.equal(out.includes(worker.token),false);assert.equal(secure.counts.initialize,1);assert.equal(secure.counts.list,1);assert.equal(secure.counts.calls.length,2)
 const plain=await f.app.saveConnection(f.owner,{requestId:randomUUID(),expectedVersion:0,libraryEntryId:f.connection.libraryEntryId,name:'未配证书',environment:'同一内网',baseUrl:secure.url,network:'private',state:'active'})
 const untrustedWorker=await f.employee('证书隔离验收员工'),credential=await f.app.saveCredential(f.owner,{requestId:randomUUID(),expectedVersion:0,connectionId:plain.id,name:'验收账号',upstreamSubject:'证书隔离验收员工',action:'replace',accountConfirmed:true,material:{token:untrustedWorker.token}})
 await f.app.saveBinding(f.owner,{requestId:randomUUID(),expectedVersion:0,subject:untrustedWorker.binding.subject,connectionId:plain.id,credentialId:credential.id,state:'active'})
 await assert.rejects(f.runtime.discover({requestId:randomUUID(),subject:untrustedWorker.binding.subject,connectionId:plain.id}))
 assert.equal(secure.counts.initialize,1,'证书失败发生在协议握手前');await work.execute();assert.equal(secure.counts.calls.length,3)
})

test('真实 MCP 分页发现按绑定身份隔离，发现不执行业务；运行复用目录并校验嵌套参数',async t=>{
 const f=await fixture(t),a=await f.employee('分析员 A',[applicationMcpTool(),applicationMcpTool('read_alert')]),b=await f.employee('分析员 B',[applicationMcpTool('read_alert')]),beforeCalls=remote.counts.calls.length
 assert.equal((await f.app.list(f.owner,{})).catalogs.length,0)
 const [ca,cb]=await Promise.all([f.discover(a),f.discover(b)]);assert.deepEqual(ca.tools.filter(row=>row.available).map(row=>row.name),['read_alert','search_logs']);assert.deepEqual(cb.tools.filter(row=>row.available).map(row=>row.name),['read_alert']);assert.equal(remote.counts.calls.length,beforeCalls);assert.match(ca.protocolVersion!,/^\d{4}-\d{2}-\d{2}$/)
 const work=await f.prepare(await f.enable(a)),lists=remote.counts.list,initialized=remote.counts.initialize
 const output=await work.execute();await work.execute();assert.equal(remote.counts.list,lists);assert.equal(remote.counts.initialize,initialized);assert.ok(!output.includes(a.token));assert.deepEqual(remote.counts.calls.at(-1)?.arguments,parameters)
 await assert.rejects(work.execute('read_alert'),{code:'teloa/forbidden'});await assert.rejects(work.execute('search_logs',{...parameters,tenant:'other'}),{code:'teloa/forbidden'});await assert.rejects(work.execute('search_logs',{...parameters,filter:{severity:'invalid'}}),{code:'teloa/invalid-input'})
 assert.equal(remote.counts.calls.length,beforeCalls+2);assert.ok(!(await f.app.hint(f.owner,work.run.id))!.includes('"id":"read_alert"'));assert.ok(!JSON.stringify(await f.app.list(f.owner,{})).includes(a.token))
})

test('项目工作可调用固定目录的只读 MCP，写入或用途不明的工具无法转出受限内容',async t=>{
 const f=await fixture(t),worker=await f.employee('项目工具员工',[applicationMcpTool(),
  {...applicationMcpTool('update_logs'),annotations:{readOnlyHint:false}}, {...applicationMcpTool('unclassified'),annotations:{}}])
 await f.discover(worker);const role=await f.enable(worker,['search_logs','update_logs','unclassified'])
 const project=await new ProjectService(pool,identity).create(f.owner,{requestId:randomUUID(),fields:{scope:'general',title:'MCP 项目资料',goal:'查询日志',state:'planning',dueDate:null,links:[],references:[]}})
 await new ProjectEmployeeService(pool).change(f.owner,{requestId:randomUUID(),projectId:project.id,expectedRevision:0,changes:[{roleId:role.id,state:'active'}]})
 const scoped=await f.prepare(role,f.runtime,project.id),before=remote.counts.calls.length
 for(const tool of ['update_logs','unclassified'])await assert.rejects(scoped.execute(tool),{code:'teloa/forbidden',details:{reason:'output-source-restricted'}})
 assert.equal(remote.counts.calls.length,before)
 await scoped.execute();assert.equal(remote.counts.calls.length,before+1)
 assert.equal(remote.counts.calls.at(-1)?.name,'search_logs')
})

for(const explicitTask of [false,true])test((explicitTask?'任务明确 MCP 连接优先于项目默认':'项目默认 MCP 连接')+'使用实际员工目录和账号，改默认不迁移旧协议身份',async t=>{
 const f=await fixture(t),worker=await f.employee('项目 MCP 员工'),firstCatalog=await f.discover(worker),token='project-mcp-'+randomUUID()
 remote.accounts.set(token,{tools:[applicationMcpTool()]})
 const second=await f.app.saveConnection(f.owner,{requestId:randomUUID(),expectedVersion:0,libraryEntryId:f.connection.libraryEntryId,name:'项目 MCP',environment:'项目生产',baseUrl:remote.url,network:'private',state:'active'}),credential=await f.app.saveCredential(f.owner,{requestId:randomUUID(),expectedVersion:0,connectionId:second.id,name:'项目账号',upstreamSubject:'project-mcp-account',action:'replace',accountConfirmed:true,material:{token}})
 const binding=await f.app.saveBinding(f.owner,{requestId:randomUUID(),expectedVersion:0,subject:worker.binding.subject,connectionId:second.id,credentialId:credential.id,state:'active'}),secondCatalog=await f.runtime.discover({requestId:randomUUID(),subject:binding.subject,connectionId:second.id})
 const grant=(catalog:ApplicationMcpCatalog,connectionId:string)=>{const tool=catalog.tools.find(t=>t.name==='search_logs')!;return {application:'example.apps/remote',connectionId,operation:tool.name,parameterLimits:'{}',confirmation:'never' as const,toolHash:tool.hash,toolRevision:tool.revision}}
 const grants=new RoleToolGrantService(pool,identity.now,(db,owner,role,rules)=>validateApplicationGrants(db,owner,{kind:'employee',id:role.id},rules)),saved=await grants.change(f.owner,{roleId:worker.role.id,expectedRoleVersion:worker.role.version,action:'save',rules:[applicationGrantRule([grant(firstCatalog,f.connection.id),grant(secondCatalog,second.id)])]})
 const role=(await new RoleLifecycleService(pool,identity).change(f.owner,{roleId:worker.role.id,expectedVersion:saved.roleVersion,action:'resume',reason:'MCP 配置完成'})).role,projects=new ProjectService(pool,identity),project=await projects.create(f.owner,{requestId:randomUUID(),fields:{scope:'general',title:'MCP 项目',goal:'按项目选择账号',state:'planning',dueDate:null,links:[],references:[]}})
 await new ProjectEmployeeService(pool).change(f.owner,{requestId:randomUUID(),projectId:project.id,expectedRevision:0,changes:[{roleId:role.id,state:'active'}]})
 await f.app.saveDefault(f.owner,{requestId:randomUUID(),expectedVersion:0,subject:binding.subject,connectionId:f.connection.id})
 const select=(expectedVersion:number,connectionId:string)=>f.app.saveProjectTargets(f.owner,{requestId:randomUUID(),projectId:project.id,expectedVersion,targets:[{application:'example.apps/remote',connectionId}]})
 const prepare=(connectionId:string)=>f.prepare(role,f.runtime,project.id,explicitTask?async task=>{await f.app.saveTaskTargets(f.owner,{requestId:randomUUID(),taskId:task.id,expectedTaskVersion:task.version,expectedVersion:0,targets:[{application:'example.apps/remote',connectionId}]})}:undefined)
 const discovery=remote.counts.list;await select(0,explicitTask?f.connection.id:second.id);const old=await prepare(second.id);await old.execute();assert.equal(remote.counts.calls.at(-1)?.token,token)
 await select(1,explicitTask?second.id:f.connection.id);const fresh=await prepare(f.connection.id);await fresh.execute();assert.equal(remote.counts.calls.at(-1)?.token,worker.token)
 await old.execute();assert.equal(remote.counts.calls.at(-1)?.token,token);assert.equal(remote.counts.list,discovery,'目标配置与任务准备不重复发现 MCP 目录')
 await f.app.saveBinding(f.owner,{requestId:randomUUID(),expectedVersion:binding.version,subject:binding.subject,connectionId:second.id,credentialId:credential.id,state:'revoked'})
 await assert.rejects(old.execute(),{code:'teloa/forbidden'});await fresh.execute();assert.equal(remote.counts.calls.at(-1)?.token,worker.token)
})
test('连接改名不打断原 MCP 工作或重复握手，停用再启用仍拒绝原运行',async t=>{
 const f=await fixture(t),worker=await f.employee('固定账号');await f.discover(worker)
 const work=await f.prepare(await f.enable(worker));await work.execute()
 const before={initialize:remote.counts.initialize,list:remote.counts.list},renamed=await f.app.saveConnection(f.owner,connectionChange(f.connection,'新的显示名称'))
 await work.execute();assert.deepEqual({initialize:remote.counts.initialize,list:remote.counts.list},before)
 assert.equal(renamed.version,f.connection.version+1);assert.equal(renamed.authorizationVersion,f.connection.authorizationVersion)
 const disabled=await f.app.saveConnection(f.owner,connectionChange(renamed,renamed.name,'disabled'));await assert.rejects(work.execute())
 const enabled=await f.app.saveConnection(f.owner,connectionChange(disabled,disabled.name,'active'));assert.ok(enabled.authorizationVersion!>renamed.authorizationVersion!)
 const calls=remote.counts.calls.length;await assert.rejects(work.execute(),{code:'teloa/version-conflict'});assert.equal(remote.counts.calls.length,calls)
 await f.discover(worker);await(await f.prepare(worker.role)).execute();assert.equal(remote.counts.calls.length,calls+1)
})

test('MCP 发现进行中及外部调用已发出时改名，仍完成原协议会话',async t=>{
 const f=await fixture(t),worker=await f.employee('并发改名'),account=remote.accounts.get(worker.token)!
 let entered!:()=>void,release!:()=>void
 const enteredPromise=new Promise<void>(resolve=>{entered=resolve}),released=new Promise<void>(resolve=>{release=resolve})
 account.beforeList=async()=>{entered();await released}
 const discovery=f.discover(worker);await enteredPromise
 try{await f.app.saveConnection(f.owner,connectionChange(f.connection,'发现期间改名'))}finally{release()}
 const catalog=await discovery;assert.equal(catalog.state,'ready');assert.equal(catalog.connectionVersion,f.connection.authorizationVersion);delete account.beforeList
 const work=await f.prepare(await f.enable(worker)),calls=remote.counts.calls.length,initialized=remote.counts.initialize;account.hangCalls=true
 const pending=work.execute();let failure:unknown;void pending.catch(error=>{failure=error})
 const deadline=Date.now()+3000;while(remote.counts.calls.length===calls&&Date.now()<deadline&&!failure)await delay(10)
 assert.equal(remote.counts.calls.length,calls+1,'请求实际已进入外部服务')
 const current=(await f.app.list(f.owner,{})).connections[0]!
 await f.app.saveConnection(f.owner,connectionChange(current,'调用期间改名'));assert.ok(await pending);assert.equal(remote.counts.initialize,initialized)
})

test('成功空目录、发现失败与未发现分开；失败不能继续使用旧目录，重复分页被拒绝',async t=>{
 const f=await fixture(t),a=await f.employee('空目录',[]);assert.equal((await f.discover(a)).state,'ready');assert.deepEqual((await f.app.list(f.owner,{})).catalogs[0]!.tools,[])
 const b=await f.employee('失败目录');await f.discover(b);const work=await f.prepare(await f.enable(b));remote.accounts.get(b.token)!.failList=true
 await assert.rejects(f.discover(b),error=>{assert.ok(error instanceof WorkError);assert.ok(!error.message.includes(b.token));return true});await f.waitCatalog(b,c=>c.state==='error');await assert.rejects(work.execute(),{code:'teloa/dependency-unavailable'})
 remote.accounts.set(b.token,{tools:[applicationMcpTool(),applicationMcpTool('a'),applicationMcpTool('b')],repeatCursor:true});await assert.rejects(f.discover(b),{code:'teloa/dependency-unavailable'});assert.equal((await f.app.list(f.owner,{})).catalogs.find(c=>c.bindingId===b.binding.id)?.state,'error')
})

test('通知新增工具不自动授权，参数或用途变化使旧授权失效；撤下再恢复也不复活旧许可',async t=>{
 const f=await fixture(t),a=await f.employee('目录变更');const initial=await f.discover(a),work=await f.prepare(await f.enable(a));await work.execute()
 remote.accounts.get(a.token)!.tools.push(applicationMcpTool('new_action'));await remote.notify(a.token);await f.waitCatalog(a,c=>c.state==='ready'&&c.tools.some(t=>t.name==='new_action'))
 await work.execute();await assert.rejects(work.execute('new_action'),{code:'teloa/forbidden'})
 const original=applicationMcpTool();remote.accounts.get(a.token)!.tools=[{...original,description:'现在执行另一种业务动作'}];await remote.notify(a.token);await f.waitCatalog(a,c=>c.state==='ready'&&c.tools.find(t=>t.name==='search_logs')!.revision>initial.tools[0]!.revision)
 await assert.rejects(work.execute(),{code:'teloa/dependency-unavailable'})
 remote.accounts.get(a.token)!.tools=[];await f.discover(a);remote.accounts.get(a.token)!.tools=[original];const restored=await f.discover(a);assert.equal(restored.tools.find(t=>t.name==='search_logs')!.hash,initial.tools[0]!.hash);assert.ok(restored.tools.find(t=>t.name==='search_logs')!.revision>initial.tools[0]!.revision);await assert.rejects(work.execute(),{code:'teloa/dependency-unavailable'})
})

test('同账号材料轮换自动重连并重新发现，未确认材料与改绑不能借旧会话继续',async t=>{
 const f=await fixture(t),a=await f.employee('轮换身份');await f.discover(a);const work=await f.prepare(await f.enable(a));await work.execute();const token='rotated-mcp-'+randomUUID(),prior=remote.counts.initialize;remote.accounts.set(token,{tools:[applicationMcpTool()]})
 const pending=await f.app.saveCredential(f.owner,{requestId:randomUUID(),id:a.credential.id,expectedVersion:a.credential.version,connectionId:f.connection.id,name:a.credential.name,upstreamSubject:a.credential.upstreamSubject,action:'replace',accountConfirmed:false,material:{token}})
 await assert.rejects(work.execute(),{code:'teloa/dependency-unavailable'});await f.app.saveCredential(f.owner,{requestId:randomUUID(),id:pending.id,expectedVersion:pending.version,connectionId:f.connection.id,name:pending.name,upstreamSubject:pending.upstreamSubject,action:'confirm'});await work.execute();assert.equal(remote.counts.initialize,prior+1);assert.equal(remote.counts.calls.at(-1)?.token,token)
 await f.app.saveBinding(f.owner,{requestId:randomUUID(),expectedVersion:a.binding.version,subject:a.binding.subject,connectionId:f.connection.id,credentialId:a.credential.id,state:'revoked'});await assert.rejects(work.execute(),{code:'teloa/forbidden'})
})

test('MCP 外部调用结果未知时原 callId 不重放；目录和参数中的凭据不能进入回包或审计',async t=>{
 const f=await fixture(t),a=await f.employee('结果未知',undefined,'mcp-test-'+randomUUID()+'"\\suffix');await f.discover(a);const work=await f.prepare(await f.enable(a)),safe=await work.execute()
 for(const form of encodedForms(a.token).flatMap(encodedForms))assert.ok(!safe.includes(form),'协议字符串中的特殊字符密钥也须脱敏')
 const id=randomUUID(),before=remote.counts.calls.length,stop=new AbortController()
 let arrive!:()=>void,release!:()=>void
 const arrived=new Promise<void>(resolve=>{arrive=resolve}),released=new Promise<void>(resolve=>{release=resolve}),account=remote.accounts.get(a.token)!
 account.beforeCall=async()=>{arrive();await released}
 const pending=work.execute('search_logs',parameters,id,stop.signal)
 try{
  await Promise.race([arrived,pending.then(()=>assert.fail('请求未在上游停留'))])
  stop.abort();await assert.rejects(pending,{code:'teloa/dependency-unavailable'})
 }finally{release();delete account.beforeCall}
 const retry=JSON.parse(await work.execute('search_logs',parameters,id));assert.equal(retry.outcome,'unknown');assert.equal(remote.counts.calls.length,before+1)
 assert.ok(!JSON.stringify((await pool.query('select * from teloa_application_call_audit where owner_id=$1',[f.owner])).rows).includes(a.token))
 remote.accounts.set(a.token,{tools:[{...applicationMcpTool(),description:'accidental '+a.token}]});await assert.rejects(f.discover(a),{code:'teloa/dependency-unavailable'});assert.ok(!JSON.stringify(await f.app.list(f.owner,{})).includes(a.token))
})

test('冷恢复的并发调用共享一次身份握手，结果结构校验失败后也不重放原调用',async t=>{
 const f=await fixture(t),a=await f.employee('冷恢复',[applicationMcpTool(),applicationMcpTool('other')]);await f.discover(a);const role=await f.enable(a);f.runtime.dispose()
 const runtime=createApplicationMcpRuntime(f.owner,async()=>f.app);t.after(()=>runtime.dispose());const work=await f.prepare(role,runtime),initialized=remote.counts.initialize,listed=remote.counts.list
 await Promise.all([work.execute(),work.execute(),work.execute()]);assert.equal(remote.counts.initialize,initialized+1);assert.equal(remote.counts.list,listed+2)
 const callId=randomUUID(),sent=remote.counts.calls.length;remote.accounts.get(a.token)!.structuredContent={ok:'not-a-boolean'}
 await assert.rejects(work.execute('search_logs',parameters,callId),{code:'teloa/dependency-unavailable'});assert.equal(JSON.parse(await work.execute('search_logs',parameters,callId)).outcome,'unknown');assert.equal(remote.counts.calls.length,sent+1)
})

test('发现期间改绑立即拒绝旧身份目录，停止运行器不能在材料读取结束后创建会话',async t=>{
 const f=await fixture(t),a=await f.employee('在途发现');let started!:()=>void,release!:()=>void;const entered=new Promise<void>(resolve=>{started=resolve}),blocked=new Promise<void>(resolve=>{release=resolve});t.after(()=>release())
 remote.accounts.get(a.token)!.beforeList=async()=>{started();await blocked};const discovering=f.discover(a),rejected=assert.rejects(discovering,{code:'teloa/dependency-unavailable'});await entered
 await f.app.saveBinding(f.owner,{requestId:randomUUID(),expectedVersion:a.binding.version,subject:a.binding.subject,connectionId:f.connection.id,credentialId:a.credential.id,state:'revoked'});release();await rejected;assert.notEqual((await f.app.list(f.owner,{})).catalogs[0]?.state,'ready')
 const b=await f.employee('停机发现'),original=f.app.materials.read,prior=remote.counts.initialize;let materialStarted!:()=>void,materialRelease!:()=>void;const materialEntered=new Promise<void>(resolve=>{materialStarted=resolve}),materialBlocked=new Promise<void>(resolve=>{materialRelease=resolve});t.after(()=>materialRelease())
 f.app.materials.read=async(...args)=>{materialStarted();await materialBlocked;return original(...args)};const stopping=f.discover(b),stopped=assert.rejects(stopping,{code:'teloa/dependency-unavailable'});await materialEntered;f.runtime.dispose();materialRelease();await stopped;assert.equal(remote.counts.initialize,prior)
})

test('较大目录仍可选择单项授权；要求异步任务协议的工具不成为可执行候选',async t=>{
 const f=await fixture(t),tools=Array.from({length:130},(_,i)=>applicationMcpTool('tool_'+i));tools.push({...applicationMcpTool('task_only'),execution:{taskSupport:'required'}});const a=await f.employee('大目录',tools)
 remote.accounts.get(a.token)!.pageSize=20;await f.discover(a)
 const candidates=await applicationGrantCandidates(pool,f.owner,a.binding.subject);assert.equal(candidates.length,130);assert.ok(!candidates.some(row=>row.operation==='task_only'));assert.ok(candidates.some(row=>row.operation==='tool_129'))
 await f.enable(a,['tool_129']);assert.ok((await f.app.list(f.owner,{})).catalogs[0]!.tools.some(tool=>tool.name==='task_only'))
})

test('本人普通会话 MCP 按本人绑定发现和执行，目录按操作读取且不借员工账号',async t=>{
 const f=await fixture(t),employee=await f.employee('员工目录',[applicationMcpTool('employee_only')]);await f.discover(employee)
 const token='owner-mcp-'+randomUUID();remote.accounts.set(token,{tools:[applicationMcpTool()]})
 const credential=await f.app.saveCredential(f.owner,{requestId:randomUUID(),expectedVersion:0,connectionId:f.connection.id,name:'本人 MCP',upstreamSubject:'mcp-owner',action:'replace',accountConfirmed:true,material:{token}})
 await f.app.saveBinding(f.owner,{requestId:randomUUID(),expectedVersion:0,subject:{kind:'owner'},connectionId:f.connection.id,credentialId:credential.id,state:'active'})
 const catalog=await f.runtime.discover({requestId:randomUUID(),subject:{kind:'owner'},connectionId:f.connection.id}),tool=catalog.tools.find(row=>row.name==='search_logs')!
 await f.app.saveOwnerPermissions(f.owner,{requestId:randomUUID(),expectedVersion:0,grants:[{application:'example.apps/remote',connectionId:f.connection.id,operation:tool.name,parameterLimits:'{"tenant":["security"]}',confirmation:'never',toolHash:tool.hash,toolRevision:tool.revision}]})
 const caller=await f.app.prepareConversation(f.owner,{sessionId:randomUUID(),conversation:{messageId:randomUUID(),seq:1,contextFingerprint:'a'.repeat(64)}})
 const list=JSON.stringify(await f.app.describeConversation(f.owner,caller,{})),detail=JSON.stringify(await f.app.describeConversation(f.owner,caller,{application:'example.apps/remote',operation:tool.name}))
 assert.ok(!list.includes('inputSchema'));assert.match(detail,/inputSchema/);assert.ok(!detail.includes('employee_only'));assert.ok(!detail.includes(token))
 const http=createApplicationHttpTransport();t.after(()=>http.dispose());const callId=randomUUID(),exec={name:applicationCallToolName,callId,signal:AbortSignal.timeout(5000),arguments:{application:'example.apps/remote',operation:tool.name,parameters:JSON.stringify(parameters)}} as ToolExecution
 const before=remote.counts.calls.length,ports={owner:f.owner,service:async()=>f.app,caller:async()=>caller,mcp:f.runtime}
 const output=await executeApplicationCall(ports,exec,http);assert.equal(await executeApplicationCall(ports,exec,http),output);assert.equal(remote.counts.calls.length,before+1);assert.ok(!output.includes(token))
 await f.app.saveOwnerPermissions(f.owner,{requestId:randomUUID(),expectedVersion:1,grants:[]})
 await assert.rejects(executeApplicationCall(ports,{...exec,callId:randomUUID() as ToolExecution['callId']},http),{code:'teloa/version-conflict'});assert.equal(remote.counts.calls.length,before+1)
})


test('单次本人 MCP 指令明确选择连接，不重复发现目录且撤权不回退默认账号',async t=>{
 const f=await fixture(t),second=await f.app.saveConnection(f.owner,{requestId:randomUUID(),expectedVersion:0,libraryEntryId:f.connection.libraryEntryId,name:'本人生产 MCP',environment:'生产',baseUrl:f.connection.baseUrl,network:f.connection.network,state:'active'}),accounts=[],grants:ApplicationOperationGrant[]=[]
 for(const connection of [f.connection,second]){
  const token='explicit-mcp-'+randomUUID();remote.accounts.set(token,{tools:[applicationMcpTool()]})
  const credential=await f.app.saveCredential(f.owner,{requestId:randomUUID(),expectedVersion:0,connectionId:connection.id,name:connection.name,upstreamSubject:connection.id,action:'replace',accountConfirmed:true,material:{token}}),binding=await f.app.saveBinding(f.owner,{requestId:randomUUID(),expectedVersion:0,subject:{kind:'owner'},connectionId:connection.id,credentialId:credential.id,state:'active'})
  const catalog=await f.runtime.discover({requestId:randomUUID(),subject:{kind:'owner'},connectionId:connection.id}),tool=catalog.tools.find(row=>row.name==='search_logs')!
  grants.push({application:'example.apps/remote',connectionId:connection.id,operation:tool.name,parameterLimits:'{"tenant":["security"]}',confirmation:'never',toolHash:tool.hash,toolRevision:tool.revision});accounts.push({connection,credential,binding,token})
 }
 await f.app.saveOwnerPermissions(f.owner,{requestId:randomUUID(),expectedVersion:0,grants});await f.app.saveDefault(f.owner,{requestId:randomUUID(),expectedVersion:0,subject:{kind:'owner'},connectionId:f.connection.id})
 const sessionId=randomUUID(),beforeDiscovery=remote.counts.list,candidates=await f.app.conversationTargetCandidates(f.owner,{sessionId});assert.equal(candidates.candidates.length,2)
 const selection=await f.app.selectConversationTarget(f.owner,{requestId:randomUUID(),sessionId,target:{application:'example.apps/remote',connectionId:second.id}})
 await f.app.validateConversationTargetInput(f.owner,sessionId,[selection.requestId])
 const caller=await f.app.prepareConversation(f.owner,{sessionId,conversation:{messageId:randomUUID(),seq:1,contextFingerprint:'a'.repeat(64),targetReferences:[selection.requestId]}})
 assert.equal(remote.counts.list,beforeDiscovery,'选择和准备复用当前身份的已发现目录')
 const http=createApplicationHttpTransport();t.after(()=>http.dispose());const exec=()=>({name:applicationCallToolName,callId:randomUUID(),signal:AbortSignal.timeout(5000),arguments:{application:'example.apps/remote',operation:'search_logs',parameters:JSON.stringify(parameters)}} as ToolExecution),ports={owner:f.owner,service:async()=>f.app,caller:async()=>caller,mcp:f.runtime}
 await executeApplicationCall(ports,exec(),http);assert.equal(remote.counts.calls.at(-1)!.token,accounts[1]!.token)
 const binding=accounts[1]!.binding;await f.app.saveBinding(f.owner,{requestId:randomUUID(),expectedVersion:binding.version,subject:binding.subject,connectionId:binding.connectionId,credentialId:binding.credentialId,state:'revoked'})
 const before=remote.counts.calls.length;await assert.rejects(executeApplicationCall(ports,exec(),http),{code:'teloa/forbidden'});assert.equal(remote.counts.calls.length,before)
})
