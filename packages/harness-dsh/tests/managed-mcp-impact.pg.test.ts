import test,{before,after,type TestContext} from 'node:test'
import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {mkdtemp,readFile,rm,writeFile} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {Context} from '@deepseek-ai/cordis'
import {ToolRuntime} from '@deepseek-ai/dsh-tools'
import {SystemPrompt} from '@deepseek-ai/dsh-system-prompt'
import {LlmRuntime,ToolCallId,createUserMessage} from '@deepseek-ai/dsh-llm'
import {SessionStore,SessionId} from '@deepseek-ai/dsh-session'
import {AgentRegistry} from '@deepseek-ai/dsh-agent'
import {AgentLoop} from '@deepseek-ai/dsh-agent-loop'
import {SessionProjectionRegistry} from '@deepseek-ai/dsh-session-projection'
import {PostgreSqlContainer,type StartedPostgreSqlContainer} from '@testcontainers/postgresql'
import {WorkError,type ManagedMcpImpact} from '@teloa/contract'
import * as backend from '../../backend/src/index.ts'
import {initializeTeloaDatabase} from '../../backend/src/work/initialize-database.ts'
import {Pool,stopTestContainer} from '../../backend/tests/postgres-test-lifecycle.ts'
import {useLocalContainerRuntime} from '../../backend/tests/testcontainers-env.ts'
import {testRoleResponsibility} from '../../backend/tests/role-test-fixture.ts'
import {createIndustryLoadSource} from '../../backend/src/work/industry-load-source.ts'
import {BusinessConfigurationDraftService} from '../../backend/src/work/business-configuration-drafts.ts'
import {BusinessConfigurationStore} from '../../backend/src/work/business-configuration-store.ts'
import {BusinessConfigurationPreviewService} from '../../backend/src/work/business-configuration-preview.ts'
import {createManagedMcpConnectionHandler,type ManagedMcpConnectionRecord} from '../src/managed-mcp-connections.ts'
import {memoryCredentialPort} from '../src/managed-mcp-credentials.ts'
import {customMcpDefinitionHash} from '../src/custom-mcp-definition.ts'
import {registerCustomMcpTools} from '../src/capability-draft-tools.ts'
import {businessManagementFixture} from './business-management-fixture.ts'

let container:StartedPostgreSqlContainer,pool:Pool,root:string
const identity={id:randomUUID,now:()=>new Date().toISOString()}
before(async()=>{
 useLocalContainerRuntime();container=await new PostgreSqlContainer('postgres:17-alpine').start();pool=new Pool({connectionString:container.getConnectionUri(),max:6,connectionTimeoutMillis:3000})
 root=await mkdtemp(join(tmpdir(),'teloa-mcp-impact-pg-'));await initializeTeloaDatabase(pool,{businessSqlSecretPath:join(root,'reader.json')})
},{timeout:180000})
after(async()=>{await pool?.end();await stopTestContainer(container);if(root)await rm(root,{recursive:true,force:true})})

async function fixture(t:TestContext){
 const owner=randomUUID(),runtime=join(root,owner),state={scope:'SOC',version:1,employee:false,flip:false,reads:0,failRead:false}
 const market=new backend.MarketContentStore(pool,identity),loads=new backend.IndustryLoadService(pool,identity,createIndustryLoadSource(market)),source=new backend.IndustryMcpConnectionSource(market,loads)
 const store=new BusinessConfigurationStore(pool),definitions=new backend.BusinessDefinitionSourceReader(market,loads,{activeSourceIds:async()=>new Set()},undefined,store)
 const usage=new backend.ManagedMcpUsageService(pool,source,definitions),mcp=new backend.IndustryMcpConnectionService(pool,identity,loads,source,{ready:async()=>({ready:true,observedAt:identity.now()})})
 const createUse=async(scope:string,serverName='shared')=>{
  const manifest={format:'teloa.business-package/v2',id:'test-'+scope.toLowerCase(),title:scope,version:'1.0.0',domain:'security',scope,description:'连接影响验收',resources:[{id:'source',kind:'mcp',title:scope+' 来源',version:'1.0.0',required:true,source:{kind:'local',path:'connection.json'}}],relations:[],entrypoints:[]}
  const definition={format:'teloa.mcp-connection/v1',serverName,tools:['read_logs']}
  const content=(await market.import({ownerId:owner,kind:'human'},{kind:'industry-template',requestId:randomUUID(),source:{kind:'upload',name:scope},manifestPath:'teloa.json',files:[{path:'teloa.json',bytes:Buffer.from(JSON.stringify(manifest))},{path:'connection.json',bytes:Buffer.from(JSON.stringify(definition))}],references:[]})).content
  const load=await loads.create(owner,{requestId:randomUUID(),contentId:content.id,contentHash:content.hash,target:{kind:'new',spaceId:randomUUID(),name:scope}})
  const instance=await mcp.instantiate(owner,{requestId:randomUUID(),loadId:load.id,itemInstanceId:load.items[0]!.instanceId})
  return {load,instance}
 }
 const ctx=new Context();t.after(()=>ctx.fiber.dispose())
 for(const plugin of [LlmRuntime,SystemPrompt,ToolRuntime,SessionStore,SessionProjectionRegistry,AgentRegistry])await ctx.plugin(plugin)
 await ctx.plugin(AgentLoop,{agents:[]});Reflect.set(ctx,'credentials',memoryCredentialPort())
 const managed=createManagedMcpConnectionHandler(ctx,runtime,()=>undefined,undefined,undefined,{list:async names=>{state.reads++;if(state.failRead)throw new WorkError('teloa/storage-corrupt','固定来源不可核验');const uses=await usage.list(owner,names);if(state.flip){state.flip=false;state.scope='AppSec';state.version++}return uses}});t.after(()=>managed.dispose())
 const {agent}=await ctx.agents.create({sessionId:SessionId(randomUUID()),agentOptions:{provider:'test',model:'test'}})
 agent.session.append('turn/start',{turn:1});agent.session.append('user/message',createUserMessage({source:{kind:'user',rpcId:randomUUID()},content:[{type:'text',text:'修改当前业务采用的 MCP，先核对共享影响。'}]}),{surfaceOp:'append'})
 const authorization=businessManagementFixture(owner,{context:async sessionId=>({sessionId,scopeId:state.scope,roleId:null,version:state.version,locked:true}),isRoleConversation:async()=>state.employee})
 t.after(registerCustomMcpTools(ctx,{owner,conversation:authorization.conversation,readTaskPolicy:authorization.readTaskPolicy,businessAuthorization:authorization,handler:managed.handler}))
 const call=(name:string,args:unknown,callId=randomUUID())=>ctx.tools.execute({agent,name,arguments:args,callId:ToolCallId(callId),signal:AbortSignal.timeout(15000)})
 const value=(result:Awaited<ReturnType<typeof call>>)=>{assert.equal(result.isError,false,JSON.stringify(result));return JSON.parse(result.content.flatMap(item=>item.type==='text'?[item.text]:[]).join('\n'))}
 const definition={schema:'teloa.mcp-server/v1' as const,serverName:'shared',title:'日志连接',transport:'streamable-http' as const,url:'https://logs.example.com/mcp'},definitionHash=customMcpDefinitionHash(definition)
 const saved=await managed.handler('mcp-connections/save-custom',{requestId:randomUUID(),definition,expectedDefinitionHash:definitionHash}) as ManagedMcpConnectionRecord
 const get=()=>managed.handler('mcp-connections/get',{id:saved.id}) as Promise<ManagedMcpConnectionRecord&{impact:ManagedMcpImpact}>
 const update=async(extra:Record<string,unknown>={})=>managed.handler('mcp-connections/update-custom',{id:saved.id,requestId:randomUUID(),definition:{...definition,title:'已更新'},expectedDefinitionHash:definitionHash,expectedImpactDigest:(await get()).impact.digest,...extra})
 const disk=()=>readFile(join(runtime,'mcp','connections.json'),'utf8')
 return {owner,ctx,agent,state,managed,usage,source,definitions,store,createUse,call,value,definition,definitionHash,saved,get,update,disk,runtime}
}

test('完整影响来自两个真实业务包引用，未连接实例也计入；本人和业务 AI 读取一致',async t=>{
 const f=await fixture(t);await f.createUse('SOC');await f.createUse('AppSec')
 const record=await f.get(),out=f.value(await f.call('teloa_mcp_get',{id:f.saved.id}))
 assert.deepEqual(record.impact.usages.map(use=>use.scope).sort(),['AppSec','SOC']);assert.deepEqual(out.connection.impact,record.impact)
 assert.ok(record.impact.usages.every(use=>use.kind==='team'&&use.state==='needs_connection'))
 assert.doesNotMatch(JSON.stringify(record),/_custom|credentials|request_spec/)
})
test('业务列表仅包含真实采用或创建的连接，跨域读写及模型伪造 scope 均拒绝',async t=>{
 const f=await fixture(t);await f.createUse('AppSec')
 assert.deepEqual(f.value(await f.call('teloa_mcp_list',{})),{items:[]})
 for(const [name,args] of [['teloa_mcp_get',{id:f.saved.id}],['teloa_mcp_preview',{definition:f.definition}],['teloa_mcp_save',{definition:f.definition,expectedDefinitionHash:f.definitionHash}],['teloa_mcp_list',{scope:'AppSec'}]] as const)assert.equal((await f.call(name,args)).isError,true)
 const other={...f.definition,serverName:'created_here'}
 const created=f.value(await f.call('teloa_mcp_save',{definition:other,expectedDefinitionHash:customMcpDefinitionHash(other)}))
 assert.equal(f.value(await f.call('teloa_mcp_list',{})).items[0].id,created.connection.id)
 f.state.scope='AppSec';f.state.version++
 assert.equal(f.value(await f.call('teloa_mcp_list',{})).items[0].id,f.saved.id)
})
test('共享修改由宿主展示所有使用方；原生拒绝保持原文件，确认后更新同一连接',async t=>{
 const f=await fixture(t);await f.createUse('SOC');await f.createUse('AppSec')
 const before=await f.disk(),args={id:f.saved.id,definition:{...f.definition,title:'已确认共享修改'},expectedDefinitionHash:f.definitionHash,expectedImpactDigest:(await f.get()).impact.digest}
 let reason='',allow=false
 f.ctx.provide('approval',{request:async(request:{reason?:string})=>{reason=request.reason??'';return allow?'allowed-once':'rejected'}})
 assert.equal((await f.call('teloa_mcp_update',args)).isError,true);assert.equal(await f.disk(),before);assert.match(reason,/SOC/);assert.match(reason,/AppSec/)
 allow=true;const updated=f.value(await f.call('teloa_mcp_update',args));assert.equal(updated.connection.id,f.saved.id);assert.notEqual(updated.connection.impact.digest,args.expectedImpactDigest)
})
test('预览后新增使用方或改变配置，所有旧修改都在副作用前拒绝',async t=>{
 const f=await fixture(t);await f.createUse('SOC');const digest=(await f.get()).impact.digest
 await f.createUse('AppSec');const before=await f.disk()
 for(const endpoint of ['connect','disconnect','delete','oauth-start','authorize-custom'])await assert.rejects(f.managed.handler('mcp-connections/'+endpoint,{id:f.saved.id,expectedImpactDigest:digest}),{code:'teloa/version-conflict'})
 await assert.rejects(f.update({expectedImpactDigest:digest}),{code:'teloa/version-conflict'});assert.equal(await f.disk(),before)
 await f.update();await assert.rejects(f.update({expectedImpactDigest:digest}),{code:'teloa/version-conflict'})
})
test('审批期间切换业务或员工会话拒绝执行，业务读口晚切换也不落盘',async t=>{
 const f=await fixture(t);await f.createUse('SOC');await f.createUse('AppSec');const before=await f.disk()
 f.ctx.provide('approval',{request:async()=>{f.state.scope='AppSec';f.state.version++;return 'allowed-once'}})
 assert.equal((await f.call('teloa_mcp_disconnect',{id:f.saved.id,expectedImpactDigest:(await f.get()).impact.digest})).isError,true);assert.equal(await f.disk(),before)
 f.state.employee=true;assert.equal((await f.call('teloa_mcp_list',{})).isError,true)
 f.state.employee=false;f.state.scope='SOC';f.state.version++;f.state.flip=true
 assert.equal((await f.call('teloa_mcp_save',{definition:{...f.definition,serverName:'late'},expectedDefinitionHash:customMcpDefinitionHash({...f.definition,serverName:'late'})})).isError,true);assert.equal(await f.disk(),before)
})
test('同摘要并发覆盖只有一次成功，业务上下文和其他连接不互相污染',async t=>{
 const f=await fixture(t);await f.createUse('SOC');const digest=(await f.get()).impact.digest
 const results=await Promise.allSettled(['修改一','修改二'].map(title=>f.update({expectedImpactDigest:digest,definition:{...f.definition,title}})))
 assert.equal(results.filter(row=>row.status==='fulfilled').length,1);assert.equal(results.filter(row=>row.status==='rejected').length,1)
 const more=await Promise.all(Array.from({length:6},(_,i)=>{const definition={...f.definition,serverName:'isolated_'+i};return f.managed.handler('mcp-connections/save-custom',{requestId:randomUUID(),definition,expectedDefinitionHash:customMcpDefinitionHash(definition)})}))
 assert.equal(more.length,6);assert.equal((JSON.parse(await f.disk()) as {connections:unknown[]}).connections.length,7)
})
test('损坏的固定来源或连接文件不能变成空影响，也不能覆盖原记录',async t=>{
 const f=await fixture(t);await f.createUse('SOC');const before=await f.disk();f.state.failRead=true
 await assert.rejects(f.get(),{code:'teloa/storage-corrupt'});assert.equal(await f.disk(),before);f.state.failRead=false
 await writeFile(join(f.runtime,'mcp','connections.json'),'{broken')
 await assert.rejects(f.get(),{code:'teloa/storage-corrupt'})
 await assert.rejects(f.managed.handler('mcp-connections/save-custom',{requestId:randomUUID(),definition:f.definition,expectedDefinitionHash:f.definitionHash}),{code:'teloa/storage-corrupt'})
 assert.equal(await f.disk(),'{broken')
})
test('员工授权与正在执行的真实任务计入影响，撤权和结束推进摘要，其他本人数据隔离',async t=>{
 const f=await fixture(t);await f.createUse('SOC')
 const roles=new backend.RoleService(pool,identity),role=await roles.create(f.owner,{requestId:randomUUID(),fields:{name:'日志员工',kind:'employee',scopes:['SOC'],duty:'查询日志',dataScope:'授权日志',executionScope:'查询',skills:[],knowledge:[],responsibility:testRoleResponsibility}},{state:'paused'})
 const grants=new backend.RoleToolGrantService(pool,identity.now,async()=>{}),rule={name:'mcp__shared__read_logs',anyArguments:true,allowed:[]}
 const grant=await grants.change(f.owner,{roleId:role.id,expectedRoleVersion:role.version,action:'save',rules:[rule]})
 const task=await new backend.TaskService(pool,identity).create(f.owner,{requestId:randomUUID(),fields:{title:'日志任务',goal:'读取告警',scope:'SOC',groupId:null,skills:[]}}),runId=randomUUID()
 await pool.query("insert into teloa_task_runs(id,owner_id,request_id,request_spec,task_id,role_id,task_version,role_version,link_version,session_id,native_request_id,state,input_text,created_at,allowed_tools) values($1,$2,$3,'{}',$4,$5,1,$6,1,$7,$8,'prepared','固定正文',now(),$9)",[runId,f.owner,randomUUID(),task.id,role.id,grant.roleVersion,randomUUID(),randomUUID(),JSON.stringify([rule.name])])
 const initial=await f.get();assert.deepEqual(new Set(initial.impact.usages.map(use=>use.kind)),new Set(['team','employee','run']));assert.ok(!JSON.stringify(initial).includes('固定正文'))
 assert.deepEqual(await f.usage.list('another-owner',['shared']),[])
 await grants.change(f.owner,{roleId:role.id,expectedRoleVersion:grant.roleVersion,action:'revoke',rules:[]});await pool.query("update teloa_task_runs set state='ended' where id=$1",[runId])
 const after=await f.get();assert.deepEqual(after.impact.usages.map(use=>use.kind),['team']);assert.notEqual(after.impact.digest,initial.impact.digest)
})
test('正式配置预览采用的 MCP 同步映射在暂停调度时也计入完整影响',async t=>{
 const f=await fixture(t),actor={ownerId:f.owner,scopeIds:[] as string[]},drafts=new BusinessConfigurationDraftService(pool,identity)
 const preview=new BusinessConfigurationPreviewService(pool,drafts,f.definitions,identity),apply=new backend.BusinessConfigurationService(pool,identity,{drafts,store:f.store,definitions:f.definitions,runtime:new backend.BusinessRuntimeService(pool,identity),spaces:new backend.BusinessSpaceService(pool,identity)})
 let draft=await drafts.begin(actor,{requestId:randomUUID(),title:'同步业务',format:'teloa.business-configuration/v2'})
 const object={format:'teloa.business-object-type/v2',id:'log',version:'1.0.0',domain:draft.scope,title:'日志',unit:'条',lead:'读取日志',sourceId:draft.candidate.sources[0]!.sourceId,fields:[{name:'state',label:'状态',type:'text',required:true,from:'状态'}]}
 const mapping={format:'teloa.business-source-mapping/v1',id:'log-sync',version:'1.0.0',domain:draft.scope,title:'日志同步',objectType:'log',source:{kind:'mcp-tool',serverName:'shared',tool:'read_logs',arguments:{},itemsPath:'$.items'},mapping:[{path:'$.state',field:'state'}],primaryKey:['state'],deletionSemantics:'compare',schedule:{kind:'every',seconds:60},acknowledgeShortInterval:false}
 draft=await drafts.revise(actor,{requestId:randomUUID(),draftId:draft.id,expectedRevision:1,patch:{upsertDefinitions:[{kind:'object-type',definition:object},{kind:'source-mapping',definition:mapping}],upsertPages:[{id:'logs',title:'日志',kind:'records',objectType:'log',fields:['state'],allowCreate:true,allowEdit:true,allowArchive:false}],homePageId:'logs'}})
 const reviewed=await preview.preview(actor,{draftId:draft.id,expectedRevision:draft.revision})
 await apply.apply(actor,{requestId:randomUUID(),draftId:draft.id,expectedRevision:draft.revision,expectedBaseVersion:draft.baseVersion,previewReceipt:reviewed.receipt})
 const record=await f.get();assert.equal(record.impact.usages.length,1);assert.equal(record.impact.usages[0]!.kind,'sync');assert.equal(record.impact.usages[0]!.title,'日志同步')
})
test('本人暂停自动化的固定 MCP 权限计入影响，归档后解除引用',async t=>{
 const f=await fixture(t),lease={assertCurrent(){}},policy={allowedTools:['mcp__shared__read_logs'],argumentRules:[{name:'mcp__shared__read_logs',allowed:[{}]}],modelPolicy:{primary:{provider:'test',model:'test'}}}
 const authority={verifySource:async()=>lease,capture:async()=>({policy,admission:lease}),authorize:async()=>lease}
 const plans=new backend.PlanService(pool,identity,undefined,undefined,undefined,undefined,authority),schedule={kind:'schedule',cadence:'daily',weekday:1,time:'11:00',timezone:'Asia/Shanghai'}
 const plan=await plans.createOwnerConfirmed(f.owner,{requestId:randomUUID(),fields:{executor:{kind:'owner'},roleId:null,title:'本人日志巡检',goal:'核对已授权日志',scope:'general',dataScope:'已授权日志',delivery:'巡检结果',trigger:schedule,notificationPolicy:'attention'},configuration:{completion:{kind:'manual'},triggers:[{kind:'schedule',schedule}],budget:{maxGoalRounds:4,maxTokens:10000,maxElapsedMs:600000,maxConcurrent:1,maxRetries:1,stagnationRounds:2,money:null},overlap:'forbid',missed:'coalesce',safeRecovery:false},intent:'save-paused',source:{kind:'method-reuse',artifactId:randomUUID(),version:1,basisHash:'a'.repeat(64),acceptedSource:{sessionId:'source',messageId:randomUUID(),messageSeq:4,requestId:randomUUID()}}})
 const initial=await f.get();assert.equal(initial.impact.usages[0]!.kind,'automation');assert.equal(initial.impact.usages[0]!.state,'paused')
 await plans.changeConfirmed(f.owner,{requestId:randomUUID(),planId:plan.id,expectedVersion:plan.version,action:'archive',note:'已完成'})
 assert.deepEqual((await f.get()).impact.usages,[])
})
