import test,{before,after} from 'node:test'
import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {join} from 'node:path'
import {useLocalContainerRuntime} from './testcontainers-env.ts'
import {BusinessRecordService} from '../src/work/business-records.ts'
import {BusinessWarehouseService} from '../src/work/business-warehouse.ts'
import {BusinessSnapshotReferenceService} from '../src/work/business-snapshot-references.ts'
import {BusinessSyncService} from '../src/work/business-sync.ts'
import {PostgreSqlContainer,type StartedPostgreSqlContainer} from '@testcontainers/postgresql'
import {Pool,stopTestContainer} from './postgres-test-lifecycle.ts'
import {initializeTeloaDatabase} from '../src/work/initialize-database.ts'
import {WorkError,industryConfigurationUpgradeCanApply,industryConfigurationUpgradeFromError,readBusinessSetupHistoryVersion,type BusinessConfigurationCandidateV2} from '@teloa/contract'
import {BusinessSetupPlanService,businessSetupRequestId} from '../src/work/business-setup-plans.ts'
import {BusinessConfigurationDraftService} from '../src/work/business-configuration-drafts.ts'
import {BusinessConfigurationStore} from '../src/work/business-configuration-store.ts'
import {BusinessConfigurationService} from '../src/work/business-configuration.ts'
import {BusinessConfigurationPreviewService} from '../src/work/business-configuration-preview.ts'
import {BusinessDefinitionSourceReader} from '../src/work/business-definition-source.ts'
import {BusinessRuntimeService} from '../src/work/business-runtime.ts'
import {BusinessSpaceService} from '../src/work/business-spaces.ts'
import {MarketContentStore,readMarketBusinessConfigurationResource} from '../src/market/content-store.ts'
import {IndustryLoadService} from '../src/work/industry-loads.ts'
import {createIndustryLoadSource} from '../src/work/industry-load-source.ts'
import {IndustryConfigurationUpgradeService} from '../src/work/industry-configuration-upgrade.ts'
import {PendingRequestService} from '../src/work/pending-requests.ts'
import {IndustryRoleService} from '../src/work/industry-roles.ts'
import {IndustryRoleSource} from '../src/work/industry-role-source.ts'
import {RoleService} from '../src/work/roles.ts'
import {TeamConfigurationRevisionService} from '../src/work/team-configuration-revisions.ts'
import {TeamConfigurationRestoreService} from '../src/work/team-configuration-restore.ts'
import {TeamPackageRestorationPlanner} from '../src/work/team-configuration-package-restore.ts'
import {TeamBusinessConfigurationRestore} from '../src/work/team-configuration-business.ts'
import {RoleLifecycleService} from '../src/work/role-lifecycle.ts'
import {IndustryPlanService} from '../src/work/industry-plans.ts'
import {IndustryPlanSource} from '../src/work/industry-plan-source.ts'
import {IndustryWorkSource} from '../src/work/industry-work-source.ts'
import {PlanService} from '../src/work/plans.ts'
import {PlanOccurrenceService} from '../src/work/plan-occurrences.ts'
import {mkdtemp,rm} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {BusinessConversationBindingService} from '../src/work/business-conversation-bindings.ts'
import {ConversationService,FileConversationRepository} from '../src/work/conversations.ts'
import {createBusinessSetupPlanHandler} from '../../harness-dsh/src/business-setup-plan.ts'
import {createIndustryLoadsHandler} from '../../harness-dsh/src/industry-loads.ts'
import {createTeamConfigurationRestoreHandler} from '../../harness-dsh/src/team-configuration-restore.ts'
import {createIndustryLoadApi,type IndustryLoadUpgradeInput} from '../../client/ui-workbench/src/client/industry-load-api.ts'
import {createTeamConfigurationRestoreApi} from '../../client/ui-workbench/src/client/team-configuration-restore-api.ts'

let pool:Pool,container:StartedPostgreSqlContainer
const identity={id:randomUUID,now:()=>new Date().toISOString()},unavailable=async():Promise<never>=>{throw Error('禁止真实模型或外部请求')}
before(async()=>{useLocalContainerRuntime();container=await new PostgreSqlContainer('postgres:17-alpine').start();pool=new Pool({connectionString:container.getConnectionUri()});await initializeTeloaDatabase(pool)},{timeout:120000})
after(async()=>{await pool?.end();await stopTestContainer(container)})
function services(){
 const drafts=new BusinessConfigurationDraftService(pool,identity),store=new BusinessConfigurationStore(pool),market=new MarketContentStore(pool,identity),loads=new IndustryLoadService(pool,identity,createIndustryLoadSource(market)),roles=new RoleService(pool,identity)
 const definitions=new BusinessDefinitionSourceReader({get:unavailable,getInTransaction:unavailable},{get:unavailable,getInTransaction:unavailable,listInTransaction:async()=>({items:[],hasMore:false})},{activeSourceIds:unavailable},undefined,store)
 const configuration=new BusinessConfigurationService(pool,identity,{drafts,store,definitions,runtime:new BusinessRuntimeService(pool,identity),spaces:new BusinessSpaceService(pool,identity)}),preview=new BusinessConfigurationPreviewService(pool,drafts,definitions,identity)
 const industryRoles=new IndustryRoleService(pool,identity,loads,new IndustryRoleSource(market,loads),{get:unavailable},roles),planEngine=new PlanService(pool,identity,market),plans=new IndustryPlanService(pool,identity,new IndustryPlanSource(market,loads,new IndustryWorkSource(market,loads)),planEngine)
 let prepared=0,failRole=false,losePrepare=false
 const readiness=async(loadId:string)=>{const load=await loads.get(actor.ownerId,{loadId});return {loadId,digest:'a'.repeat(64),rows:load.items.filter(i=>i.kind!=='business-configuration').map(item=>({itemInstanceId:item.instanceId,kind:item.kind,title:item.title,state:item.kind==='plan'?'optional':'auto'}))}}
 const actor={ownerId:'setup:'+randomUUID(),scopeIds:[] as string[]}
 const setup=new BusinessSetupPlanService(pool,{drafts,configuration,preview,market,roles:{get:roles.get.bind(roles),editInTransaction:async(...args)=>{if(failRole)throw Error('模拟员工写入失败');return roles.editInTransaction(...args)}},loads,industryRoles,plans,readiness,prepare:async(loadId,_digest,options)=>{assert.equal(options.activate,false);prepared++;const load=await loads.get(actor.ownerId,{loadId});for(const item of load.items.filter(i=>i.kind==='role'))await industryRoles.instantiate(actor.ownerId,{requestId:businessSetupRequestId(loadId,item.instanceId),loadId,itemInstanceId:item.instanceId});if(losePrepare){losePrepare=false;throw Error('准备成功后模拟丢回包')}return {results:[],readiness:await readiness(loadId)}}},identity)
 const records=new BusinessRecordService(pool,identity,{definitions,warehouse:new BusinessWarehouseService(pool,identity),references:new BusinessSnapshotReferenceService(pool,identity)})
 return {actor,drafts,store,definitions,configuration,preview,setup,roles,loads,market,plans,planEngine,records,prepared:()=>prepared,losePrepare:()=>{losePrepare=true},failRole:(value=true)=>{failRole=value}}
}
const field={name:'name',label:'名称',from:'名称',type:'text',required:true},extra={name:'date',label:'上线日期',from:'上线日期',type:'datetime',required:false}
const responsibility={triggers:[],autonomousActions:[],confirmationPoints:[],escalationRules:[],deliveryChecks:[]}
async function fixture(withResources=true,v5=false){
 const s=services(),draft=await s.drafts.begin(s.actor,{requestId:randomUUID(),title:'客户支持',format:'teloa.business-configuration/v2'})
 const definition={format:'teloa.business-object-type/v2',id:'ticket',version:'1.0.0',domain:draft.scope,title:'工单',unit:'条',lead:'跟进',sourceId:draft.candidate.sources[0]!.sourceId,fields:[field,extra]}
 const saved=await s.drafts.revise(s.actor,{requestId:randomUUID(),draftId:draft.id,expectedRevision:1,patch:{upsertDefinitions:[{kind:'object-type',definition}],upsertPages:[{id:'tickets',title:'工单',kind:'records',objectType:'ticket',fields:['name'],allowCreate:true,allowEdit:true,allowArchive:true}],homePageId:'tickets'}})
 const resources=withResources?[{id:'operator',kind:'role',title:'工单员',version:'1.0.0',required:true,source:{kind:'local',path:'role.json'}},{id:'work',kind:'work-template',title:'核对工单',version:'1.0.0',required:true,source:{kind:'local',path:'work.json'}},{id:'daily',kind:'plan',title:'每日汇总',version:'1.0.0',required:true,source:{kind:'local',path:'plan.json'}}]:[]
 const manifest={format:'teloa.business-package/v4',id:'support',title:'客户支持',version:'1.0.0',domain:'support',scope:draft.scope,description:'核对客户工单，待本人授权连接。',resources,relations:withResources?[{kind:'role-work',from:'operator',to:'work'},{kind:'role-work',from:'operator',to:'daily'}]:[],entrypoints:withResources?['work']:[]}
 // 至少一个配置资源会由宿主补入；包校验前可直接提供当前页面。
 const config={format:'teloa.business-dashboard-resource/v1',id:'configuration',version:'1.0.0',configuration:saved.candidate}
 manifest.resources.push({id:'configuration',kind:'business-configuration',title:'工单页面',version:'1.0.0',required:true,source:{kind:'local',path:'configuration.json'}})
 const published=v5?{...manifest,format:'teloa.business-package/v5',purpose:'team',identity:{namespace:'example.support',name:'team'},resources:manifest.resources.map(resource=>({...resource,identity:{namespace:'example.support',name:resource.id}}))}:manifest
 const files=[{path:'teloa.json',text:JSON.stringify(published,null,v5?2:undefined)},{path:'configuration.json',text:JSON.stringify(config)},...(withResources?[
  {path:'role.json',text:JSON.stringify({format:'teloa.role/v1',name:'工单员',kind:'employee',duty:'核对工单',dataScope:'资料',executionScope:'代拟',responsibility})},
  {path:'work.json',text:JSON.stringify({format:'teloa.work-template/v1',id:'work',title:'核对工单',version:'1.0.0',domain:draft.scope,description:'核对未结工单',requirements:['资料'],output:'工单简报',skills:[]})},
  {path:'plan.json',text:JSON.stringify({format:'teloa.plan/v1',version:'1.0.0',title:'每日汇总',workTemplate:'work',dataScope:'资料',trigger:{kind:'schedule',cadence:'daily',weekday:1,time:'09:00',timezone:'Asia/Singapore'}})}]:[])]
 const request={requestId:randomUUID(),draftId:draft.id,expectedRevision:0,package:{manifestPath:'teloa.json',files},roleEdits:[]}
 const plan=await s.setup.revise(s.actor,request)
 return {...s,draft:saved,plan,request}
}
const applyInput=(preview:Awaited<ReturnType<BusinessSetupPlanService['preview']>>)=>({requestId:randomUUID(),draftId:preview.draftId,expectedRevision:preview.revision,expectedDigest:preview.digest,previewReceipt:preview.receipt})
test('v5 业务包与已采用配置一起往返恢复，保留新记录并阻止不兼容历史',async()=>{
 const f=await fixture(false,true),scope=f.draft.scope,owner=f.actor.ownerId
 const marketActor={ownerId:owner,kind:'human'} as const
 const mapping=localSourceMapping(scope)
 const bindLocalSource=async(plan:typeof f.plan)=>{
  const draft=await f.setup.manual(f.actor,{draftId:plan.draftId})
  const edited=await f.setup.edit(f.actor,{requestId:randomUUID(),draftId:plan.draftId,expectedRevision:plan.revision,
   configurationRevision:draft.configurationRevision,configurationHash:draft.configurationHash,description:plan.description,roleEdits:[],
   candidate:{...draft.candidate,definitions:[...draft.candidate.definitions,mapping]},
  })
  assert.equal(edited.contentId,plan.contentId)
  assert.equal(edited.contentHash,plan.contentHash)
  return edited
 }
 const setup=async(plan:typeof f.plan)=>{
  const review=await f.setup.preview(f.actor,{draftId:plan.draftId,expectedRevision:plan.revision,rejected:[]})
  const result=await f.setup.apply(f.actor,applyInput(review))
  assert.equal(result.contentId,plan.contentId)
  assert.equal(result.contentHash,plan.contentHash)
  f.actor.scopeIds=[scope]
  const prepared=await f.setup.prepare(f.actor,{draftId:plan.draftId})
  const load=await f.loads.get(owner,{loadId:prepared.adoption!.loadId})
  assert.equal(load.items.find(item=>item.kind==='business-configuration')?.status,'active')
  return {load,result}
 }
 const original=await f.market.get(marketActor,{contentId:f.plan.contentId})
 assert.deepEqual(original.files.find(file=>file.path==='teloa.json')!.bytes,new TextEncoder().encode(f.request.package.files[0]!.text))
 const a=await setup(await bindLocalSource(f.plan)),history=new TeamConfigurationRevisionService(pool),head=async()=>(await history.current(f.actor,{scope})).revision!
 const before=await head(),ticket=await f.records.create(f.actor,{requestId:randomUUID(),scope,type:'ticket',title:'现有工单',summary:'保留',fields:[{name:'name',value:'现有工单'}]})
 assert.deepEqual(before.snapshot.packages[0]!.configurationAdoption,{resourceId:'configuration',version:a.result.configuration.version,hash:a.result.configuration.configurationHash})
 let fetches=0
 const sync=new BusinessSyncService(pool,identity,f.definitions,new BusinessWarehouseService(pool,identity),async()=>({
  key:'local-owner-only/list_records',bindingKey:'c'.repeat(64),fetch:async()=>{fetches++;const now=identity.now();return {items:[{name:'来源记录',updatedAt:now}],capturedAt:now}},
 }))
 assert.equal((await sync.run(f.actor,{scope,mappingId:mapping.definition.id,trigger:'manual'})).status,'ok')
 const synchronization=async()=>(await pool.query(`select
  (select to_jsonb(b) from teloa_business_sync_baselines b where b.owner_id=$1 and b.scope_id=$2 and b.mapping_id=$3) as baseline,
  (select to_jsonb(c) from teloa_business_sync_cursors c where c.owner_id=$1 and c.scope_id=$2 and c.mapping_id=$3) as cursor,
  (select count(*)::int from teloa_business_sync_runs r where r.owner_id=$1 and r.scope_id=$2 and r.mapping_id=$3) as runs`,[owner,scope,mapping.definition.id])).rows[0]
 const originalSynchronization=await synchronization()
 assert.ok(originalSynchronization.baseline&&originalSynchronization.cursor)
 assert.equal(originalSynchronization.runs,1)

 const draft=await f.drafts.begin(f.actor,{requestId:randomUUID(),scope,title:'客户支持',format:'teloa.business-configuration/v2'})
 const object={...draft.candidate.definitions[0]!.definition,id:'request',title:'新请求'}
 const next=await f.drafts.revise(f.actor,{requestId:randomUUID(),draftId:draft.id,expectedRevision:draft.revision,patch:{
  upsertDefinitions:[{kind:'object-type',definition:object}],removeDefinitions:[{kind:'source-mapping',localId:mapping.definition.id}],
  upsertPages:[{id:'requests',title:'新请求',kind:'records',objectType:'request',fields:['name'],allowCreate:true,allowEdit:true,allowArchive:true}],
 }})
 const version='2.0.0',manifest=JSON.parse(f.request.package.files[0]!.text)
 manifest.version=version;manifest.resources[0].version=version
 const plan=await f.setup.revise(f.actor,{requestId:randomUUID(),draftId:next.id,expectedRevision:0,roleEdits:[],package:{manifestPath:'teloa.json',files:[
  {path:'teloa.json',text:JSON.stringify(manifest)},
  {path:'configuration.json',text:JSON.stringify({format:'teloa.business-dashboard-resource/v1',id:'configuration',version,configuration:next.candidate})},
 ]}})
 const b=await setup(await bindLocalSource(plan)),after=await head()
 assert.equal(after.snapshot.packages.length,2)
 const seal={assertCurrent:()=>{}},service=new TeamConfigurationRestoreService(pool,identity,f.roles,new RoleLifecycleService(pool,identity),
  {authorize:async()=>seal},new TeamBusinessConfigurationRestore(f.store,f.definitions,identity),
  undefined,undefined,undefined,undefined,undefined,new TeamPackageRestorationPlanner(f.loads,f.market))
 const handler=createTeamConfigurationRestoreHandler(owner,async()=>[scope],async()=>service)
 let pending:string|null=null
 const api=createTeamConfigurationRestoreApi((endpoint,body)=>handler(endpoint,body,seal),owner,{read:()=>pending,write:value=>{pending=value},clear:()=>{pending=null}})
 const rollback=await api.preview(scope,before.version)
 assert.deepEqual(rollback.blockers,[])
 assert.deepEqual(rollback.packageLayout!.removedLoadIds,[b.load.id])
 assert.equal(rollback.businessConfiguration!.targetVersion,a.result.configuration.version)
 await pool.query(`create function reject_managed_restore_receipt() returns trigger language plpgsql as $$ begin
  if new.owner_id='${owner}' then raise exception 'managed restore receipt failed';end if;return new;end $$;
  create trigger reject_managed_restore_receipt before insert on teloa_team_configuration_restores for each row execute function reject_managed_restore_receipt()`)
 try{await assert.rejects(service.confirm(f.actor,{scope,version:before.version,requestId:randomUUID(),previewHash:rollback.previewHash}),/managed restore receipt failed/)}
 finally{await pool.query('drop trigger reject_managed_restore_receipt on teloa_team_configuration_restores;drop function reject_managed_restore_receipt()')}
 assert.deepEqual(await head(),after)
 assert.equal((await f.loads.get(owner,{loadId:b.load.id})).status,'active')
 assert.equal((await f.configuration.current(f.actor,{scope}))!.version,b.result.configuration.version)
 assert.equal((await api.confirm(rollback)).result.snapshot.businessConfiguration!.hash,a.result.configuration.configurationHash)
 assert.equal((await f.loads.get(owner,{loadId:b.load.id})).status,'superseded')
 assert.deepEqual((await head()).snapshot.packages.map(item=>item.loadId),[a.load.id])
 assert.deepEqual(await f.records.get(f.actor,{scope,type:'ticket',id:ticket.id}),ticket)

 const redo=await api.preview(scope,after.version)
 assert.deepEqual(redo.blockers,[])
 const prepared=await api.confirm(redo),restoredLoad=prepared.packageLayout!.plan.restored[0]!.loadId
 const restored=await f.loads.get(owner,{loadId:restoredLoad})
 assert.equal(restored.restoration?.loadId,b.load.id)
 assert.equal(restored.items.find(item=>item.kind==='business-configuration')?.status,'active')
 assert.deepEqual(prepared.result.snapshot.packages.find(pack=>pack.loadId===restoredLoad)!.configurationAdoption,
  after.snapshot.packages.find(pack=>pack.loadId===b.load.id)!.configurationAdoption)
 assert.deepEqual(await synchronization(),originalSynchronization)
 assert.equal(fetches,1)
 const stale=await api.preview(scope,before.version)
 assert.deepEqual(stale.blockers,[])
 const record=await f.records.create(f.actor,{requestId:randomUUID(),scope,type:'request',title:'新增请求',summary:'保留',fields:[{name:'name',value:'新增请求'}]})
 await assert.rejects(service.confirm(f.actor,{scope,version:before.version,requestId:randomUUID(),previewHash:stale.previewHash}),{code:'teloa/version-conflict'})
 const incompatible=await api.preview(scope,before.version)
 assert.ok(incompatible.blockers.some(blocker=>blocker.code==='business-data-incompatible'))
 assert.deepEqual(await head(),prepared.result)
 assert.deepEqual(await f.records.get(f.actor,{scope,type:'request',id:record.id}),record)
 assert.deepEqual(await history.get(f.actor,{scope,version:before.version}),before)
})
test('市场整包升级合并受管配置，拒绝过期核对，失败原子回滚，成功可恢复原回执和团队版本',async()=>{
 const f=await fixture(false,true),{ownerId:owner}=f.actor,scope=f.draft.scope
 await f.setup.apply(f.actor,applyInput(await f.setup.preview(f.actor,{draftId:f.plan.draftId,expectedRevision:f.plan.revision,rejected:[]})))
 f.actor.scopeIds=[scope]
 const prepared=await f.setup.prepare(f.actor,{draftId:f.plan.draftId})
 const configurationUpgrade=new IndustryConfigurationUpgradeService(f)
 const loads=new IndustryLoadService(pool,identity,createIndustryLoadSource(f.market),undefined,undefined,undefined,async()=>configurationUpgrade)
 const handler=createIndustryLoadsHandler(owner,async()=>loads,undefined,true),registry=new PendingRequestService(pool)
 let pending:string|null=null,loseResponse=false
 const call=async(endpoint:string,body:unknown)=>{
  if(endpoint!=='industry-loads/upgrade')return handler(endpoint,body)
  const {requestId}=body as IndustryLoadUpgradeInput
  await registry.reserve(owner,endpoint,body,identity.now())
  try{
   const result=await handler(endpoint,body)
   await registry.markResponseReady(owner,requestId,identity.now())
   if(loseResponse){loseResponse=false;throw Error('模拟升级提交后丢回包')}
   await registry.acknowledge(owner,requestId,identity.now())
   return result
  }catch(error){
   if(error instanceof WorkError){
    await registry.reject(owner,requestId,error.code,identity.now())
    Object.assign(error,{rejected:true})
   }
   throw error
  }
 }
 const newApi=()=>createIndustryLoadApi(call,undefined,undefined,{read:()=>pending,write:value=>{pending=value},clear:()=>{pending=null}})
 let api=newApi()
 const baseline=await api.get(prepared.adoption!.loadId!)
 const history=new TeamConfigurationRevisionService(pool)
 const head=async()=>(await history.current(f.actor,{scope})).revision!
 const current=async()=>(await f.configuration.current(f.actor,{scope}))!

 const draft=await f.drafts.begin(f.actor,{requestId:randomUUID(),scope,title:'客户支持',format:'teloa.business-configuration/v2'})
 const original=f.draft.candidate as BusinessConfigurationCandidateV2
 const local=await f.drafts.revise(f.actor,{requestId:randomUUID(),draftId:draft.id,expectedRevision:draft.revision,
  patch:{upsertPages:[{...original.pages[0]!,title:'本地工单'},{...original.pages[0]!,id:'local-tickets',title:'本人专用页面'}]},
 })
 const localPreview=await f.preview.preview(f.actor,{draftId:local.id,expectedRevision:local.revision})
 await f.configuration.apply(f.actor,{requestId:randomUUID(),draftId:local.id,expectedRevision:local.revision,expectedBaseVersion:local.baseVersion,previewReceipt:localPreview.receipt})
 const before=await head(),localConfiguration=await current()
 const publish=async(version:string,configuration:BusinessConfigurationCandidateV2,packageName?:string)=>{
  const manifest=JSON.parse(f.request.package.files[0]!.text)
  if(packageName){manifest.id=packageName;manifest.identity.name=packageName;manifest.resources[0].identity.name=packageName+'-configuration'}
  manifest.version=version;manifest.resources[0].version=version
  const files=[['teloa.json',manifest],['configuration.json',{format:'teloa.business-dashboard-resource/v1',id:'configuration',version,configuration}]] as const
  return (await f.market.import({ownerId:owner,kind:'human'},{kind:'industry-template',requestId:randomUUID(),
   source:{kind:'upload',name:'客户支持'},manifestPath:'teloa.json',
   files:files.map(([path,value])=>({path,bytes:new TextEncoder().encode(JSON.stringify(value))})),references:[],
  })).content
 }
 const v2Board={...original,pages:[{...original.pages[0]!,title:'新版工单'},{...original.pages[0]!,id:'new-tickets',title:'新版附加页面'}]}
 const v2=await publish('2.0.0',v2Board)
 const compare=(load:{id:string;mappingHash:string},candidateContentId:string)=>
  api.previewUpgrade({loadId:load.id,candidateContentId,expectedMappingHash:load.mappingHash})
 const command=async(load:{id:string;mappingHash:string},candidateContentId:string,choice:'candidate'|'keep'):Promise<IndustryLoadUpgradeInput>=>({
  requestId:randomUUID(),loadId:load.id,candidateContentId,expectedMappingHash:load.mappingHash,comparisonDigest:(await compare(load,candidateContentId)).digest,
  choices:{resources:{configuration:choice},roles:{},relations:'keep',entrypoints:'keep',positioning:'keep'},
 })
 const refine=(input:IndustryLoadUpgradeInput,configurationReview:NonNullable<IndustryLoadUpgradeInput['configurationReview']>):IndustryLoadUpgradeInput=>
  ({...input,requestId:randomUUID(),configurationReview})
 const review=async(input:IndustryLoadUpgradeInput,code='teloa/conflict')=>{
  try{await api.upgrade(input)}catch(error){
   if(!(error instanceof WorkError))throw error
   assert.equal(error.code,code)
   const preview=industryConfigurationUpgradeFromError(error)
   assert.ok(preview);assert.equal(pending,null)
   return preview
  }
  assert.fail('升级应先返回核对预览')
 }
 const input=await command(baseline,v2.id,'candidate'),initial=await review(input)
 assert.deepEqual(initial.conflicts.map(row=>row.key),['page:tickets'])
 assert.match(initial.conflicts[0]!.local!,/本地工单/)
 assert.match(initial.conflicts[0]!.incoming!,/新版工单/)
 assert.equal(industryConfigurationUpgradeCanApply(initial),false)
 const selected={basis:initial.basis,choices:{'page:tickets':'keep-local'} as const}
 const merged=await review(refine(input,selected))
 assert.equal(industryConfigurationUpgradeCanApply(merged),true)
 assert.ok(merged.changes?.rows.some(row=>row.after===JSON.stringify('new-tickets')))
 assert.deepEqual(await head(),before)
 assert.deepEqual(await current(),localConfiguration)
 const record=await f.records.create(f.actor,{requestId:randomUUID(),scope,type:'ticket',title:'已有工单',summary:'保留',fields:[{name:'name',value:'已有工单'},{name:'date',value:'2026-01-01T00:00:00.000Z'}]})
 const stale=await review(refine(input,{...selected,digest:merged.digest}),'teloa/version-conflict')
 assert.notEqual(stale.digest,merged.digest)
 assert.deepEqual(stale.choices,selected.choices)
 const confirm=refine(input,{...selected,digest:stale.digest})
 await pool.query("create function reject_configuration_upgrade_receipt() returns trigger language plpgsql as $$ begin "+
  "if new.owner_id='"+owner+"' then raise exception 'configuration upgrade receipt failed'; end if;return new;end $$; "+
  'create trigger reject_configuration_upgrade_receipt before insert on teloa_industry_load_upgrade_requests for each row execute function reject_configuration_upgrade_receipt()')
 try{await assert.rejects(handler('industry-loads/upgrade',confirm),/configuration upgrade receipt failed/)}
 finally{await pool.query('drop trigger reject_configuration_upgrade_receipt on teloa_industry_load_upgrade_requests;drop function reject_configuration_upgrade_receipt()')}
 assert.deepEqual(await head(),before)
 assert.deepEqual(await current(),localConfiguration)
 assert.equal((await api.get(baseline.id)).status,'active')

 loseResponse=true
 await assert.rejects(api.upgrade(confirm),/模拟升级提交后丢回包/)
 assert.ok(pending)
 assert.deepEqual((await registry.readForRecovery(owner,confirm.requestId)).payload,confirm)
 api=newApi()
 const upgraded=await api.recoverUpgrade(),after=await head()
 assert.equal(pending,null)
 assert.deepEqual(await registry.list(owner),[])
 assert.equal(upgraded.superseded.id,baseline.id)
 assert.equal(upgraded.successor.items[0]!.status,'active')
 assert.equal(after.version,before.version+1)
 const active=await current()
 assert.equal(active.version,localConfiguration.version+1)
 assert.deepEqual(active.manifest.pages.map(row=>row.title),['本地工单','本人专用页面','新版附加页面'])
 assert.deepEqual(await f.records.get(f.actor,{scope,type:'ticket',id:record.id}),record)
 assert.equal(after.snapshot.packages[0]!.configurationAdoption!.hash,active.hash)
 assert.equal((await f.market.get({ownerId:owner,kind:'human'},{contentId:v2.id})).hash,v2.hash)

 const seal={assertCurrent:()=>{}}
 const restore=new TeamConfigurationRestoreService(pool,identity,f.roles,new RoleLifecycleService(pool,identity),
  {authorize:async()=>seal},new TeamBusinessConfigurationRestore(f.store,f.definitions,identity),
  undefined,undefined,undefined,undefined,undefined,new TeamPackageRestorationPlanner(loads,f.market))
 const restoreVersion=async(version:number)=>{
  const preview=await restore.preview(f.actor,{scope,version})
  assert.deepEqual(preview.blockers,[])
  return restore.confirm(f.actor,{scope,version,requestId:randomUUID(),previewHash:preview.previewHash})
 }
 await restoreVersion(before.version)
 assert.equal((await current()).hash,localConfiguration.hash)
 assert.deepEqual((await head()).snapshot.packages.map(pack=>pack.contentId),[baseline.contentId])
 await restoreVersion(after.version)
 assert.equal((await current()).hash,active.hash)
 const restored=await api.get((await head()).snapshot.packages[0]!.loadId)
 const v3Board={...v2Board,pages:[{...v2Board.pages[0]!,title:'未采用的标题'},v2Board.pages[1]!]}
 const v3=await publish('3.0.0',v3Board),keep=await command(restored,v3.id,'keep')
 const keepReview=await review(keep),unchanged=await current()
 assert.equal(keepReview.mode,'keep')
 await api.upgrade(refine(keep,{basis:keepReview.basis,choices:{},digest:keepReview.digest}))
 assert.deepEqual(await current(),unchanged)
 const kept=await head(),source={contentId:v2.id,contentHash:v2.hash,resourceId:'configuration'}
 assert.deepEqual(kept.snapshot.packages[0]!.configurationAdoption!.source,source)
 await restoreVersion(after.version)
 const recovered=await restoreVersion(kept.version)
 assert.deepEqual(recovered.result.snapshot.packages[0]!.configurationAdoption!.source,source)
 const keptLoad=await api.get(recovered.result.snapshot.packages[0]!.loadId)
 const v4=await publish('4.0.0',{...v3Board,definitions:v3Board.definitions.map(row=>row.kind==='object-type'?
  {...row,definition:{...row.definition,fields:row.definition.fields.filter(item=>item.name!=='date')}}:row)})
 const compared=(await compare(keptLoad,v4.id)).resources.find(row=>row.id==='configuration')!
 assert.deepEqual([compared.baseline,compared.current,compared.candidate,compared.change],['3.0.0','2.0.0','4.0.0','conflict'])
 const next=await command(keptLoad,v4.id,'candidate'),nextReview=await review(next)
 assert.deepEqual(nextReview.conflicts.map(row=>row.key),['page:tickets'],'沿用的是实际采用的 v2，v3 未采用的标题不能成为基线')
 const blocked=await review(refine(next,{basis:nextReview.basis,choices:{'page:tickets':'keep-local'}}))
 assert.equal(blocked.impact?.blocked,true)
 assert.equal(industryConfigurationUpgradeCanApply(blocked),false)
 assert.deepEqual(await current(),unchanged)
 assert.deepEqual(await f.records.get(f.actor,{scope,type:'ticket',id:record.id}),record)

 const shared=await publish('1.0.0',{...v2Board,pages:active.manifest.pages as BusinessConfigurationCandidateV2['pages']},'shared-support')
 const other=await loads.createForConfiguration(owner,{requestId:randomUUID(),contentId:shared.id,contentHash:shared.hash,
  target:{kind:'existing',spaceId:keptLoad.space.id,expectedVersion:keptLoad.space.version}},{scope,version:unchanged.version,hash:unchanged.hash})
 const sharedCandidate=await publish('4.1.0',v3Board),overlap=await command(keptLoad,sharedCandidate.id,'candidate')
 const overlapReview=await review(overlap)
 const sharedChoice={basis:overlapReview.basis,choices:{'page:tickets':'use-incoming'} as const}
 const sharedBlocked=await review(refine(overlap,sharedChoice))
 assert.deepEqual(sharedBlocked.blockers,['shared-configuration'])
 assert.equal(industryConfigurationUpgradeCanApply(sharedBlocked),false)
 assert.equal((await api.get(other.id)).status,'active')
 assert.deepEqual(await current(),unchanged)
})
test('E05：方案列表按本人/范围/已绑定未采用状态过滤，旧库超过16份仍限制回包且零写入',async()=>{
 const f=await fixture(false),scope=f.draft.scope,actor={...f.actor,scopeIds:[scope]}
 const stored=(await pool.query('select body from teloa_business_setup_plans where owner_id=$1 and draft_id=$2',[actor.ownerId,f.draft.id])).rows[0].body
 // 这是恢复后已有行的目录夹具；正常 begin 的16份限制已有独立契约，不在此绕过它发起业务创建。
 const seed=async(i:number,options:{owner?:string;scope?:string;bound?:boolean;planState?:string;draftState?:string}={})=>{
  const owner=options.owner??actor.ownerId,id=randomUUID(),sessionId='setup-list-'+randomUUID(),targetScope=options.scope??scope
  const body=structuredClone(stored);body.plan={...body.plan,draftId:id,title:'目录合成方案 '+i,state:options.planState??'draft',updatedAt:new Date(Date.UTC(2030,0,1,0,0,i)).toISOString()}
  await pool.query('insert into teloa_business_configuration_drafts(owner_id,id,scope_id,revision,base_version,candidate,hash,status,created_at,updated_at) select $1,$2,$3,revision,base_version,candidate,hash,$4,created_at,updated_at from teloa_business_configuration_drafts where owner_id=$5 and id=$6',[owner,id,targetScope,options.draftState??'draft',actor.ownerId,f.draft.id])
  await pool.query('insert into teloa_business_setup_plans values($1,$2,$3)',[owner,id,JSON.stringify(body)])
  await pool.query("insert into teloa_business_conversation_bindings(owner_id,request_id,kind,title,draft_id,session_id,created_at,updated_at) values($1,$2,'builder',$3,$4,$5,now(),now())",[owner,randomUUID(),body.plan.title,id,options.bound===false?null:sessionId])
  return {draftId:id,scope,title:body.plan.title,revision:body.plan.revision,sessionId}
 }
 const included=[];for(let i=0;i<18;i++)included.push(await seed(i))
 for(const [i,options] of [[30,{bound:false}],[31,{planState:'applied'}],[32,{draftState:'applied'}],[33,{scope:'other-scope'}],[34,{owner:'other-owner'}]] as const)await seed(i,options)
 const handler=createBusinessSetupPlanHandler(actor.ownerId,async()=>actor.scopeIds,async()=>({setup:f.setup,bindings:{bySession:unavailable}}))
 const snapshot=async()=>({plans:(await pool.query('select * from teloa_business_setup_plans order by owner_id,draft_id')).rows,requests:(await pool.query('select * from teloa_business_setup_requests order by owner_id,request_id')).rows})
 const before=await snapshot()
 assert.deepEqual(await handler('business-setup-plan/list',{scope}),{items:included.slice(-16).reverse()})
 await assert.rejects(handler('business-setup-plan/list',{scope:'other-scope'}),{code:'teloa/forbidden'})
 await assert.rejects(handler('business-setup-plan/list',{scope,ownerId:'other-owner'}),{code:'teloa/invalid-input'})
 assert.deepEqual(await snapshot(),before);assert.equal(f.prepared(),0)
})
test('E05：原会话就绪查询无加载时为空，有加载时只读当前readiness，拒绝错归属且不准备',async t=>{
 const f=await fixture(),root=await mkdtemp(join(tmpdir(),'teloa-setup-readiness-'))
 t.after(()=>rm(root,{recursive:true,force:true}))
 const conversations=new ConversationService(new FileConversationRepository(join(root,'conversations.json')),{create:async id=>id,inspect:async()=>{}},identity)
 const requestId=randomUUID(),title='就绪查询合成会话',native=await conversations.create(f.actor.ownerId,{requestId,title})
 // 复用真实已创建草案固定会话行；bySession 仍经过正式绑定服务、目录归属及草案校验。
 await pool.query("insert into teloa_business_conversation_bindings(owner_id,request_id,kind,title,draft_id,session_id,created_at,updated_at) values($1,$2,'builder',$3,$4,$5,now(),now())",[f.actor.ownerId,requestId,title,f.draft.id,native.sessionId])
 const bindings=new BusinessConversationBindingService(pool,identity,{drafts:f.drafts,conversations,contexts:{context:unavailable}})
 const handler=createBusinessSetupPlanHandler(f.actor.ownerId,async()=>f.actor.scopeIds,async()=>({setup:f.setup,bindings}))
 const input={sessionId:native.sessionId,draftId:f.draft.id}
 const snapshot=async()=>({plan:await f.setup.read(f.actor,{draftId:f.draft.id}),requests:(await pool.query('select count(*)::int n from teloa_business_setup_requests where owner_id=$1',[f.actor.ownerId])).rows[0].n,loads:(await pool.query('select count(*)::int n from teloa_industry_loads where owner_id=$1',[f.actor.ownerId])).rows[0].n,prepared:f.prepared()})
 const before=await snapshot();assert.equal(await handler('business-setup-plan/readiness',input),null);assert.deepEqual(await snapshot(),before)
 const preview=await f.setup.preview(f.actor,{draftId:f.draft.id,expectedRevision:f.plan.revision,rejected:[]})
 await f.setup.apply(f.actor,applyInput(preview));f.actor.scopeIds=[f.draft.scope]
 const loaded=await f.setup.prepare(f.actor,{draftId:f.draft.id}),loadId=loaded.adoption!.loadId!
 const afterLoad=await snapshot(),value=await handler('business-setup-plan/readiness',input)
 assert.deepEqual(value,await f.setup.ports.readiness(loadId));assert.equal(f.prepared(),0);assert.deepEqual(await snapshot(),afterLoad)
 const other=await conversations.create(f.actor.ownerId,{requestId:randomUUID(),title:'未绑定合成会话'})
 for(const bad of [{...input,sessionId:other.sessionId},{...input,draftId:randomUUID()},{...input,ownerId:'other-owner'}])await assert.rejects(handler('business-setup-plan/readiness',bad))
 const foreign=createBusinessSetupPlanHandler('other-owner',async()=>f.actor.scopeIds,async()=>({setup:f.setup,bindings}))
 await assert.rejects(foreign('business-setup-plan/readiness',input),{code:'teloa/forbidden'})
 t.mock.method(f.setup.ports,'readiness',async()=>{throw Error('合成就绪服务故障')})
 await assert.rejects(handler('business-setup-plan/readiness',input),/合成就绪服务故障/)
 assert.deepEqual(await snapshot(),afterLoad)
})
test('原草案完整采用后才加载scope；员工和自动化真实落地且保持暂停，恢复不重复',async()=>{
 const f=await fixture(),preview=await f.setup.preview(f.actor,{draftId:f.draft.id,expectedRevision:f.plan.revision,rejected:[]}),input=applyInput(preview)
 assert.equal((await pool.query('select 1 from teloa_industry_loads where owner_id=$1',[f.actor.ownerId])).rowCount,0)
 const adopted=await f.setup.apply(f.actor,input);f.actor.scopeIds=[f.draft.scope]
 assert.deepEqual(await f.setup.apply(f.actor,input),adopted)
 assert.equal(adopted.configuration.version,1)
 const space=(await pool.query('select s.id,s.version from teloa_business_scopes c join teloa_business_spaces s on s.id=c.space_id where c.owner_id=$1 and c.scope=$2',[f.actor.ownerId,f.draft.scope])).rows[0],loadInput={requestId:randomUUID(),contentId:adopted.contentId,contentHash:adopted.contentHash,target:{kind:'existing',spaceId:space.id,expectedVersion:space.version}}
 await assert.rejects(f.loads.create(f.actor.ownerId,loadInput),{code:'teloa/conflict'})
 await assert.rejects(f.loads.createForConfiguration(f.actor.ownerId,{...loadInput,requestId:randomUUID()},{scope:f.draft.scope,version:99,hash:adopted.configuration.configurationHash}),{code:'teloa/version-conflict'})
 assert.equal((await pool.query('select 1 from teloa_industry_loads where owner_id=$1',[f.actor.ownerId])).rowCount,0)
 const loaded=await f.setup.prepare(f.actor,{draftId:f.draft.id});assert.ok(loaded.adoption!.loadId);assert.equal(f.prepared(),0)
 const resourceLoad=await f.loads.get(f.actor.ownerId,{loadId:loaded.adoption!.loadId!})
 assert.equal(resourceLoad.items.find(item=>item.kind==='business-configuration')!.status,'active','看板由同一加载的配置采用记录投影为已采用')
 const prepared=await f.setup.prepare(f.actor,{draftId:f.draft.id,expectedDigest:'a'.repeat(64)})
 assert.equal(f.prepared(),1)
 const employees=(await pool.query('select state from teloa_roles where owner_id=$1',[f.actor.ownerId])).rows
 assert.deepEqual(employees.map(r=>r.state),['paused'])
 const plans=(await pool.query('select state from teloa_plans where owner_id=$1',[f.actor.ownerId])).rows
 assert.deepEqual(plans.map(r=>r.state),['paused'])
 assert.equal(prepared.adoption!.steps.find(s=>s.kind==='plan')!.state,'done')
 await f.setup.prepare(f.actor,{draftId:f.draft.id,expectedDigest:'a'.repeat(64)})
 assert.equal((await pool.query('select 1 from teloa_roles where owner_id=$1',[f.actor.ownerId])).rowCount,1)
 assert.equal((await pool.query('select 1 from teloa_plans where owner_id=$1',[f.actor.ownerId])).rowCount,1)
})
test('逐项拒绝后固定内容与正式配置一致，旧预览不可采用，跨本人不可读',async()=>{
 const f=await fixture(false),first=await f.setup.preview(f.actor,{draftId:f.draft.id,expectedRevision:f.plan.revision,rejected:[]}),fieldChange=first.changes.find(c=>c.entity==='definition')!
 await assert.rejects(f.setup.preview(f.actor,{draftId:f.draft.id,expectedRevision:first.revision,rejected:[fieldChange.id]}),{code:'teloa/invalid-input'})
 const second=await f.setup.preview(f.actor,{draftId:f.draft.id,expectedRevision:first.revision,rejected:[]})
 assert.ok(second.revision>first.revision)
 await assert.rejects(f.setup.apply(f.actor,applyInput(first)),{code:'teloa/conflict'})
 await assert.rejects(f.setup.read({...f.actor,ownerId:'other'},{draftId:f.draft.id}),{code:'teloa/forbidden'})
})
test('字段子集与现有员工职责同事务采用；员工写失败回滚配置、决定和回执',async()=>{
 const f=await fixture(false),first=await f.setup.preview(f.actor,{draftId:f.draft.id,expectedRevision:f.plan.revision,rejected:[]})
 await f.setup.apply(f.actor,applyInput(first));f.actor.scopeIds=[f.draft.scope]
 const role=await f.roles.create(f.actor.ownerId,{requestId:randomUUID(),fields:{name:'质检员',kind:'employee',scopes:[f.draft.scope],duty:'核对',dataScope:'业务记录',executionScope:'代拟',skills:[],knowledge:[],responsibility}},{state:'paused'})
 let next=await f.drafts.begin(f.actor,{requestId:randomUUID(),scope:f.draft.scope,title:'调整'})
 const object=next.candidate.definitions.find(d=>d.kind==='object-type')!,definition={...object.definition,fields:[field,{...extra,label:'上线检查日期'},{name:'priority',label:'优先级',from:'优先级',type:'text',required:false}]}
 next=await f.drafts.revise(f.actor,{requestId:randomUUID(),draftId:next.id,expectedRevision:next.revision,patch:{upsertDefinitions:[{kind:'object-type',definition}]}})
 const pkg=structuredClone(f.request.package);pkg.files.find(file=>file.path==='configuration.json')!.text=JSON.stringify({format:'teloa.business-dashboard-resource/v1',id:'configuration',version:'1.0.0',configuration:next.candidate})
 const plan=await f.setup.revise(f.actor,{requestId:randomUUID(),draftId:next.id,expectedRevision:0,package:pkg,roleEdits:[{roleId:role.id,expectedVersion:role.version,duty:'核对并负责上线检查',responsibility:{...responsibility,deliveryChecks:['上线检查']}}]})
 const preview=await f.setup.preview(f.actor,{draftId:next.id,expectedRevision:plan.revision,rejected:[]}),rejected=preview.changes.find(c=>c.label.includes('优先级'))!
 const selected=await f.setup.preview(f.actor,{draftId:next.id,expectedRevision:preview.revision,rejected:[rejected.id]}),fixed=await f.setup.read(f.actor,{draftId:next.id})
 const content=await f.market.get({ownerId:f.actor.ownerId,kind:'human'},{contentId:fixed!.contentId}),configuration=readMarketBusinessConfigurationResource(content,'configuration').configuration
 assert.equal((configuration.definitions.find(d=>d.kind==='object-type')!.definition as any).fields.some((field:any)=>field.name==='priority'),false)
 const input=applyInput(selected);f.failRole()
 const history=new TeamConfigurationRevisionService(pool),before=await history.current(f.actor,{scope:f.draft.scope})
 await assert.rejects(f.setup.apply(f.actor,input),/模拟员工写入失败/)
 assert.equal((await f.configuration.current(f.actor,{scope:f.draft.scope}))!.version,1)
 assert.equal((await f.roles.get(f.actor.ownerId,role.id))!.version,1)
 assert.equal((await f.setup.read(f.actor,{draftId:next.id}))!.state,'draft')
 assert.equal(await f.setup.receiptByRequest(f.actor,{requestId:input.requestId}),null)
 assert.deepEqual(await history.current(f.actor,{scope:f.draft.scope}),before)
 f.failRole(false)
 const trigger='reject_setup_team_'+randomUUID().replaceAll('-','')
 await pool.query(`create function ${trigger}() returns trigger language plpgsql as $$ begin if new.owner_id='${f.actor.ownerId}' and new.change->>'kind'='business-setup' then raise exception '模拟组合记账失败'; end if; return new; end $$;
  create trigger ${trigger} before insert on teloa_team_configuration_revisions for each row execute function ${trigger}()`)
 try{await assert.rejects(f.setup.apply(f.actor,input),/模拟组合记账失败/)}finally{await pool.query(`drop trigger ${trigger} on teloa_team_configuration_revisions; drop function ${trigger}()`)}
 assert.equal((await f.configuration.current(f.actor,{scope:f.draft.scope}))!.version,1);assert.equal((await f.roles.get(f.actor.ownerId,role.id))!.version,1)
 assert.deepEqual(await history.current(f.actor,{scope:f.draft.scope}),before);assert.equal(await f.setup.receiptByRequest(f.actor,{requestId:input.requestId}),null)
 const saved=await f.setup.apply(f.actor,input)
 assert.equal(saved.configuration.version,2);assert.equal((await f.roles.get(f.actor.ownerId,role.id))!.version,2)
 assert.deepEqual(await f.setup.apply(f.actor,input),saved)
 const current=await history.current(f.actor,{scope:f.draft.scope})
 assert.equal(current.matchesCurrent,true);assert.equal(current.revision?.version,before.revision!.version+1)
 assert.equal(current.revision?.change.kind,'business-setup');assert.equal(current.revision?.change.requestId,input.requestId)
 const snapshot=current.revision!.snapshot;assert.equal(snapshot.businessConfiguration?.version,2);assert.ok(snapshot.format==='teloa.team-configuration/v7')
 assert.equal(snapshot.employees.find(item=>item.roleId===role.id)?.definition.duty,'核对并负责上线检查')
 assert.deepEqual(snapshot.knowledge,{resources:[],packages:[],employees:[]})
 assert.deepEqual(snapshot.applications,{connections:[],employees:[]})
 assert.deepEqual(snapshot.packageInstances,[])
 assert.deepEqual(snapshot.applicationAdoptions,[])
})
test('无有效变更的采用在首写前拒绝并给同请求同revision预览；全拒绝与仅新增资源分开',async()=>{
 const f=await fixture(false),first=await f.setup.preview(f.actor,{draftId:f.draft.id,expectedRevision:f.plan.revision,rejected:[]})
 await f.setup.apply(f.actor,applyInput(first));f.actor.scopeIds=[f.draft.scope]
 const next=await f.drafts.begin(f.actor,{requestId:randomUUID(),scope:f.draft.scope,title:'继续编辑'}),manual=await f.setup.manual(f.actor,{draftId:next.id})
 const unchanged=await f.setup.edit(f.actor,{requestId:randomUUID(),draftId:next.id,expectedRevision:0,configurationRevision:manual.configurationRevision,configurationHash:manual.configurationHash,candidate:manual.candidate,description:'只保存方案说明，不改变定义',roleEdits:[]})
 const preview=await f.setup.preview(f.actor,{draftId:next.id,expectedRevision:unchanged.revision,rejected:[]});assert.deepEqual(preview.changes,[])
 const check=async(value:typeof preview)=>{
  const input=applyInput(value),before=await f.configuration.current(f.actor,{scope:f.draft.scope}),draft=await f.drafts.get(f.actor,{draftId:next.id}),plan=await f.setup.read(f.actor,{draftId:next.id})
  await assert.rejects(f.setup.apply(f.actor,input),{code:'teloa/conflict',details:{reason:'setup-no-effective-changes',requestId:input.requestId,noWrites:true,preview:value}})
  assert.deepEqual(await f.configuration.current(f.actor,{scope:f.draft.scope}),before)
  assert.deepEqual(await f.drafts.get(f.actor,{draftId:next.id}),draft);assert.deepEqual(await f.setup.read(f.actor,{draftId:next.id}),plan)
  assert.equal(await f.setup.receiptByRequest(f.actor,{requestId:input.requestId}),null)
  assert.equal((await pool.query('select count(*)::int as n from teloa_business_setup_requests where owner_id=$1 and request_id=$2',[f.actor.ownerId,input.requestId])).rows[0].n,0)
 }
 await check(preview)
 const input=await f.setup.manual(f.actor,{draftId:next.id}),candidate={...input.candidate,title:'拟改名'}
 const changed=await f.setup.edit(f.actor,{requestId:randomUUID(),draftId:next.id,expectedRevision:input.revision,configurationRevision:input.configurationRevision,configurationHash:input.configurationHash,candidate,description:input.description,roleEdits:[]})
 const all=await f.setup.preview(f.actor,{draftId:next.id,expectedRevision:changed.revision,rejected:[]}),rejected=await f.setup.preview(f.actor,{draftId:next.id,expectedRevision:all.revision,rejected:all.changes.map(change=>change.id)})
 assert.ok(rejected.changes.length);await check(rejected)
 const current=await f.drafts.get(f.actor,{draftId:next.id}),pkg=structuredClone(f.request.package),manifest=JSON.parse(pkg.files.find(file=>file.path==='teloa.json')!.text)
 manifest.resources.push({id:'new-work',kind:'work-template',title:'新增分工',version:'1.0.0',required:true,source:{kind:'local',path:'new-work.json'}});manifest.entrypoints=['new-work']
 pkg.files.find(file=>file.path==='teloa.json')!.text=JSON.stringify(manifest);pkg.files.find(file=>file.path==='configuration.json')!.text=JSON.stringify({format:'teloa.business-dashboard-resource/v1',id:'configuration',version:'1.0.0',configuration:current.candidate})
 pkg.files.push({path:'new-work.json',text:JSON.stringify({format:'teloa.work-template/v1',id:'new-work',title:'新增分工',version:'1.0.0',domain:current.scope,description:'仅准备分工',requirements:['本轮资料'],output:'未发送草稿',skills:[]})})
 const withResource=await f.setup.revise(f.actor,{requestId:randomUUID(),draftId:next.id,expectedRevision:rejected.revision,package:pkg,roleEdits:[]}),resourcePreview=await f.setup.preview(f.actor,{draftId:next.id,expectedRevision:withResource.revision,rejected:[]})
 assert.deepEqual(resourcePreview.changes,[]);const adoption=await f.setup.apply(f.actor,applyInput(resourcePreview));assert.equal(adoption.configuration.version,2);assert.ok(adoption.steps.some(step=>step.kind==='work-template'&&step.state==='pending'))
})

test('宿主暂停计划不授予启用或调度；公共创建不可开启选项，过期/退休/跨业务岗位及损坏来源拒绝',async()=>{
 const f=await fixture(),preview=await f.setup.preview(f.actor,{draftId:f.draft.id,expectedRevision:f.plan.revision,rejected:[]})
 await f.setup.apply(f.actor,applyInput(preview));f.actor.scopeIds=[f.draft.scope]
 await f.setup.prepare(f.actor,{draftId:f.draft.id});const prepared=await f.setup.prepare(f.actor,{draftId:f.draft.id,expectedDigest:'a'.repeat(64)})
 const planId=prepared.adoption!.steps.find(s=>s.kind==='plan')!.objectId!,body=(await pool.query('select body from teloa_business_setup_plans where owner_id=$1 and draft_id=$2',[f.actor.ownerId,f.draft.id])).rows[0].body,input=body.planInputs.daily
 await assert.rejects(f.planEngine.change(f.actor.ownerId,{requestId:randomUUID(),planId,expectedVersion:1,action:'enable'}),{code:'teloa/conflict'})
 await assert.rejects(new PlanOccurrenceService(pool,{id:randomUUID},f.market).claim(f.actor.ownerId,{planId,now:'2030-01-02T02:00:00.000Z'}),{code:'teloa/conflict'})
 await assert.rejects(f.plans.create(f.actor.ownerId,{...input,requestId:randomUUID()}),{code:'teloa/conflict'})
 await assert.rejects(f.plans.create(f.actor.ownerId,{...input,requestId:randomUUID(),pausedEmployeeDraft:true}),{code:'teloa/invalid-input'})
 await assert.rejects(f.plans.createPaused(f.actor.ownerId,{...input,requestId:randomUUID(),expectedRoleVersion:input.expectedRoleVersion+1}),{code:'teloa/version-conflict'})
 await pool.query("update teloa_roles set state='retired' where id=$1",[input.roleId])
 await assert.rejects(f.plans.createPaused(f.actor.ownerId,{...input,requestId:randomUUID()}),{code:'teloa/conflict'})
 await pool.query("update teloa_roles set state='paused',definition=jsonb_set(definition,'{scopes}','[\"other\"]'::jsonb) where id=$1",[input.roleId])
 await assert.rejects(f.plans.createPaused(f.actor.ownerId,{...input,requestId:randomUUID()}),{code:'teloa/conflict'})
 await pool.query('update teloa_roles set definition=jsonb_set(definition,\'{scopes}\',$2::jsonb) where id=$1',[input.roleId,JSON.stringify([f.draft.scope])])
 await pool.query("update teloa_market_files set bytes=$2 where content_id=$1 and path='plan.json'",[prepared.contentId,Buffer.from('{}')])
 await assert.rejects(f.plans.createPaused(f.actor.ownerId,{...input,requestId:randomUUID()}))
 assert.equal((await pool.query('select 1 from teloa_plans where owner_id=$1',[f.actor.ownerId])).rowCount,1)
})

test('手动候选编辑绑定原草案与配置版本；保存不生效，旧预览失效后逐项复核采用',async()=>{
 const f=await fixture(false),first=await f.setup.preview(f.actor,{draftId:f.draft.id,expectedRevision:f.plan.revision,rejected:[]})
 const manual=await f.setup.manual(f.actor,{draftId:f.draft.id})
 const candidate=structuredClone(manual.candidate);candidate.title='人工调整客户支持'
 const object=candidate.definitions.find(d=>d.kind==='object-type')!;object.definition.fields.push({name:'priority',label:'优先级',from:'优先级',type:'enum',required:false,values:['普通','紧急']})
 candidate.pages[0]!.title='人工工单页'
 const request={requestId:randomUUID(),draftId:f.draft.id,expectedRevision:manual.revision,configurationRevision:manual.configurationRevision,configurationHash:manual.configurationHash,candidate,description:'人工调整业务说明',roleEdits:manual.roleEdits}
 const saved=await f.setup.edit(f.actor,request)
 assert.equal(saved.revision,manual.revision+1);assert.equal(saved.description,request.description)
 assert.equal((await pool.query('select 1 from teloa_business_configuration_heads where owner_id=$1',[f.actor.ownerId])).rowCount,0)
 assert.deepEqual(await f.setup.edit(f.actor,request),saved)
 await assert.rejects(f.setup.apply(f.actor,applyInput(first)),{code:'teloa/conflict'})
 await assert.rejects(f.setup.edit(f.actor,{...request,requestId:randomUUID()}),{code:'teloa/version-conflict'})
 const current=await f.setup.manual(f.actor,{draftId:f.draft.id});assert.equal(current.candidate.pages[0]!.title,'人工工单页')
 assert.equal((current.candidate.definitions.find(d=>d.kind==='object-type')!.definition as any).fields.at(-1).values[1],'紧急')
 const preview=await f.setup.preview(f.actor,{draftId:f.draft.id,expectedRevision:saved.revision,rejected:[]})
 assert.ok(preview.changes.some(c=>c.entity==='page'&&String((c.after as any).title)==='人工工单页'))
 await f.setup.apply(f.actor,applyInput(preview));f.actor.scopeIds=[f.draft.scope]
 assert.equal((await f.configuration.current(f.actor,{scope:f.draft.scope}))!.manifest.title,'人工调整客户支持')
})

test('正式配置固定历史回到新草案；重新采用追加版本且旧版本不变，不恢复运行授权',async()=>{
 const f=await fixture(false),first=await f.setup.preview(f.actor,{draftId:f.draft.id,expectedRevision:f.plan.revision,rejected:[]})
 await f.setup.apply(f.actor,applyInput(first));f.actor.scopeIds=[f.draft.scope]
 const second=await f.drafts.begin(f.actor,{requestId:randomUUID(),scope:f.draft.scope,title:'修改'})
 const manual=await f.setup.manual(f.actor,{draftId:second.id}),candidate={...manual.candidate,title:'新版业务名称'}
 const edited=await f.setup.edit(f.actor,{requestId:randomUUID(),draftId:second.id,expectedRevision:0,configurationRevision:manual.configurationRevision,configurationHash:manual.configurationHash,candidate,description:'第二版',roleEdits:[]})
 await f.setup.apply(f.actor,applyInput(await f.setup.preview(f.actor,{draftId:second.id,expectedRevision:edited.revision,rejected:[]})))
 const history=await f.setup.history(f.actor,{scope:f.draft.scope});assert.deepEqual(history.items.map(v=>v.version),[2,1]);assert.equal(history.currentVersion,2)
 const old=history.items[1]!,third=await f.drafts.begin(f.actor,{requestId:randomUUID(),scope:f.draft.scope,title:'回到旧版'}),snapshot=await f.setup.manual(f.actor,{draftId:third.id})
 const input={requestId:randomUUID(),draftId:third.id,expectedRevision:0,configurationRevision:snapshot.configurationRevision,configurationHash:snapshot.configurationHash,version:old.version,expectedHash:old.hash}
 await assert.rejects(f.setup.restore(f.actor,{...input,expectedHash:'f'.repeat(64)}),{code:'teloa/version-conflict'})
 const restored=await f.setup.restore(f.actor,input);assert.deepEqual(await f.setup.restore(f.actor,input),restored);assert.deepEqual(restored.restoration,{sourceVersion:1,sourceHash:old.hash,selection:{kind:'all'},status:'exact'})
 assert.equal((await f.configuration.current(f.actor,{scope:f.draft.scope}))!.version,2)
 const preview=await f.setup.preview(f.actor,{draftId:third.id,expectedRevision:restored.revision,rejected:[]})
 assert.equal((await f.setup.apply(f.actor,applyInput(preview))).configuration.version,3)
 const after=await f.setup.history(f.actor,{scope:f.draft.scope});assert.equal(after.items[2]!.hash,old.hash);assert.equal(after.items[0]!.title,'客户支持');assert.deepEqual(after.items[0]!.restoration,restored.restoration)
 assert.equal((await pool.query('select 1 from teloa_roles where owner_id=$1',[f.actor.ownerId])).rowCount,0)
 assert.equal((await pool.query('select 1 from teloa_industry_loads where owner_id=$1',[f.actor.ownerId])).rowCount,0)
 await assert.rejects(f.setup.history({...f.actor,scopeIds:[]},{scope:f.draft.scope}),{code:'teloa/forbidden'})
})

test('准备阶段落地后丢回包保存unknown；沿原load恢复不重复员工与暂停计划',async()=>{
 const f=await fixture(),preview=await f.setup.preview(f.actor,{draftId:f.draft.id,expectedRevision:f.plan.revision,rejected:[]})
 await f.setup.apply(f.actor,applyInput(preview));f.actor.scopeIds=[f.draft.scope]
 const loaded=await f.setup.prepare(f.actor,{draftId:f.draft.id});f.losePrepare()
 await assert.rejects(f.setup.prepare(f.actor,{draftId:f.draft.id,expectedDigest:'a'.repeat(64)}),/模拟丢回包/)
 const unknown=await f.setup.read(f.actor,{draftId:f.draft.id});assert.equal(unknown!.adoption!.preparation!.state,'unknown');assert.equal(unknown!.adoption!.loadId,loaded.adoption!.loadId)
 assert.equal((await pool.query('select 1 from teloa_roles where owner_id=$1',[f.actor.ownerId])).rowCount,1)
 const restored=await f.setup.prepare(f.actor,{draftId:f.draft.id,expectedDigest:'a'.repeat(64)})
 assert.equal(restored.adoption!.preparation!.state,'finished');assert.equal(restored.adoption!.loadId,loaded.adoption!.loadId)
 assert.equal((await pool.query('select 1 from teloa_roles where owner_id=$1',[f.actor.ownerId])).rowCount,1)
 assert.equal((await pool.query("select 1 from teloa_plans where owner_id=$1 and state='paused'",[f.actor.ownerId])).rowCount,1)
})

test('看板就绪绑定本人、加载和固定内容；不能借同业务的其他配置冒充已采用',async()=>{
 const f=await fixture(false),preview=await f.setup.preview(f.actor,{draftId:f.draft.id,expectedRevision:f.plan.revision,rejected:[]})
 await f.setup.apply(f.actor,applyInput(preview));f.actor.scopeIds=[f.draft.scope]
 const prepared=await f.setup.prepare(f.actor,{draftId:f.draft.id}),loadId=prepared.adoption!.loadId!
 assert.equal((await f.loads.get(f.actor.ownerId,{loadId})).items.find(item=>item.kind==='business-configuration')!.status,'active')
 await pool.query("update teloa_business_setup_plans set body=jsonb_set(body,'{plan,adoption,contentHash}',to_jsonb($3::text)) where owner_id=$1 and draft_id=$2",[f.actor.ownerId,f.draft.id,'0'.repeat(64)])
 assert.equal((await f.loads.get(f.actor.ownerId,{loadId})).items.find(item=>item.kind==='business-configuration')!.status,'pending-adapter')
})

test('旧添加业务入口：沿用同内容、资源和业务的看板采用记录；不同资源不能冒充就绪',async()=>{
 const f=await fixture(false),preview=await f.setup.preview(f.actor,{draftId:f.draft.id,expectedRevision:f.plan.revision,rejected:[]})
 await f.setup.apply(f.actor,applyInput(preview));f.actor.scopeIds=[f.draft.scope]
 const prepared=await f.setup.prepare(f.actor,{draftId:f.draft.id}),loadId=prepared.adoption!.loadId!,load=await f.loads.get(f.actor.ownerId,{loadId})
 const board=load.items.find(item=>item.kind==='business-configuration')!
 await pool.query('delete from teloa_business_setup_plans where owner_id=$1',[f.actor.ownerId])
 const request=randomUUID(),source={contentId:load.contentId,contentHash:load.contentHash,resourceId:board.localId}
 await pool.query('insert into teloa_business_dashboard_preparations(owner_id,request_id,spec_hash,draft_id,source,result) values($1,$2,$3,$4,$5,$6)',[f.actor.ownerId,request,'a'.repeat(64),f.draft.id,JSON.stringify(source),JSON.stringify({})])
 assert.equal((await f.loads.get(f.actor.ownerId,{loadId})).items.find(item=>item.kind==='business-configuration')!.status,'active')
 await pool.query("update teloa_business_dashboard_preparations set source=jsonb_set(source,'{resourceId}',to_jsonb($3::text)) where owner_id=$1 and request_id=$2",[f.actor.ownerId,request,'another-board'])
 assert.equal((await f.loads.get(f.actor.ownerId,{loadId})).items.find(item=>item.kind==='business-configuration')!.status,'pending-adapter')
})

function localSourceMapping(scope:string){return {kind:'source-mapping' as const,definition:{format:'teloa.business-source-mapping/v1' as const,id:'local-ordered',version:'1.0.0',domain:scope,title:'本人本地同步',objectType:'ticket',source:{kind:'mcp-tool' as const,serverName:'local-owner-only',tool:'list_records',arguments:{syntheticPrivate:'local-only-not-a-credential'},itemsPath:'$.items'},mapping:[{path:'$.name',field:'name'}],primaryKey:['name'],incrementalCursor:{kind:'timestamp' as const,path:'$.updatedAt'},deletionSemantics:'tombstone' as const,deletedAtPath:'$.deletedAt',schedule:{kind:'every' as const,seconds:86400},acknowledgeShortInterval:false}}}

test('F13 local-owner：正式绑定handler手动映射保留完整候选，portable投影无绑定，逐项预览采用及准备仍绑定完整配置',async t=>{
 const f=services(),root=await mkdtemp(join(tmpdir(),'teloa-local-configuration-'));t.after(()=>rm(root,{recursive:true,force:true}))
 const conversations=new ConversationService(new FileConversationRepository(join(root,'conversations.json')),{create:async id=>id,inspect:async()=>{}},identity)
 const bindings=new BusinessConversationBindingService(pool,identity,{drafts:f.drafts,conversations,contexts:{context:unavailable}}),requestId=randomUUID(),title='本人本地配置'
 const reserved=await bindings.reserve(f.actor,{requestId,kind:'builder',title}),native=await conversations.create(f.actor.ownerId,{requestId,title}),binding=await bindings.bind(f.actor,{requestId,sessionId:native.sessionId})
 assert.equal(binding.draftId,reserved.draftId);const draft=await f.drafts.get(f.actor,{draftId:binding.draftId!});f.actor.scopeIds=[draft.scope]
 const handler=createBusinessSetupPlanHandler(f.actor.ownerId,async()=>f.actor.scopeIds,async()=>({setup:f.setup,bindings})),target={sessionId:native.sessionId,draftId:draft.id},manual=await handler('business-setup-plan/manual',target) as Awaited<ReturnType<typeof f.setup.manual>>
 const mapping=localSourceMapping(draft.scope),candidate={...manual.candidate,definitions:[{kind:'object-type' as const,definition:{format:'teloa.business-object-type/v2' as const,id:'ticket',version:'1.0.0',domain:draft.scope,title:'工单',unit:'条',lead:'本地',sourceId:manual.candidate.sources[0]!.sourceId,fields:[field]}},mapping],pages:[{id:'records',title:'工单',kind:'records' as const,objectType:'ticket',fields:['name'],allowCreate:false,allowEdit:false,allowArchive:false}],homePageId:'records'}
 const input={...target,requestId:randomUUID(),expectedRevision:manual.revision,configurationRevision:manual.configurationRevision,configurationHash:manual.configurationHash,candidate,description:'本人显式准备，未授任何读取权限',roleEdits:[]},saved=await handler('business-setup-plan/edit',input) as Awaited<ReturnType<typeof f.setup.edit>>
 assert.deepEqual(await handler('business-setup-plan/edit',input),saved)
 const currentManual=await f.setup.manual(f.actor,{draftId:draft.id});assert.deepEqual(currentManual.candidate.definitions.find(d=>d.kind==='source-mapping'),mapping)
 const content=await f.market.get({ownerId:f.actor.ownerId,kind:'human'},{contentId:saved.contentId}),portable=readMarketBusinessConfigurationResource(content,'business-configuration').configuration
 assert.ok(!portable.definitions.some(d=>d.kind==='source-mapping'));assert.ok(portable.definitions.every(d=>d.kind!=='object-type'||d.definition.defaultAction===undefined));assert.ok(!content.files.some(f=>Buffer.from(f.bytes).includes(Buffer.from('local-only-not-a-credential'))))
 assert.equal((await pool.query('select 1 from teloa_business_configuration_heads where owner_id=$1',[f.actor.ownerId])).rowCount,0)
 await assert.rejects(handler('business-setup-plan/edit',{...input,requestId:randomUUID()}),{code:'teloa/version-conflict'})
 const wrongSource=structuredClone(currentManual.candidate);wrongSource.sources[0]!.sourceId='unrelated-source';wrongSource.definitions.find(d=>d.kind==='object-type')!.definition.sourceId='unrelated-source'
 await assert.rejects(handler('business-setup-plan/edit',{...input,requestId:randomUUID(),expectedRevision:currentManual.revision,configurationRevision:currentManual.configurationRevision,configurationHash:currentManual.configurationHash,candidate:wrongSource}),{code:'teloa/forbidden'})
 const foreign=createBusinessSetupPlanHandler('foreign-owner',async()=>[draft.scope],async()=>({setup:f.setup,bindings}));await assert.rejects(foreign('business-setup-plan/manual',target),{code:'teloa/forbidden'})
 const preview=await handler('business-setup-plan/preview',{...target,expectedRevision:saved.revision,rejected:[]}) as Awaited<ReturnType<typeof f.setup.preview>>
 assert.ok(preview.changes.some(c=>c.id==='definition:source-mapping:local-ordered'))
 await assert.rejects(handler('business-setup-plan/apply',{...target,...applyInput(preview),previewReceipt:'f'.repeat(64)}),{code:'teloa/conflict'})
 const applied=await handler('business-setup-plan/apply',{...target,...applyInput(preview)}) as Awaited<ReturnType<typeof f.setup.apply>>
 const full=await f.configuration.current(f.actor,{scope:draft.scope});assert.equal(full!.version,applied.configuration.version);assert.ok(full!.leaves.some(l=>l.kind==='source-mapping'&&JSON.parse(l.body).source.arguments.syntheticPrivate==='local-only-not-a-credential'))
 const loaded=await f.setup.prepare(f.actor,{draftId:draft.id});assert.ok(loaded.adoption!.loadId);assert.equal(f.prepared(),0)
 assert.equal((await pool.query('select 1 from teloa_plans where owner_id=$1',[f.actor.ownerId])).rowCount,0)
})

test('F13 local-owner：foreign portable包仍拒绝同步绑定，不能借本地标记绕过',async()=>{
 const f=await fixture(false),pkg=structuredClone(f.request.package),config=JSON.parse(pkg.files.find(f=>f.path==='configuration.json')!.text);config.configuration.definitions.push(localSourceMapping(f.draft.scope));pkg.files.find(f=>f.path==='configuration.json')!.text=JSON.stringify(config)
 await assert.rejects(f.setup.revise(f.actor,{requestId:randomUUID(),draftId:f.draft.id,expectedRevision:f.plan.revision,package:pkg,roleEdits:[]}),{code:'teloa/invalid-input'})
 const actionPackage=structuredClone(f.request.package),actionConfig=JSON.parse(actionPackage.files.find(f=>f.path==='configuration.json')!.text);actionConfig.configuration.definitions.find((d:any)=>d.kind==='object-type').definition.defaultAction='foreign-private-action';actionPackage.files.find(f=>f.path==='configuration.json')!.text=JSON.stringify(actionConfig)
 await assert.rejects(f.setup.revise(f.actor,{requestId:randomUUID(),draftId:f.draft.id,expectedRevision:f.plan.revision,package:actionPackage,roleEdits:[]}),{code:'teloa/invalid-input'})
 const manual=await f.setup.manual(f.actor,{draftId:f.draft.id})
 await assert.rejects(f.setup.edit(f.actor,{requestId:randomUUID(),draftId:f.draft.id,expectedRevision:manual.revision,configurationRevision:manual.configurationRevision,configurationHash:manual.configurationHash,candidate:manual.candidate,description:'不能提供本地内部标记',roleEdits:[],localOwnerConfiguration:true}),{code:'teloa/invalid-input'})
 assert.equal((await pool.query('select 1 from teloa_business_configuration_heads where owner_id=$1',[f.actor.ownerId])).rowCount,0)
})

test('F13 local-owner：默认动作保存保留而portable剥离，未绑定动作仍由原来源校验拒绝采用',async()=>{
 const f=await fixture(false),manual=await f.setup.manual(f.actor,{draftId:f.draft.id}),candidate=structuredClone(manual.candidate)
 candidate.definitions.find(d=>d.kind==='object-type')!.definition.defaultAction='owner-private-action'
 const edited=await f.setup.edit(f.actor,{requestId:randomUUID(),draftId:f.draft.id,expectedRevision:manual.revision,configurationRevision:manual.configurationRevision,configurationHash:manual.configurationHash,candidate,description:'保留本地动作，不执行或授予',roleEdits:[]})
 const content=await f.market.get({ownerId:f.actor.ownerId,kind:'human'},{contentId:edited.contentId}),portable=readMarketBusinessConfigurationResource(content,'configuration').configuration
 assert.ok(portable.definitions.every(d=>d.kind!=='object-type'||d.definition.defaultAction===undefined))
 assert.equal((await f.setup.manual(f.actor,{draftId:f.draft.id})).candidate.definitions.find(d=>d.kind==='object-type')!.definition.defaultAction,'owner-private-action')
 await assert.rejects(f.setup.preview(f.actor,{draftId:f.draft.id,expectedRevision:edited.revision,rejected:[]}),(error:unknown)=>error instanceof Error&&'code'in error&&error.code==='teloa/source-unavailable')
 assert.equal((await pool.query('select 1 from teloa_business_configuration_heads where owner_id=$1',[f.actor.ownerId])).rowCount,0)
})

test('F13 local-owner：仅绑定变化时portable摘要相同但完整候选与旧预览不可混用',async()=>{
 const f=await fixture(false),first=await f.setup.manual(f.actor,{draftId:f.draft.id}),candidate=structuredClone(first.candidate);candidate.definitions.push(localSourceMapping(f.draft.scope))
 const edit={requestId:randomUUID(),draftId:f.draft.id,expectedRevision:first.revision,configurationRevision:first.configurationRevision,configurationHash:first.configurationHash,candidate,description:'同一静态页面的本地来源修订',roleEdits:[]},one=await f.setup.edit(f.actor,edit),oldPreview=await f.setup.preview(f.actor,{draftId:f.draft.id,expectedRevision:one.revision,rejected:[]})
 const next=await f.setup.manual(f.actor,{draftId:f.draft.id}),changed=structuredClone(next.candidate),mapping=changed.definitions.find(d=>d.kind==='source-mapping')!;mapping.definition.source={kind:'mcp-tool',serverName:'another-local-only',tool:'list_records',arguments:{syntheticPrivate:'second-local-only'},itemsPath:'$.items'}
 const two=await f.setup.edit(f.actor,{...edit,requestId:randomUUID(),expectedRevision:next.revision,configurationRevision:next.configurationRevision,configurationHash:next.configurationHash,candidate:changed})
 assert.equal(two.contentHash,one.contentHash);assert.notEqual(two.configurationHash,one.configurationHash)
 await assert.rejects(f.setup.apply(f.actor,applyInput(oldPreview)),{code:'teloa/conflict'})
 const fresh=await f.setup.preview(f.actor,{draftId:f.draft.id,expectedRevision:two.revision,rejected:[]});assert.notEqual(fresh.digest,oldPreview.digest)
 await assert.rejects(f.setup.apply(f.actor,{...applyInput(fresh),previewReceipt:oldPreview.receipt}),{code:'teloa/conflict'})
 await f.setup.apply(f.actor,applyInput(fresh));f.actor.scopeIds=[f.draft.scope]
 const full=await f.configuration.current(f.actor,{scope:f.draft.scope});assert.equal(JSON.parse(full!.leaves.find(l=>l.kind==='source-mapping')!.body).source.serverName,'another-local-only')
 assert.equal(f.prepared(),0);assert.equal((await pool.query('select 1 from teloa_task_runs where owner_id=$1',[f.actor.ownerId])).rowCount,0)
})

for(const mode of ['empty','work-only','portable-and-work'] as const)test('F13 revise-after-local：'+mode+' 正常public续完整方案保持本地绑定及原actor/版本',async t=>{
 const f=services(),root=await mkdtemp(join(tmpdir(),'teloa-local-revise-'));t.after(()=>rm(root,{recursive:true,force:true}));const conversations=new ConversationService(new FileConversationRepository(join(root,'conversations.json')),{create:async id=>id,inspect:async()=>{}},identity),bindings=new BusinessConversationBindingService(pool,identity,{drafts:f.drafts,conversations,contexts:{context:unavailable}}),requestId=randomUUID(),title='本地编辑后追加分工'
 const reserved=await bindings.reserve(f.actor,{requestId,kind:'builder',title}),native=await conversations.create(f.actor.ownerId,{requestId,title});await bindings.bind(f.actor,{requestId,sessionId:native.sessionId});const draft=await f.drafts.get(f.actor,{draftId:reserved.draftId!});f.actor.scopeIds=[draft.scope]
 const handler=createBusinessSetupPlanHandler(f.actor.ownerId,async()=>f.actor.scopeIds,async()=>({setup:f.setup,bindings})),target={sessionId:native.sessionId,draftId:draft.id},manual=await f.setup.manual(f.actor,{draftId:draft.id}),mapping=localSourceMapping(draft.scope),candidate={...manual.candidate,definitions:[{kind:'object-type' as const,definition:{format:'teloa.business-object-type/v2' as const,id:'ticket',version:'1.0.0',domain:draft.scope,title:'工单',unit:'条',lead:'本地',sourceId:manual.candidate.sources[0]!.sourceId,fields:[field]}},mapping],pages:[{id:'records',title:'工单',kind:'records' as const,objectType:'ticket',fields:['name'],allowCreate:false,allowEdit:false,allowArchive:false}],homePageId:'records'}
 const saved=await f.setup.edit(f.actor,{requestId:randomUUID(),draftId:draft.id,expectedRevision:0,configurationRevision:manual.configurationRevision,configurationHash:manual.configurationHash,candidate,description:'保持本人原本地来源',roleEdits:[]}),content=await f.market.get({ownerId:f.actor.ownerId,kind:'human'},{contentId:saved.contentId}),manifest=structuredClone(content.metadata) as any
 manifest.resources=mode==='portable-and-work'?manifest.resources:[];manifest.relations=[];manifest.entrypoints=[]
 const files=mode==='portable-and-work'?content.files.map(f=>({path:f.path,text:new TextDecoder().decode(f.bytes)})):[]
 if(mode!=='empty'){manifest.resources.push({id:'new-work',kind:'work-template',title:'新增分工',version:'1.0.0',required:true,source:{kind:'local',path:'new-work.json'}});manifest.entrypoints=['new-work'];files.push({path:'new-work.json',text:JSON.stringify({format:'teloa.work-template/v1',id:'new-work',title:'新增分工',version:'1.0.0',domain:draft.scope,description:'只准备不执行',requirements:['本轮合成材料'],output:'未发送草稿',skills:[]})})}
 const priorManifest=files.find(f=>f.path===content.manifestPath);if(priorManifest)priorManifest.text=JSON.stringify(manifest);else files.push({path:content.manifestPath,text:JSON.stringify(manifest)})
 const input={...target,requestId:randomUUID(),expectedRevision:saved.revision,package:{manifestPath:content.manifestPath,files},roleEdits:[]}
 if(mode==='portable-and-work')for(const forbiddenKind of ['mapping','defaultAction']){
  const attack=structuredClone(input),configurationFile=attack.package.files.find(f=>f.path===manifest.resources.find((r:any)=>r.kind==='business-configuration').source.path)!,resource=JSON.parse(configurationFile.text),unsafe=structuredClone(candidate)
  if(forbiddenKind==='defaultAction'){unsafe.definitions=unsafe.definitions.filter(d=>d.kind!=='source-mapping') as typeof unsafe.definitions;Object.assign(unsafe.definitions.find(d=>d.kind==='object-type')!.definition,{defaultAction:'foreign-host-action'})}
  resource.configuration=unsafe;configurationFile.text=JSON.stringify(resource);attack.requestId=randomUUID()
  await assert.rejects(handler('business-setup-plan/revise',attack),{code:'teloa/invalid-input'})
 }
 const revised=await handler('business-setup-plan/revise',input) as Awaited<ReturnType<typeof f.setup.revise>>
 assert.deepEqual(await handler('business-setup-plan/revise',input),revised);assert.equal(revised.revision,saved.revision+1)
 const full=await f.setup.manual(f.actor,{draftId:draft.id});assert.deepEqual(full.candidate.definitions.find(d=>d.kind==='source-mapping'),mapping)
 await assert.rejects(handler('business-setup-plan/revise',{...input,requestId:randomUUID()}),{code:'teloa/version-conflict'})
 const foreign=createBusinessSetupPlanHandler('foreign-owner',async()=>[draft.scope],async()=>({setup:f.setup,bindings}));await assert.rejects(foreign('business-setup-plan/revise',{...input,requestId:randomUUID(),expectedRevision:revised.revision}),{code:'teloa/forbidden'})
 const preview=await handler('business-setup-plan/preview',{...target,expectedRevision:revised.revision,rejected:[]}) as Awaited<ReturnType<typeof f.setup.preview>>;assert.ok(preview.changes.some(c=>c.id==='definition:source-mapping:local-ordered'))
 await handler('business-setup-plan/apply',{...target,...applyInput(preview)});const current=await f.configuration.current(f.actor,{scope:draft.scope});assert.equal(JSON.parse(current!.leaves.find(l=>l.kind==='source-mapping')!.body).source.serverName,'local-owner-only')
 if(mode!=='empty')assert.ok((await f.setup.read(f.actor,{draftId:draft.id}))!.adoption!.steps.some(s=>s.kind==='work-template'&&s.state==='pending'))
 assert.equal(f.prepared(),0);assert.equal((await pool.query('select 1 from teloa_task_runs where owner_id=$1',[f.actor.ownerId])).rowCount,0)
})

async function restoreHistoryFixture(change?:(candidate:any)=>void){
 const f=await fixture(false)
 await f.setup.apply(f.actor,applyInput(await f.setup.preview(f.actor,{draftId:f.draft.id,expectedRevision:f.plan.revision,rejected:[]})))
 f.actor.scopeIds=[f.draft.scope]
 const draft=await f.drafts.begin(f.actor,{requestId:randomUUID(),scope:f.draft.scope,title:'第二版'}),manual=await f.setup.manual(f.actor,{draftId:draft.id})
 const candidate=structuredClone(manual.candidate);candidate.title='当前业务名称';candidate.definitions[0]!.definition.title='当前工单';candidate.pages[0]!.title='当前页面';change?.(candidate)
 const edited=await f.setup.edit(f.actor,{requestId:randomUUID(),draftId:draft.id,expectedRevision:0,configurationRevision:manual.configurationRevision,configurationHash:manual.configurationHash,candidate,description:'当前配置',roleEdits:[]})
 await f.setup.apply(f.actor,applyInput(await f.setup.preview(f.actor,{draftId:draft.id,expectedRevision:edited.revision,rejected:[]})))
 const history=await f.setup.history(f.actor,{scope:f.draft.scope}),old=history.items[1]!
 const newRequest=async(selection?:unknown)=>{const draft=await f.drafts.begin(f.actor,{requestId:randomUUID(),scope:f.draft.scope,title:'恢复草案'}),manual=await f.setup.manual(f.actor,{draftId:draft.id});return {requestId:randomUUID(),draftId:draft.id,expectedRevision:0,configurationRevision:manual.configurationRevision,configurationHash:manual.configurationHash,version:old.version,expectedHash:old.hash,...(selection===undefined?{}:{selection})}}
 return {...f,old,current:candidate,newRequest}
}
const objectSelection={kind:'resources',resources:[{kind:'object-type',localId:'ticket'}]}
test('升级前整份恢复的edit回执仍可按原请求读取，不伪造旧来源，也不能改成部分恢复',async()=>{
 const f=await restoreHistoryFixture(),input=await f.newRequest()
 const legacy=await f.setup.edit(f.actor,{requestId:input.requestId,draftId:input.draftId,expectedRevision:0,configurationRevision:input.configurationRevision,configurationHash:input.configurationHash,candidate:f.draft.candidate,description:'本地配置版本 v1',roleEdits:[]})
 assert.equal(legacy.restoration,undefined)
 assert.deepEqual(await f.setup.restore(f.actor,input),legacy)
 await assert.rejects(f.setup.restore(f.actor,{...input,selection:objectSelection}),{code:'teloa/conflict'})
 await assert.rejects(f.setup.restore(f.actor,{...input,configurationRevision:input.configurationRevision+1}),{code:'teloa/conflict'})
})
test('真实单资源恢复追加定制修订，保留未选页面和业务名称；相同请求并发与丢回包只准备一次',async()=>{
 const f=await restoreHistoryFixture(),input=await f.newRequest(objectSelection)
 const [plan,repeated]=await Promise.all([f.setup.restore(f.actor,input),f.setup.restore(f.actor,input)])
 assert.deepEqual(repeated,plan);assert.equal(plan.restoration!.status,'customized')
 await assert.rejects(f.setup.restore(f.actor,{...input,selection:{kind:'all'}}),{code:'teloa/conflict'})
 const manual=await f.setup.manual(f.actor,{draftId:input.draftId})
 assert.equal(manual.candidate.title,f.current.title);assert.deepEqual(manual.candidate.pages,f.current.pages);assert.equal(manual.candidate.definitions[0]!.definition.title,'工单')
 assert.deepEqual(manual.candidate.sources,f.current.sources)
 const preview=await f.setup.preview(f.actor,{draftId:input.draftId,expectedRevision:plan.revision,rejected:[]}),apply=applyInput(preview)
 const adopted=await f.setup.apply(f.actor,apply);assert.deepEqual(await f.setup.apply(f.actor,apply),adopted)
 const history=await f.setup.history(f.actor,{scope:f.draft.scope})
 assert.equal(history.currentVersion,3);assert.deepEqual(history.items[0]!.restoration,plan.restoration)
 assert.equal((await pool.query('select count(*)::int n from teloa_business_configuration_restorations where owner_id=$1',[f.actor.ownerId])).rows[0].n,1)
 const next=await f.drafts.begin(f.actor,{requestId:randomUUID(),scope:f.draft.scope,title:'读取正式配置'})
 assert.deepEqual((await f.setup.manual(f.actor,{draftId:next.id})).candidate,manual.candidate)
})
test('资源历史详情只读且受本人业务约束；单项破坏依赖被拒绝，明确批量选择后可恢复',async()=>{
 const f=await restoreHistoryFixture(candidate=>{candidate.definitions[0].definition.fields.push({name:'priority',label:'级别',from:'级别',type:'text',required:false});candidate.pages[0].fields.push('priority')})
 const handler=createBusinessSetupPlanHandler(f.actor.ownerId,async()=>f.actor.scopeIds,async()=>({setup:f.setup,bindings:{bySession:unavailable}}))
 const detail=readBusinessSetupHistoryVersion(await handler('business-setup-plan/history-version',{scope:f.draft.scope,version:1,expectedHash:f.old.hash}))
 assert.deepEqual(detail.resources.map((r:any)=>[r.kind,r.localId]),[['object-type','ticket'],['page','tickets']])
 await assert.rejects(handler('business-setup-plan/history-version',{scope:'other',version:1,expectedHash:f.old.hash}),{code:'teloa/forbidden'})
 const one=await f.newRequest(objectSelection)
 await assert.rejects(f.setup.restore(f.actor,one),{code:'teloa/invalid-input'})
 assert.equal(await f.setup.read(f.actor,{draftId:one.draftId}),null)
 const selection={kind:'resources',resources:[...objectSelection.resources,{kind:'page',localId:'tickets'}]},input={...one,requestId:randomUUID(),selection},plan=await f.setup.restore(f.actor,input)
 await f.setup.apply(f.actor,applyInput(await f.setup.preview(f.actor,{draftId:input.draftId,expectedRevision:plan.revision,rejected:[]})))
 const result=await f.setup.history(f.actor,{scope:f.draft.scope})
 assert.equal(result.currentVersion,3);assert.equal(result.items[0]!.title,f.current.title);assert.deepEqual(result.items[0]!.restoration!.selection,selection);assert.equal(result.items[0]!.restoration!.status,'customized')
})
test('完整恢复拒绝部分变更后记录定制组合；过期恢复草案不能覆盖后来修订',async()=>{
 const f=await restoreHistoryFixture(),first=await f.newRequest(),second=await f.newRequest(objectSelection)
 const firstPlan=await f.setup.restore(f.actor,first),secondPlan=await f.setup.restore(f.actor,second)
 const stale=await f.setup.preview(f.actor,{draftId:second.draftId,expectedRevision:secondPlan.revision,rejected:[]})
 const firstPreview=await f.setup.preview(f.actor,{draftId:first.draftId,expectedRevision:firstPlan.revision,rejected:['business:title']})
 assert.equal((await f.setup.read(f.actor,{draftId:first.draftId}))!.restoration!.status,'customized')
 await f.setup.apply(f.actor,applyInput(firstPreview))
 await assert.rejects(f.setup.apply(f.actor,applyInput(stale)),{code:'teloa/version-conflict'})
 const history=await f.setup.history(f.actor,{scope:f.draft.scope})
 assert.equal(history.currentVersion,3);assert.equal(history.items[0]!.title,f.current.title);assert.equal(history.items[0]!.restoration!.status,'customized')
 assert.equal((await pool.query('select count(*)::int n from teloa_business_configuration_restorations where owner_id=$1',[f.actor.ownerId])).rows[0].n,1)
})
test('继续手动修改恢复草案保留固定来源，并改为定制组合',async()=>{
 const f=await restoreHistoryFixture(),input=await f.newRequest(),plan=await f.setup.restore(f.actor,input),manual=await f.setup.manual(f.actor,{draftId:input.draftId})
 const edited=await f.setup.edit(f.actor,{requestId:randomUUID(),draftId:input.draftId,expectedRevision:plan.revision,configurationRevision:manual.configurationRevision,configurationHash:manual.configurationHash,candidate:{...manual.candidate,title:'恢复后手动修改'},description:manual.description,roleEdits:[]})
 assert.equal(edited.restoration!.sourceHash,f.old.hash);assert.equal(edited.restoration!.status,'customized')
 await f.setup.apply(f.actor,applyInput(await f.setup.preview(f.actor,{draftId:input.draftId,expectedRevision:edited.revision,rejected:[]})))
 assert.deepEqual((await f.setup.history(f.actor,{scope:f.draft.scope})).items[0]!.restoration,edited.restoration)
})
test('旧配置不兼容真实业务记录时回滚不落地，原数据与当前可运行版本保留',async()=>{
 const f=await restoreHistoryFixture(candidate=>{candidate.definitions[0].definition.fields[1].type='text'})
 const record=await f.records.create(f.actor,{requestId:randomUUID(),scope:f.draft.scope,type:'ticket',title:'保留原记录',summary:'',fields:[{name:'name',value:'测试客户'},{name:'date',value:'尚未确定'}]})
 const input=await f.newRequest(),plan=await f.setup.restore(f.actor,input),preview=await f.setup.preview(f.actor,{draftId:input.draftId,expectedRevision:plan.revision,rejected:[]})
 await assert.rejects(f.setup.apply(f.actor,applyInput(preview)),{code:'teloa/conflict'})
 assert.equal((await f.setup.history(f.actor,{scope:f.draft.scope})).currentVersion,2)
 assert.deepEqual(await f.records.get(f.actor,{scope:f.draft.scope,type:'ticket',id:record.id}),record)
 assert.equal((await pool.query('select count(*)::int n from teloa_business_configuration_restorations where owner_id=$1',[f.actor.ownerId])).rows[0].n,0)
})
test('采用事务内复核恢复来源失败时，配置、恢复记录与回执全部回滚',async()=>{
 const f=await restoreHistoryFixture(),input=await f.newRequest(),plan=await f.setup.restore(f.actor,input)
 const preview=await f.setup.preview(f.actor,{draftId:input.draftId,expectedRevision:plan.revision,rejected:[]}),apply=applyInput(preview)
 await pool.query('update teloa_business_configuration_versions set hash=$1 where owner_id=$2 and scope_id=$3 and version=1',['f'.repeat(64),f.actor.ownerId,f.draft.scope])
 await assert.rejects(f.setup.apply(f.actor,apply),{code:'teloa/storage-corrupt'})
 assert.equal((await f.configuration.current(f.actor,{scope:f.draft.scope}))!.version,2)
 assert.equal(await f.setup.receiptByRequest(f.actor,{requestId:apply.requestId}),null)
 assert.equal((await f.drafts.get(f.actor,{draftId:input.draftId})).status,'draft')
 assert.equal((await pool.query('select count(*)::int n from teloa_business_configuration_restorations where owner_id=$1',[f.actor.ownerId])).rows[0].n,0)
 await pool.query('update teloa_business_configuration_versions set hash=$1 where owner_id=$2 and scope_id=$3 and version=1',[f.old.hash,f.actor.ownerId,f.draft.scope])
 assert.equal((await f.setup.apply(f.actor,apply)).configuration.version,3)
})
