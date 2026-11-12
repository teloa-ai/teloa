import test,{before,after} from 'node:test'
import assert from 'node:assert/strict'
import {randomUUID,createHash} from 'node:crypto'
import {PostgreSqlContainer,type StartedPostgreSqlContainer} from '@testcontainers/postgresql'
import {Pool,stopTestContainer} from './postgres-test-lifecycle.ts'
import {useLocalContainerRuntime} from './testcontainers-env.ts'
import {initializeTeloaDatabase} from '../src/work/initialize-database.ts'
import {MarketContentStore} from '../src/market/content-store.ts'
import {IndustryLoadService} from '../src/work/industry-loads.ts'
import {createIndustryLoadSource} from '../src/work/industry-load-source.ts'
import {IndustryRoleService} from '../src/work/industry-roles.ts'
import {IndustryRoleSource} from '../src/work/industry-role-source.ts'
import {RoleService} from '../src/work/roles.ts'
import {RoleLifecycleService} from '../src/work/role-lifecycle.ts'
import {RoleReadinessService} from '../src/work/role-readiness.ts'
import {TeamConfigurationRevisionService} from '../src/work/team-configuration-revisions.ts'
import {TeamConfigurationRestoreService} from '../src/work/team-configuration-restore.ts'
import {TeamPackageRestorationPlanner} from '../src/work/team-configuration-package-restore.ts'
import {TeamWorkResumeService} from '../src/work/team-work-resume.ts'
import {TaskService} from '../src/work/tasks.ts'
import {PlanService} from '../src/work/plans.ts'
import {PlanOccurrenceService} from '../src/work/plan-occurrences.ts'
import {PlanCatchupService} from '../src/work/plan-catchup.ts'
import {ProjectService} from '../src/work/projects.ts'
import {ProjectEmployeeService} from '../src/work/project-employees.ts'
import {ConversationService} from '../src/work/conversations.ts'
import {TaskRunService} from '../src/work/task-runs.ts'
import {TaskTransitions} from '../src/work/task-transitions.ts'
import {taskArtifactSource} from '../src/work/artifact-task-source.ts'
import {ArtifactService} from '../src/work/artifacts.ts'
import {WorkBudgetService} from '../src/work/work-budget.ts'
import {WorkControlService} from '../src/work/work-control.ts'
import {BusinessScopeService} from '../src/work/business-scopes.ts'
import {BusinessSpaceService} from '../src/work/business-spaces.ts'
import {MarketLibraryService} from '../src/market/library.ts'
import {ApplicationAccessService,validateApplicationGrants} from '../src/work/application-access.ts'
import {RoleToolGrantService} from '../src/work/role-tool-grants.ts'
import {applicationPackage} from './fixtures/application-package.ts'
import {testRoleResponsibility} from './role-test-fixture.ts'
import {applicationMcpTool} from '../../harness-dsh/tests/fixtures/application-mcp-server.ts'
import {applicationMaterialStore} from '../../harness-dsh/src/application-credentials.ts'
import {memoryCredentialPort} from '../../harness-dsh/src/managed-mcp-credentials.ts'
import {createTeamWorkResumeHandler} from '../../harness-dsh/src/team-work-resume.ts'
import {createTeamWorkResumeApi} from '../../client/ui-workbench/src/client/team-work-resume-api.ts'
import {createPlanRuntime} from '../../harness-dsh/src/plan-runtime.ts'
import {createPlanCatchupHandler} from '../../harness-dsh/src/plan-catchup.ts'
import {createPlanCatchupApi} from '../../client/ui-workbench/src/client/plan-catchup-api.ts'
import {createPublicReferenceCatalog} from '@teloa/mcp-reference/local'
import {IndustryReferenceCatalog,combineReferenceCatalogs} from '../src/capabilities/industry-reference-catalog.ts'
import {ResourceService} from '../src/capabilities/resources.ts'
import {IndustryKnowledgeService} from '../src/work/industry-knowledge.ts'
import {BusinessConfigurationStore,businessConfigurationHash} from '../src/work/business-configuration-store.ts'
import {prepareBusinessConfigurationDefinition} from '../src/work/business-definition-write.ts'
import {BusinessDefinitionSourceReader} from '../src/work/business-definition-source.ts'
import {activeSourceIds} from '../src/work/industry-data-sources.ts'
import {BusinessConfigurationDraftService} from '../src/work/business-configuration-drafts.ts'
import {BusinessConfigurationPreviewService} from '../src/work/business-configuration-preview.ts'
import {BusinessConfigurationService} from '../src/work/business-configuration.ts'
import {BusinessRuntimeService} from '../src/work/business-runtime.ts'
import {BusinessSyncService} from '../src/work/business-sync.ts'
import {businessDataPortSyncSource} from '../src/work/business-sync-sources.ts'
import {BusinessWarehouseService} from '../src/work/business-warehouse.ts'
import {createBusinessSyncTick} from '../../harness-dsh/src/business-sync-scheduler.ts'
import {SkillInstallationService} from '../src/market/skill-installations.ts'
import {SkillInstallSource} from '../src/market/skill-install-source.ts'
import {SkillAvailabilityService} from '../src/market/skill-availability.ts'
import {verifySkillAdoptionTarget} from '../../harness-dsh/src/skill-adoptions.ts'
import {WorkError,applicationGrantRule,applicationProgramDigest,type ApplicationOperationGrant,type Conversation} from '@teloa/contract'

let container:StartedPostgreSqlContainer,pool:Pool
before(async()=>{useLocalContainerRuntime();container=await new PostgreSqlContainer('postgres:17-alpine').start();pool=new Pool({connectionString:container.getConnectionUri(),max:12});await initializeTeloaDatabase(pool)},{timeout:120000})
after(async()=>{await pool?.end();await stopTestContainer(container)})
const file=(path:string,value:unknown)=>({path,bytes:new TextEncoder().encode(JSON.stringify(value))})
async function configureRecoverySync(ownerId:string,identity:{id:()=>string;now:()=>string},market:MarketContentStore,loads:IndustryLoadService){
 const drafts=new BusinessConfigurationDraftService(pool,identity),store=new BusinessConfigurationStore(pool),runtime=new BusinessRuntimeService(pool,identity)
 const definitions=new BusinessDefinitionSourceReader(market,loads,{activeSourceIds},undefined,store)
 const configuration=new BusinessConfigurationService(pool,identity,{drafts,store,definitions,runtime,spaces:new BusinessSpaceService(pool,identity)})
 const previewer=new BusinessConfigurationPreviewService(pool,drafts,definitions,identity)
 const actor={ownerId,scopeIds:[] as string[]}
 let draft=await drafts.begin(actor,{requestId:randomUUID(),title:'恢复团队',format:'teloa.business-configuration/v2'})
 const scope=draft.scope,mappingId='ledger',type='ledger-entry',sourceId='team-ledger'
 draft=await drafts.revise(actor,{requestId:randomUUID(),draftId:draft.id,expectedRevision:draft.revision,patch:{
  upsertDefinitions:[
   {kind:'object-type',definition:{format:'teloa.business-object-type/v2',id:type,version:'1.0.0',domain:scope,title:'账目',unit:'条',lead:'核对账目',
    sourceId:draft.candidate.sources[0]!.sourceId,fields:[{name:'total',type:'number',label:'金额',from:'金额',required:true}]}},
   {kind:'source-mapping',definition:{format:'teloa.business-source-mapping/v1',id:mappingId,version:'1.0.0',domain:scope,title:'周期采集',objectType:type,
    source:{kind:'business-data-port',sourceId},mapping:[],primaryKey:['id'],incrementalCursor:{kind:'sequence',path:'$.version'},deletionSemantics:'compare',
    schedule:{kind:'every',seconds:60},acknowledgeShortInterval:false}},
  ],
  upsertPages:[{id:'records',title:'账目',kind:'records',objectType:type,fields:['total'],allowCreate:false,allowEdit:false,allowArchive:false}],homePageId:'records',
 }})
 const preview=await previewer.preview(actor,{draftId:draft.id,expectedRevision:draft.revision})
 const applied=await configuration.apply(actor,{draftId:draft.id,requestId:randomUUID(),expectedRevision:draft.revision,expectedBaseVersion:draft.baseVersion,previewReceipt:preview.receipt})
 const portable={...draft.candidate,definitions:draft.candidate.definitions.filter(item=>item.kind!=='source-mapping')}
 const calls:Array<string|undefined>=[],warehouse=new BusinessWarehouseService(pool,identity)
 const source=businessDataPortSyncSource({id:sourceId,scopes:[scope],async query({cursor,scope}){
  calls.push(cursor)
  const capturedAt=identity.now()
  return {schema:'teloa.data-source-page/v1',sourceId,scope,capturedAt,items:cursor===undefined?
   [{scope,type,id:'entry-one',version:1,title:'原账目',source:'账目端口',summary:'',observedAt:capturedAt,receivedAt:capturedAt,quality:'complete',fields:[{label:'金额',value:10}]}]:[]}
 }})
 const makeSync=()=>new BusinessSyncService(pool,identity,definitions,warehouse,async()=>source)
 return {scope,mappingId,definitions,runtime,calls,makeSync,portable,adoption:{scope,version:applied.version,hash:applied.configurationHash}}
}
async function fixture(application?:'http'|'local',required=true,withSync=false){
 const owner=randomUUID(),clock={now:'2030-01-01T00:00:00.000Z'},identity={id:randomUUID,now:()=>clock.now}
 const market=new MarketContentStore(pool,identity),plans=new PlanService(pool,identity,market),loads=new IndustryLoadService(pool,identity,createIndustryLoadSource(market),plans),roles=new RoleService(pool,identity),lifecycle=new RoleLifecycleService(pool,identity)
 const managed=withSync?await configureRecoverySync(owner,identity,market,loads):undefined
 const scope=managed?.scope??'recovery',actor={ownerId:owner,scopeIds:[scope]}
 const pack=application?applicationPackage({skill:false,stdio:application==='local'}):undefined
 const {content}=await market.import({ownerId:owner,kind:'human'},{kind:'industry-template',requestId:randomUUID(),source:{kind:'upload',name:'恢复团队'},manifestPath:'teloa.json',files:[
  file('teloa.json',{format:'teloa.business-package/v5',purpose:'team',id:'team',identity:{namespace:'example.teams',name:'recovery'},title:'恢复团队',version:'1.0.0',domain:'general',scope,description:'保持原身份',resources:[{id:'analyst',identity:{namespace:'example.roles',name:'analyst'},kind:'role',title:'分析员',version:'1.0.0',required:true,source:{kind:'local',path:'role.json'}},...(pack?pack.manifest.resources.map(r=>({...r,required})):[]),
   ...managed?[{id:'configuration',identity:{namespace:'example.teams',name:'recovery-configuration'},kind:'business-configuration',title:'账目配置',version:'1.0.0',required:true,source:{kind:'local',path:'configuration.json'}}]:[],
  ],relations:pack?[{kind:'role-connection',from:'analyst',to:'app'}]:[],entrypoints:[]}),
  file('role.json',{format:'teloa.role/v1',kind:'employee',name:'分析员',duty:'核对资料',dataScope:'已授权资料',executionScope:'只读',responsibility:testRoleResponsibility,runtimeConfig:{agentPresetId:'reviewer'}}),
  ...pack?pack.files.filter(f=>f.path!=='teloa.json'):[],
  ...managed?[file('configuration.json',{format:'teloa.business-dashboard-resource/v1',id:'configuration',version:'1.0.0',configuration:managed.portable})]:[],
 ]})
 const space=await new BusinessSpaceService(pool,identity).ensurePersonal(owner)
 const input={requestId:randomUUID(),contentId:content.id,contentHash:content.hash,target:{kind:'existing',spaceId:space.id,expectedVersion:space.version}}
 const load=await(managed?loads.createForConfiguration(owner,input,managed.adoption):loads.create(owner,input))
 const employee=(await new IndustryRoleService(pool,identity,loads,new IndustryRoleSource(market,loads),{get:async()=>assert.fail()},roles).instantiate(owner,{requestId:randomUUID(),loadId:load.id,itemInstanceId:load.items[0]!.instanceId})).role!
 const revisions=new TeamConfigurationRevisionService(pool),target=(await revisions.current(actor,{scope})).revision!,unload={requestId:randomUUID(),loadId:load.id,expectedMappingHash:load.mappingHash}
 const archive=()=>loads.unload(owner,unload),seal={assertCurrent(){}}
 const restore=async(version=target.version)=>{const service=new TeamConfigurationRestoreService(pool,identity,roles,lifecycle,{authorize:async()=>seal},undefined,undefined,undefined,undefined,undefined,undefined,new TeamPackageRestorationPlanner(loads,market)),preview=await service.preview(actor,{scope,version});assert.deepEqual(preview.blockers,[]);return service.confirm(actor,{scope,version,previewHash:preview.previewHash,requestId:randomUUID()})}
 const service=()=>new TeamWorkResumeService(pool,identity,loads,new RoleReadinessService(pool,identity,{executor:async()=>assert.fail('普通员工不检查节点')}),
  managed?{definitions:async(db,owner,scope)=>{await managed.definitions.forScopeVersioned(db,owner,scope)}}:{},{authorize:async()=>seal})
 const tasks=new TaskService(pool,identity),create=()=>tasks.create(owner,{requestId:randomUUID(),fields:{title:'恢复后工作',goal:'沿用业务身份',scope}})
 return {owner,scope,actor,clock,identity,market,plans,loads,load,roles,lifecycle,employee,revisions,target,unload,archive,restore,seal,service,tasks,create,content,managed}
}

function catchupRuntime(f:Awaited<ReturnType<typeof fixture>>,withApplications=false){
 let conversationsOnDisk:Conversation[]=[]
 const conversations=new ConversationService({read:async()=>conversationsOnDisk,write:async rows=>{conversationsOnDisk=structuredClone(rows)}},{create:async id=>id,inspect:async()=>{}},f.identity)
 const sends:string[]=[],getRuns=async():Promise<TaskRunService>=>new TaskRunService(pool,f.identity,(actor,sessionId)=>conversations.bySession(actor,sessionId),{
  allowedTools:['bash'],runReservation:(actor,sessionId)=>conversations.isTaskRunReserved(actor,sessionId),planContext:(db,actor,taskId)=>runtime.executionContext(db,actor,taskId),
  ...withApplications?{roleGrants:{validate:(rules,_knowledge,{db,owner,role})=>validateApplicationGrants(db,owner,{kind:'employee',id:role.id},rules),
   recheck:(run,_target,{db,owner,role})=>validateApplicationGrants(db,owner,{kind:'employee',id:role.id},run.argumentRules??[])}}:{},
 })
 const controls=new WorkControlService(pool,f.identity)
 const runtime=createPlanRuntime({owner:f.owner,getPool:async()=>pool,conversations,getRunService:getRuns,runPorts:{resolvePreset:async value=>value??'reviewer',controlState:run=>controls.stateForRun(f.owner,{runId:run.id}),
  check:async()=>{},send:async run=>{sends.push(run.id)},stop:async()=>{},events:async()=>[],
 }})
 return {runtime,getRuns,sends}
}

test('原团队配置准备后检查并恢复接单，员工仍暂停，原卸载和恢复请求都不重复执行',async()=>{
 const f=await fixture();await f.archive()
 const empty=await f.service().preview(f.actor,{scope:f.scope});assert.equal(empty.blockers[0]?.kind,'team')
 await assert.rejects(f.service().confirm(f.actor,{scope:f.scope,requestId:randomUUID(),previewHash:empty.previewHash}),{code:'teloa/conflict'})
 await f.restore();const preview=await f.service().preview(f.actor,{scope:f.scope});assert.deepEqual(preview.blockers,[]);assert.equal(preview.employees[0]?.id,f.employee.id);assert.equal(preview.employees[0]?.state,'paused')
 await assert.rejects(f.create(),(e:unknown)=>e instanceof WorkError&&e.details?.reason==='team-archived')
 const command={scope:f.scope,requestId:randomUUID(),previewHash:preview.previewHash},receipt=await f.service().confirm(f.actor,command)
 assert.deepEqual(receipt.preview,preview);assert.deepEqual(await f.roles.get(f.owner,f.employee.id),f.employee)
 assert.equal((await new BusinessScopeService(pool).list(f.owner)).find(s=>s.scope===f.scope)?.workState,undefined)
 const task=await f.create();assert.equal(task.scope,f.scope)
 assert.deepEqual(await f.service().confirm(f.actor,command),receipt)
 assert.equal((await f.loads.unload(f.owner,f.unload)).status,'unloaded');assert.equal((await pool.query('select 1 from teloa_team_work_gates where owner_id=$1',[f.owner])).rowCount,0)
 assert.equal((await pool.query('select count(*)::int n from teloa_roles where owner_id=$1',[f.owner])).rows[0].n,1)
 await assert.rejects(pool.query('delete from teloa_team_work_resumptions where owner_id=$1',[f.owner]),/immutable/)
})

test('本人和精确预览约束：暂停员工后变化、缺失员工及他人请求均不能提前开放团队',async()=>{
 const f=await fixture();await f.archive();await f.restore();const preview=await f.service().preview(f.actor,{scope:f.scope})
 await assert.rejects(f.service().preview({...f.actor,scopeIds:[]},{scope:f.scope}),{code:'teloa/forbidden'})
 await assert.rejects(f.service().confirm({...f.actor,ownerId:randomUUID()},{scope:f.scope,requestId:randomUUID(),previewHash:preview.previewHash}),{code:'teloa/conflict'})
 const role=(await f.lifecycle.change(f.owner,{roleId:f.employee.id,expectedVersion:f.employee.version,action:'retire',reason:'不再使用'})).role
 await assert.rejects(f.service().confirm(f.actor,{scope:f.scope,requestId:randomUUID(),previewHash:preview.previewHash}),{code:'teloa/version-conflict'})
 const blocked=await f.service().preview(f.actor,{scope:f.scope});assert.ok(blocked.blockers.some(b=>b.kind==='resource'))
 await assert.rejects(f.service().confirm(f.actor,{scope:f.scope,requestId:randomUUID(),previewHash:blocked.previewHash}),{code:'teloa/conflict'})
 assert.deepEqual(await f.roles.get(f.owner,role.id),role);await assert.rejects(f.create(),(e:unknown)=>e instanceof WorkError&&e.details?.reason==='team-archived')
})

test('最终授权失效时恢复回执与接单状态一起回滚；原请求可重试，并发确认仅提交一次',async()=>{
 const f=await fixture();await f.archive();await f.restore();const preview=await f.service().preview(f.actor,{scope:f.scope}),command={scope:f.scope,requestId:randomUUID(),previewHash:preview.previewHash}
 let reads=0;f.seal.assertCurrent=()=>{if(++reads>1)throw new WorkError('teloa/forbidden','页面已断开')}
 await assert.rejects(f.service().confirm(f.actor,command),{code:'teloa/forbidden'});assert.equal((await pool.query('select 1 from teloa_team_work_resumptions where owner_id=$1',[f.owner])).rowCount,0)
 await assert.rejects(f.create(),(e:unknown)=>e instanceof WorkError&&e.details?.reason==='team-archived')
 f.seal.assertCurrent=()=>{}
 const [a,b]=await Promise.all([f.service().confirm(f.actor,command),f.service().confirm(f.actor,command)]);assert.deepEqual(a,b)
 assert.equal((await pool.query('select count(*)::int n from teloa_team_work_resumptions where owner_id=$1',[f.owner])).rows[0].n,1)
 await assert.rejects(f.service().confirm(f.actor,{...command,previewHash:'0'.repeat(64)}),{code:'teloa/conflict'})
})

test('已恢复团队重新归档后，旧恢复回执不会重新开放新归档请求',async()=>{
 const f=await fixture();await f.archive();await f.restore();const preview=await f.service().preview(f.actor,{scope:f.scope}),command={scope:f.scope,requestId:randomUUID(),previewHash:preview.previewHash},receipt=await f.service().confirm(f.actor,command)
 const load=await f.loads.get(f.owner,{loadId:preview.loadIds[0]!});await f.loads.unload(f.owner,{requestId:randomUUID(),loadId:load.id,expectedMappingHash:load.mappingHash})
 assert.deepEqual(await f.service().confirm(f.actor,command),receipt)
 await assert.rejects(f.create(),(e:unknown)=>e instanceof WorkError&&e.details?.reason==='team-archived')
})

test('真实宿主提交成功但连接失效时，客户端保留请求；刷新后只取原回执，不重复恢复',async()=>{
 const f=await fixture();await f.archive();await f.restore();let raw:string|null=null,lost=true,valid=true
 const seal={assertCurrent(){if(!valid)throw new WorkError('teloa/forbidden','连接中断')}}
 const handler=createTeamWorkResumeHandler(f.owner,async()=>[f.scope],async()=>({preview:(a,p)=>f.service().preview(a,p),confirm:async(a,p)=>{const receipt=await f.service().confirm(a,p);if(lost){lost=false;valid=false}return receipt}}))
 const journal={read:()=>raw,write:(v:string)=>{raw=v},clear:()=>{raw=null}},call=(e:string,p:unknown)=>handler(e,p,seal),api=createTeamWorkResumeApi(call,f.owner,journal)
 await assert.rejects(api.confirm(await api.preview(f.scope)),{code:'teloa/forbidden'});assert.ok(raw)
 assert.equal((await pool.query('select 1 from teloa_team_work_gates where owner_id=$1',[f.owner])).rowCount,0)
 valid=true;const rebuilt=createTeamWorkResumeApi(call,f.owner,journal);await rebuilt.recover(f.scope);assert.equal(raw,null)
 assert.equal((await pool.query('select 1 from teloa_team_work_resumptions where owner_id=$1',[f.owner])).rowCount,1)
})

test('团队恢复后按原水位继续采集，明确补跑走正式调度并显示已完成和额度阻塞',{timeout:60_000},async()=>{
 const f=await fixture(undefined,true,true),{id,ownerId,version,state,createdAt,updatedAt,...fields}=f.employee
 const managed=f.managed!,target={scope:f.scope,mappingId:managed.mappingId},sync=managed.makeSync()
 const recoveries=async()=>(await pool.query('select * from teloa_business_sync_recoveries where owner_id=$1 and scope_id=$2 order by resumed_at',[f.owner,f.scope])).rows
 const cursor=async()=>(await pool.query('select * from teloa_business_sync_cursors where owner_id=$1 and scope_id=$2 and mapping_id=$3',[f.owner,f.scope,target.mappingId])).rows[0]
 const records=async()=>(await pool.query('select * from teloa_business_object_snapshots where owner_id=$1 and scope_id=$2 order by object_id,object_version',[f.owner,f.scope])).rows
 const tickFor=(sync:BusinessSyncService)=>createBusinessSyncTick({owner:f.owner,services:async()=>({sync,dashboards:{due:async()=>[],refresh:async()=>assert.fail('无到期看板')}}),scopeIds:async()=>[f.scope],logger:{warn:message=>assert.fail(message)}})
 let runtime=await managed.runtime.setSync(f.actor,{scope:f.scope,requestId:randomUUID(),expectedRevision:1,enabled:true})
 let rule=await sync.rules.get(f.actor,target)
 rule=await sync.rules.set(f.actor,{...target,requestId:randomUUID(),expectedRevision:rule.revision,enabled:true})
 await tickFor(sync)(f.clock.now,new AbortController().signal)
 const priorCursor=await cursor(),priorRecords=await records()
 assert.deepEqual(managed.calls,[undefined]);assert.equal(priorCursor.cursor,'1');assert.equal(priorRecords.length,1)
 const role=await f.roles.create(f.owner,{requestId:randomUUID(),fields:{...fields,name:'独立核对员'}})
 const trigger={kind:'schedule',cadence:'daily',weekday:1,time:'09:00',timezone:'Asia/Singapore'}
 const make=async(title:string)=>f.plans.create(f.owner,{requestId:randomUUID(),source:{kind:'manual'},fields:{title,goal:'核对资料',scope:f.scope,dataScope:'获准资料',delivery:'结果',roleId:role.id,expectedRoleVersion:role.version,trigger,notificationPolicy:'attention'}})
 const created=await make('在效日程'),paused=await make('保持暂停'),active=await f.plans.change(f.owner,{requestId:randomUUID(),planId:created.id,expectedVersion:created.version,action:'enable'})
 const project=await new ProjectService(pool,f.identity).create(f.owner,{requestId:randomUUID(),fields:{scope:f.scope,title:'恢复账目核对',goal:'核对遗漏账目',state:'planning',dueDate:null,links:[{kind:'plan',id:active.id}],references:[]}})
 const members=new ProjectEmployeeService(pool,f.identity.now)
 await members.change(f.owner,{requestId:randomUUID(),projectId:project.id,expectedRevision:0,changes:[{roleId:role.id,state:'active'}]})
 const revision=(await f.revisions.current(f.actor,{scope:f.scope})).revision!
 f.clock.now='2030-01-01T00:00:15.000Z';const pausedAt=f.clock.now
 await f.archive();await f.restore(revision.version);const before=await f.plans.list(f.owner,{}),schedule=(await pool.query('select * from teloa_plan_schedule_state where plan_id=$1',[paused.id])).rows
 f.clock.now='2030-01-04T00:00:00.000Z';const preview=await f.service().preview(f.actor,{scope:f.scope}),command={scope:f.scope,requestId:randomUUID(),previewHash:preview.previewHash}
 assert.deepEqual(await sync.due(f.owner,f.clock.now),[])
 assert.equal((await sync.status(f.actor,f.scope))[0]!.nextRunAt,undefined)
 let checks=0;f.seal.assertCurrent=()=>{if(++checks>1)throw new WorkError('teloa/forbidden','确认失效')}
 await assert.rejects(f.service().confirm(f.actor,command),{code:'teloa/forbidden'});assert.equal((await pool.query("select 1 from teloa_plan_recovery_boundaries where owner_id=$1 and reason='team-resume'",[f.owner])).rowCount,0)
 assert.deepEqual(await recoveries(),[])
 f.seal.assertCurrent=()=>{};await f.service().confirm(f.actor,command)
 const boundaries=(await pool.query("select * from teloa_plan_recovery_boundaries where owner_id=$1 and reason='team-resume'",[f.owner])).rows
 assert.equal(boundaries.length,1);assert.equal(boundaries[0].plan_id,active.id);assert.equal(boundaries[0].schedule_from.toISOString(),'2030-01-01T01:00:00.000Z')
 assert.equal((await pool.query('select next_at from teloa_plan_schedule_state where plan_id=$1',[active.id])).rows[0].next_at.toISOString(),'2030-01-04T01:00:00.000Z')
 assert.deepEqual((await pool.query('select * from teloa_plan_schedule_state where plan_id=$1',[paused.id])).rows,schedule);assert.deepEqual(await f.plans.list(f.owner,{}),before);assert.deepEqual(await f.tasks.list(f.owner,{}),[])
 await f.service().confirm(f.actor,command);assert.equal((await pool.query("select 1 from teloa_plan_recovery_boundaries where owner_id=$1 and reason='team-resume'",[f.owner])).rowCount,1)
 assert.equal((await recoveries()).length,1)
 const rebuilt=managed.makeSync(),tick=tickFor(rebuilt),recovery=(await rebuilt.status(f.actor,f.scope))[0]!
 assert.deepEqual(recovery.recovery,{reason:'team',pausedAt,resumedAt:'2030-01-04T00:00:00.000Z'})
 assert.equal(recovery.nextRunAt,'2030-01-04T00:01:00.000Z')
 assert.equal(recovery.lastRun?.status,'ok')
 assert.deepEqual(await cursor(),priorCursor)
 await assert.rejects(rebuilt.run(f.actor,{...target,trigger:'schedule'}),{code:'teloa/conflict',details:{reason:'sync-resume-boundary'}})
 await tick(f.clock.now,new AbortController().signal)
 assert.deepEqual(managed.calls,[undefined]);assert.deepEqual(await rebuilt.rules.get(f.actor,target),rule)

 const occurrences=new PlanOccurrenceService(pool,f.identity,f.market),handler=createPlanCatchupHandler(f.owner,async seal=>new PlanCatchupService(pool,f.identity,occurrences,{authorize:async()=>seal}))
 let stored:string|null=null,dropConfirmation=true
 const journal={read:()=>stored,write:(value:string)=>{stored=value},clear:()=>{stored=null}}
 const browser=()=>createPlanCatchupApi(async(endpoint,payload)=>{
  const result=await handler(endpoint,payload,f.seal)
  if(endpoint.endsWith('/confirm')&&dropConfirmation){dropConfirmation=false;throw Error('确认回包丢失')}
  return result
 },journal,randomUUID)
 const catchup=browser(),missed=await catchup.preview({planId:active.id,kind:'schedule',fromAt:'2030-01-01T00:00:00.000Z',throughAt:f.clock.now,limit:2,
  limits:{maxTokens:1000,maxGoalRounds:3,maxElapsedMs:600000,maxConcurrent:1}})
 assert.equal(missed.hasMore,true)
 const keys=missed.items.map(item=>item.key)
 await assert.rejects(catchup.confirm(f.owner,missed,keys),/确认回包丢失/)
 const batch=await browser().recover(f.owner,active.id),progress=()=>browser().progress(f.owner,active.id,batch.id)
 assert.equal(stored,null);assert.equal(batch.items.length,2)
 assert.equal((await f.tasks.list(f.owner,{})).length,0)

 const {runtime:planRuntime,getRuns,sends}=catchupRuntime(f)
 const signal=new AbortController().signal
 await planRuntime.coordinator.recover(f.clock.now,signal)
 const dispatched=await progress(),first=dispatched.items.find(item=>item.run?.state==='accepted')
 assert.ok(first?.task&&first.run,JSON.stringify(dispatched.items));assert.equal(sends.length,1)
 const waiting=dispatched.items.find(item=>item.claimId!==first.claimId)
 assert.ok(waiting?.task);assert.equal(waiting.run,null);assert.equal(waiting.failure,null)
 const runs=await getRuns(),run=(await runs.list(f.owner,{taskId:first.task.id}))[0]!,budgets=new WorkBudgetService(pool,f.identity)
 const reservation=await budgets.reserve(f.owner,{budgetAccountId:run.lineage!.budgetAccountId,roundControlId:run.lineage!.roundControlId,
  controlGeneration:1,modelRequestId:randomUUID(),kind:'retry',tokens:1000,rounds:0})
 await budgets.settle(f.owner,{reservationId:reservation.id,modelRequestId:reservation.modelRequestId,providerRequestId:null,tokens:1000,moneyMinorUnits:null,currency:null,receiptId:randomUUID()})
 await runs.record(f.owner,{runId:run.id,sessionId:run.sessionId,nativeRequestId:run.nativeRequestId,evidence:{state:'ended',turn:1,messageSeq:1,endSeq:2,reason:'completed'}})
 const finished=(await f.tasks.list(f.owner,{})).find(item=>item.id===first.task!.id)!,source=await taskArtifactSource(pool,f.owner,finished.id,false)
 const artifacts=new ArtifactService(pool,f.identity,async()=>({source,sessionIds:[run.sessionId]}))
 const artifact=await artifacts.create(f.owner,{requestId:randomUUID(),source,content:{title:'补跑结论',sections:[{id:'summary',title:'核对结果',text:'账目已核对'}],snapshotIds:[],note:'补跑结论'}})
 await new TaskTransitions(pool,f.identity).change(f.owner,{requestId:randomUUID(),taskId:finished.id,expectedVersion:finished.version,action:'complete',artifact:{id:artifact.artifactId,version:artifact.number},note:'确认结项'})
 await planRuntime.coordinator.tick('2030-01-04T00:00:30.000Z',signal)
 const partial=await progress()
 assert.equal(partial.items.filter(item=>item.task?.state==='completed').length,1)
 assert.equal(partial.items.find(item=>item.claimId!==first.claimId)?.failure?.code,'teloa/budget-exhausted')
 assert.equal(sends.length,1)
 assert.deepEqual((await browser().preview(missed.request)).items.map(item=>item.state),['already-created','already-created'])
 assert.equal((await members.list(f.owner,{projectId:project.id})).revision,1)
 assert.equal((await occurrences.overview(f.owner,{planId:active.id})).nextAt,'2030-01-04T01:00:00.000Z')
 assert.deepEqual(await cursor(),priorCursor)

 f.clock.now='2030-01-04T00:01:00.000Z';await tick(f.clock.now,new AbortController().signal)
 assert.deepEqual(managed.calls,[undefined,'1']);assert.deepEqual(await records(),priorRecords)

 rule=await sync.rules.set(f.actor,{...target,requestId:randomUUID(),expectedRevision:rule.revision,enabled:false})
 f.clock.now='2030-01-05T00:00:00.000Z';const ruleCommand={...target,requestId:randomUUID(),expectedRevision:rule.revision,enabled:true}
 rule=await sync.rules.set(f.actor,ruleCommand)
 assert.deepEqual(await sync.rules.set(f.actor,ruleCommand),rule)
 assert.deepEqual((await sync.status(f.actor,f.scope))[0]!.recovery,{reason:'rule',pausedAt:'2030-01-04T00:01:00.000Z',resumedAt:f.clock.now})
 await tick(f.clock.now,new AbortController().signal)
 assert.equal(managed.calls.length,2)

 runtime=await managed.runtime.setSync(f.actor,{scope:f.scope,requestId:randomUUID(),expectedRevision:runtime.revision,enabled:false})
 f.clock.now='2030-01-06T00:00:00.000Z'
 await managed.runtime.setSync(f.actor,{scope:f.scope,requestId:randomUUID(),expectedRevision:runtime.revision,enabled:true})
 assert.deepEqual((await sync.status(f.actor,f.scope))[0]!.recovery,{reason:'scope',pausedAt:'2030-01-05T00:00:00.000Z',resumedAt:f.clock.now})
 await tick(f.clock.now,new AbortController().signal)
 assert.equal(managed.calls.length,2)
 assert.deepEqual((await recoveries()).map(row=>row.reason),['team','rule','scope'])
 f.clock.now='2030-01-06T00:01:00.000Z';await tick(f.clock.now,new AbortController().signal)
 assert.deepEqual(managed.calls,[undefined,'1','1']);assert.deepEqual(await records(),priorRecords)
})

for(const kind of ['http','local'] as const)test(kind+' 团队恢复按当前员工身份、工具许可和节点核验；凭据撤销使旧预览失效',async()=>{
 const f=await fixture(kind);await f.archive();await f.restore();let node:'ready'|'unavailable'='ready',probes=0
 const service=new TeamWorkResumeService(pool,f.identity,f.loads,new RoleReadinessService(pool,f.identity,{executor:async()=>{probes++;return {state:node}}}),{},{authorize:async()=>f.seal})
 assert.ok((await service.preview(f.actor,{scope:f.scope})).blockers.length)
 const entry=(await new MarketLibraryService(pool,f.market,f.identity).install(f.owner,{contentId:f.content.id,contentHash:f.content.hash,resourceIds:['app'],requestId:randomUUID()})).resources[0]!.entry
 const app=new ApplicationAccessService(pool,f.market,applicationMaterialStore(memoryCredentialPort()),f.identity),connection=await app.saveConnection(f.owner,{requestId:randomUUID(),expectedVersion:0,libraryEntryId:entry.id,name:'日志',environment:'测试',baseUrl:'https://logs.example.com',network:'public',state:'active'})
 const credential=await app.saveCredential(f.owner,{requestId:randomUUID(),expectedVersion:0,connectionId:connection.id,name:'分析员账号',upstreamSubject:'analyst',action:'replace',accountConfirmed:true,material:{token:'test-key'}})
 await app.saveBinding(f.owner,{requestId:randomUUID(),expectedVersion:0,subject:{kind:'employee',id:f.employee.id},connectionId:connection.id,credentialId:credential.id,state:'active'})
 let operations:ApplicationOperationGrant[]=[{application:'example.apps/logs',connectionId:connection.id,operation:'search',parameterLimits:'{}',confirmation:'never'}]
 if(kind==='local'){
  await app.saveProgramPermission(f.owner,{requestId:randomUUID(),connectionId:connection.id,expectedVersion:0,digest:applicationProgramDigest(connection)!,action:'grant'})
  const context=await app.resolveIdentity(f.owner,{kind:'employee',id:f.employee.id},connection.id),pending=await app.beginMcpDiscovery(f.owner,context),catalog=await app.finishMcpDiscovery(f.owner,context,pending.version,{tools:[applicationMcpTool()],protocolVersion:'2025-11-25'})
  operations=catalog.tools.map(tool=>({application:'example.apps/local',connectionId:connection.id,operation:tool.name,parameterLimits:'{}',confirmation:'never',toolHash:tool.hash,toolRevision:tool.revision}))
 }
 const role=(await f.roles.get(f.owner,f.employee.id))!;await new RoleToolGrantService(pool,f.identity.now,(db,owner,employee,rules)=>validateApplicationGrants(db,owner,{kind:'employee',id:employee.id},rules)).change(f.owner,{roleId:role.id,expectedRoleVersion:role.version,action:'save',rules:[applicationGrantRule(operations)]})
 app.materials.read=async()=>assert.fail('就绪检查不读取密钥明文')
 if(kind==='local'){node='unavailable';assert.ok((await service.preview(f.actor,{scope:f.scope})).blockers.some(b=>b.kind==='team'));node='ready'}
 const preview=await service.preview(f.actor,{scope:f.scope});assert.deepEqual(preview.blockers,[]);assert.equal(probes,kind==='local'?2:0)
 const before=await f.roles.get(f.owner,role.id);assert.equal(before?.state,'paused')
 await app.saveCredential(f.owner,{requestId:randomUUID(),id:credential.id,connectionId:connection.id,expectedVersion:credential.version,name:credential.name,upstreamSubject:credential.upstreamSubject,action:'revoke'})
 await assert.rejects(service.confirm(f.actor,{scope:f.scope,requestId:randomUUID(),previewHash:preview.previewHash}),{code:'teloa/version-conflict'})
 assert.ok((await service.preview(f.actor,{scope:f.scope})).blockers.some(b=>b.kind==='employee'));assert.deepEqual(await f.roles.get(f.owner,role.id),before)
 await assert.rejects(f.create(),(e:unknown)=>e instanceof WorkError&&e.details?.reason==='team-archived')
})

test('必需应用的凭据撤销阻止补跑确认或运行，已确认的原领取和失败结果可核对',{timeout:60_000},async()=>{
 const f=await fixture('http'),{owner,scope,identity,clock,market}=f,subject={kind:'employee' as const,id:f.employee.id}
 const entry=(await new MarketLibraryService(pool,market,identity).install(owner,{requestId:randomUUID(),contentId:f.content.id,contentHash:f.content.hash,resourceIds:['app']})).resources[0]!.entry
 const app=new ApplicationAccessService(pool,market,applicationMaterialStore(memoryCredentialPort()),identity)
 const connection=await app.saveConnection(owner,{requestId:randomUUID(),expectedVersion:0,libraryEntryId:entry.id,name:'日志',environment:'测试',baseUrl:'https://logs.example.com',network:'public',state:'active'})
 const credential=(prior?:{id:string;version:number})=>app.saveCredential(owner,{requestId:randomUUID(),...(prior?{id:prior.id}:{}),expectedVersion:prior?.version??0,connectionId:connection.id,name:'分析账号',upstreamSubject:'analyst',action:'replace',accountConfirmed:true,material:{token:'test-key'}})
 const revoke=(key:Awaited<ReturnType<typeof credential>>)=>app.saveCredential(owner,{requestId:randomUUID(),id:key.id,connectionId:connection.id,expectedVersion:key.version,name:key.name,upstreamSubject:key.upstreamSubject,action:'revoke'})
 const key=await credential()
 await app.saveBinding(owner,{requestId:randomUUID(),expectedVersion:0,subject,connectionId:connection.id,credentialId:key.id,state:'active'})
 const grants=new RoleToolGrantService(pool,identity.now,(db,actor,employee,rules)=>validateApplicationGrants(db,actor,{kind:'employee',id:employee.id},rules))
 const granted=await grants.change(owner,{roleId:f.employee.id,expectedRoleVersion:f.employee.version,action:'save',rules:[applicationGrantRule([{application:'example.apps/logs',connectionId:connection.id,operation:'search',parameterLimits:'{}',confirmation:'never'}])]})
 const employee=(await f.lifecycle.change(owner,{roleId:f.employee.id,expectedVersion:granted.roleVersion,action:'resume',reason:'账号和工具已准备'})).role
 const created=await f.plans.create(owner,{requestId:randomUUID(),source:{kind:'manual'},fields:{title:'查询日志',goal:'复核已有日志',scope,dataScope:'只读日志',delivery:'核对结果',
  roleId:employee.id,expectedRoleVersion:employee.version,trigger:{kind:'schedule',cadence:'daily',weekday:1,time:'09:00',timezone:'Asia/Singapore'},notificationPolicy:'attention'}})
 const plan=await f.plans.change(owner,{requestId:randomUUID(),planId:created.id,expectedVersion:created.version,action:'enable'})
 const occurrences=new PlanOccurrenceService(pool,identity,market)
 clock.now='2030-01-03T00:00:00.000Z'
 await occurrences.recover(owner,{planId:plan.id,now:clock.now})
 const catchup=new PlanCatchupService(pool,identity,occurrences,{authorize:async()=>f.seal}),request={planId:plan.id,kind:'schedule',fromAt:'2030-01-01T00:00:00.000Z',throughAt:clock.now,limit:1,
  limits:{maxTokens:1000,maxGoalRounds:3,maxElapsedMs:600000,maxConcurrent:1}}
 const prepare=async()=>{const preview=await catchup.preview(owner,request);return {requestId:randomUUID(),request:preview.request,previewHash:preview.previewHash,selectedKeys:[preview.items[0]!.key]}}
 app.materials.read=async()=>assert.fail('准入核对不读取密钥明文')
 const before=await prepare(),revoked=await revoke(key)
 await assert.rejects(catchup.confirm(owner,before),{code:'teloa/dependency-unavailable',details:{
  reason:'application-access-unconfigured',roleId:employee.id,itemInstanceId:f.load.items.find(item=>item.kind==='application')!.instanceId,application:'example.apps/logs',title:'日志搜索',
 }})
 assert.equal((await occurrences.list(owner,{planId:plan.id})).length,0)
 const replacement=await credential(revoked)
 const command=await prepare(),batch=await catchup.confirm(owner,command)
 await revoke(replacement)
 const {runtime,sends}=catchupRuntime(f,true)
 await runtime.coordinator.recover(clock.now,new AbortController().signal)
 const progress=await catchup.progress(owner,{planId:plan.id,batchId:batch.id})
 assert.equal(progress.items[0]?.failure?.code,'teloa/dependency-unavailable')
 assert.equal(progress.items[0]?.failure?.phase,'execute')
 assert.ok(progress.items[0]?.task);assert.equal(sends.length,0)
 assert.deepEqual(await catchup.confirm(owner,command),batch)
 assert.equal((await occurrences.list(owner,{planId:plan.id})).length,1)
})

test('未配置的可选本地应用不阻止团队恢复，也不会额外检查执行器',async()=>{
 const f=await fixture('local',false);await f.archive();await f.restore();const preview=await f.service().preview(f.actor,{scope:f.scope});assert.deepEqual(preview.blockers,[])
 await f.service().confirm(f.actor,{scope:f.scope,requestId:randomUUID(),previewHash:preview.previewHash});assert.equal((await f.roles.get(f.owner,f.employee.id))?.state,'paused')
})

test('团队必需资料即使未绑定员工也需核验固定来源；撤回后旧预览不能开放接单',async()=>{
 const f=await fixture();await f.archive();await f.restore()
 const actor={...f.actor,kind:'human' as const},content=(await f.market.import(actor,{kind:'industry-template',requestId:randomUUID(),source:{kind:'upload',name:'团队资料'},manifestPath:'teloa.json',files:[
  file('teloa.json',{format:'teloa.business-package/v5',purpose:'team',id:'guides',identity:{namespace:'example.teams',name:'guides'},title:'团队资料',version:'1.0.0',domain:'general',scope:f.scope,description:'必需的团队资料',resources:[{id:'guide',identity:{namespace:'example.knowledge',name:'guide'},kind:'knowledge',title:'工作指南',version:'1.0.0',required:true,source:{kind:'local',path:'guide.md'}}],relations:[],entrypoints:[]}),
  {path:'guide.md',bytes:new TextEncoder().encode('# 工作指南\n核对任务范围。')},
 ]})).content,space=(await f.loads.get(f.owner,{loadId:f.load.id})).space
 const load=await f.loads.create(f.owner,{requestId:randomUUID(),contentId:content.id,contentHash:content.hash,target:{kind:'existing',spaceId:space.id,expectedVersion:space.version}})
 const catalogs=combineReferenceCatalogs(createPublicReferenceCatalog(),new IndustryReferenceCatalog(pool,f.market,f.loads)),resources=new ResourceService(pool,catalogs,f.identity),knowledge=new IndustryKnowledgeService(pool,f.identity,f.loads,catalogs,resources)
 const missing=await f.service().preview(f.actor,{scope:f.scope});assert.ok(missing.blockers.some(b=>b.id===load.items[0]!.instanceId))
 const instance=await knowledge.instantiate(f.owner,{requestId:randomUUID(),loadId:load.id,itemInstanceId:load.items[0]!.instanceId});assert.ok(instance.resource)
 assert.ok((await f.service().preview(f.actor,{scope:f.scope})).blockers.some(b=>b.id===load.items[0]!.instanceId),'缺少来源核验能力时拒绝恢复')
 let reads=0;const service=new TeamWorkResumeService(pool,f.identity,f.loads,new RoleReadinessService(pool,f.identity),{knowledge:async(db,owner,scope,ids)=>{assert.equal(owner,f.owner);assert.equal(scope,f.scope);for(const id of ids){reads++;await resources.readFixedInTransaction(db,actor,id)}}},{authorize:async()=>f.seal})
 const preview=await service.preview(f.actor,{scope:f.scope});assert.deepEqual(preview.blockers,[]);assert.equal(reads,1)
 await resources.withdraw(actor,{resourceId:instance.resource.id,expectedVersion:instance.resource.version})
 await assert.rejects(service.confirm(f.actor,{scope:f.scope,requestId:randomUUID(),previewHash:preview.previewHash}),{code:'teloa/version-conflict'})
 assert.ok((await service.preview(f.actor,{scope:f.scope})).blockers.some(b=>b.id===load.items[0]!.instanceId));await assert.rejects(f.create(),(e:unknown)=>e instanceof WorkError&&e.details?.reason==='team-archived')
})

test('页面采用的当前富字段配置也必须检查，版本化定义核验通过后可恢复团队',async()=>{
 const f=await fixture();await f.archive();await f.restore()
 const definition={format:'teloa.business-object-type/v2',id:'customer',version:'1.0.0',domain:f.scope,title:'客户',unit:'位',lead:'客户跟进',sourceId:'records',fields:[{format:'teloa.business-rich-field/v2',name:'amount',label:'金额',type:'money',required:false,from:'原金额',currencies:['CNY']}]}
 const leaf=prepareBusinessConfigurationDefinition(f.scope,'object-type',definition,'teloa.business-configuration/v2'),manifest={format:'teloa.business-configuration/v2',scope:f.scope,title:'客户跟进',sources:[{sourceId:'records',kind:'local-records'}],definitions:[{kind:'object-type',localId:'customer',version:1,definitionHash:leaf.definitionHash}],pages:[{id:'customers',title:'客户记录',kind:'records',objectType:'customer',fields:['amount'],allowCreate:false,allowEdit:false,allowArchive:true}],homePageId:'customers'}
 // 构造已采用的配置事实；本项验证恢复读口，不冒充配置发布流程的验收。
 const db=await pool.connect();try{
  await db.query('begin')
  await db.query('insert into teloa_business_local_definitions(owner_id,scope_id,kind,local_id,version,semver,definition_hash,body_hash,body,draft_id,created_at) values($1,$2,$3,$4,1,$5,$6,$7,$8,$9,$10)',[f.owner,f.scope,'object-type','customer',leaf.semver,leaf.definitionHash,leaf.bodyHash,leaf.body,randomUUID(),f.clock.now])
  await db.query('insert into teloa_business_local_definition_heads(owner_id,scope_id,kind,local_id,version,revision,updated_at) values($1,$2,$3,$4,1,1,$5)',[f.owner,f.scope,'object-type','customer',f.clock.now])
  await db.query('insert into teloa_business_configuration_versions(owner_id,scope_id,version,manifest,hash,created_at) values($1,$2,1,$3,$4,$5)',[f.owner,f.scope,JSON.stringify(manifest),businessConfigurationHash(manifest),f.clock.now])
  await db.query('insert into teloa_business_configuration_heads(owner_id,scope_id,version,updated_at) values($1,$2,1,$3)',[f.owner,f.scope,f.clock.now]);await db.query('update teloa_business_scopes set configuration_managed=true where owner_id=$1 and scope=$2',[f.owner,f.scope]);await db.query('commit')
 }catch(error){await db.query('rollback');throw error}finally{db.release()}
 assert.ok((await f.service().preview(f.actor,{scope:f.scope})).blockers.some(b=>b.kind==='team'))
 const definitions=new BusinessDefinitionSourceReader(f.market,f.loads,{activeSourceIds:async()=>new Set()},undefined,new BusinessConfigurationStore(pool)),service=new TeamWorkResumeService(pool,f.identity,f.loads,new RoleReadinessService(pool,f.identity),{definitions:async(db,owner,scope)=>{const bundles=await definitions.forScopeVersioned(db,owner,scope);assert.equal(bundles[0]!.objectTypes[0]!.definition.fields[0]!.name,'amount')}},{authorize:async()=>f.seal})
 const preview=await service.preview(f.actor,{scope:f.scope});assert.deepEqual(preview.blockers,[]);await service.confirm(f.actor,{scope:f.scope,requestId:randomUUID(),previewHash:preview.previewHash});assert.equal((await f.create()).scope,f.scope)
})

test('团队必需方法核验实际安装文件与可用状态；文件缺失或技能停用不能恢复，普通方法无需执行节点',async()=>{
 const f=await fixture();await f.archive();await f.restore();const body='---\nname: resume-review\ndescription: 核对资料\n---\n只使用已授权资料。'
 const content=(await f.market.import({...f.actor,kind:'human'},{kind:'industry-template',requestId:randomUUID(),source:{kind:'upload',name:'团队方法'},manifestPath:'teloa.json',files:[
  file('teloa.json',{format:'teloa.business-package/v5',purpose:'team',id:'methods',identity:{namespace:'example.teams',name:'methods'},title:'团队方法',version:'1.0.0',domain:'general',scope:f.scope,description:'必需方法',resources:[{id:'review',identity:{namespace:'example.skills',name:'review'},kind:'skill',title:'核对方法',version:'1.0.0',required:true,source:{kind:'local',path:'method/SKILL.md'}}],relations:[],entrypoints:[]}),{path:'method/SKILL.md',bytes:new TextEncoder().encode(body)},
 ]})).content,space=(await f.loads.get(f.owner,{loadId:f.load.id})).space
 const load=await f.loads.create(f.owner,{requestId:randomUUID(),contentId:content.id,contentHash:content.hash,target:{kind:'existing',spaceId:space.id,expectedVersion:space.version}}),source={kind:'industry' as const,loadId:load.id,itemInstanceId:load.items[0]!.instanceId}
 assert.ok((await f.service().preview(f.actor,{scope:f.scope})).blockers.some(b=>b.id===source.itemInstanceId))
 let available=true,verified=0;const files={inspect:async()=>({name:'resume-review',description:'核对资料',modelInvocable:true,userInvocable:true,bodyHash:createHash('sha256').update(body).digest('hex')}),publish:async()=>{},remove:async()=>{},verify:async()=>{verified++;if(!available)throw new WorkError('teloa/source-unavailable','安装文件已缺失')}}
 const reader=new SkillInstallSource(f.market,f.loads),installs=new SkillInstallationService(pool,f.identity,reader,files),fixed=await installs.preview(f.owner,{source}),installation=(await installs.install(f.owner,{requestId:randomUUID(),source,expectedBundleHash:fixed.bundleHash,...fixed.trustHash?{expectedTrustHash:fixed.trustHash}:{}})).installation
 const roles=new RoleReadinessService(pool,f.identity,{executor:async()=>assert.fail('普通方法无需节点'),skills:{verify:async(db,owner,current)=>verifySkillAdoptionTarget(owner,current,new SkillInstallSource({get:(actor,input)=>f.market.getInTransaction(db,actor,input)},{get:(actor,input)=>f.loads.getInTransaction(db,actor,input)}),files)}}),service=new TeamWorkResumeService(pool,f.identity,f.loads,roles,{},{authorize:async()=>f.seal})
 available=false;assert.ok((await service.preview(f.actor,{scope:f.scope})).blockers.some(b=>b.id===source.itemInstanceId));available=true
 const preview=await service.preview(f.actor,{scope:f.scope});assert.deepEqual(preview.blockers,[]);assert.ok(verified>=2)
 const availability=new SkillAvailabilityService(pool,f.identity),impact=await availability.preview(f.owner,{installationId:installation.id})
 await availability.change(f.owner,{requestId:randomUUID(),installationId:installation.id,expectedVersion:impact.availability.version,expectedBundleHash:installation.bundleHash,expectedImpactDigest:impact.impactDigest,action:'disable'})
 await assert.rejects(service.confirm(f.actor,{scope:f.scope,requestId:randomUUID(),previewHash:preview.previewHash}),{code:'teloa/version-conflict'});await assert.rejects(f.create(),(e:unknown)=>e instanceof WorkError&&e.details?.reason==='team-archived')
})
