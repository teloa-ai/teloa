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
import {Pool,stopTestContainer,type PoolClient} from '../../backend/tests/postgres-test-lifecycle.ts'
import {useLocalContainerRuntime} from '../../backend/tests/testcontainers-env.ts'
import {IndustryLoadService,initializeIndustryLoads,type IndustryLoadSourceSnapshot} from '../../backend/src/work/industry-loads.ts'
import {IndustryDataSourceService,initializeIndustryDataSources} from '../../backend/src/work/industry-data-sources.ts'
import {IndustryMcpConnectionService,initializeIndustryMcpConnections} from '../../backend/src/work/industry-mcp-connections.ts'
import {IndustryExecutionToolService,initializeIndustryExecutionTools} from '../../backend/src/work/industry-execution-tools.ts'
import {ConnectorProbeService,type ConnectorKind} from '../../backend/src/work/connector-probe.ts'
import {MarketContentStore,initializeMarketContents} from '../../backend/src/market/content-store.ts'
import {createIndustryLoadSource} from '../../backend/src/work/industry-load-source.ts'
import {IndustryDataSourceSource} from '../../backend/src/work/industry-data-source-source.ts'
import {IndustryMcpConnectionSource} from '../../backend/src/work/industry-mcp-connection-source.ts'
import {PageCreateDraftService,initializePageCreateDrafts} from '../../backend/src/work/page-create-drafts.ts'
import {PageCreatePreviewService} from '../../backend/src/work/page-create-preview.ts'
import {createIndustryDataSourceHandler} from '../src/industry-data-sources.ts'
import {createIndustryMcpConnectionHandler} from '../src/industry-mcp-connections.ts'
import {createIndustryExecutionToolHandler} from '../src/industry-execution-tools.ts'
import {createConnectorHandler} from '../src/connectors.ts'
import {authorizeResourceManagement} from '../src/conversation-resource-management.ts'
import {registerCapabilityManagementTools} from '../src/capability-management-tools.ts'
import {registerPlatformConfigurationGuard} from '../src/platform-configuration-guard.ts'
import {createCapabilityDraftApplication,registerCapabilityDraftTools} from '../src/capability-draft-tools.ts'
import {createMarketContentHandler} from '../src/market-content.ts'
import {createIndustryLoadsHandler} from '../src/industry-loads.ts'

let container:StartedPostgreSqlContainer,pool:Pool
const identity={id:randomUUID,now:()=>new Date().toISOString()}
const kinds=['data-source','mcp','execution-tool'] as const
const tables={'data-source':'teloa_industry_data_source',mcp:'teloa_industry_mcp','execution-tool':'teloa_industry_execution_tool'} as const
const prefixes={'data-source':'industry-data-sources/',mcp:'industry-mcp-connections/','execution-tool':'industry-execution-tools/'} as const
const advance=(kind:ConnectorKind)=>kind==='mcp'?'connect':'authorize'
before(async()=>{useLocalContainerRuntime();container=await new PostgreSqlContainer('postgres:17-alpine').start();pool=new Pool({connectionString:container.getConnectionUri()});await initializeIndustryLoads(pool);await initializeIndustryDataSources(pool);await initializeIndustryMcpConnections(pool);await initializeIndustryExecutionTools(pool);await initializeMarketContents(pool);await initializePageCreateDrafts(pool)})
after(async()=>{await pool?.end();await stopTestContainer(container)})

async function fixture(t:TestContext){
 const owner=randomUUID(),state={scope:'SOC',version:1,employee:false,task:false,requested:null as string|null,selected:false,afterQuery:null as ((sql:string)=>void)|null,afterRead:null as (()=>void)|null,afterProbe:null as (()=>void)|null}
 // 只在正式服务已完成指定 SQL 后改变可信会话；仍由真实 PG 事务决定回滚。
 const servicePool=new Proxy(pool,{get(target,key){
  if(key==='connect')return async()=>{const client=await target.connect();return new Proxy(client,{get(db,property){
   if(property==='query')return async(...args:unknown[])=>{const result=await Reflect.apply(db.query,db,args);state.afterQuery?.(String(args[0]));return result}
   const value=Reflect.get(db,property);return typeof value==='function'?value.bind(db):value
  }})}
  const value=Reflect.get(target,key);return typeof value==='function'?value.bind(target):value
 }})
 const snapshots=new Map<string,IndustryLoadSourceSnapshot>()
 const loads=new IndustryLoadService(servicePool,identity,{read:async(actor,id)=>{assert.equal(actor,owner);assert.ok(snapshots.has(id));return structuredClone(snapshots.get(id)!)} })
 const createLoad=async(scope:string)=>{
  const contentId=randomUUID();snapshots.set(contentId,{templateId:'business-connectors',templateVersion:'1.0.0',title:scope+' 的连接',domain:'security',scope,description:'固定来源的业务连接',resources:kinds.flatMap(kind=>['','-spare'].map(suffix=>({localId:kind+suffix,kind,title:scope+kind+suffix,version:'1.0.0',required:true,available:true}))),relations:[],entrypoints:[]})
  return loads.create(owner,{requestId:randomUUID(),contentId,contentHash:'a'.repeat(64),target:{kind:'new',spaceId:randomUUID(),name:scope}})
 }
 const sourceReads:string[]=[],probes:ConnectorKind[]=[]
 const reader=<T,>(definition:T)=>({read:async(db:PoolClient,actor:string,input:{loadId:string;itemInstanceId:string})=>{
  const load=await loads.getInTransaction(db,actor,{loadId:input.loadId}),item=load.items.find(row=>row.instanceId===input.itemInstanceId)!
  assert.ok(item);sourceReads.push(load.scope);state.afterRead?.()
  return {loadId:load.id,itemInstanceId:item.instanceId,itemLocalId:item.localId,contentId:load.contentId,contentHash:load.contentHash,itemVersion:item.version,fileHash:'f'.repeat(64),definition}
 }})
 const source=reader({format:'teloa.data-source/v1' as const,sourceId:'security-alert-http',scopes:['SOC','AppSec']})
 const mcp=reader({format:'teloa.mcp-connection/v1' as const,serverName:'fixed_service',tools:['list_records']})
 const execution=reader({format:'teloa.execution-tool/v1' as const,adapterId:'security-action-http' as const,tools:['security.endpoint.isolate'] as ['security.endpoint.isolate']})
 const ready=(kind:ConnectorKind)=>{probes.push(kind);state.afterProbe?.();return {ready:true as const,probedAt:identity.now(),observedAt:identity.now()}}
 const sources=new IndustryDataSourceService(servicePool,identity,loads,source,{ready:async()=>ready('data-source')})
 const mcps=new IndustryMcpConnectionService(servicePool,identity,loads,mcp,{ready:async()=>ready('mcp')})
 const executions=new IndustryExecutionToolService(servicePool,identity,loads,execution,{ready:async()=>ready('execution-tool')})
 const services={'data-source':sources,mcp:mcps,'execution-tool':executions}
 const probe=new ConnectorProbeService(servicePool,identity,{'data-source':{read:source.read,ready:async()=>ready('data-source')},mcp:{read:mcp.read,ready:async()=>ready('mcp')},'execution-tool':{read:execution.read,ready:async()=>ready('execution-tool')}})
 const handlers={'data-source':createIndustryDataSourceHandler(owner,async()=>sources),mcp:createIndustryMcpConnectionHandler(owner,async()=>mcps),'execution-tool':createIndustryExecutionToolHandler(owner,async()=>executions)}
 const probeHandler=createConnectorHandler(owner,async()=>probe)
 const create=async(scope:string)=>{
  const load=await createLoad(scope),instances=await Promise.all(kinds.map(async kind=>({kind,value:await services[kind].instantiate(owner,{requestId:randomUUID(),loadId:load.id,itemInstanceId:load.items.find(row=>row.localId===kind)!.instanceId})})))
  return {load,instances,instance:(kind:ConnectorKind)=>instances.find(row=>row.kind===kind)!.value}
 }
 const current=await create('SOC'),other=await create('AppSec')
 const ctx=new Context();t.after(()=>ctx.fiber.dispose())
 for(const plugin of [LlmRuntime,SystemPrompt,ToolRuntime,SessionStore,SessionProjectionRegistry,AgentRegistry])await ctx.plugin(plugin)
 await ctx.plugin(AgentLoop,{agents:[]})
 const {agent}=await ctx.agents.create({sessionId:SessionId(randomUUID()),agentOptions:{provider:'fixture',model:'fixture'}})
 agent.session.append('turn/start',{turn:1});agent.session.append('user/message',createUserMessage({source:{kind:'user',rpcId:randomUUID()},content:[{type:'text',text:'核对并授权本业务的连接'}]}),{surfaceOp:'append'})
 const sessionAuthority={owner,conversation:async(sessionId:string)=>({ownerId:owner,sessionId,status:'ready' as const}),readTaskPolicy:async()=>null,isRoleConversation:async()=>state.employee,isTaskConversation:async()=>state.task,requestedRoleId:async()=>state.requested,binding:async()=>undefined,context:async(sessionId:string)=>({sessionId,scopeId:state.scope,roleId:null,version:state.version,locked:true}),scopes:async()=>[{scope:'SOC',title:'安全运营'},{scope:'AppSec',title:'应用安全'}]}
 const authorization={...sessionAuthority,inTransaction:async(db:unknown)=>{assert.ok(db);return sessionAuthority}}
 const unused=async()=>{throw Error('不得访问其它配置服务')}
 t.after(registerCapabilityManagementTools(ctx,{...authorization,businessAuthorization:authorization,role:unused,roleGrants:unused,skillAvailability:unused,skillSelection:unused,extensions:unused,groupGrants:unused,dataSources:handlers['data-source'],mcpConnections:handlers.mcp,executionTools:handlers['execution-tool'],probe:probeHandler,describe:async()=>null,admitText:()=>{}}))
 t.after(registerPlatformConfigurationGuard(ctx,{...authorization,employeeSelected:async()=>state.selected}))
 const signal=()=>AbortSignal.timeout(10000)
 const call=(name:string,args:Record<string,unknown>,callId=randomUUID())=>ctx.tools.execute({agent,name,arguments:args,callId:ToolCallId(callId),signal:signal()})
 const management=()=>authorizeResourceManagement(authorization,{agent,signal:signal()},true)
 const value=(result:Awaited<ReturnType<typeof call>>)=>{assert.equal(result.isError,false,JSON.stringify(result));return JSON.parse(result.content.flatMap(row=>row.type==='text'?[row.text]:[]).join('\n')).value}
 const row=async(kind:ConnectorKind,id=current.instance(kind).id)=>(await pool.query(`select * from ${tables[kind]}_instances where id=$1`,[id])).rows[0]
 const count=async(kind:ConnectorKind,operation:'create'|'advance',requestId?:string)=>Number((await pool.query(`select count(*) n from ${tables[kind]}_${operation==='create'?'create':advance(kind)}_requests where owner_id=$1 and ($2::uuid is null or request_id=$2)`,[owner,requestId??null])).rows[0].n)
 sourceReads.length=0
 return {ctx,agent,owner,state,current,other,services,handlers,probeHandler,sourceReads,probes,call,value,management,row,count,signal,servicePool,snapshots,authorization}
}

test('工具到正式 handler 和 PG：三种连接只列本业务并保持原实例，MCP 仅启用固定引用',async t=>{
 const f=await fixture(t)
 for(const kind of kinds){
  const id=f.current.instance(kind).id,otherBefore=await f.row(kind,f.other.instance(kind).id)
  const listed=f.value(await f.call('teloa_connector_instances_list',{kind}));assert.deepEqual(listed.items.map((item:{id:string})=>item.id),[id])
  assert.equal(f.value(await f.call('teloa_connector_instances_get',{kind,instanceId:id})).scope,'SOC')
  assert.equal(f.value(await f.call('teloa_connector_probe',{kind,instanceId:id})).ok,true)
  assert.equal((await f.row(kind)).revision,1)
  const saved=f.value(await f.call('teloa_connector_instances_authorize',{kind,instanceId:id,expectedRevision:1}))
  assert.equal(saved.id,id);assert.equal(saved.state,'active');assert.equal(saved.revision,2)
  assert.equal(await f.count(kind,'advance'),1);assert.deepEqual(await f.row(kind,f.other.instance(kind).id),otherBefore)
 }
 assert.ok(f.sourceReads.every(scope=>scope==='SOC'));assert.deepEqual(f.probes,[...kinds.flatMap(kind=>[kind,kind])])
})

test('跨业务读取、推进、探针与登记回执均拒绝，目录不泄露另一业务损坏行',async t=>{
 const f=await fixture(t),management=await f.management()
 for(const kind of kinds){
  const id=f.other.instance(kind).id,handler=f.handlers[kind],load=f.other.load
  for(const name of ['teloa_connector_instances_get','teloa_connector_instances_authorize','teloa_connector_probe']){
   const result=await f.call(name,{kind,instanceId:id,...(name.endsWith('_authorize')?{expectedRevision:1}:{})});assert.equal(result.isError,true,name+kind)
  }
  await assert.rejects(handler(prefixes[kind]+'instantiate',{requestId:randomUUID(),loadId:load.id,itemInstanceId:load.items.find(item=>item.localId===kind+'-spare')!.instanceId},f.signal(),management),{code:'teloa/forbidden'})
  await pool.query(`update ${tables[kind]}_instances set mapping_digest=$2 where id=$1`,[id,'0'.repeat(64)])
  const listed=f.value(await f.call('teloa_connector_instances_list',{kind}));assert.equal(listed.errors,undefined);assert.deepEqual(listed.items.map((item:{id:string})=>item.id),[f.current.instance(kind).id])
  const unscoped=await f.services[kind].list(f.owner,{});assert.deepEqual(unscoped.errors,[{instanceId:id,code:'teloa/storage-corrupt'}])
  assert.equal(await f.count(kind,'advance'),0)
 }
 assert.deepEqual(f.sourceReads,[]);assert.deepEqual(f.probes,[])
 for(const kind of kinds)assert.equal((await f.call('teloa_connector_instances_list',{kind,scope:'AppSec'})).isError,true)
})

test('通用、员工、预约员工、任务与当前选中员工的会话不获得连接管理能力',async t=>{
 const f=await fixture(t)
 for(const mode of ['general','employee','requested','task','selected']){
  Object.assign(f.state,{scope:mode==='general'?'general':'SOC',employee:mode==='employee',requested:mode==='requested'?randomUUID():null,task:mode==='task',selected:mode==='selected'})
  for(const name of ['teloa_connector_instances_list','teloa_connector_instances_get','teloa_connector_instances_authorize','teloa_connector_probe']){
   const result=await f.call(name,{kind:'mcp',...(name.endsWith('_list')?{}:{instanceId:f.current.instance('mcp').id}),...(name.endsWith('_authorize')?{expectedRevision:1}:{})});assert.equal(result.isError,true,mode+name)
  }
 }
 assert.deepEqual(f.sourceReads,[]);assert.deepEqual(f.probes,[]);assert.equal(await f.count('mcp','advance'),0)
})

test('审批期间切换到另一个有效业务，旧参数不能重新绑定该业务',async t=>{
 const f=await fixture(t)
 // 配置闸门先固定业务，再由既有审批链模拟页面切换。
 f.ctx.on('tools/pre-execute',async(_exec,next)=>{f.state.scope='AppSec';f.state.version++;return next()})
 const result=await f.call('teloa_connector_instances_authorize',{kind:'mcp',instanceId:f.other.instance('mcp').id,expectedRevision:1})
 assert.equal(result.isError,true);assert.deepEqual(f.probes,[]);assert.equal(await f.count('mcp','advance'),0)
})

test('三种实例登记和回执已写入事务后撤权均回滚，同一请求恢复后可重试',async t=>{
 const f=await fixture(t)
 for(const kind of kinds){
  const handler=f.handlers[kind],load=f.current.load,input={requestId:randomUUID(),loadId:load.id,itemInstanceId:load.items.find(item=>item.localId===kind+'-spare')!.instanceId},management=await f.management()
  let inserted=false
  f.state.afterQuery=sql=>{if(sql.startsWith(`insert into ${tables[kind]}_create_requests`)){inserted=true;f.state.version++}}
  await assert.rejects(handler(prefixes[kind]+'instantiate',input,f.signal(),management),{code:'teloa/version-conflict'})
  assert.ok(inserted);assert.equal(await f.count(kind,'create',input.requestId),0)
  assert.equal((await pool.query(`select count(*)::int n from ${tables[kind]}_instances where item_instance_id=$1`,[input.itemInstanceId])).rows[0].n,0)
  f.state.afterQuery=null
  const saved=await handler(prefixes[kind]+'instantiate',input,f.signal(),await f.management());assert.ok('id'in saved);assert.equal(saved.revision,1)
  assert.deepEqual(await handler(prefixes[kind]+'instantiate',input,f.signal(),await f.management()),saved)
  f.state.scope='AppSec'
  await assert.rejects(handler(prefixes[kind]+'instantiate',input,f.signal(),await f.management()),{code:'teloa/forbidden'})
  f.state.scope='SOC';assert.equal(await f.count(kind,'create',input.requestId),1)
 }
})

test('三种授权在真实绑定与回执写入后撤权整笔回滚，原调用可重试且重放不再探测',async t=>{
 const f=await fixture(t)
 for(const kind of kinds){
  const before=await f.row(kind),callId=randomUUID(),args={kind,instanceId:before.id,expectedRevision:1};let inserted=false
  f.state.afterQuery=sql=>{if(sql.startsWith(`insert into ${tables[kind]}_${advance(kind)}_requests`)){inserted=true;f.state.version++}}
  assert.equal((await f.call('teloa_connector_instances_authorize',args,callId)).isError,true);assert.ok(inserted)
  assert.deepEqual(await f.row(kind),before);assert.equal(await f.count(kind,'advance'),0)
  f.state.afterQuery=null
  const saved=f.value(await f.call('teloa_connector_instances_authorize',args,callId)),probes=f.probes.length
  assert.equal(saved.revision,2);assert.equal(await f.count(kind,'advance'),1)
  assert.deepEqual(f.value(await f.call('teloa_connector_instances_authorize',args,callId)),saved);assert.equal(f.probes.length,probes)
  f.state.scope='AppSec';assert.equal((await f.call('teloa_connector_instances_authorize',args,callId)).isError,true);assert.equal(f.probes.length,probes)
  f.state.scope='SOC'
 }
})

test('来源预检期间业务变化不发探针；探针返回期间变化不返回结果或推进任何状态',async t=>{
 const f=await fixture(t)
 for(const kind of kinds){
  const before=await f.row(kind),args={kind,instanceId:before.id},probes=f.probes.length
  f.state.afterRead=()=>{f.state.version++}
  assert.equal((await f.call('teloa_connector_probe',args)).isError,true);assert.equal(f.probes.length,probes)
  f.state.afterRead=null;f.state.afterProbe=()=>{f.state.version++}
  assert.equal((await f.call('teloa_connector_probe',args)).isError,true)
  assert.equal((await f.call('teloa_connector_instances_authorize',{...args,expectedRevision:1})).isError,true)
  assert.deepEqual(await f.row(kind),before);assert.equal(await f.count(kind,'advance'),0)
  f.state.afterProbe=null
 }
})

test('列表已读取后业务失效时整份目录作废，固定载入与实例范围不一致不能进入探针',async t=>{
 const f=await fixture(t)
 f.state.afterQuery=sql=>{if(sql.startsWith('select i.* from teloa_industry_mcp_instances')&&sql.includes('order by'))f.state.version++}
 assert.equal((await f.call('teloa_connector_instances_list',{kind:'mcp'})).isError,true)
 f.state.afterQuery=null
 const foreign=f.other.instance('mcp')
 await pool.query('update teloa_industry_mcp_instances set scope=$2 where id=$1',[foreign.id,'SOC'])
 assert.equal((await f.call('teloa_connector_probe',{kind:'mcp',instanceId:foreign.id})).isError,true)
 assert.equal((await f.call('teloa_connector_instances_get',{kind:'mcp',instanceId:foreign.id})).isError,true)
 const listed=f.value(await f.call('teloa_connector_instances_list',{kind:'mcp'}));assert.equal(listed.errors,undefined);assert.equal(listed.items.length,1)
 assert.deepEqual(f.sourceReads,[]);assert.deepEqual(f.probes,[])
})

test('真实连接草案经导入、加载和实例服务传递同一业务，实例事务撤权后原稿可恢复',async t=>{
 const f=await fixture(t),market=new MarketContentStore(f.servicePool,identity),fixedSource=createIndustryLoadSource(market)
 // 既有六个实例仍使用夹具冻结来源；本用例新增的草案内容与连接定义全部从真实内容库读取。
 const loads=new IndustryLoadService(f.servicePool,identity,{read:async(...args)=>f.snapshots.has(args[1])?structuredClone(f.snapshots.get(args[1])!):fixedSource.read(...args)})
 const drafts=new PageCreateDraftService(f.servicePool,identity),preview=new PageCreatePreviewService(f.servicePool,identity,drafts)
 const unused=async()=>{throw Error('登记草案不能探测或触达其他服务')}
 const sources=new IndustryDataSourceService(f.servicePool,identity,loads,new IndustryDataSourceSource(market,loads),{ready:unused})
 const mcps=new IndustryMcpConnectionService(f.servicePool,identity,loads,new IndustryMcpConnectionSource(market,loads),{ready:unused})
 const application=createCapabilityDraftApplication({owner:f.owner,scopeIds:async()=>['SOC','AppSec'],services:async()=>({drafts,preview}),
  marketContentHandler:createMarketContentHandler(f.owner,async()=>({import:market.import.bind(market),get:market.get.bind(market),getImport:market.getImport.bind(market),list:market.list.bind(market),importGithub:unused,importGithubSkill:unused})),
  businessSpaceHandler:async()=>{const row=(await pool.query('select id,version from teloa_business_spaces where id=$1 and owner_id=$2',[f.current.load.space.id,f.owner])).rows[0];assert.ok(row);return row},
  industryLoadsHandler:createIndustryLoadsHandler(f.owner,async()=>loads),industryDataSourceHandler:createIndustryDataSourceHandler(f.owner,async()=>sources),industryMcpConnectionHandler:createIndustryMcpConnectionHandler(f.owner,async()=>mcps),
  skillInstallationsHandler:unused,skillAvailabilityHandler:unused,marketPluginInstallationHandler:unused,
 })
 t.after(registerCapabilityDraftTools(f.ctx,{...f.authorization,businessAuthorization:f.authorization,...application}))
 for(const kind of ['mcp','data-source'] as const){
  const localId=kind==='mcp'?'draft-server':'draft-source',resource=kind==='mcp'?{format:'teloa.mcp-connection/v1',serverName:localId,tools:['list_records']}:{format:'teloa.data-source/v1',sourceId:localId,scopes:['SOC']}
  const body={manifest:{format:'teloa.business-package/v2',id:'draft-'+kind,title:'业务连接草案',version:'1.0.0',domain:'security',scope:'SOC',description:'业务连接的固定定义',resources:[{id:localId,kind,title:'业务连接',version:'1.0.0',required:true,source:{kind:'local',path:'connection.json'}}],relations:[],entrypoints:[]},resource}
  const draft=await drafts.draft({ownerId:f.owner,scopeIds:['SOC'],management:await f.management()},{requestId:randomUUID(),entity:'connector',scope:'SOC',body})
  const input={draftId:draft.id,expectedBodyHash:draft.bodyHash},before=await f.count(kind,'create');let inserted=false
  f.state.afterQuery=sql=>{if(sql.startsWith(`insert into ${tables[kind]}_create_requests`)){inserted=true;f.state.version++}}
  const failed=await f.call('teloa_create_apply',input);assert.equal(failed.isError,true,JSON.stringify(failed));assert.ok(inserted)
  assert.equal(await f.count(kind,'create'),before);assert.equal((await drafts.read({ownerId:f.owner,scopeIds:['SOC']},{draftId:draft.id})).status,'draft')
  const imported=await market.list({ownerId:f.owner,kind:'human'},{}),matching=imported.items.filter(item=>item.logicalId==='draft-'+kind)
  assert.equal(matching.length,1,'已提交的导入阶段保留，不能声称跨服务全部回滚')
  const loaded=(await loads.list(f.owner,{})).items.filter(item=>item.contentId===matching[0]!.id);assert.equal(loaded.length,1)
  f.state.afterQuery=null
  const saved=await f.call('teloa_create_apply',input);assert.equal(saved.isError,false,JSON.stringify(saved))
  const result=JSON.parse(saved.value as string);assert.equal(result.readiness,'needs_connection');assert.equal(result.draft.status,'applied')
  assert.equal((await f.call('teloa_create_apply',input)).isError,false);assert.equal(await f.count(kind,'create'),before+1)
  assert.equal((await market.list({ownerId:f.owner,kind:'human'},{})).items.filter(item=>item.logicalId==='draft-'+kind).length,1)
  f.state.scope='AppSec';assert.equal((await f.call('teloa_create_apply',input)).isError,true);f.state.scope='SOC'
 }
})
