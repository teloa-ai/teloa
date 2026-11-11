import test,{before,after} from 'node:test'
import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {PostgreSqlContainer,type StartedPostgreSqlContainer} from '@testcontainers/postgresql'
import {WorkError,compareTeamConfiguration,type DigitalRole,type RoleDefinition} from '@teloa/contract'
import {Pool,stopTestContainer} from './postgres-test-lifecycle.ts'
import {useLocalContainerRuntime} from './testcontainers-env.ts'
import {initializeTeloaDatabase} from '../src/work/initialize-database.ts'
import {BusinessConfigurationDraftService,type BusinessConfigurationDraft} from '../src/work/business-configuration-drafts.ts'
import {BusinessConfigurationStore} from '../src/work/business-configuration-store.ts'
import {BusinessConfigurationPreviewService} from '../src/work/business-configuration-preview.ts'
import {BusinessConfigurationService} from '../src/work/business-configuration.ts'
import {BusinessDefinitionSourceReader} from '../src/work/business-definition-source.ts'
import {BusinessConfigurationPageService} from '../src/work/business-configuration-page.ts'
import {BusinessRuntimeService} from '../src/work/business-runtime.ts'
import {BusinessSpaceService} from '../src/work/business-spaces.ts'
import {BusinessRecordService} from '../src/work/business-records.ts'
import {BusinessWarehouseService} from '../src/work/business-warehouse.ts'
import {BusinessSnapshotReferenceService} from '../src/work/business-snapshot-references.ts'
import {BusinessSyncService} from '../src/work/business-sync.ts'
import {WorkEventService} from '../src/work/work-events.ts'
import {businessWorkSourceReader} from '../src/work/business-work-event-source.ts'
import {BusinessDataService} from '../src/work/business-data.ts'
import {RoleService} from '../src/work/roles.ts'
import {RoleLifecycleService} from '../src/work/role-lifecycle.ts'
import {TeamConfigurationRevisionService} from '../src/work/team-configuration-revisions.ts'
import {TeamConfigurationRestoreService} from '../src/work/team-configuration-restore.ts'
import {TeamBusinessConfigurationRestore} from '../src/work/team-configuration-business.ts'
import {createTeamConfigurationRestoreHandler} from '../../harness-dsh/src/team-configuration-restore.ts'
import {createTeamConfigurationRestoreApi} from '../../client/ui-workbench/src/client/team-configuration-restore-api.ts'
import {testRoleResponsibility} from './role-test-fixture.ts'
import type {BusinessSyncFetchInput,BusinessSyncFetchPage} from '../src/work/business-sync-sources.ts'

let pool:Pool,container:StartedPostgreSqlContainer
const identity={id:randomUUID,now:()=>new Date().toISOString()},unavailable=async():Promise<never>=>{throw Error('恢复不得访问外部来源或市场')}
before(async()=>{useLocalContainerRuntime();container=await new PostgreSqlContainer('postgres:17-alpine').start();pool=new Pool({connectionString:container.getConnectionUri(),max:12});await initializeTeloaDatabase(pool)},{timeout:120000})
after(async()=>{await pool?.end();await stopTestContainer(container)})
function services(database=pool){
 const drafts=new BusinessConfigurationDraftService(database,identity),store=new BusinessConfigurationStore(database),definitions=new BusinessDefinitionSourceReader({get:unavailable,getInTransaction:unavailable},{get:unavailable,getInTransaction:unavailable,listInTransaction:async()=>({items:[],hasMore:false})},{activeSourceIds:unavailable},undefined,store)
 const runtime=new BusinessRuntimeService(database,identity),warehouse=new BusinessWarehouseService(database,identity),roles=new RoleService(database,identity),lifecycle=new RoleLifecycleService(database,identity),history=new TeamConfigurationRevisionService(database),business=new TeamBusinessConfigurationRestore(store,definitions,identity),seal={assertCurrent:()=>{}}
 const records=new BusinessRecordService(database,identity,{definitions,warehouse,references:new BusinessSnapshotReferenceService(database,identity)})
 const apply=new BusinessConfigurationService(database,identity,{drafts,store,definitions,runtime,spaces:new BusinessSpaceService(database,identity)}),preview=new BusinessConfigurationPreviewService(database,drafts,definitions,identity)
 const restore=new TeamConfigurationRestoreService(database,identity,roles,lifecycle,{authorize:async()=>seal},business)
 const pages=new BusinessConfigurationPageService(database,identity,{drafts,store,definitions,executor:{schema:'public',execute:unavailable}})
 return {drafts,store,definitions,runtime,warehouse,roles,lifecycle,history,business,seal,records,apply,preview,restore,pages}
}
const roleFields=(role:DigitalRole):RoleDefinition=>{const {id,ownerId,version,state,createdAt,updatedAt,...fields}=role;return fields}
async function fixture(options:{v2?:boolean;unique?:boolean;mapping?:boolean;employee?:boolean}={}){
 const s=services(),actor={ownerId:randomUUID(),scopeIds:[] as string[]},owner=actor.ownerId
 let draft=await s.drafts.begin(actor,{requestId:randomUUID(),title:'原业务',format:options.v2?'teloa.business-configuration/v2':'teloa.business-configuration/v1'})
 const scope=draft.scope,object={format:options.v2?'teloa.business-object-type/v2':'teloa.business-object-type/v1',id:'ticket',version:'1.0.0',domain:scope,title:'原工单',unit:'条',lead:'跟进事项',sourceId:draft.candidate.sources[0]!.sourceId,fields:[{name:'state',label:'阶段',type:'enum',required:true,from:'原阶段',values:['新建','完成']}],...options.unique?{constraints:{uniqueFields:['state']}}:{}}
 const view={format:'teloa.business-view/v1',id:'distribution',version:'1.0.0',domain:scope,title:'原分布',kind:'distribution',chart:'bar',objectType:'ticket',dimension:{field:'state',limit:5},measures:[{id:'count',label:'条数',aggregation:'count'}],filters:[],sort:{by:'measure',measureId:'count',direction:'desc'},limit:5}
 const widget={format:'teloa.business-widget/v1',id:'chart',version:'1.0.0',domain:scope,title:'原图表',kind:'view-ref',viewRef:'distribution'}
 const dashboard={format:'teloa.business-dashboard/v1',id:'dashboard',version:'1.0.0',domain:scope,title:'原看板',widgets:['chart'],layout:[{widget:'chart',x:0,y:0,w:12,h:2}],refresh:{kind:'every',seconds:300},acknowledgeShortInterval:false}
 const mapping={format:'teloa.business-source-mapping/v1',id:'sync',version:'1.0.0',domain:scope,title:'原同步',objectType:'ticket',source:{kind:'business-data-port',sourceId:'security-alert-http'},mapping:[{path:'$.state',field:'state'}],primaryKey:['state'],deletionSemantics:'compare',schedule:{kind:'every',seconds:60},acknowledgeShortInterval:false}
 const definitions=[{kind:'object-type',definition:object},{kind:'view',definition:view},{kind:'widget',definition:widget},{kind:'dashboard',definition:dashboard},...options.mapping?[{kind:'source-mapping',definition:mapping}]:[]]
 const pages=[{id:'records',title:'原记录页',kind:'records',objectType:'ticket',fields:['state'],allowCreate:true,allowEdit:true,allowArchive:true},{id:'overview',title:'原看板页',kind:'dashboard',dashboardId:'dashboard'}]
 draft=await s.drafts.revise(actor,{requestId:randomUUID(),draftId:draft.id,expectedRevision:draft.revision,patch:{upsertDefinitions:definitions,upsertPages:pages,homePageId:'records'}})
 const adopt=async(d:BusinessConfigurationDraft)=>{const p=await s.preview.preview(actor,{draftId:d.id,expectedRevision:d.revision});const result=await s.apply.apply(actor,{requestId:randomUUID(),draftId:d.id,expectedRevision:d.revision,expectedBaseVersion:d.baseVersion,previewReceipt:p.receipt});actor.scopeIds=[scope];return result}
 await adopt(draft)
 let role:DigitalRole|undefined
 if(options.employee!==false)role=await s.roles.create(owner,{requestId:randomUUID(),fields:{name:'分析员',kind:'employee',scopes:[scope],duty:'原职责',dataScope:'原资料',executionScope:'只读',skills:[],knowledge:[],responsibility:testRoleResponsibility}})
 const target=(await s.history.current(actor,{scope})).revision!,original=(await s.apply.current(actor,{scope}))!
 const change=async(patch:unknown)=>{let d=await s.drafts.begin(actor,{requestId:randomUUID(),scope,title:'继续调整'});d=await s.drafts.revise(actor,{requestId:randomUUID(),draftId:d.id,expectedRevision:d.revision,patch});return adopt(d)}
 await change({title:'新版业务',upsertDefinitions:definitions.filter(d=>d.kind!=='source-mapping').map(d=>({...d,definition:{...d.definition,title:'新版'+d.definition.title}})),upsertPages:pages.map(p=>({...p,title:'新版'+p.title}))})
 if(role)await s.roles.edit(owner,{roleId:role.id,expectedVersion:role.version,expectedProfile:{name:role.name},fields:{...roleFields(role),duty:'新版职责'}})
 const current=()=>s.history.current(actor,{scope}),preview=async(revision=target)=>s.restore.preview(actor,{scope,version:revision.version}),command=async(revision=target)=>({requestId:randomUUID(),scope,version:revision.version,previewHash:(await preview(revision)).previewHash})
 const create=(state='新建')=>({requestId:randomUUID(),scope,type:'ticket',title:'现有记录',summary:'保留资料',fields:[{name:'state',value:state}]})
 return {...s,owner,actor,scope,target,original,role,object,view,widget,dashboard,mapping,initialDefinitions:definitions,pagesDefinition:pages,adopt,change,current,restorePreview:preview,command,create}
}
async function rows(owner:string,tables:string[]){const result:Record<string,unknown>={};for(const table of tables)result[table]=(await pool.query(`select coalesce(jsonb_agg(to_jsonb(t) order by to_jsonb(t)::text),'[]'::jsonb) rows from ${table} t where owner_id=$1`,[owner])).rows[0].rows;return result}
const configurationTables=['teloa_business_scopes','teloa_business_configuration_versions','teloa_business_configuration_heads','teloa_business_local_definitions','teloa_business_local_definition_heads','teloa_team_configuration_revisions','teloa_team_configuration_heads','teloa_team_configuration_restores','teloa_roles','teloa_business_sync_baselines','teloa_business_sync_baseline_objects']
const preservedTables=['teloa_business_configuration_drafts','teloa_business_object_snapshots','teloa_business_record_heads','teloa_business_record_receipts','teloa_business_runtime','teloa_business_sync_rules','teloa_business_sync_cursors','teloa_business_sync_runs','teloa_business_sync_object_ids']

async function sourceFixture(incremental=false){
 const f=await fixture({mapping:true,employee:false}),mapping={...f.mapping,source:{kind:'mcp-tool',serverName:'splunk',tool:'search',arguments:{query:'index=A'},itemsPath:'$.items'},...incremental?{incrementalCursor:{kind:'timestamp',path:'$.updated'}}:{}}
 const changeSource=async(query:string)=>f.change({upsertDefinitions:[{kind:'source-mapping',definition:{...mapping,source:{...mapping.source,arguments:{query}}}}]})
 await changeSource('index=A');const a=(await f.current()).revision!
 let items:unknown[]=[{state:'新建',updated:'2026-11-01T00:00:00.000Z'}],binding='a'.repeat(64),fetcher:((input:BusinessSyncFetchInput)=>Promise<BusinessSyncFetchPage>)|undefined
 let events:WorkEventService
 const calls:BusinessSyncFetchInput[]=[],sync=new BusinessSyncService(pool,identity,f.definitions,f.warehouse,async()=>({key:'splunk/search',bindingKey:binding,fetch:async input=>{calls.push(input);return fetcher?fetcher(input):{items,capturedAt:identity.now()}}}),{sync:(...args)=>events.appendBusinessSource(...args),object:(...args)=>events.appendBusinessSource(...args)})
 events=new WorkEventService(pool,identity,{material:unavailable,business:businessWorkSourceReader({records:f.records,sync})})
 const run=()=>sync.run(f.actor,{scope:f.scope,mappingId:'sync',trigger:'manual'})
 const snapshots=async()=>(await pool.query('select distinct on (object_id) object_id,object_version,snapshot from teloa_business_object_snapshots where owner_id=$1 and scope_id=$2 order by object_id,object_version desc',[f.owner,f.scope])).rows
 const baseline=async()=>(await pool.query('select * from teloa_business_sync_baselines where owner_id=$1 and scope_id=$2 and mapping_id=$3 order by generation',[f.owner,f.scope,'sync'])).rows
 const cursor=async()=>(await pool.query('select * from teloa_business_sync_cursors where owner_id=$1 and scope_id=$2 and mapping_id=$3',[f.owner,f.scope,'sync'])).rows[0]
 return {...f,a,sync,calls,run,changeSource,snapshots,baseline,cursor,setItems:(value:unknown[])=>{items=value},setBinding:(value:string)=>{binding=value},setFetch:(value:typeof fetcher)=>{fetcher=value}}
}

test('正式记录页区分当前、旧采集及本地记录；恢复后只在重新采集时恢复当前归属，归档和固定历史独立可读',async()=>{
 const f=await sourceFixture(),baselineDirectory={scope:f.scope,type:'ticket',limit:20},query={...baselineDirectory,collection:'all' as const}
 f.setItems([{state:'新建'},{state:'完成'}]);await f.run()
 const a=await f.records.list(f.actor,query);assert.equal(a.items.length,2);assert.ok(a.collection!.items.every(row=>row.status==='current'))
 const aGeneration=(await f.records.baselines(f.actor,baselineDirectory)).items.find(row=>row.current)!.generation
 const local=await f.records.create(f.actor,f.create())
 await f.changeSource('index=B')
 assert.equal((await f.records.list(f.actor,{...query,collection:'current'})).items.length,0)
 assert.deepEqual((await f.records.list(f.actor,{...query,collection:'previous'})).items.map(row=>row.id),a.items.map(row=>row.id))
 f.setItems([{state:'新建'}]);await f.run()
 const b=await f.records.list(f.actor,{...query,collection:'current'});assert.equal(b.items.length,1);assert.ok(!a.items.some(row=>row.id===b.items[0]!.id))
 const bGeneration=(await f.records.baselines(f.actor,baselineDirectory)).items.find(row=>row.current)!.generation
 await f.restore.confirm(f.actor,await f.command(f.a))
 assert.equal((await f.records.list(f.actor,{...query,collection:'previous'})).items.length,3)
 await f.run()
 const current=await f.records.list(f.actor,{...query,collection:'current'});assert.equal(current.items.length,1);assert.ok(a.items.some(row=>row.id===current.items[0]!.id))
 const previous=await f.records.list(f.actor,{...query,collection:'previous'});assert.equal(previous.items.length,2);assert.ok(previous.items.every(row=>!row.deletedAt))
 const baselineQuery={...query,limit:1,baseline:{mappingId:'sync',generation:aGeneration}}
 const first=await f.records.list(f.actor,baselineQuery);assert.ok(first.nextCursor);assert.deepEqual(first.collection?.baseline,baselineQuery.baseline)
 const second=await f.records.list(f.actor,{...baselineQuery,cursor:first.nextCursor})
 assert.deepEqual([...first.items,...second.items].map(row=>row.id),a.items.map(row=>row.id))
 assert.deepEqual((await f.records.list(f.actor,{...query,baseline:{mappingId:'sync',generation:bGeneration}})).items,b.items)
 await assert.rejects(f.records.list(f.actor,{...baselineQuery,cursor:first.nextCursor,baseline:{mappingId:'sync',generation:bGeneration}}),{code:'teloa/conflict'})
 const directory=await f.records.baselines(f.actor,{...baselineDirectory,limit:1})
 assert.ok(directory.nextCursor);assert.equal(directory.items[0]!.current,true)
 const directoryNext=await f.records.baselines(f.actor,{...baselineDirectory,limit:1,cursor:directory.nextCursor})
 assert.equal(directoryNext.items[0]!.generation,bGeneration);assert.equal(directoryNext.items[0]!.current,false)
 await assert.rejects(f.records.baselines({...f.actor,scopeIds:[]},baselineDirectory),{code:'teloa/forbidden'})
 assert.equal((await f.records.get(f.actor,{scope:f.scope,type:'ticket',id:previous.items[0]!.id,version:1})).version,1)
 const archived=await f.records.archive(f.actor,{requestId:randomUUID(),scope:f.scope,type:'ticket',id:local.id,expectedVersion:local.version})
 assert.equal((await f.records.list(f.actor,{...query,collection:'local'})).items.length,0)
 assert.deepEqual((await f.records.list(f.actor,{...query,collection:'local',archived:true})).items,[archived])
 assert.equal((await f.records.get(f.actor,{scope:f.scope,type:'ticket',id:local.id,version:1})).deletedAt,undefined)
 const before=await rows(f.owner,[...configurationTables,...preservedTables]),calls=f.calls.length
 for(const collection of ['all','current','previous','unclassified','local'])await f.records.list(f.actor,{...query,collection})
 assert.deepEqual(await rows(f.owner,[...configurationTables,...preservedTables]),before);assert.equal(f.calls.length,calls,'列表不联网、不同步、不补写归属')
})


test('分页绑定来源基线及筛选，普通同步不废弃游标，A→B→A 与撤下映射拒绝拼接旧列表',async()=>{
 const f=await sourceFixture();f.setItems([{state:'新建'},{state:'完成'}]);await f.run()
 const query={scope:f.scope,type:'ticket',limit:1,collection:'current' as const},first=await f.records.list(f.actor,query);assert.ok(first.nextCursor)
 await f.run()
 const next=await f.records.list(f.actor,{...query,cursor:first.nextCursor});assert.equal(next.items.length,1);assert.notEqual(next.items[0]!.id,first.items[0]!.id);assert.equal(next.nextCursor,undefined);assert.equal(next.collection!.basis,first.collection!.basis)
 for(const patch of [{collection:'all'},{collection:'previous'},{archived:true},{type:'other'}])await assert.rejects(f.records.list(f.actor,{...query,cursor:first.nextCursor,...patch}),{code:'teloa/invalid-input'})
 await assert.rejects(f.records.list({...f.actor,ownerId:randomUUID()},{...query,cursor:first.nextCursor}),{code:'teloa/invalid-input'})
 await assert.rejects(f.records.list({...f.actor,scopeIds:[]},query),{code:'teloa/forbidden'})
 await f.changeSource('index=B');await f.restore.confirm(f.actor,await f.command(f.a))
 await assert.rejects(f.records.list(f.actor,{...query,cursor:first.nextCursor}),{code:'teloa/conflict',details:{reason:'record-collection-changed'}})
 await f.run();const fresh=await f.records.list(f.actor,query)
 await f.change({removeDefinitions:[{kind:'source-mapping',localId:'sync'}]})
 await assert.rejects(f.records.list(f.actor,{...query,cursor:fresh.nextCursor}),{code:'teloa/conflict'})
 assert.equal((await f.records.list(f.actor,{...query,limit:20,collection:'previous'})).items.length,2)
})

test('历史无归属对象不会猜成当前采集，基线损坏不伪装成空筛选',async()=>{
 const f=await sourceFixture();await f.run()
 // 模拟升级前已有固定来源对象，但没有采集基线登记。
 await pool.query('delete from teloa_business_sync_baseline_objects where owner_id=$1',[f.owner])
 const query={scope:f.scope,type:'ticket',limit:20,collection:'unclassified' as const},old=await f.records.list(f.actor,query);assert.equal(old.items.length,1)
 assert.equal((await f.records.list(f.actor,{...query,collection:'current'})).items.length,0)
 assert.equal((await f.records.list(f.actor,{...query,collection:'previous'})).items.length,0)
 await f.run();assert.equal((await f.records.list(f.actor,query)).items.length,0)
 assert.equal((await f.records.list(f.actor,{...query,collection:'current'})).items[0]!.id,old.items[0]!.id)
 await pool.query("update teloa_business_sync_baselines set state_hash=repeat('0',64) where owner_id=$1 and generation=(select max(generation) from teloa_business_sync_baselines where owner_id=$1)",[f.owner])
 await assert.rejects(f.records.list(f.actor,{...query,collection:'all'}),{code:'teloa/storage-corrupt'})
})

test('来源 A→B→A 恢复建立新基线，旧记录未出现不归档，相同对象去重且只比较本轮已收集记录',async()=>{
 const f=await sourceFixture();f.setItems([{state:'新建'},{state:'完成'}]);assert.equal((await f.run()).upserted,2)
 const initial=await f.snapshots();await f.changeSource('index=B');f.setItems([{state:'新建'}]);assert.equal((await f.run()).upserted,1)
 const preview=await f.restorePreview(f.a),change=preview.businessConfiguration!.synchronization!.changes[0]!
 assert.deepEqual(preview.blockers,[]);assert.equal(change.action,'restart');assert.equal(change.observedRecords,3)
 const input=await f.command(f.a);await f.restore.confirm(f.actor,input);assert.equal(await f.cursor(),undefined);assert.equal((await f.sync.status(f.actor,f.scope))[0]!.lastRun,undefined,'旧来源的成功不能冒充新基线已采集');assert.ok((await f.sync.runs(f.actor,{scope:f.scope,mappingId:'sync',limit:20})).length>=2,'历史运行仍保留')
 const restored=await f.run();assert.deepEqual([restored.upserted,restored.tombstoned],[0,0]);assert.equal((await f.snapshots()).filter(s=>!s.snapshot.deletedAt).length,3)
 for(const old of initial)assert.deepEqual((await f.snapshots()).find(s=>s.object_id===old.object_id),old)
 f.setItems([{state:'完成'}]);const later=await f.run();assert.equal(later.tombstoned,1);assert.equal((await f.snapshots()).filter(s=>!s.snapshot.deletedAt).length,2)
 const progress=await f.baseline();assert.equal(progress.at(-1).generation, String(change.nextGeneration));assert.ok(progress.at(-1).previous_state.progress.lastOkAt)
 const before=await rows(f.owner,[...configurationTables,...preservedTables]);await services().restore.confirm(f.actor,input);assert.deepEqual(await rows(f.owner,[...configurationTables,...preservedTables]),before,'丢回包重试不再次创建基线或清空游标')
})

test('增量来源回滚留存两边游标，从新基线拉取但不重复生成固定快照和工作事件',async()=>{
 const f=await sourceFixture(true);assert.equal((await f.run()).upserted,1);assert.equal((await f.cursor()).cursor,'2026-11-01T00:00:00.000Z')
 await f.changeSource('index=B');f.setItems([{state:'新建',updated:'2026-11-02T00:00:00.000Z'}]);await f.run()
 await f.restore.confirm(f.actor,await f.command(f.a));const saved=await f.baseline()
 assert.ok(saved.some(row=>row.previous_state.progress?.cursor==='2026-11-01T00:00:00.000Z'));assert.ok(saved.some(row=>row.previous_state.progress?.cursor==='2026-11-02T00:00:00.000Z'))
 const before=await rows(f.owner,['teloa_business_object_snapshots','teloa_work_events','teloa_business_data_changes']);f.setItems([{state:'新建',updated:'2026-11-01T00:00:00.000Z'}]);assert.equal((await f.run()).upserted,0);assert.equal(f.calls.at(-1)!.cursor,undefined);assert.deepEqual(await rows(f.owner,['teloa_business_object_snapshots','teloa_work_events','teloa_business_data_changes']),before)
 assert.equal((await f.sync.rules.get(f.actor,{scope:f.scope,mappingId:'sync'})).enabled,false)
})

test('A→B→A 期间旧拉取成功或失败均不能提交，不污染新基线、游标和退避',async()=>{
 for(const failure of [false,true]){
  const f=await sourceFixture(),entered=deferred(),resume=deferred();f.setFetch(async()=>{entered.resolve();await resume.promise;if(failure)throw new WorkError('teloa/source-unavailable','旧请求失败');return {items:[{state:'新建'}],capturedAt:identity.now()}})
  const pending=assert.rejects(f.run(),{code:'teloa/conflict'});await entered.promise
  await f.changeSource('index=B');await f.restore.confirm(f.actor,await f.command(f.a));const before=await rows(f.owner,[...configurationTables,...preservedTables]);resume.resolve();await pending;assert.deepEqual(await rows(f.owner,[...configurationTables,...preservedTables]),before)
 }
})

test('没有新增快照的游标推进也使旧采用和恢复预览失效，重新预览后可原子恢复',async()=>{
 const f=await sourceFixture(true);await f.run();await f.changeSource('index=B');await f.run();const input=await f.command(f.a)
 let draft=await f.drafts.begin(f.actor,{requestId:randomUUID(),scope:f.scope,title:'调整来源'});draft=await f.drafts.revise(f.actor,{requestId:randomUUID(),draftId:draft.id,expectedRevision:draft.revision,patch:{upsertDefinitions:[{kind:'source-mapping',definition:{...f.mapping,title:'改标题'}}]}})
 const p=await f.preview.preview(f.actor,{draftId:draft.id,expectedRevision:draft.revision}),before=await rows(f.owner,['teloa_business_object_snapshots','teloa_business_data_changes'])
 f.setItems([{state:'新建',updated:'2026-11-03T00:00:00.000Z'}]);assert.equal((await f.run()).upserted,0);assert.deepEqual(await rows(f.owner,['teloa_business_object_snapshots','teloa_business_data_changes']),before)
 await assert.rejects(f.restore.confirm(f.actor,input),{code:'teloa/version-conflict'});await assert.rejects(f.apply.apply(f.actor,{requestId:randomUUID(),draftId:draft.id,expectedRevision:draft.revision,expectedBaseVersion:draft.baseVersion,previewReceipt:p.receipt}),{code:'teloa/conflict'})
 await f.restore.confirm(f.actor,await f.command(f.a));assert.equal((await f.sync.rules.get(f.actor,{scope:f.scope,mappingId:'sync'})).enabled,false)
})

test('新同步基线仍核对同一连接的历史账号证据，换账号不能靠恢复配置或清游标继续',async()=>{
 const f=await sourceFixture();await f.run();await f.changeSource('index=B');f.setBinding('b'.repeat(64));const calls=f.calls.length,denied=await f.run();assert.equal(denied.error?.code,'teloa/source-conflict');assert.equal(f.calls.length,calls)
 await f.restore.confirm(f.actor,await f.command(f.a));assert.equal((await f.run()).error?.code,'teloa/source-conflict');assert.equal(f.calls.length,calls)
 await pool.query('update teloa_business_sync_cursors set backoff_until=null where owner_id=$1',[f.owner]);f.setBinding('a'.repeat(64));assert.equal((await f.run()).status,'ok');assert.equal(f.calls.length,calls+1)
})

test('本人采用新规则后可切换同名连接的上游账号，外部编号相同也分别保存，回退不重复采集',async()=>{
 const f=await sourceFixture(true)
 assert.equal((await f.run()).upserted,1)
 const [original]=await f.snapshots(),calls=f.calls.length
 f.setBinding('b'.repeat(64))
 assert.equal((await f.run()).error?.code,'teloa/source-conflict')
 assert.equal(f.calls.length,calls)
 const replacement={...f.mapping,id:'sync-other-account',title:'新账号采集'}
 await f.change({removeDefinitions:[{kind:'source-mapping',localId:f.mapping.id}],upsertDefinitions:[{kind:'source-mapping',definition:replacement}]})
 const target={scope:f.scope,mappingId:replacement.id}
 const rule=await f.sync.rules.get(f.actor,target)
 assert.equal(rule.enabled,false)
 await f.runtime.setSync(f.actor,{scope:f.scope,enabled:true,expectedRevision:1,requestId:randomUUID()})
 await f.sync.rules.set(f.actor,{...target,expectedRevision:rule.revision,enabled:true,requestId:randomUUID()})
 assert.equal((await f.sync.run(f.actor,{...target,trigger:'schedule'})).upserted,1)
 assert.equal(f.calls.at(-1)?.cursor,undefined)
 const combined=await f.snapshots()
 assert.equal(combined.length,2)
 assert.deepEqual(combined.find(row=>row.object_id===original.object_id),original)
 assert.deepEqual((await f.baseline()).at(-1)?.previous_state.progress?.cursor,'2026-11-01T00:00:00.000Z')
 assert.equal((await pool.query('select count(*)::int n from teloa_business_sync_mapping_migrations where owner_id=$1',[f.owner])).rows[0].n,0)

 await f.restore.confirm(f.actor,await f.command(f.a))
 f.setBinding('a'.repeat(64))
 assert.equal((await f.run()).upserted,0)
 assert.equal(f.calls.at(-1)?.cursor,undefined)
 assert.deepEqual(await f.snapshots(),combined)
})

test('基线、游标和启停切换任一步失败，整份业务恢复回滚；新基线历史损坏时拒绝猜测',async()=>{
 for(const stage of ['insert into teloa_business_sync_baselines','delete from teloa_business_sync_cursors','insert into teloa_business_sync_rules']){
  const f=await sourceFixture(true);await f.run();await f.changeSource('index=B');await f.run();const input=await f.command(f.a),before=await rows(f.owner,[...configurationTables,...preservedTables])
  const database=intercept(pool,sql=>{if(sql.includes(stage))throw Error('baseline failure')});await assert.rejects(services(database).restore.confirm(f.actor,input),/baseline failure/);assert.deepEqual(await rows(f.owner,[...configurationTables,...preservedTables]),before)
 }
 const f=await sourceFixture();await f.run();await f.changeSource('index=B');await pool.query("update teloa_business_sync_baselines set previous_state=jsonb_set(previous_state,'{progress,cursorBasis}',to_jsonb('binding/forged/full'::text)) where owner_id=$1 and previous_state->'progress'->>'lastOkAt' is not null",[f.owner]);await assert.rejects(f.run(),{code:'teloa/storage-corrupt'})
})

test('v1/v2 对象、视图、组件、页面与员工完整恢复，沿用固定叶子并追加一次团队修订，保留记录和运行状态',async()=>{
 for(const v2 of [false,true]){
  const f=await fixture({v2}),record=await f.records.create(f.actor,f.create()),before=(await f.current()).revision!,fixed=await rows(f.owner,preservedTables),leafCount=(await pool.query('select count(*)::int n from teloa_business_local_definitions where owner_id=$1',[f.owner])).rows[0].n
  const preview=await f.restorePreview();assert.deepEqual(preview.blockers,[]);assert.ok(preview.businessConfiguration!.changes.rows.some(r=>r.path.includes('pages')));assert.equal(preview.businessConfiguration!.impact.blocked,false);assert.equal(preview.employees.length,1)
  const input=await f.command(),receipt=await f.restore.confirm(f.actor,input),configuration=(await f.apply.current(f.actor,{scope:f.scope}))!
  assert.equal(receipt.result.version,before.version+1);assert.equal(configuration.version,3);assert.deepEqual(configuration.manifest,f.original.manifest);assert.equal(configuration.hash,f.original.hash);assert.deepEqual(configuration.leaves,f.original.leaves)
  assert.deepEqual(compareTeamConfiguration(receipt.result.snapshot,f.target.snapshot),{differences:[],unrecordedLayers:[]});assert.deepEqual(await f.history.get(f.actor,{scope:f.scope,version:f.target.version}),f.target)
  assert.deepEqual(await rows(f.owner,preservedTables),fixed);assert.deepEqual(await f.records.get(f.actor,{scope:f.scope,type:record.type,id:record.id}),record);assert.equal((await f.roles.get(f.owner,f.role!.id))!.duty,'原职责')
  assert.equal((await pool.query('select count(*)::int n from teloa_business_local_definitions where owner_id=$1',[f.owner])).rows[0].n,leafCount)
  const page=await f.pages.read(f.actor,{scope:f.scope,pageId:'records'});assert.equal(page.page.definition.title,'原记录页');assert.ok(page.mode==='saved');assert.equal(page.configurationVersion,3)
  await f.change({upsertDefinitions:[{kind:'object-type',definition:{...f.object,title:'恢复后继续修改'}}]});const next=(await f.apply.current(f.actor,{scope:f.scope}))!;assert.equal(next.version,4);assert.equal(next.leaves.find(l=>l.kind==='object-type')!.version,3,'后续写入从完整版本链递增')
  const later=await f.current();assert.deepEqual(await services().restore.confirm(f.actor,input),receipt);assert.deepEqual(await f.current(),later,'核对旧回执不再恢复一遍')
  const forward=await f.restore.confirm(f.actor,await f.command(before));assert.deepEqual(compareTeamConfiguration(forward.result.snapshot,before.snapshot),{differences:[],unrecordedLayers:[]});assert.equal((await f.apply.current(f.actor,{scope:f.scope}))!.version,5)
 }
})
test('纯业务配置恢复不依赖员工；未使用对象可移除并重新恢复，历史正文和 head 修订连续',async()=>{
 const f=await fixture({employee:false}),extra={...f.object,id:'extra',title:'临时对象'};await f.change({upsertDefinitions:[{kind:'object-type',definition:extra}],upsertPages:[{...f.pagesDefinition[0],id:'extra',objectType:'extra'}]})
 const before=(await f.current()).revision!;assert.deepEqual((await f.restorePreview()).employees,[])
 await f.restore.confirm(f.actor,await f.command());const removed=(await pool.query("select version,revision from teloa_business_local_definition_heads where owner_id=$1 and local_id='extra'",[f.owner])).rows[0];assert.equal(removed.version,null);assert.equal(removed.revision,2)
 await f.restore.confirm(f.actor,await f.command(before));const restored=(await pool.query("select version,revision from teloa_business_local_definition_heads where owner_id=$1 and local_id='extra'",[f.owner])).rows[0];assert.deepEqual(restored,{version:1,revision:3})
 const page=(await f.pages.read(f.actor,{scope:f.scope,pageId:'extra'})).page.definition;assert.ok(page.kind==='records');assert.equal(page.objectType,'extra')
})
test('历史记录包括已归档版本不兼容时阻止整次恢复，不修改员工或数据；唯一约束恢复同样检查现状',async()=>{
 const f=await fixture();await f.change({upsertDefinitions:[{kind:'object-type',definition:{...f.object,fields:[{...f.object.fields[0],values:['新建','完成','挂起']}]}}]})
 const record=await f.records.create(f.actor,f.create('挂起'));await f.records.archive(f.actor,{requestId:randomUUID(),scope:f.scope,type:record.type,id:record.id,expectedVersion:record.version})
 const before=await rows(f.owner,[...configurationTables,...preservedTables]),preview=await f.restorePreview();assert.equal(preview.businessConfiguration!.impact.affectedRecords,1);assert.ok(preview.blockers.some(b=>b.code==='business-data-incompatible'));assert.ok(preview.businessConfiguration!.impact.fields.some(field=>field.reason==='changed-rule'&&field.affectedRecords===1))
 await assert.rejects(f.restore.confirm(f.actor,await f.command()),{code:'teloa/conflict'});assert.deepEqual(await rows(f.owner,[...configurationTables,...preservedTables]),before)
 const g=await fixture({v2:true,unique:true}),{constraints,...object}=g.object;await g.change({upsertDefinitions:[{kind:'object-type',definition:object}]});await g.records.create(g.actor,g.create());await g.records.create(g.actor,g.create())
 assert.ok((await g.restorePreview()).blockers.some(b=>b.code==='business-data-incompatible'));const unchanged=await g.current();await assert.rejects(g.restore.confirm(g.actor,await g.command()),{code:'teloa/conflict'});assert.deepEqual(await g.current(),unchanged)
})
test('预览后新增兼容记录也使确认失效，重新预览才能恢复；不同请求并发只提交一份',async()=>{
 const f=await fixture(),input=await f.command(),before=await f.current();await f.records.create(f.actor,f.create());await assert.rejects(f.restore.confirm(f.actor,input),{code:'teloa/version-conflict'});assert.deepEqual(await f.current(),before)
 const next=await f.command(),results=await Promise.allSettled([f.restore.confirm(f.actor,next),f.restore.confirm(f.actor,{...next,requestId:randomUUID()})]);assert.equal(results.filter(result=>result.status==='fulfilled').length,1);assert.equal((await f.current()).revision!.version,before.revision!.version+1)
})
function intercept(database:Pool,hook:(sql:string,values:unknown,result:any)=>Promise<void>|void):Pool{
 return new Proxy(database,{get(target,key){if(key==='connect')return async()=>{const db=await target.connect();return new Proxy(db,{get(db,key){if(key==='query')return async(...args:unknown[])=>{const result=await Reflect.apply(db.query,db,args);await hook(String(args[0]),args[1],result);return result};const value=Reflect.get(db,key);return typeof value==='function'?value.bind(db):value}})};const value=Reflect.get(target,key);return typeof value==='function'?value.bind(target):value}})
}
async function waitForLock(){for(let i=0;i<100;i++){if((await pool.query("select 1 from pg_locks where locktype='advisory' and not granted")).rowCount)return;await new Promise(resolve=>setTimeout(resolve,10))}throw Error('恢复没有等待配置或快照写锁')}
function deferred(){let resolve!:()=>void;const promise=new Promise<void>(done=>{resolve=done});return {promise,resolve}}
test('恢复等待实际本地记录与旧数据端口完成写入，重新检查数据修订，不能跨过未提交的数据',async()=>{
 for(const legacy of [false,true]){
  const f=await fixture(),input=await f.command(),entered=deferred(),release=deferred(),database=intercept(pool,async sql=>{if(sql.startsWith('insert into teloa_business_object_snapshots')){entered.resolve();await release.promise}})
  const writer=legacy?new BusinessDataService(database,{id:'security-alert-http',scopes:[f.scope],query:async()=>({schema:'teloa.data-source-page/v1',sourceId:'security-alert-http',scope:f.scope,capturedAt:identity.now(),items:[{scope:f.scope,type:'ticket',id:'external-1',version:1,title:'来源记录',source:'来源',observedAt:identity.now(),receivedAt:identity.now(),quality:'complete',summary:'保留来源记录',fields:[{label:'原阶段',value:'新建'}]}]})}).query(f.actor,{scope:f.scope,limit:10}):services(database).records.create(f.actor,f.create())
  await entered.promise;const restore=f.restore.confirm(f.actor,input),outcome=assert.rejects(restore,{code:'teloa/version-conflict'})
  try{await waitForLock()}finally{release.resolve()}
  await writer;await outcome;assert.equal((await f.apply.current(f.actor,{scope:f.scope}))!.version,2);assert.equal((await f.roles.get(f.owner,f.role!.id))!.duty,'新版职责')
 }
})
test('配置、员工、团队修订或回执写入后失败，以及提交前撤销本人确认，都原子回滚整个恢复',async()=>{
 for(const failAt of ['business','employee','team','receipt','authorization']){
  const f=await fixture(),input=await f.command(),before=await rows(f.owner,[...configurationTables,...preservedTables]);let reached=false,valid=true
  const sqlPrefix={business:'insert into teloa_business_configuration_versions',employee:'insert into teloa_role_edits',team:'insert into teloa_team_configuration_revisions',receipt:'insert into teloa_team_configuration_restores',authorization:'insert into teloa_team_configuration_restores'}[failAt]!
  const database=intercept(pool,sql=>{if(sql.startsWith(sqlPrefix)){reached=true;if(failAt==='authorization')valid=false;else throw Error('injected restore failure')}}),s=services(database)
  s.seal.assertCurrent=()=>{if(!valid)throw new WorkError('teloa/forbidden','确认已撤销')}
  await assert.rejects(s.restore.confirm(f.actor,input),error=>error instanceof Error&&(/injected restore failure|确认已撤销/.test(error.message)));assert.equal(reached,true,failAt);assert.deepEqual(await rows(f.owner,[...configurationTables,...preservedTables]),before,failAt)
  await f.restore.confirm(f.actor,input)
 }
})
test('同步映射未变化时保留现有停用、同步进度和成果；旧映射变化不会重新激活旧许可',async()=>{
 const f=await fixture({mapping:true}),sync=new BusinessSyncService(pool,identity,f.definitions,f.warehouse,async()=>({key:'security-alert-http',fetch:async()=>({items:[{state:'新建'}],capturedAt:identity.now()})}))
 await f.runtime.setSync(f.actor,{scope:f.scope,enabled:true,expectedRevision:1,requestId:randomUUID()});await sync.rules.set(f.actor,{scope:f.scope,mappingId:'sync',enabled:true,expectedRevision:(await sync.rules.get(f.actor,{scope:f.scope,mappingId:'sync'})).revision,requestId:randomUUID()});assert.equal((await sync.run(f.actor,{scope:f.scope,mappingId:'sync',trigger:'schedule'})).status,'ok')
 const state=await sync.rules.get(f.actor,{scope:f.scope,mappingId:'sync'});await sync.rules.set(f.actor,{scope:f.scope,mappingId:'sync',enabled:false,expectedRevision:state.revision,requestId:randomUUID()})
 const before=await rows(f.owner,preservedTables);assert.deepEqual((await f.restorePreview()).blockers,[]);await f.restore.confirm(f.actor,await f.command());assert.deepEqual(await rows(f.owner,preservedTables),before);assert.equal((await sync.rules.get(f.actor,{scope:f.scope,mappingId:'sync'})).enabled,false)
 const g=await fixture({mapping:true}),rules=new BusinessSyncService(pool,identity,g.definitions,g.warehouse,unavailable).rules
 await rules.set(g.actor,{scope:g.scope,mappingId:'sync',enabled:true,expectedRevision:(await rules.get(g.actor,{scope:g.scope,mappingId:'sync'})).revision,requestId:randomUUID()});await g.change({upsertDefinitions:[{kind:'source-mapping',definition:{...g.mapping,title:'新版同步'}}]});assert.equal((await rules.get(g.actor,{scope:g.scope,mappingId:'sync'})).enabled,false)
 assert.deepEqual((await g.restorePreview()).blockers,[]);assert.equal((await g.restorePreview()).businessConfiguration!.synchronization!.changes[0]!.action,'retain');const revision=(await rules.get(g.actor,{scope:g.scope,mappingId:'sync'})).revision;await g.restore.confirm(g.actor,await g.command());const restored=await rules.get(g.actor,{scope:g.scope,mappingId:'sync'});assert.equal(restored.enabled,false);assert.equal(restored.revision,revision+1)
})
test('真实宿主和客户端丢回包后以原请求恢复，重建读取原回执，不覆盖之后的业务修改',async()=>{
 const f=await fixture(),handler=createTeamConfigurationRestoreHandler(f.owner,async()=>f.actor.scopeIds,async()=>services().restore);let raw:string|null=null,lost=true
 const journal={read:()=>raw,write:(value:string)=>{raw=value},clear:()=>{raw=null}},call=async(endpoint:string,input:unknown)=>{const result=await handler(endpoint,input,f.seal);if(endpoint.endsWith('/confirm')&&lost){lost=false;throw Error('lost response')}return result}
 const api=createTeamConfigurationRestoreApi(call,f.owner,journal),preview=await api.preview(f.scope,f.target.version);assert.ok(preview.businessConfiguration)
 await assert.rejects(api.confirm(preview),/lost response/);assert.ok(raw);await f.change({title:'恢复后的业务标题'});const before=await f.current(),rebuilt=createTeamConfigurationRestoreApi(call,f.owner,journal),receipt=await rebuilt.recover(f.scope,f.target.version)
 assert.equal(receipt.result.snapshot.businessConfiguration!.version,3);assert.deepEqual(await f.current(),before);assert.equal((await f.apply.current(f.actor,{scope:f.scope}))!.manifest.title,'恢复后的业务标题');assert.equal(raw,null)
})
test('历史叶子损坏和采用后真实 Reader 校验失败均停止恢复，不以当前正文替代历史或留下半套配置',async()=>{
 const f=await fixture();await pool.query("update teloa_business_local_definitions set body=body||' ' where owner_id=$1 and version=1 and kind='view'",[f.owner]);await assert.rejects(f.restorePreview(),{code:'teloa/storage-corrupt'});assert.equal((await f.apply.current(f.actor,{scope:f.scope}))!.version,2)
 const g=await fixture(),input=await g.command(),before=await rows(g.owner,[...configurationTables,...preservedTables]);g.definitions.forScope=async()=>{throw Error('adopted definitions unreadable')};await assert.rejects(g.restore.confirm(g.actor,input),/adopted definitions unreadable/);assert.deepEqual(await rows(g.owner,[...configurationTables,...preservedTables]),before)
})
test('历史配置缺失仍阻止整个恢复，增减同步映射创建新基线并保留暂停',async()=>{
 const missing=await fixture();await pool.query('delete from teloa_business_configuration_versions where owner_id=$1 and version=1',[missing.owner]);const preview=await missing.restorePreview();assert.ok(preview.blockers.some(b=>b.code==='business-unavailable'));const before=await rows(missing.owner,configurationTables)
 await assert.rejects(missing.restore.confirm(missing.actor,await missing.command()),{code:'teloa/conflict'});assert.deepEqual(await rows(missing.owner,configurationTables),before)
 const f=await fixture({employee:false});await f.change({upsertDefinitions:[{kind:'source-mapping',definition:f.mapping}]});assert.equal((await f.restorePreview()).businessConfiguration!.synchronization!.changes[0]!.action,'retire');await f.restore.confirm(f.actor,await f.command());assert.equal((await f.apply.current(f.actor,{scope:f.scope}))!.leaves.some(l=>l.kind==='source-mapping'),false)
 const g=await fixture({mapping:true});await g.change({removeDefinitions:[{kind:'source-mapping',localId:'sync'}]});assert.equal((await g.restorePreview()).businessConfiguration!.synchronization!.changes[0]!.action,'restart');await g.restore.confirm(g.actor,await g.command());assert.equal((await new BusinessSyncService(pool,identity,g.definitions,g.warehouse,unavailable).rules.get(g.actor,{scope:g.scope,mappingId:'sync'})).enabled,false)
})
test('依赖未就绪在预览中明确阻止；只读准备不能直接调用写口；批量历史读取固定版本而非当前 head',async()=>{
 const f=await fixture();f.definitions.forConfigurationCandidate=async()=>{throw new WorkError('teloa/source-unavailable','旧依赖不可用')};const preview=await f.restorePreview();assert.ok(preview.blockers.some(b=>b.code==='business-dependency-unavailable'));await assert.rejects(f.restore.confirm(f.actor,await f.command()),{code:'teloa/conflict'})
 const g=await fixture(),db=await pool.connect()
 try{await db.query('begin isolation level repeatable read');const prepared=await g.business.prepareInTransaction(db,g.actor,await g.history.compareInTransaction(db,g.actor,{scope:g.scope,version:g.target.version}),false);await assert.rejects(g.business.applyInTransaction(db,g.actor,prepared,[]),{code:'teloa/forbidden'});await db.query('rollback')}finally{db.release()}
 let reads=0;const database=intercept(pool,sql=>{if(sql.includes('teloa_business_local_definitions'))reads++}),reader=await database.connect()
 try{const fixed=await new BusinessConfigurationStore(database).versionInTransaction(reader,g.owner,g.scope,1);assert.deepEqual(fixed,g.original);assert.ok(reads<=2,'读取多个历史资源不随资源数量增加数据库往返')}finally{reader.release()}
})
