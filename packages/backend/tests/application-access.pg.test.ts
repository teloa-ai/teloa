import test,{before,after} from 'node:test'
import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {createServer,type Server} from 'node:http'
import {PostgreSqlContainer,type StartedPostgreSqlContainer} from '@testcontainers/postgresql'
import {applicationCallToolName,applicationGrantRule,applicationCallAllowed,type ApplicationOperationGrant,type DigitalRole} from '@teloa/contract'
import {Pool} from './postgres-test-lifecycle.ts'
import {useLocalContainerRuntime} from './testcontainers-env.ts'
import {initializeMarketContents,MarketContentStore} from '../src/market/content-store.ts'
import {MarketLibraryService} from '../src/market/library.ts'
import {ApplicationAccessService,initializeApplicationAccess,validateApplicationGrants,type ApplicationCaller} from '../src/work/application-access.ts'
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
import {executeApplicationCall} from '../../harness-dsh/src/application-tool.ts'
type ToolExecution=Parameters<typeof executeApplicationCall>[1]
import {createApplicationHttpTransport} from '../../harness-dsh/src/application-http.ts'

let pool:Pool,container:StartedPostgreSqlContainer,server:Server,origin:string
const identity={id:randomUUID,now:()=>new Date().toISOString()},requests:{authorization:string;path:string;body:string}[]=[],transport=createApplicationHttpTransport()
before(async()=>{
 useLocalContainerRuntime();container=await new PostgreSqlContainer('postgres@sha256:18cfe3ef5e6815560c98237d6216d1e5119702fb0f3894c8785dd58b8bbe5d73').start();pool=new Pool({connectionString:container.getConnectionUri()})
 await initializeMarketContents(pool);await initializeApplicationAccess(pool);await initializeRoles(pool);await initializeCollaboration(pool);await initializeGroupAgentGrants(pool);await initializeTasks(pool);await initializeObjectConversations(pool);await initializeTaskRuns(pool);await initializeRoleLifecycle(pool)
 server=createServer(async(req,res)=>{let body='';for await(const chunk of req)body+=chunk.toString();requests.push({authorization:req.headers.authorization??'',path:req.url??'',body});if(req.url==='/drop'){req.socket.destroy();return}res.setHeader('content-type','application/json');res.end(JSON.stringify({result:'ok',authorization:req.headers.authorization,body}))})
 await new Promise<void>(resolve=>server.listen(0,'127.0.0.1',resolve));origin='http://127.0.0.1:'+(server.address() as {port:number}).port
},{timeout:180000})
after(async()=>{transport.dispose();server?.closeAllConnections();await new Promise<void>(resolve=>server?server.close(()=>resolve()):resolve());await pool?.end();await container?.stop()})
async function fixture(){
 const owner=randomUUID(),market=new MarketContentStore(pool,identity),library=new MarketLibraryService(pool,market,identity),materials=applicationMaterialStore(memoryCredentialPort()),app=new ApplicationAccessService(pool,market,materials,identity),pack=applicationPackage({skill:false})
 assert.equal(pack.definition.capabilities.kind,'http');if(pack.definition.capabilities.kind!=='http')throw Error()
 pack.definition.capabilities.operations.push({id:'remove',title:'删除记录',description:'删除指定记录',effect:'write',method:'DELETE',path:'/records/{record}',parameters:[{name:'record',title:'记录编号',type:'string',required:true,in:'path',target:'record'}]},{id:'uncertain',title:'模拟不确定写入',description:'返回前连接中断',effect:'write',method:'POST',path:'/drop',parameters:[]})
 pack.files.find(row=>row.path==='app.json')!.bytes=new TextEncoder().encode(JSON.stringify(pack.definition))
 const {content}=await market.import({ownerId:owner,kind:'human'},{kind:'industry-template',requestId:randomUUID(),source:{kind:'upload',name:'应用验收'},manifestPath:'teloa.json',files:pack.files,references:[]})
 const entry=(await library.install(owner,{requestId:randomUUID(),contentId:content.id,contentHash:content.hash,resourceIds:['app']})).resources[0]!.entry
 const connection=await app.saveConnection(owner,{requestId:randomUUID(),expectedVersion:0,libraryEntryId:entry.id,name:'日志服务',environment:'验收',baseUrl:origin,network:'private',state:'active'})
 const key='teloa-test-'+randomUUID(),credential=await app.saveCredential(owner,{requestId:randomUUID(),expectedVersion:0,connectionId:connection.id,name:'共享只读账号',upstreamSubject:'team-account',action:'replace',accountConfirmed:true,material:{token:key}})
 const roles=new RoleService(pool,identity),lifecycle=new RoleLifecycleService(pool,identity),grants=new RoleToolGrantService(pool,identity.now,(db,owner,role,rules)=>validateApplicationGrants(db,owner,{kind:'employee',id:role.id},rules))
 const employee=async(name:string)=>{const created=await roles.create(owner,{requestId:randomUUID(),fields:{name,kind:'employee',scopes:['general'],duty:'核对日志',dataScope:'已授权日志',executionScope:'明确操作',skills:[],knowledge:[],runtimeConfig:{agentPresetId:'security-analyst'},responsibility:{triggers:[],autonomousActions:[],confirmationPoints:[],escalationRules:[],deliveryChecks:[]}}});return (await lifecycle.change(owner,{roleId:created.id,expectedVersion:created.version,action:'pause',reason:'配置应用身份'})).role}
 const bind=(role:DigitalRole)=>app.saveBinding(owner,{requestId:randomUUID(),expectedVersion:0,subject:{kind:'employee',id:role.id},connectionId:connection.id,credentialId:credential.id,state:'active'})
 const grant=(operation='search',parameterLimits='{}',connectionId=connection.id):ApplicationOperationGrant=>({application:'example.apps/logs',connectionId,operation,parameterLimits,confirmation:'never'})
 const enable=async(role:DigitalRole,operations:ApplicationOperationGrant[])=>{const saved=await grants.change(owner,{roleId:role.id,expectedRoleVersion:role.version,action:'save',rules:[applicationGrantRule(operations)]});return (await lifecycle.change(owner,{roleId:role.id,expectedVersion:saved.roleVersion,action:'resume',reason:'配置完成'})).role}
 const prepare=async(role:DigitalRole)=>{
  const task=await new TaskService(pool,identity).create(owner,{requestId:randomUUID(),fields:{title:'应用验收',goal:'按许可查询日志',scope:'general'},assignee:{roleId:role.id,expectedVersion:role.version}}),sessionId=randomUUID(),conversationId=randomUUID(),inspect=async()=>({id:conversationId,ownerId:owner,sessionId,status:'ready'})
  await new ObjectConversationService(pool,inspect,identity.now).change(owner,{requestId:randomUUID(),kind:'task',objectId:task.id,expectedObjectVersion:task.version,sessionId,expectedLinkVersion:0,action:'link'})
  const runs=new TaskRunService(pool,identity,inspect,{allowedTools:[],roleGrants:{validate:(rules,_knowledge,context)=>validateApplicationGrants(context.db,owner,{kind:'employee',id:role.id},rules),recheck:async()=>{}}})
  const run=await runs.prepare(owner,{requestId:randomUUID(),taskId:task.id,expectedTaskVersion:task.version,roleId:role.id,expectedRoleVersion:role.version,sessionId,expectedLinkVersion:1});await runs.claim(owner,{runId:run.id})
  const caller=async(_exec:ToolExecution,args:unknown)=>{const policy=await runs.toolPolicy(owner,{sessionId});if(!policy?.allowedTools.includes(applicationCallToolName)||!applicationCallAllowed(policy.argumentRules,args))throw Object.assign(Error('denied'),{code:'teloa/forbidden'});return {id:run.id,roleId:run.roleId,sessionId}}
  const execute=(operation='search',parameters:Record<string,unknown>={query:'allowed'},id=randomUUID())=>executeApplicationCall({owner,service:async()=>app,caller},{name:applicationCallToolName,callId:id,arguments:{application:'example.apps/logs',operation,parameters:JSON.stringify(parameters)},signal:new AbortController().signal} as ToolExecution,transport)
  return {run,runs,execute}
 }
 return {owner,app,entry,connection,credential,key,employee,bind,grant,enable,prepare,lifecycle,roles,grants}
}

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

test('同账号人工确认的密钥轮换继续旧运行；未确认轮换先停止，确认后使用新材料',async()=>{
 const f=await fixture(),a=await f.employee('轮换员工');await f.bind(a);const work=await f.prepare(await f.enable(a,[f.grant()])),next='rotated-'+randomUUID()
 const pending=await f.app.saveCredential(f.owner,{requestId:randomUUID(),id:f.credential.id,expectedVersion:f.credential.version,connectionId:f.connection.id,name:f.credential.name,upstreamSubject:f.credential.upstreamSubject,action:'replace',accountConfirmed:false,material:{token:next}})
 const before=requests.length;await assert.rejects(work.execute(),{code:'teloa/dependency-unavailable'});assert.equal(requests.length,before)
 await f.app.saveCredential(f.owner,{requestId:randomUUID(),id:pending.id,expectedVersion:pending.version,connectionId:f.connection.id,name:pending.name,upstreamSubject:pending.upstreamSubject,action:'confirm'})
 const output=await work.execute();assert.ok(!output.includes(next));assert.equal(requests.at(-1)!.authorization,'Bearer '+next)
 await assert.rejects(f.app.saveCredential(f.owner,{requestId:randomUUID(),id:pending.id,expectedVersion:pending.version+1,connectionId:f.connection.id,name:pending.name,upstreamSubject:'different-account',action:'replace',accountConfirmed:true,material:{token:'another-key'}}),{code:'teloa/conflict'})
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
 const second=await f.app.saveConnection(f.owner,{requestId:randomUUID(),expectedVersion:0,libraryEntryId:f.entry.id,name:'生产',environment:'生产',baseUrl:origin,network:'private',state:'active'}),credential=await f.app.saveCredential(f.owner,{requestId:randomUUID(),expectedVersion:0,connectionId:second.id,name:'生产账号',upstreamSubject:'prod-account',action:'replace',accountConfirmed:true,material:{token:'production-secret'}})
 await f.app.saveBinding(f.owner,{requestId:randomUUID(),expectedVersion:0,subject:{kind:'employee',id:a.id},connectionId:second.id,credentialId:credential.id,state:'active'})
 const active=await f.enable(a,[f.grant(),f.grant('search','{}',second.id)]);await assert.rejects(f.prepare(active),{code:'teloa/conflict'})
 const initial=await f.app.saveDefault(f.owner,{requestId:randomUUID(),expectedVersion:0,subject:{kind:'employee',id:a.id},connectionId:f.connection.id}),old=await f.prepare(active)
 await f.app.saveDefault(f.owner,{requestId:randomUUID(),expectedVersion:initial.version,subject:{kind:'employee',id:a.id},connectionId:second.id});await old.execute();assert.equal(requests.at(-1)!.authorization,'Bearer '+f.key)
 const fresh=await f.prepare(active);await fresh.execute();assert.equal(requests.at(-1)!.authorization,'Bearer production-secret')
 await f.app.saveConnection(f.owner,{requestId:randomUUID(),id:second.id,expectedVersion:second.version,libraryEntryId:second.libraryEntryId,name:second.name,environment:second.environment,baseUrl:second.baseUrl,network:second.network,state:'disabled'})
 await assert.rejects(f.prepare(active),{code:'teloa/dependency-unavailable'});await old.execute();assert.equal(requests.at(-1)!.authorization,'Bearer '+f.key)
})

async function ownerFixture(){
 const f=await fixture(),token='owner-key-'+randomUUID(),credential=await f.app.saveCredential(f.owner,{requestId:randomUUID(),expectedVersion:0,connectionId:f.connection.id,name:'本人账号',upstreamSubject:'owner-account',action:'replace',accountConfirmed:true,material:{token}})
 const binding=await f.app.saveBinding(f.owner,{requestId:randomUUID(),expectedVersion:0,subject:{kind:'owner'},connectionId:f.connection.id,credentialId:credential.id,state:'active'})
 await f.app.saveOwnerPermissions(f.owner,{requestId:randomUUID(),expectedVersion:0,grants:[f.grant('search','{"query":["allowed"]}')]})
 const input=()=>({sessionId:randomUUID(),conversation:{messageId:randomUUID(),seq:1,contextFingerprint:'a'.repeat(64)}})
 const execute=(caller:ApplicationCaller,callId=randomUUID(),params={query:'allowed'},beforeSend?:()=>Promise<void>)=>executeApplicationCall({owner:f.owner,service:async()=>f.app,caller:async()=>caller},{name:applicationCallToolName,callId,signal:AbortSignal.timeout(5000),arguments:{application:'example.apps/logs',operation:'search',parameters:JSON.stringify(params)}} as ToolExecution,beforeSend?{...transport,request:async(...args)=>{await beforeSend();return transport.request(...args)}}:transport)
 return {...f,ownerCredential:credential,ownerToken:token,ownerBinding:binding,input,execute}
}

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
 assert.match(JSON.stringify(await f.app.describeConversation(f.owner,unconfigured,{})),/请选择默认连接/)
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
