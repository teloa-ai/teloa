import test,{before,after,type TestContext} from 'node:test'
import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {Context} from '@deepseek-ai/cordis'
import {AgentRegistry} from '@deepseek-ai/dsh-agent'
import {AgentLoop} from '@deepseek-ai/dsh-agent-loop'
import {LlmRuntime,ToolCallId,createUserMessage} from '@deepseek-ai/dsh-llm'
import {SessionStore,SessionId} from '@deepseek-ai/dsh-session'
import {SessionProjectionRegistry} from '@deepseek-ai/dsh-session-projection'
import {SystemPrompt} from '@deepseek-ai/dsh-system-prompt'
import {ToolRuntime} from '@deepseek-ai/dsh-tools'
import {PostgreSqlContainer,type StartedPostgreSqlContainer} from '@testcontainers/postgresql'
import {applicationManagementToolNames,applicationGrantRule,applicationOperationGrants,applicationCallAllowed,applicationCallToolName,type ApplicationConnection} from '@teloa/contract'
import {Pool,stopTestContainer} from '../../backend/tests/postgres-test-lifecycle.ts'
import {useLocalContainerRuntime} from '../../backend/tests/testcontainers-env.ts'
import {testRoleResponsibility} from '../../backend/tests/role-test-fixture.ts'
import {applicationPackage} from '../../backend/tests/fixtures/application-package.ts'
import {httpScope,httpInput} from '../../contract/tests/fixtures/application-http-scope.ts'
import {MarketContentStore,initializeMarketContents} from '../../backend/src/market/content-store.ts'
import {MarketLibraryService} from '../../backend/src/market/library.ts'
import {RoleService,initializeRoles} from '../../backend/src/work/roles.ts'
import {RoleLifecycleService,initializeRoleLifecycle} from '../../backend/src/work/role-lifecycle.ts'
import {initializeCollaboration} from '../../backend/src/work/collaboration.ts'
import {initializeGroupAgentGrants} from '../../backend/src/work/group-agent-grants.ts'
import {initializeTasks} from '../../backend/src/work/tasks.ts'
import {initializeObjectConversations} from '../../backend/src/work/object-conversations.ts'
import {initializeTaskRuns} from '../../backend/src/work/task-runs.ts'
import {initializeResources} from '../../backend/src/capabilities/schema.ts'
import {TeamConfigurationRevisionService} from '../../backend/src/work/team-configuration-revisions.ts'
import {lockBusinessConfiguration} from '../../backend/src/work/business-configuration-lock.ts'
import {RoleToolGrantService} from '../../backend/src/work/role-tool-grants.ts'
import {ApplicationAccessService,initializeApplicationAccess,validateApplicationGrants,applicationGrantCandidates} from '../../backend/src/work/application-access.ts'
import {ApplicationManagementService} from '../../backend/src/work/application-management.ts'
import {applicationMaterialStore} from '../src/application-credentials.ts'
import {memoryCredentialPort} from '../src/managed-mcp-credentials.ts'
import {createApplicationMcpRuntime} from '../src/application-mcp.ts'
import {createApplicationHttpTransport} from '../src/application-http.ts'
import {validateReferenceToolRules,referenceReadTool,referenceToolRules} from '../src/role-tool-grants.ts'
import {registerApplicationManagementTools} from '../src/application-management-tools.ts'
import {registerPlatformConfigurationGuard} from '../src/platform-configuration-guard.ts'
import {authorizeResourceManagement} from '../src/conversation-resource-management.ts'
import {applicationMcpServer,applicationMcpTool} from './fixtures/application-mcp-server.ts'

let container:StartedPostgreSqlContainer,pool:Pool,remote:Awaited<ReturnType<typeof applicationMcpServer>>
const identity={id:randomUUID,now:()=>new Date().toISOString()},name=(operation:string)=>'teloa_employee_application_'+operation
before(async()=>{
 useLocalContainerRuntime();container=await new PostgreSqlContainer('postgres:17-alpine').start();pool=new Pool({connectionString:container.getConnectionUri(),max:6,connectionTimeoutMillis:2000})
 await initializeMarketContents(pool);await initializeApplicationAccess(pool);await initializeRoles(pool);await initializeCollaboration(pool);await initializeGroupAgentGrants(pool);await initializeTasks(pool);await initializeObjectConversations(pool);await initializeTaskRuns(pool);await initializeRoleLifecycle(pool)
 await initializeResources(pool)
 remote=await applicationMcpServer()
},{timeout:180000})
after(async()=>{await remote?.close();await pool?.end();await stopTestContainer(container)})

async function fixture(t:TestContext,mcp=false){
 const owner=randomUUID(),state={scope:'SOC',version:1,employee:false,task:false,requested:null as string|null,selected:false,dbAuthorization:false,afterQuery:null as ((sql:string)=>void)|null,beforeSend:null as (()=>void)|null,materialReads:0}
 const servicePool=new Proxy(pool,{get(target,key){
  if(key==='connect')return async()=>{const client=await target.connect();return new Proxy(client,{get(db,property){
   if(property==='query')return async(...args:unknown[])=>{const result=await Reflect.apply(db.query,db,args);state.afterQuery?.(String(args[0]));return result}
   const value=Reflect.get(db,property);return typeof value==='function'?value.bind(db):value
  }})}
  const value=Reflect.get(target,key);return typeof value==='function'?value.bind(target):value
 }})
 const market=new MarketContentStore(pool,identity),library=new MarketLibraryService(pool,market,identity),materials=applicationMaterialStore(memoryCredentialPort()),readMaterial=materials.read
 materials.read=async(...args)=>{state.materialReads++;return readMaterial(...args)}
 const app=new ApplicationAccessService(servicePool,market,materials,identity),pack=applicationPackage({mcp,skill:false})
 const {content}=await market.import({ownerId:owner,kind:'human'},{kind:'industry-template',requestId:randomUUID(),source:{kind:'upload',name:'员工应用管理验收'},manifestPath:'teloa.json',files:pack.files,references:[]})
 const entry=(await library.install(owner,{requestId:randomUUID(),contentId:content.id,contentHash:content.hash,resourceIds:['app']})).resources[0]!.entry
 const createConnection=(label:string)=>app.saveConnection(owner,{requestId:randomUUID(),expectedVersion:0,libraryEntryId:entry.id,name:label,environment:'验收',baseUrl:mcp?remote.url:'https://logs.example.com',network:mcp?'private':'public',state:'active'})
 const connection=await createConnection('共享连接'),token='management-test-'+randomUUID()
 if(mcp)remote.accounts.set(token,{tools:[applicationMcpTool(),applicationMcpTool('read_alerts')]})
 const credential=await app.saveCredential(owner,{requestId:randomUUID(),expectedVersion:0,connectionId:connection.id,name:'已确认共享账号',upstreamSubject:'team-account',action:'replace',accountConfirmed:true,material:{token}})
 const roles=new RoleService(pool,identity),lifecycle=new RoleLifecycleService(pool,identity),create=(scopes:string[])=>roles.create(owner,{requestId:randomUUID(),fields:{name:scopes.join('/'),kind:'employee',scopes,duty:'核对日志',dataScope:'明确许可的资料',executionScope:'指定工具',skills:[],knowledge:[],runtimeConfig:{agentPresetId:'security-analyst'},responsibility:testRoleResponsibility}},{state:'paused'})
 const [role,other,shared]=await Promise.all([create(['SOC']),create(['AppSec']),create(['SOC','AppSec'])])
 const grants=new RoleToolGrantService(servicePool,identity.now,async(db,actor,employee,rules)=>{
  const candidates=await applicationGrantCandidates(db,actor,{kind:'employee',id:employee.id})
  validateReferenceToolRules(rules,[...referenceToolRules([{sourceId:'workbench',sourceVersion:'v1'}]),...(candidates.length?[applicationGrantRule(candidates)]:[])])
  await validateApplicationGrants(db,actor,{kind:'employee',id:employee.id},rules)
 }),service=new ApplicationManagementService(app,grants)
 const http=createApplicationHttpTransport(),runtime=createApplicationMcpRuntime(owner,async()=>app,{...http,request:async(...args)=>{const [c,request,signal,key,check]=args;return http.request(c,request,signal,key,async()=>{state.beforeSend?.();await check?.()})}})
 t.after(()=>runtime.dispose())
 const ctx=new Context();t.after(()=>ctx.fiber.dispose())
 for(const plugin of [LlmRuntime,SystemPrompt,ToolRuntime,SessionStore,SessionProjectionRegistry,AgentRegistry])await ctx.plugin(plugin)
 await ctx.plugin(AgentLoop,{agents:[]})
 const {agent}=await ctx.agents.create({sessionId:SessionId(randomUUID()),agentOptions:{provider:'fixture',model:'fixture'}})
 const instruction=()=>agent.session.append('user/message',createUserMessage({source:{kind:'user',rpcId:randomUUID()},content:[{type:'text',text:'为本业务员工配置指定应用身份及操作许可'}]}),{surfaceOp:'append'})
 agent.session.append('turn/start',{turn:1});instruction()
 const authorization={owner,conversation:async(sessionId:string)=>({ownerId:owner,sessionId,status:'ready' as const}),readTaskPolicy:async()=>null,isRoleConversation:async()=>state.employee,isTaskConversation:async()=>state.task,requestedRoleId:async()=>state.requested,binding:async()=>undefined,context:async(sessionId:string)=>{if(state.dbAuthorization)await pool.query('select 1');return {sessionId,scopeId:state.scope,roleId:null,version:state.version,locked:true}},scopes:async()=>[{scope:'SOC',title:'安全运营'},{scope:'AppSec',title:'应用安全'}]}
 t.after(registerApplicationManagementTools(ctx,{authorization,service:async()=>service,discover:(input,check,signal)=>runtime.discover(input,check,signal),admitText:text=>assert.ok(!text.includes(token),'工具及回执不得泄露密钥材料')}))
 t.after(registerPlatformConfigurationGuard(ctx,{...authorization,employeeSelected:async()=>state.selected}))
 const call=(operation:string,args:Record<string,unknown>,callId=randomUUID())=>ctx.tools.execute({agent,name:name(operation),arguments:args,callId:ToolCallId(callId),signal:AbortSignal.timeout(15000)})
 const value=(result:Awaited<ReturnType<typeof call>>)=>{assert.equal(result.isError,false,JSON.stringify(result));return JSON.parse(result.content.flatMap(row=>row.type==='text'?[row.text]:[]).join('\n'))}
 const read=async(connectionId=connection.id)=>value(await call('get',{roleId:role.id,connectionId})).value as Awaited<ReturnType<typeof service.get>>
 const command=async(extra:Record<string,unknown>={},connectionId=connection.id)=>({roleId:role.id,connectionId,expectedDigest:(await read(connectionId)).digest,...extra})
 const change=async(operation:string,extra:Record<string,unknown>={},connectionId=connection.id)=>value(await call(operation,await command(extra,connectionId)))
 const bind=()=>change('binding',{action:'bind',credentialId:credential.id})
 const management=async()=>{const auth=await authorizeResourceManagement(authorization,{agent,signal:AbortSignal.timeout(15000)},true);return {scope:auth.scope,sessionId:auth.sessionId,instructionId:auth.instruction!.messageId,assertCurrent:auth.assertCurrent}}
 const saved=()=>grants.get(owner,{roleId:role.id})
 const activate=async()=>{const current=(await roles.get(owner,role.id))!;return (await lifecycle.change(owner,{roleId:role.id,expectedVersion:current.version,action:'resume',reason:'配置完成'})).role}
 const journal=()=>pool.query('select * from teloa_application_management_changes where owner_id=$1 order by created_at',[owner])
 const history=new TeamConfigurationRevisionService(pool),configuration=(scope='SOC')=>history.current({ownerId:owner,scopeIds:['SOC','AppSec']},{scope})
 return {owner,ctx,agent,state,app,service,grants,roles,lifecycle,role,other,shared,connection,credential,token,createConnection,runtime,call,value,read,command,change,bind,management,saved,activate,instruction,journal,servicePool,configuration}
}

test('真实工具复用页面绑定、授权和默认记录，账号绑定不隐式授权且回执记录实际指令',async t=>{
 const f=await fixture(t),candidates=f.value(await f.call('connections',{roleId:f.role.id})).value
 assert.deepEqual(candidates.items.map((c:ApplicationConnection)=>c.id),[f.connection.id]);assert.equal(candidates.nextCursor,null)
 const initial=await f.read();assert.equal(initial.binding,null);assert.deepEqual(initial.permissions,[]);assert.deepEqual(initial.candidates,[])
 assert.ok(!JSON.stringify(initial).includes('materialId'));assert.equal(initial.credentials[0]!.id,f.credential.id)
 const before=await f.configuration(),other=await f.configuration('AppSec'),binding=await f.bind(),bound=await f.configuration();assert.equal((await f.saved()).grant,null)
 assert.equal(bound.revision!.version,before.revision!.version+1);assert.equal(bound.revision!.change.requestId,binding.value.requestId)
 assert.equal((await f.call('default',await f.command())).isError,true,'无操作权限不能选为默认连接')
 await f.change('permissions',{permissions:[{operation:'search',parameterLimits:'{"query":["security"]}',confirmation:'always'}]})
 assert.deepEqual(await f.configuration(),bound,'授权本身不生成可恢复配置')
 const defaulted=await f.change('default'),configured=await f.configuration()
 assert.equal(configured.revision!.version,bound.revision!.version+1);assert.equal(configured.revision!.change.requestId,defaulted.value.requestId)
 const snapshot=configured.revision!.snapshot;assert.equal(snapshot.format,'teloa.team-configuration/v4');if(snapshot.format!=='teloa.team-configuration/v4')throw Error('missing applications')
 assert.deepEqual(snapshot.applications.employees,[{roleId:f.role.id,connections:[f.connection.id],defaults:[{application:'example.apps/logs',connectionId:f.connection.id}],skillHttpMappings:[]}])
 assert.deepEqual(await f.configuration('AppSec'),other);assert.ok(!JSON.stringify(configured).includes(f.credential.id))
 const view=await f.app.list(f.owner,{}),current=await f.read(),stored=await f.saved()
 assert.deepEqual(view.bindings,[current.binding]);assert.deepEqual(view.defaults,[current.default]);assert.deepEqual(applicationOperationGrants(stored.grant!.rules),current.permissions)
 assert.equal(stored.roleVersion,2);assert.equal(f.state.materialReads,0)
 for(const row of (await f.journal()).rows){assert.equal(row.source.ownerId,f.owner);assert.equal(row.source.sessionId,f.agent.session.id);assert.equal(row.source.scope,'SOC');assert.ok(row.source.instructionId);assert.ok(!JSON.stringify(row).includes(f.token))}
})

test('同本人其他业务和共用员工先拒绝；员工、任务、预约员工、通用会话不提供配置能力',async t=>{
 const f=await fixture(t),input=await f.command(),before=await f.journal()
 for(const role of [f.other,f.shared])for(const operation of ['connections','get','binding']){
  const args=operation==='connections'?{roleId:role.id}:operation==='get'?{roleId:role.id,connectionId:f.connection.id}:{...input,roleId:role.id,action:'bind',credentialId:f.credential.id}
  assert.equal((await f.call(operation,args)).isError,true)
 }
 for(const mode of ['employee','task','requested','general','selected']){
  f.state.employee=mode==='employee';f.state.task=mode==='task';f.state.requested=mode==='requested'?f.role.id:null;f.state.scope=mode==='general'?'general':'SOC';f.state.selected=mode==='selected'
  for(const tool of applicationManagementToolNames){const operation=tool.slice(name('').length),args=operation==='connections'?{roleId:f.role.id}:operation==='get'?{roleId:f.role.id,connectionId:f.connection.id}:{...input,...(operation==='binding'?{action:'bind',credentialId:f.credential.id}:operation==='permissions'?{permissions:[]}:{})};assert.equal((await f.call(operation,args)).isError,true,mode+tool)}
 }
 assert.equal((await f.journal()).rowCount,before.rowCount);assert.equal((await f.app.list(f.owner,{})).bindings.length,0);assert.equal(f.state.materialReads,0)
})

test('候选分页有界、排序稳定，不带其他员工的授权或账号绑定',async t=>{
 const f=await fixture(t)
 for(let i=0;i<51;i++)await f.createConnection('候选 '+i)
 await f.app.saveBinding(f.owner,{requestId:randomUUID(),expectedVersion:0,subject:{kind:'employee',id:f.other.id},connectionId:f.connection.id,credentialId:f.credential.id,state:'active'})
 const first=f.value(await f.call('connections',{roleId:f.role.id})).value,second=f.value(await f.call('connections',{roleId:f.role.id,after:first.nextCursor})).value
 assert.equal(first.items.length,50);assert.equal(second.items.length,2);assert.equal(second.nextCursor,null);assert.equal(new Set([...first.items,...second.items].map(c=>c.id)).size,52)
 assert.ok(!JSON.stringify(first).includes(f.other.id));assert.ok(!JSON.stringify(first).includes(f.credential.id));assert.equal((await f.read()).binding,null)
})

test('待确认或别的连接凭据不能绑定，正文不能夹带身份、管理域或密钥',async t=>{
 const f=await fixture(t),other=await f.createConnection('另一连接'),pending=await f.app.saveCredential(f.owner,{requestId:randomUUID(),expectedVersion:0,connectionId:f.connection.id,name:'待确认账号',upstreamSubject:'pending-account',action:'replace',accountConfirmed:false,material:{token:'pending-test-value'}})
 for(const extra of [{credentialId:pending.id},{connectionId:other.id},{scope:'AppSec'},{subject:{kind:'owner'}},{material:{token:'new-value'}},{action:'default'}])assert.equal((await f.call('binding',{...await f.command({action:'bind',credentialId:f.credential.id}),...extra})).isError,true)
 assert.equal((await f.app.list(f.owner,{})).bindings.length,0);assert.equal((await f.journal()).rowCount,0)
})

test('同一连接的操作替换保留其他工具和连接；命名操作与受限 HTTP 分别授权',async t=>{
 const f=await fixture(t);await f.bind();const second=await f.createConnection('第二连接'),otherCredential=await f.app.saveCredential(f.owner,{requestId:randomUUID(),expectedVersion:0,connectionId:second.id,name:'第二账号',upstreamSubject:'second',action:'replace',accountConfirmed:true,material:{token:'second-token'}})
 await f.app.saveBinding(f.owner,{requestId:randomUUID(),expectedVersion:0,subject:{kind:'employee',id:f.role.id},connectionId:second.id,credentialId:otherCredential.id,state:'active'})
 const reference={name:referenceReadTool,allowed:[{id:'workbench',version:'v1'}]},otherGrant={application:'example.apps/logs',connectionId:second.id,operation:'search',parameterLimits:'{}',confirmation:'always' as const}
 await f.grants.change(f.owner,{roleId:f.role.id,expectedRoleVersion:1,action:'save',rules:[reference,applicationGrantRule([otherGrant])]})
 await f.change('permissions',{permissions:[{operation:'search',parameterLimits:'{"query":["security"]}'}]})
 let rules=(await f.saved()).grant!.rules
 assert.deepEqual(rules.find(row=>row.name===referenceReadTool),reference);assert.ok(applicationOperationGrants(rules).some(row=>row.connectionId===second.id))
 const own=()=>[applicationGrantRule(applicationOperationGrants(rules).filter(row=>row.connectionId===f.connection.id))]
 assert.equal(applicationCallAllowed(own(),{application:'example.apps/logs',operation:'search',parameters:'{"query":"outside"}'}),false)
 assert.equal(applicationCallAllowed(own(),{application:'example.apps/logs',operation:'@http',parameters:JSON.stringify(httpInput())}),false)
 assert.equal((await f.call('permissions',await f.command({permissions:[{operation:'@http'}]}))).isError,true)
 await f.change('permissions',{permissions:[{operation:'@http',httpScope:JSON.stringify(httpScope())}]});rules=(await f.saved()).grant!.rules
 assert.equal(applicationCallAllowed(own(),{application:'example.apps/logs',operation:'@http',parameters:JSON.stringify(httpInput())}),true)
 assert.equal(applicationCallAllowed(own(),{application:'example.apps/logs',operation:'@http',parameters:JSON.stringify({...httpInput(),path:'/outside'})}),false)
 assert.deepEqual(applicationOperationGrants(rules).find(row=>row.connectionId===second.id),otherGrant)
})

test('在岗员工允许删除既有许可，不允许通过缩权通道改变参数、确认策略或增加工具',async t=>{
 const f=await fixture(t);await f.bind();await f.change('permissions',{permissions:[{operation:'search',parameterLimits:'{"query":["security"]}'}]})
 const grant=(await f.saved()).grant!,reference={name:referenceReadTool,allowed:[{id:'workbench',version:'v1'}]}
 await f.grants.change(f.owner,{roleId:f.role.id,expectedRoleVersion:grant.roleVersion,action:'save',rules:[reference,...grant.rules]});await f.activate()
 for(const permission of [{operation:'search'},{operation:'search',parameterLimits:'{"query":["security"]}',confirmation:'never'},{operation:'@http',httpScope:JSON.stringify(httpScope())}])assert.equal((await f.call('permissions',await f.command({permissions:[permission]}))).isError,true)
 await f.app.saveConnection(f.owner,{requestId:randomUUID(),id:f.connection.id,expectedVersion:1,libraryEntryId:f.connection.libraryEntryId,name:f.connection.name,environment:f.connection.environment,baseUrl:f.connection.baseUrl,network:f.connection.network,state:'disabled'})
 await f.change('permissions',{permissions:[]})
 assert.deepEqual((await f.saved()).grant!.rules,[reference]);assert.equal((await f.roles.get(f.owner,f.role.id))!.state,'active')
})

test('重试绑定或授权只返回旧回执，后续撤权不复活；同请求不得改目标或指令来源',async t=>{
 const f=await fixture(t),management=await f.management(),request={...await f.command(),requestId:randomUUID(),operation:'bind',credentialId:f.credential.id}
 const first=await f.service.change(f.owner,request,management);await f.change('binding',{action:'unbind'})
 const configuration=await f.configuration()
 const retry=await f.service.change(f.owner,request,management);assert.equal(retry.replayed,true);assert.deepEqual(retry.result,first.result);assert.equal((await f.read()).binding!.state,'revoked')
 assert.deepEqual(await f.configuration(),configuration,'重放不恢复绑定，不追加旧请求修订')
 await assert.rejects(f.service.change(f.owner,{...request,operation:'unbind',credentialId:undefined},management),{code:'teloa/version-conflict'})
 f.agent.session.append('turn/start',{turn:2});f.instruction();await assert.rejects(f.service.change(f.owner,request,await f.management()),{code:'teloa/version-conflict'})
 await f.bind();const m=await f.management(),permissions={...await f.command({permissions:[{operation:'search'}]}),requestId:randomUUID(),operation:'permissions'}
 await f.service.change(f.owner,permissions,m);await f.change('permissions',{permissions:[]});assert.equal((await f.service.change(f.owner,permissions,m)).replayed,true);assert.equal((await f.saved()).grant!.state,'revoked')
})

test('平台工具撤权与解除绑定不等待团队配置锁，审计和当前身份仍按同一事务提交',async t=>{
 const f=await fixture(t);await f.bind();await f.change('permissions',{permissions:[{operation:'search'}]})
 const before=await f.configuration(),blocker=await pool.connect();let pending:Promise<void>|undefined,timer:ReturnType<typeof setTimeout>|undefined
 try{
  await blocker.query('begin');await lockBusinessConfiguration(blocker,f.owner,'SOC')
  pending=(async()=>{await f.change('permissions',{permissions:[]});await f.change('binding',{action:'unbind'})})();void pending.catch(()=>{})
  assert.equal(await Promise.race([pending.then(()=>true),new Promise<boolean>(resolve=>{timer=setTimeout(()=>resolve(false),5000)})]),true,'团队配置等待不能拖延平台工具的撤权')
 }finally{clearTimeout(timer);await blocker.query('rollback');blocker.release();await pending?.catch(()=>{})}
 assert.deepEqual(await f.configuration(),before);assert.equal((await f.saved()).grant!.state,'revoked');assert.equal((await f.read()).binding!.state,'revoked');assert.equal((await f.journal()).rowCount,4)
})

test('旧预览和审批后换业务或换指令均拒绝，绑定配置不发生',async t=>{
 const f=await fixture(t),old=await f.command({action:'bind',credentialId:f.credential.id})
 await f.app.saveCredential(f.owner,{requestId:randomUUID(),id:f.credential.id,expectedVersion:1,connectionId:f.connection.id,name:f.credential.name,upstreamSubject:f.credential.upstreamSubject,action:'replace',accountConfirmed:true,material:{token:'rotated-test-token'}})
 assert.equal((await f.call('binding',old)).isError,true)
 for(const mode of ['business','instruction']){
  const args=await f.command({action:'bind',credentialId:f.credential.id})
  const off=f.ctx.on('tools/pre-execute',async(_exec,next)=>{if(mode==='business')f.state.version++;else f.instruction();return next()})
  try{assert.equal((await f.call('binding',args)).isError,true)}finally{off()}
 }
 assert.equal((await f.app.list(f.owner,{})).bindings.length,0)
})

for(const operation of ['binding','permissions','default'])test('真实 '+operation+' 与审计写完后失去会话权限，整个事务回滚',async t=>{
 const f=await fixture(t)
 if(operation!=='binding')await f.bind()
 if(operation==='default')await f.change('permissions',{permissions:[{operation:'search'}]})
 const view=await f.app.list(f.owner,{}),grant=await f.saved(),journal=(await f.journal()).rowCount,configuration=await f.configuration(),appChanges=(await pool.query('select count(*)::int n from teloa_application_changes where owner_id=$1',[f.owner])).rows[0].n
 const args=await f.command(operation==='binding'?{action:'bind',credentialId:f.credential.id}:operation==='permissions'?{permissions:[{operation:'search'}]}:{})
 f.state.afterQuery=sql=>{if(sql.startsWith('insert into teloa_application_management_changes')){f.state.afterQuery=null;f.state.version++}}
 assert.equal((await f.call(operation,args)).isError,true)
 assert.deepEqual(await f.app.list(f.owner,{}),view);assert.deepEqual(await f.saved(),grant);assert.equal((await f.journal()).rowCount,journal)
 assert.deepEqual(await f.configuration(),configuration,'提交前失权同时回滚配置历史')
 assert.equal((await pool.query('select count(*)::int n from teloa_application_changes where owner_id=$1',[f.owner])).rows[0].n,appChanges)
 f.value(await f.call(operation,await f.command(operation==='binding'?{action:'bind',credentialId:f.credential.id}:operation==='permissions'?{permissions:[{operation:'search'}]}:{})))
})

test('同一请求并发重试只写一次；独立的过期预览不能覆盖已经保存的选择',async t=>{
 const f=await fixture(t),management=await f.management(),request={...await f.command(),requestId:randomUUID(),operation:'bind',credentialId:f.credential.id}
 const replies=await Promise.all(Array.from({length:8},()=>f.service.change(f.owner,request,management)))
 assert.equal(replies.filter(row=>!row.replayed).length,1);assert.equal((await f.journal()).rowCount,1);assert.equal((await f.read()).binding!.version,1)
 await assert.rejects(f.service.change(f.owner,{...request,requestId:randomUUID()},management),{code:'teloa/version-conflict'})
})

test('管理读取验证持久元数据的实际身份，损坏账号或默认记录不能作为其他员工的配置返回',async t=>{
 const f=await fixture(t);await f.bind();await f.change('permissions',{permissions:[{operation:'search'}]});await f.change('default')
 await pool.query("update teloa_application_defaults set value=jsonb_set(value,'{subject,id}',to_jsonb($2::text)) where owner_id=$1",[f.owner,f.other.id])
 assert.equal((await f.call('get',{roleId:f.role.id,connectionId:f.connection.id})).isError,true)
 await pool.query('delete from teloa_application_defaults where owner_id=$1',[f.owner])
 await pool.query("update teloa_application_credentials set value=jsonb_set(value,'{credential,connectionId}',to_jsonb($2::text)) where owner_id=$1",[f.owner,randomUUID()])
 assert.equal((await f.call('get',{roleId:f.role.id,connectionId:f.connection.id})).isError,true);assert.equal(f.state.materialReads,0)
})

test('真实 MCP 先以员工账号发现再授权，其他员工目录和未来新增工具不会进入许可',async t=>{
 const f=await fixture(t,true);await f.bind();assert.deepEqual((await f.read()).candidates,[])
 const listed=remote.counts.list,calls=remote.counts.calls.length;await f.change('discover')
 assert.equal(remote.counts.list,listed+2);assert.equal(remote.counts.calls.length,calls);assert.equal((await f.saved()).grant,null)
 const current=await f.read();assert.deepEqual(current.candidates.map(row=>row.operation),['read_alerts','search_logs'])
 await f.change('permissions',{permissions:[{operation:'search_logs',parameterLimits:'{"tenant":["security"]}'}]})
 const selected=(await f.saved()).grant!.rules;assert.equal(applicationOperationGrants(selected)[0]!.toolHash,current.candidates.find(row=>row.operation==='search_logs')!.toolHash)
 remote.accounts.get(f.token)!.tools.push(applicationMcpTool('new_action'));await f.change('discover')
 assert.deepEqual((await f.saved()).grant!.rules,selected);assert.equal((await f.read()).permissions.length,1)
})

for(const stage of ['begin','send','list','finish'])test('MCP 发现于 '+stage+' 阶段失去管理权限，不发送后续请求或提交就绪目录',async t=>{
 const f=await fixture(t,true);await f.bind();const before=remote.counts.initialize,listed=remote.counts.list
 if(stage==='begin'||stage==='finish')f.state.afterQuery=sql=>{if(sql.startsWith(stage==='begin'?'insert into teloa_application_mcp_catalogs':'update teloa_application_mcp_catalogs')){f.state.afterQuery=null;f.state.version++}}
 if(stage==='send')f.state.beforeSend=()=>{f.state.beforeSend=null;f.state.version++}
 if(stage==='list')remote.accounts.get(f.token)!.beforeList=async()=>{delete remote.accounts.get(f.token)!.beforeList;f.state.version++}
 assert.equal((await f.call('discover',await f.command())).isError,true)
 const view=await f.app.list(f.owner,{})
 assert.ok(view.catalogs.every(row=>row.state!=='ready'));assert.equal((await f.saved()).grant,null)
 if(stage==='begin'||stage==='send'){assert.equal(remote.counts.initialize,before);assert.equal(remote.counts.list,listed)}
 if(stage==='list')assert.equal(remote.counts.list,listed+1)
 f.state.afterQuery=null;f.state.beforeSend=null;await f.change('discover');assert.equal((await f.read()).candidates.length,2)
})


test('生产六连接池并发真实工具重试和读取，提交复核复用数据库时不互相耗尽连接',async t=>{
 const f=await fixture(t);f.state.dbAuthorization=true
 const input=await f.command({action:'bind',credentialId:f.credential.id}),callId=randomUUID()
 const results=await Promise.all(Array.from({length:8},()=>f.call('binding',input,callId)))
 for(const result of results)f.value(result)
 assert.equal((await f.journal()).rowCount,1)
 const reads=await Promise.all(Array.from({length:8},()=>f.call('get',{roleId:f.role.id,connectionId:f.connection.id})))
 for(const result of reads)assert.equal(f.value(result).value.binding.version,1)
})

test('六连接池上八名员工并发发现各自目录，短事务排队不串行化远端 MCP 网络等待',async t=>{
 const f=await fixture(t,true);f.state.dbAuthorization=true
 const commands:Record<string,unknown>[]=[]
 for(let i=0;i<8;i++){
  const role=await f.roles.create(f.owner,{requestId:randomUUID(),fields:{name:'并发员工 '+i,kind:'employee',scopes:['SOC'],duty:'核对日志',dataScope:'已授权资料',executionScope:'指定操作',skills:[],knowledge:[],responsibility:testRoleResponsibility}},{state:'paused'})
  await f.app.saveBinding(f.owner,{requestId:randomUUID(),expectedVersion:0,subject:{kind:'employee',id:role.id},connectionId:f.connection.id,credentialId:f.credential.id,state:'active'})
  const current=f.value(await f.call('get',{roleId:role.id,connectionId:f.connection.id})).value
  commands.push({roleId:role.id,connectionId:f.connection.id,expectedDigest:current.digest})
 }
 let entered=0,release!:()=>void,allEntered!:()=>void
 const blocked=new Promise<void>(resolve=>{release=resolve}),ready=new Promise<void>(resolve=>{allEntered=resolve})
 remote.accounts.get(f.token)!.beforeList=async()=>{if(++entered===8)allEntered();await blocked}
 const discovering=Promise.all(commands.map(command=>f.call('discover',command))),timeout=AbortSignal.timeout(10000)
 try{await Promise.race([ready,new Promise<void>((_,reject)=>timeout.addEventListener('abort',()=>reject(Error('远端请求被事务队列串行阻塞')),{once:true}))])}finally{release()}
 for(const result of await discovering)f.value(result)
 assert.equal((await f.app.list(f.owner,{})).catalogs.filter(row=>row.state==='ready').length,8)
 assert.equal((await f.saved()).grant,null)
})

test('平台业务对话与页面共用连接选用，明确指令和提交前范围复核，员工会话无法修改',async t=>{
 const f=await fixture(t),before=await f.configuration(),selected=await f.change('selection',{action:'select'}),selection=(await f.read()).selection
 assert.deepEqual(selection.connectionIds,[f.connection.id]);assert.equal((await f.read()).binding,null);assert.equal((await f.saved()).grant,null);assert.equal((await f.configuration()).revision!.version,before.revision!.version+1)
 const after=await f.configuration();f.state.afterQuery=sql=>{if(sql.startsWith('insert into teloa_application_selections'))f.state.version++}
 assert.equal((await f.call('selection',await f.command({action:'unselect'}))).isError,true);f.state.afterQuery=null;assert.deepEqual(await f.configuration(),after);assert.deepEqual((await f.read()).selection,selection)
 const command=await f.command({action:'unselect'}),callId=randomUUID(),removed=f.value(await f.call('selection',command,callId));assert.deepEqual((await f.read()).selection.connectionIds,[])
 await f.change('selection',{action:'select'});const current=await f.read();const replay=f.value(await f.call('selection',command,callId));assert.equal(replay.value.replayed,true);assert.deepEqual(replay.value.result,removed.value.result);assert.deepEqual((await f.read()).selection,current.selection)
 for(const role of [f.other,f.shared])assert.equal((await f.call('selection',{...await f.command({action:'unselect'}),roleId:role.id})).isError,true)
 f.state.employee=true;assert.equal((await f.call('selection',{...command,expectedDigest:current.digest})).isError,true);f.state.employee=false
 const journal=(await f.journal()).rows.filter(row=>['select','unselect'].includes(row.operation));assert.equal(journal.length,3);assert.equal(journal[0]!.request_id,selected.value.requestId);assert.equal(f.state.materialReads,0)
})
