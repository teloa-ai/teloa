import test,{before,after} from 'node:test'
import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {PostgreSqlContainer,type StartedPostgreSqlContainer} from '@testcontainers/postgresql'
import {applicationProgramDigest,applicationGrantRule,WorkError,type ApplicationOperationGrant} from '@teloa/contract'
import {Pool,stopTestContainer} from './postgres-test-lifecycle.ts'
import {useLocalContainerRuntime} from './testcontainers-env.ts'
import {initializeTeloaDatabase} from '../src/work/initialize-database.ts'
import {MarketContentStore,readMarketApplicationProgram} from '../src/market/content-store.ts'
import {MarketLibraryService} from '../src/market/library.ts'
import {ApplicationAccessService,validateApplicationGrants,applicationGrantCandidates} from '../src/work/application-access.ts'
import {applicationReadinessFacts} from '../src/work/application-readiness-facts.ts'
import {applicationDefinitionReadiness} from '../src/work/role-application-readiness.ts'
import {applicationPreparationFingerprints,readApplicationPreparationFacts} from '../src/work/application-preparation-fingerprint.ts'
import {applicationPreparationChecks} from '../src/work/application-preparation.ts'
import {RoleService} from '../src/work/roles.ts'
import {RoleLifecycleService} from '../src/work/role-lifecycle.ts'
import {RoleToolGrantService} from '../src/work/role-tool-grants.ts'
import {TaskService} from '../src/work/tasks.ts'
import {TaskRunService} from '../src/work/task-runs.ts'
import {ObjectConversationService} from '../src/work/object-conversations.ts'
import {TeamConfigurationRevisionService} from '../src/work/team-configuration-revisions.ts'
import {TeamConfigurationRestoreService} from '../src/work/team-configuration-restore.ts'
import {TeamApplicationConfigurationRestore} from '../src/work/team-configuration-application-restore.ts'
import {applicationPackage} from './fixtures/application-package.ts'
import {testRoleResponsibility} from './role-test-fixture.ts'
import {applicationMaterialStore} from '../../harness-dsh/src/application-credentials.ts'
import {memoryCredentialPort} from '../../harness-dsh/src/managed-mcp-credentials.ts'
import {createApplicationAccessHandler} from '../../harness-dsh/src/application-access.ts'
import {createApplicationAccessApi} from '../../client/ui-workbench/src/client/application-access-api.ts'

let pool:Pool,container:StartedPostgreSqlContainer
const identity={id:randomUUID,now:()=>new Date().toISOString()},call={application:'example.apps/local',operation:'search_logs',parameters:{tenant:'security'}}
before(async()=>{useLocalContainerRuntime();container=await new PostgreSqlContainer('postgres@sha256:18cfe3ef5e6815560c98237d6216d1e5119702fb0f3894c8785dd58b8bbe5d73').start();pool=new Pool({connectionString:container.getConnectionUri(),max:12});await initializeTeloaDatabase(pool)},{timeout:180000})
after(async()=>{await pool?.end();await stopTestContainer(container)})
async function fixture(stdio=true){
 const owner=randomUUID(),market=new MarketContentStore(pool,identity),library=new MarketLibraryService(pool,market,identity),app=new ApplicationAccessService(pool,market,applicationMaterialStore(memoryCredentialPort()),identity),pack=applicationPackage({stdio,mcp:!stdio,skill:false})
 const {content}=await market.import({ownerId:owner,kind:'human'},{kind:'industry-template',requestId:randomUUID(),source:{kind:'upload',name:'程序许可验收'},manifestPath:'teloa.json',files:pack.files,references:[]}),entry=(await library.install(owner,{requestId:randomUUID(),contentId:content.id,contentHash:content.hash,resourceIds:['app']})).resources[0]!.entry
 const connection=await app.saveConnection(owner,{requestId:randomUUID(),expectedVersion:0,libraryEntryId:entry.id,name:'程序许可',environment:'验收',baseUrl:'https://logs.example.com/api',network:'public',state:'active'})
 const roles=new RoleService(pool,identity),lifecycle=new RoleLifecycleService(pool,identity),role=await roles.create(owner,{requestId:randomUUID(),fields:{name:'本地 MCP 员工',kind:'employee',scopes:['SOC'],duty:'查询日志',dataScope:'业务域',executionScope:'获准工具',skills:[],knowledge:[],runtimeConfig:{agentPresetId:'security-analyst'},responsibility:testRoleResponsibility}},{state:'paused'}),subject={kind:'employee' as const,id:role.id}
 const change=(action:'grant'|'revoke',expectedVersion:number,requestId=randomUUID())=>({requestId,connectionId:connection.id,expectedVersion,digest:applicationProgramDigest(connection)!,action})
 const bind=async()=>{const credential=await app.saveCredential(owner,{requestId:randomUUID(),expectedVersion:0,connectionId:connection.id,name:'独立账号',upstreamSubject:'local-user',action:'replace',accountConfirmed:true,material:{token:'only-in-store-'+randomUUID()}});return app.saveBinding(owner,{requestId:randomUUID(),expectedVersion:0,connectionId:connection.id,subject,credentialId:credential.id,state:'active'})}
 // 这里提供可信发现结果，仅验收授权存储；实际容器与协议另有集成用例。
 const discover=async()=>{const expected=await app.resolveIdentity(owner,subject,connection.id),started=await app.beginMcpDiscovery(owner,expected);return app.finishMcpDiscovery(owner,expected,started.version,{protocolVersion:'2025-11-25',tools:[{name:call.operation,description:'查询指定租户',inputSchema:{type:'object',properties:{tenant:{type:'string'}},required:['tenant']}}]})}
 const grant=async()=>{const catalog=await discover(),tool=catalog.tools[0]!,rules:ApplicationOperationGrant[]=[{application:call.application,connectionId:connection.id,operation:tool.name,toolHash:tool.hash,toolRevision:tool.revision,parameterLimits:'{"tenant":["security"]}',confirmation:'never'}],current=(await roles.get(owner,role.id))!;await new RoleToolGrantService(pool,identity.now,(db,owner,role,rules)=>validateApplicationGrants(db,owner,{kind:'employee',id:role.id},rules)).change(owner,{roleId:role.id,expectedRoleVersion:current.version,action:'save',rules:[applicationGrantRule(rules)]});return rules}
 const prepare=async()=>{const current=(await roles.get(owner,role.id))!,task=await new TaskService(pool,identity).create(owner,{requestId:randomUUID(),fields:{title:'本地程序许可任务',goal:'只查询指定日志',scope:'SOC'},assignee:{roleId:current.id,expectedVersion:current.version}}),sessionId=randomUUID(),conversationId=randomUUID(),inspect=async()=>({id:conversationId,ownerId:owner,sessionId,status:'ready'})
  await new ObjectConversationService(pool,inspect,identity.now).change(owner,{requestId:randomUUID(),kind:'task',objectId:task.id,expectedObjectVersion:task.version,sessionId,expectedLinkVersion:0,action:'link'})
  const runs=new TaskRunService(pool,identity,inspect,{allowedTools:[],roleGrants:{validate:(rules,_knowledge,context)=>validateApplicationGrants(context.db,owner,subject,rules),recheck:async()=>{}}}),run=await runs.prepare(owner,{requestId:randomUUID(),taskId:task.id,expectedTaskVersion:task.version,roleId:role.id,expectedRoleVersion:current.version,sessionId,expectedLinkVersion:1});await runs.claim(owner,{runId:run.id});return {id:run.id,roleId:role.id,sessionId}}
 const facts=async()=>{const db=await pool.connect();try{await db.query('begin');const facts=await applicationReadinessFacts(db,owner,[role.id]),single=await applicationDefinitionReadiness(db,owner,subject,connection.definition);await db.query('commit');return {ready:facts.ready(role.id,connection.definition),digest:facts.digest,single}}finally{await db.query('rollback');db.release()}}
 const current=async()=>(await app.list(owner,{})).connections.find(c=>c.id===connection.id)!
 const rename=async(name:string)=>{const {definition:_,authorizationVersion:__,version,...input}=await current();return app.saveConnection(owner,{requestId:randomUUID(),expectedVersion:version,...input,name})}
 return {owner,app,pack,content,entry,connection,roles,role,lifecycle,subject,change,bind,discover,grant,prepare,facts,current,rename,market}
}

test('本地应用准备按员工身份区分代码许可、发现、成功空目录与操作授权',async()=>{
 const f=await fixture(),db=await pool.connect();await f.bind();f.app.materials.read=async()=>assert.fail('缺项检查不读密钥')
 const read=async()=>{const value=(await readApplicationPreparationFacts(db,f.owner,new Map([[call.application,['employee:'+f.role.id]]]))).get(call.application)!;return applicationPreparationChecks(value.facts)(f.connection.definition,f.subject,randomUUID(),!!(await f.facts()).single)}
 try{
  assert.equal((await read()).connections[0]!.state,'program-permission')
  await f.app.saveProgramPermission(f.owner,f.change('grant',0));assert.equal((await read()).connections[0]!.state,'discovery')
  const identity=await f.app.resolveIdentity(f.owner,f.subject,f.connection.id),pending=await f.app.beginMcpDiscovery(f.owner,identity)
  await f.app.finishMcpDiscovery(f.owner,identity,pending.version,{protocolVersion:'2025-11-25',tools:[]});assert.equal((await read()).connections[0]!.state,'no-tools')
  await f.discover();assert.equal((await read()).connections[0]!.state,'operations');await f.grant();assert.equal((await read()).state,'ready')
  await f.app.saveProgramPermission(f.owner,f.change('revoke',1));assert.equal((await read()).connections[0]!.state,'program-permission')
 }finally{db.release()}
})

test('未就绪的本地程序在许可与发现推进后改变团队摘要，多应用元数据共用单次查询',async()=>{
 const f=await fixture(),db=await pool.connect();let queries=0
 const counted=new Proxy(db,{get(target,key){if(key==='query')return async(...args:unknown[])=>{queries++;return(target.query as(...values:unknown[])=>Promise<unknown>).apply(target,args)};const value=Reflect.get(target,key,target);return typeof value==='function'?value.bind(target):value}})
 const wanted=new Map([[call.application,['employee:'+f.role.id]],['unconfigured.apps/other',['owner']]])
 const read=async()=>{const before=queries,values=await applicationPreparationFingerprints(counted,f.owner,wanted);assert.equal(queries-before,1);assert.equal(values.size,2);return values.get(call.application)!}
 f.app.materials.read=async()=>assert.fail('准备摘要不读密钥')
 try{
  let previous=await read();assert.equal(await read(),previous)
  const changed=async()=>{const next=await read();assert.notEqual(next,previous);previous=next;assert.equal((await f.facts()).ready,false)}
  await db.query('begin isolation level repeatable read');assert.equal(await read(),previous)
  await f.bind();assert.equal(await read(),previous,'同份准备事务不混入后来绑定的身份');await db.query('commit');await changed()
  await f.app.saveProgramPermission(f.owner,f.change('grant',0));await changed()
  const expected=await f.app.resolveIdentity(f.owner,f.subject,f.connection.id),pending=await f.app.beginMcpDiscovery(f.owner,expected);await changed()
  await f.app.finishMcpDiscovery(f.owner,expected,pending.version,{protocolVersion:'2025-11-25',tools:[]});await changed()
  await f.app.saveProgramPermission(f.owner,f.change('revoke',1));await changed();await f.app.saveProgramPermission(f.owner,f.change('grant',2));await changed()
  assert.match(previous,/^[a-f0-9]{64}$/)
 }finally{await db.query('rollback');db.release()}
})

test('安装和绑定不授予程序运行权；允许程序仍不自动授予员工操作或读取密钥',async()=>{
 const f=await fixture();await f.bind();let materialReads=0;f.app.materials.read=async()=>{materialReads++;throw Error('不应读取密钥')}
 const denied=(e:unknown)=>e instanceof WorkError&&e.details?.reason==='application-program-permission-required'
 await assert.rejects(f.app.resolveIdentity(f.owner,f.subject,f.connection.id),denied);await assert.rejects(f.discover(),denied)
 const request=f.change('grant',0),[first,retry]=await Promise.all([f.app.saveProgramPermission(f.owner,request),f.app.saveProgramPermission(f.owner,request)])
 assert.deepEqual(first,retry);assert.equal(first.version,1);assert.equal((await f.current()).authorizationVersion,1)
 const context=await f.app.resolveIdentity(f.owner,f.subject,f.connection.id);assert.deepEqual(context.program,first);assert.equal((await f.facts()).ready,false)
 const source=await f.app.programSource(f.owner,context);assert.deepEqual(source.definition,f.pack.definition);assert.deepEqual(source.lockBytes,f.pack.files.find(file=>file.path==='package-lock.json')!.bytes)
 source.lockBytes.fill(0);assert.notDeepEqual((await f.app.programSource(f.owner,context)).lockBytes,source.lockBytes)
 assert.equal((await f.app.list(f.owner,{})).ownerPermissions.length,0);assert.equal(Number((await pool.query('select count(*) n from teloa_role_tool_grants where role_id=$1',[f.role.id])).rows[0].n),0);assert.equal(materialReads,0)
 const db=await pool.connect();try{assert.equal((await applicationGrantCandidates(db,f.owner,f.subject)).length,0)}finally{db.release()}
 await assert.rejects(f.app.saveProgramPermission(f.owner,{...request,action:'revoke'}),{code:'teloa/conflict'})
 assert.deepEqual(await f.app.saveProgramPermission(f.owner,f.change('grant',first.version)),first)
})

test('撤销运行许可使就绪判断与已准备 Run 失效；重新允许后只允许新 Run',async()=>{
 const f=await fixture();await f.bind();const first=await f.app.saveProgramPermission(f.owner,f.change('grant',0));await f.grant()
 const role=(await f.roles.get(f.owner,f.role.id))!;await f.lifecycle.change(f.owner,{roleId:role.id,expectedVersion:role.version,action:'resume',reason:'配置完成'})
 const run=await f.prepare(),expected=await f.app.resolveIdentity(f.owner,f.subject,f.connection.id),ready=await f.facts();assert.ok(ready.ready&&ready.single);assert.ok((await f.app.authorize(f.owner,run,call)).mcpTool)
 await assert.rejects(f.app.authorize(f.owner,run,{...call,operation:'ungranted'}),{code:'teloa/forbidden'})
 await assert.rejects(f.app.authorize(f.owner,run,{...call,parameters:{tenant:'another'}}),{code:'teloa/forbidden'})
 const revoked=await f.app.saveProgramPermission(f.owner,f.change('revoke',first.version)),denied=await f.facts();assert.equal(denied.ready,false);assert.equal(denied.single,undefined);assert.notEqual(denied.digest,ready.digest)
 await assert.rejects(f.app.assertIdentity(f.owner,expected));await assert.rejects(f.app.programSource(f.owner,expected));await assert.rejects(f.app.authorize(f.owner,run,call),{code:'teloa/version-conflict'})
 const next=await f.app.saveProgramPermission(f.owner,f.change('grant',revoked.version));assert.equal(next.version,3);assert.equal((await f.current()).authorizationVersion,2)
 await assert.rejects(f.app.authorize(f.owner,run,call),{code:'teloa/version-conflict'});await assert.rejects(f.app.programSource(f.owner,expected),{code:'teloa/version-conflict'})
 assert.equal((await f.facts()).ready,false,'原目录不能覆盖新授权代次');await f.discover();assert.equal((await f.facts()).ready,true)
 assert.ok((await f.app.authorize(f.owner,await f.prepare(),call)).mcpTool)
 assert.deepEqual(await f.app.saveProgramPermission(f.owner,f.change('revoke',first.version,randomUUID())).catch(e=>e.code),'teloa/version-conflict')
})

test('团队配置回滚不恢复程序许可；许可变化使之前的恢复预览失效',async()=>{
 const f=await fixture();await f.bind();const permission=await f.app.saveProgramPermission(f.owner,f.change('grant',0));await f.grant()
 const actor={ownerId:f.owner,scopeIds:['SOC']},history=new TeamConfigurationRevisionService(pool),target=(await history.current(actor,{scope:'SOC'})).revision!
 await f.rename('临时名称');const service=new TeamConfigurationRestoreService(pool,identity,f.roles,f.lifecycle,{authorize:async()=>({assertCurrent:()=>{}})},undefined,undefined,undefined,undefined,new TeamApplicationConfigurationRestore(f.market)),preview=await service.preview(actor,{scope:'SOC',version:target.version}),before=(await history.current(actor,{scope:'SOC'})).revision!
 const revoked=await f.app.saveProgramPermission(f.owner,f.change('revoke',permission.version));assert.deepEqual((await history.current(actor,{scope:'SOC'})).revision,before,'许可不写入团队配置修订')
 await assert.rejects(service.confirm(actor,{requestId:randomUUID(),scope:'SOC',version:target.version,previewHash:preview.previewHash}),{code:'teloa/version-conflict'})
 const fresh=await service.preview(actor,{scope:'SOC',version:target.version});assert.deepEqual(fresh.blockers,[])
 await service.confirm(actor,{requestId:randomUUID(),scope:'SOC',version:target.version,previewHash:fresh.previewHash})
 const view=await f.app.list(f.owner,{});assert.deepEqual(view.programPermissions,[revoked]);assert.equal(view.connections[0]!.name,f.connection.name);assert.equal(view.connections[0]!.authorizationVersion,2);assert.equal((await f.facts()).ready,false)
})

test('当前身份读取与撤销使用相同锁顺序；并发撤销不重复推进代次，旧回执不重新授予',{timeout:30000},async t=>{
 const f=await fixture();await f.bind();const request=f.change('grant',0),granted=await f.app.saveProgramPermission(f.owner,request),context=await f.app.resolveIdentity(f.owner,f.subject,f.connection.id),blocker=await pool.connect()
 const otherPool=new Pool({connectionString:container.getConnectionUri(),max:4});t.after(()=>otherPool.end());const otherApp=new ApplicationAccessService(otherPool,new MarketContentStore(otherPool,identity),f.app.materials,identity)
 let revoked:Promise<unknown>|undefined,reads:Promise<unknown>[]=[]
 try{await blocker.query('begin');await blocker.query('select * from teloa_application_connections where owner_id=$1 and id=$2 for update',[f.owner,f.connection.id])
  reads=[f.app.resolveIdentity(f.owner,f.subject,f.connection.id),otherApp.programSource(f.owner,context)];for(const read of reads)void read.catch(()=>{})
  const revoke=f.change('revoke',granted.version);revoked=Promise.all([f.app.saveProgramPermission(f.owner,revoke),otherApp.saveProgramPermission(f.owner,revoke)]);void revoked.catch(()=>{})
  await blocker.query('commit');const results=await revoked as unknown[];assert.deepEqual(results[0],results[1]);await Promise.allSettled(reads)
 }finally{await blocker.query('rollback');blocker.release();await revoked?.catch(()=>{});await Promise.allSettled(reads)}
 assert.deepEqual(await f.app.saveProgramPermission(f.owner,request),granted);const view=await f.app.list(f.owner,{});assert.equal(view.programPermissions![0]!.state,'revoked');assert.equal(view.programPermissions![0]!.version,2);assert.equal(view.connections[0]!.authorizationVersion,2)
 await assert.rejects(f.app.resolveIdentity(f.owner,f.subject,f.connection.id));assert.equal(Number((await pool.query('select count(*) n from teloa_application_changes where owner_id=$1 and result->>\'digest\'=$2',[f.owner,granted.digest])).rows[0].n),2)
})

test('本人浏览器许可接口恢复丢失回包，只刷新应用状态；不接受伪造主体、版本或远程程序',async()=>{
 const f=await fixture(),handler=createApplicationAccessHandler(f.owner,async()=>f.app),requests:unknown[]=[];let drop=true,roleReads=0,libraryReads=0
 const api=createApplicationAccessApi(async(endpoint,input)=>{if(endpoint==='market-library/list'){libraryReads++;return {items:[],total:0,nextCursor:null}}const result=await handler(endpoint,input,()=>{});if(endpoint==='applications/program-permission'){requests.push(input);if(drop){drop=false;throw Error('response lost')}}return result},{list:async()=>{roleReads++;return []}} as never,{} as never,randomUUID)
 await api.refresh();const {requestId:_,...input}=f.change('grant',0);await assert.rejects(api.change('applications/program-permission',input),/response lost/);assert.equal(api.getSnapshot().pending,true)
 const live=(await f.app.list(f.owner,{})).programPermissions![0]!;await f.app.saveProgramPermission(f.owner,f.change('revoke',live.version));await api.retry()
 assert.deepEqual(requests[0],requests[1]);assert.equal(roleReads,1);assert.equal(libraryReads,1);assert.equal(api.getSnapshot().pending,false);assert.equal(api.getSnapshot().value!.programPermissions![0]!.state,'revoked')
 await assert.rejects(handler('applications/program-permission',{...f.change('grant',2),ownerId:'other'},()=>{}),{code:'teloa/invalid-input'})
 await assert.rejects(f.app.saveProgramPermission('another-owner',f.change('grant',0)),{code:'teloa/dependency-unavailable'})
 await assert.rejects(f.app.saveProgramPermission(f.owner,{...f.change('grant',2),digest:'a'.repeat(64)}),{code:'teloa/version-conflict'})
 const remote=await fixture(false);await assert.rejects(remote.app.saveProgramPermission(remote.owner,{...remote.change('grant',0),digest:live.digest}),{code:'teloa/version-conflict'})
 const count=Number((await pool.query('select count(*) n from teloa_application_program_permissions where owner_id=$1',[remote.owner])).rows[0].n);assert.equal(count,0)
 await assert.rejects(handler('applications/program-permission',f.change('grant',2),()=>{throw new WorkError('teloa/forbidden','会话切换')}),{code:'teloa/forbidden'})
})

test('程序锁读取尊重移动后的固定资源目录；许可摘要不随连接改名，随程序改变',async()=>{
 const f=await fixture(),pack=f.pack,moved={...f.content,manifestPath:'nested/teloa.json',files:f.content.files.map(file=>({...file,path:'nested/'+file.path})),provides:f.content.provides.map(provided=>({...provided,path:'nested/'+provided.path}))}
 const source=readMarketApplicationProgram(moved,'app');assert.deepEqual(source.lockBytes,pack.files.find(file=>file.path==='package-lock.json')!.bytes)
 assert.throws(()=>readMarketApplicationProgram({...moved,files:moved.files.filter(file=>!file.path.endsWith('package-lock.json'))},'app'),{code:'teloa/source-unavailable'})
 assert.equal(applicationProgramDigest(await f.rename('新名字')),applicationProgramDigest(f.connection))
 const definition=structuredClone(f.connection.definition);assert.ok(definition.capabilities.kind==='mcp'&&definition.capabilities.transport==='stdio');definition.capabilities.program.args.push('--changed')
 assert.notEqual(applicationProgramDigest({...f.connection,definition}),applicationProgramDigest(f.connection))
})
