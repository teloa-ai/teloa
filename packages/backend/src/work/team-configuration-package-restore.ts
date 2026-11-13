import {TeamAutomationConfigurationRestore,type PreparedTeamAutomationRestoration} from './team-configuration-automation-restore.ts'
import {industryUpgradePlanBlockers} from './industry-upgrade-plans.ts'
import {industryUpgradeRunBlockers,industryUpgradeEmployeeIds} from './industry-upgrade-runs.ts'
import {createHash} from 'node:crypto'
import type {PoolClient} from 'pg'
import {WorkError,automationRestorationDifferences,readTeamConfigurationComparison,readTeamConfigurationComposition,selectedTeamConfigurationComparison,readTeamPackageRestoration,materializeTeamPackageRestoration,restorableInstanceKinds,teamConfigurationPackageInstanceKinds,teamPackageRestorationLoads,teamPackageRestorationInstances,teamPackageRestorationChecksData,teamPackageRestorationNeedsResourceWrites,type TeamConfigurationComparison,type TeamConfigurationPackage,type TeamPackageRestoration,type TeamConfigurationRevision} from '@teloa/contract'
import {validateManifest,type MarketContentStore} from '../market/content-store.ts'
import type {IndustryLoadService,IndustryLoadRecord} from './industry-loads.ts'
import {readTeamConfigurationCompositionInTransaction,teamConfigurationHash} from './team-configuration-composition.ts'
import {TeamConfigurationRevisionService,assertTeamConfigurationChangeScopes,type TeamConfigurationActor,type TeamConfigurationChangeSet} from './team-configuration-revisions.ts'
import {presentTables} from './industry-load-retire.ts'
import {teamConfigurationInstanceTables} from './team-configuration-package-instances.ts'
import {recordIndustryLoadRestoration} from './industry-load-restorations.ts'
import {ApplicationAdoptionSources,writeApplicationAdoptions} from './application-adoption-state.ts'
import {preparePackageApplications,type PreparedPackageApplications} from './team-configuration-package-applications.ts'
import {preparePackageSkills,applyPackageSkills,type PreparedPackageSkills} from './team-configuration-package-skills.ts'
import {preparedIndustryKnowledgeResource} from './industry-knowledge-dependencies.ts'
import {cancelEmployeeKnowledgeImportBaselinesInTransaction} from '../capabilities/employee-knowledge.ts'
import {preparePackageKnowledge,applyPackageKnowledge,type PreparedPackageKnowledge} from './team-configuration-package-knowledge.ts'
import {preparePackageInstanceAdoptions,applyPackageInstanceAdoptions,type PreparedPackageInstanceAdoptions} from './team-configuration-package-instance-restore.ts'
import {assertTeamPluginVersions} from './team-plugin-versions.ts'
import {BusinessConfigurationStore} from './business-configuration-store.ts'
import type {BusinessDefinitionSourceReader,BusinessDefinitionBundle} from './business-definition-source.ts'
import {inspectBusinessStructureRecordImpact} from './business-configuration.ts'
import {lockBusinessRuntime} from './business-runtime.ts'
import {lockBusinessSnapshotWrites} from './business-warehouse.ts'
import {businessDataRevision} from './business-data.ts'
import type {KnowledgeAdoptionService} from './knowledge-adoptions.ts'
import type {SkillAdoptionService} from '../market/skill-adoptions.ts'
import {assertStandaloneBusinessActionDependencies,readStandaloneBusinessActions} from './standalone-business-actions.ts'
import {readIndustryDefinitionArtifact} from './industry-definition-artifact.ts'

const stale=()=>new WorkError('teloa/version-conflict','包布局或历史来源已变化，请重新核对恢复计划。')
const corrupt=()=>new WorkError('teloa/storage-corrupt','历史包布局与固定加载记录不一致。')
const same=(a:unknown,b:unknown)=>teamConfigurationHash(a)===teamConfigurationHash(b)
const holders=[{kind:'role',table:'teloa_industry_role_instances'},{kind:'knowledge',table:'teloa_industry_knowledge_instances'},...teamConfigurationInstanceTables] as const
// UUID v5 的 URL 命名空间；现有资源接口可直接接收，重复准备仍得到同一身份。
const derivedId=(seed:unknown)=>{const bytes=createHash('sha1').update(Buffer.from('6ba7b8119dad11d180b400c04fd430c8','hex')).update('https://teloa.ai/team-restoration/'+JSON.stringify(seed)).digest();bytes[6]=(bytes[6]!&15)|80;bytes[8]=(bytes[8]!&63)|128;const h=bytes.subarray(0,16).toString('hex');return h.slice(0,8)+'-'+h.slice(8,12)+'-'+h.slice(12,16)+'-'+h.slice(16,20)+'-'+h.slice(20)}
const mappingHash=(items:readonly {localId:string;instanceId:string}[])=>createHash('sha256').update(JSON.stringify(items.map(i=>[i.localId,i.instanceId]).sort(([a],[b])=>a!<b!?-1:a!>b!?1:0))).digest('hex')
export type PreparedTeamPackageRestoration={plan:TeamPackageRestoration;target:ReturnType<typeof materializeTeamPackageRestoration>;sources:IndustryLoadRecord[];base:TeamConfigurationRevision;applicable:boolean;pendingKnowledgeLoadIds:string[];automations?:PreparedTeamAutomationRestoration;applications?:PreparedPackageApplications;skills?:PreparedPackageSkills;knowledge?:PreparedPackageKnowledge;instanceAdoptions?:PreparedPackageInstanceAdoptions}

/** 历史布局准备：新采用身份与原运行实例分离。资源写口接入前不单独提交布局。 */
export class TeamPackageRestorationPlanner{
 private readonly proofs=new WeakMap<PreparedTeamPackageRestoration,{db:PoolClient;tx:string;digest:string;comparison:TeamConfigurationComparison;selection?:readonly string[]}>()
 private readonly definitions:(Pick<BusinessDefinitionSourceReader,'forPackageLayout'>&Partial<Pick<BusinessDefinitionSourceReader,'forScopeVersioned'>>)|undefined
 readonly automations=new TeamAutomationConfigurationRestore()
 readonly loads:Pick<IndustryLoadService,'getInTransaction'|'pool'>;readonly market:Pick<MarketContentStore,'getInTransaction'>;readonly skills:SkillAdoptionService|undefined;readonly knowledge:KnowledgeAdoptionService|undefined
 constructor(loads:Pick<IndustryLoadService,'getInTransaction'|'pool'>,market:Pick<MarketContentStore,'getInTransaction'>,skills?:SkillAdoptionService,knowledge?:KnowledgeAdoptionService,definitions?:TeamPackageRestorationPlanner['definitions']){this.loads=loads;this.market=market;this.skills=skills;this.knowledge=knowledge;this.definitions=definitions}
 async prepareInTransaction(db:PoolClient,actor:TeamConfigurationActor,input:TeamConfigurationComparison,options:{lock?:boolean;outer?:TeamConfigurationChangeSet;selection?:readonly string[]}={}):Promise<PreparedTeamPackageRestoration|undefined>{
  const historical=readTeamConfigurationComparison(input),comparison=selectedTeamConfigurationComparison(historical,options.selection),{current,target}=comparison
  if(comparison.ownerId!==actor.ownerId||!actor.scopeIds.includes(comparison.scope))throw new WorkError('teloa/forbidden','只能恢复当前本人的业务包布局。')
  const {removed:removedPackages,restored:sources}=teamPackageRestorationLoads(current,target.snapshot)
  if(!removedPackages.length&&!sources.length)return
  if(!comparison.matchesCurrentRevision)throw stale()
  const targetIds=new Set(target.snapshot.packages.map(p=>p.loadId)),restoredIds=sources.map(p=>p.loadId),removedLoadIds=removedPackages.map(p=>p.loadId).sort()
  const checksData=teamPackageRestorationChecksData(current,target.snapshot,removedLoadIds,restoredIds)
  if(options.lock){
   if(!options.outer)throw new WorkError('teloa/forbidden','包布局恢复必须加入团队配置事务。')
   await assertTeamConfigurationChangeScopes(db,actor.ownerId,[comparison.scope],options.outer)
   if(checksData){
    await lockBusinessRuntime(db,actor.ownerId,comparison.scope,'exclusive')
    await lockBusinessSnapshotWrites(db,actor.ownerId,comparison.scope)
   }
   await db.query('select pg_advisory_xact_lock(hashtextextended($1,0))',['applications:'+actor.ownerId])
  }
  const tables=await presentTables(db,['teloa_plan_occurrences','teloa_plans','teloa_industry_plan_sources','teloa_tasks','teloa_task_runs','teloa_plan_task_links',
   'teloa_roles','teloa_industry_role_instances','teloa_task_run_skill_refs','teloa_skill_install_usages','teloa_skill_installations','teloa_employee_knowledge_import_transitions'])
  const {before:instancesBefore}=teamPackageRestorationInstances(current,target.snapshot,removedLoadIds,restoredIds)
  const instanceLoads=new Set(instancesBefore.map(item=>item.loadId))
  const employees=new Set([current,target.snapshot].flatMap(s=>'employees'in s?s.employees.map(e=>e.roleId):[])),affectedEmployees=new Map<string,string[]>()
  for(const id of instanceLoads){
   const roles=await industryUpgradeEmployeeIds(db,actor.ownerId,id,tables,false)
   affectedEmployees.set(id,roles)
   for(const role of roles)employees.add(role)
  }
  if(options.lock&&employees.size)await db.query('select id from teloa_roles where owner_id=$1 and id=any($2::uuid[]) order by id for update',[actor.ownerId,[...employees].sort()])
  const ids=[...new Set([...current.packages,...target.snapshot.packages].map(p=>p.loadId))].sort()
  if(options.lock)await db.query('select id from teloa_industry_loads where owner_id=$1 and id=any($2::uuid[]) order by id for update',[actor.ownerId,ids])
  // 待接入记录绑定加载实例。退出该加载时，同一次恢复提交结束其待接入状态。
  const pendingKnowledge=removedLoadIds.length&&tables.has('teloa_employee_knowledge_import_transitions')?(await db.query<{load_id:string}>(`
   select load_id,role_id,origin_resource_id,previous_resource_id,extract(epoch from updated_at)::text as updated_at from teloa_employee_knowledge_import_transitions
   where owner_id=$1 and load_id=any($2::uuid[]) and state='pending' order by load_id,role_id,origin_resource_id${options.lock?' for update':''}`,
   [actor.ownerId,removedLoadIds])).rows:[]
  const pendingKnowledgeLoadIds=[...new Set(pendingKnowledge.map(item=>item.load_id))]
  if(!same(await readTeamConfigurationCompositionInTransaction(db,actor.ownerId,comparison.scope),current))throw stale()
  const storedTarget=(await db.query('select record_hash as hash,snapshot from teloa_team_configuration_revisions where owner_id=$1 and scope=$2 and version=$3',[actor.ownerId,comparison.scope,target.version])).rows[0]
  if(!storedTarget||storedTarget.hash!==historical.target.hash||!same(storedTarget.snapshot,historical.target.snapshot))throw corrupt()
  const raw=(await db.query('select i.load_id,i.instance_id,i.status,l.configuration_adoption from teloa_industry_load_items i join teloa_industry_loads l on l.id=i.load_id where i.load_id=any($1::uuid[]) order by i.load_id,i.instance_id',[ids])).rows
  const skipped=new Map(raw.map(i=>[i.instance_id,i.status==='skipped'])),configurationAdoptions=new Map(raw.map(i=>[i.load_id,i.configuration_adoption]))
  const records=new Map<string,IndustryLoadRecord>(),applicationSources=new ApplicationAdoptionSources(db,actor.ownerId,this.market)
  const manifests=new Map<string,ReturnType<typeof validateManifest>>()
  for(const id of ids){
   const load=await this.loads.getInTransaction(db,actor.ownerId,{loadId:id});if(load.scope!==comparison.scope)throw new WorkError('teloa/forbidden','历史加载不属于当前业务。');records.set(id,load)
   await applicationSources.content(load.contentId,load.contentHash)
   for(const item of load.items)if(item.definitionSource){
    const source=await applicationSources.content(item.definitionSource.contentId,item.definitionSource.contentHash)
    let manifest=manifests.get(source.id)
    if(!manifest){manifest=validateManifest(source.metadata);manifests.set(source.id,manifest)}
    readIndustryDefinitionArtifact(source,{...item.definitionSource,...item,templateId:load.templateId,scope:load.scope},manifest)
   }
  }
  if(options.selection){
   const historicalIds=new Set(historical.target.snapshot.packages.map(pack=>pack.loadId))
   const retained=current.packages.filter(pack=>targetIds.has(pack.loadId)&&!historicalIds.has(pack.loadId)&&!removedLoadIds.includes(pack.loadId)).map(pack=>records.get(pack.loadId)!)
   if(sources.some(pack=>{
    const source=records.get(pack.loadId)!
    return retained.some(load=>load.space.id===source.space.id&&load.templateId===source.templateId&&load.standaloneResourceId===source.standaloneResourceId)
   }))throw new WorkError('teloa/conflict','请一并选择要退出的当前包版本。',{reason:'team-restore-selection-dependencies'})
  }
  const store=new BusinessConfigurationStore(this.loads.pool),verifiedConfigurations=new Map<number,string>()
  for(const composition of [current,target.snapshot])for(const pack of composition.packages){
   const load=records.get(pack.loadId)!,configurationAdoption=configurationAdoptions.get(load.id)
   const actual=readTeamConfigurationComposition({format:'teloa.team-configuration/v1',packages:[{
    loadId:load.id,contentId:load.contentId,contentHash:load.contentHash,templateId:load.templateId,templateVersion:load.templateVersion,mappingHash:load.mappingHash,
    items:load.items.map(i=>({localId:i.localId,instanceId:i.instanceId,kind:i.kind,version:i.version,required:i.required,skipped:skipped.get(i.instanceId),carriedFrom:i.carriedFrom??null,
     ...i.definitionSource?{definitionSource:i.definitionSource}:{}})),
    relations:load.relations,entrypoints:load.entrypoints,...configurationAdoption==null?{}:{configurationAdoption},
   }],skills:[],businessConfiguration:composition.businessConfiguration}).packages[0]!
   if(!same(actual,pack))throw corrupt()
   const adoption=pack.configurationAdoption
   if(adoption){
    if(!verifiedConfigurations.has(adoption.version)){
     const fixed=await store.versionInTransaction(db,actor.ownerId,comparison.scope,adoption.version)
     if(!fixed)throw corrupt()
     verifiedConfigurations.set(adoption.version,fixed.hash)
    }
    if(verifiedConfigurations.get(adoption.version)!==adoption.hash)throw corrupt()
    if(adoption.source)await applicationSources.content(adoption.source.contentId,adoption.source.contentHash)
   }
  }
  if(current.packages.some(p=>records.get(p.loadId)!.status!=='active'))throw stale()
  let dataImpact:TeamPackageRestoration['dataImpact'],structureHash:string|undefined
  const layoutBundles=async(packages:readonly TeamConfigurationPackage[])=>{
   if(!this.definitions)throw new WorkError('teloa/dependency-unavailable','恢复包布局前需要核对业务声明。')
   const loads=packages.map(pack=>records.get(pack.loadId)!).sort((a,b)=>a.createdAt.localeCompare(b.createdAt)||a.id.localeCompare(b.id))
   return this.definitions.forPackageLayout(db,actor.ownerId,comparison.scope,loads)
  }
  let candidateBundles:BusinessDefinitionBundle[]|undefined
  if(checksData){
   const structure=(bundles:readonly BusinessDefinitionBundle[])=>({scope:comparison.scope,definitions:bundles.flatMap(bundle=>bundle.objectTypes.map(item=>({kind:'object-type' as const,definition:item.definition})))})
   const before=structure(await layoutBundles(current.packages))
   candidateBundles=await layoutBundles(target.snapshot.packages)
   const after=structure(candidateBundles)
   structureHash=teamConfigurationHash({before,after})
   dataImpact={dataRevision:await businessDataRevision(db,actor.ownerId,comparison.scope),impact:await inspectBusinessStructureRecordImpact(db,actor.ownerId,after,before)}
  }
  if(options.selection&&!comparison.differences.some(d=>d.layer==='business-configuration')&&target.snapshot.packages.some(pack=>pack.items.some(item=>item.kind==='business-action'||item.kind==='business-view'))){
   const actions=await readStandaloneBusinessActions(db,actor.ownerId,comparison.scope,undefined,[...targetIds])
   const bundles=target.snapshot.businessConfiguration?await this.definitions?.forScopeVersioned?.(db,actor.ownerId,comparison.scope):candidateBundles??await layoutBundles(target.snapshot.packages)
   if(!bundles)throw new WorkError('teloa/dependency-unavailable','恢复包布局前需要核对业务动作依赖。')
   assertStandaloneBusinessActionDependencies(actions,bundles)
  }
  const sourceItems=sources.flatMap(p=>p.items.map(i=>i.carriedFrom??i.instanceId)),present=await presentTables(db,holders.map(h=>h.table)),parts=holders.filter(h=>present.has(h.table)).map(h=>`select '${h.kind}' kind,x.id,x.item_instance_id,coalesce(to_jsonb(x)->>'phase',to_jsonb(x)->>'state') phase,to_jsonb(x)->>'revision' revision,to_jsonb(x)->>'role_id' role_id,to_jsonb(x)->>'resource_id' resource_id from ${h.table} x where x.owner_id=$1 and x.item_instance_id=any($2::uuid[])`)
  const facts=parts.length?(await db.query(parts.join(' union all ')+' order by kind,item_instance_id',[actor.ownerId,sourceItems])).rows:[],instances=new Map(facts.map(f=>[f.kind+':'+f.item_instance_id,f]))
  const knowledgeIds=facts.filter(f=>f.kind==='knowledge').map(f=>f.item_instance_id),knowledgeRows=knowledgeIds.length?(await db.query('select k.item_instance_id,to_jsonb(k) instance,to_jsonb(d) draft from teloa_industry_knowledge_instances k left join teloa_resource_drafts d on d.owner_id=k.owner_id and d.request_id=k.downstream_request_id where k.owner_id=$1 and k.item_instance_id=any($2::uuid[])',[actor.ownerId,knowledgeIds])).rows:[]
  for(const row of knowledgeRows){const fixed=preparedIndustryKnowledgeResource(row.instance,row.draft,actor.ownerId,comparison.scope),fact=instances.get('knowledge:'+row.item_instance_id)!;if(fixed){fact.resource_id=fixed.id;fact.phase='prepared'}}
  if(facts.some(f=>f.kind==='role'&&(!f.role_id||f.phase!=='prepared')||f.kind==='knowledge'&&(!f.resource_id||f.phase!=='prepared')||['creating','applying','needs-recovery','installing'].includes(f.phase)))throw new WorkError('teloa/conflict','原资源仍在接入中，须先完成或明确处理原请求。',{reason:'package-restore-pending-instance'})
  const instanceAdoptions=await preparePackageInstanceAdoptions(db,actor.ownerId,comparison,removedLoadIds,restoredIds,!!options.lock,(id,digest)=>applicationSources.content(id,digest))
  const detachedHolders=new Set(instanceAdoptions?.detach.map(item=>item.source.itemInstanceId))
  const registerAgain=new Set(instanceAdoptions?.registerAgain)
  const targetInstances='packageInstances'in target.snapshot?new Set(target.snapshot.packageInstances.map(item=>item.loadId+':'+item.itemInstanceId)):undefined
  const targetEmployees=new Set('employees'in target.snapshot?target.snapshot.employees.map(employee=>employee.roleId):[])
  const seed=['team-package-restore/v1',actor.ownerId,comparison.scope,comparison.currentRevisionHash,comparison.comparisonHash,...options.selection?[options.selection]:[]],restored=sources.map(p=>{
   const items=p.items.map(i=>{
    const original=i.carriedFrom??i.instanceId,instance=instances.get(i.kind+':'+original),exists=!!instance
    const native=(teamConfigurationPackageInstanceKinds as readonly string[]).includes(i.kind)
    const selected=i.kind==='role'?!!instance&&targetEmployees.has(instance.role_id):native?targetInstances?.has(p.loadId+':'+i.instanceId)??exists:
     i.kind!=='knowledge'||!('knowledge'in target.snapshot)||target.snapshot.knowledge.packages.some(k=>k.loadId===p.loadId&&k.itemInstanceId===i.instanceId)
    if(i.carriedFrom&&!exists&&(!native||selected))throw corrupt()
    return {sourceItemId:i.instanceId,itemInstanceId:derivedId([...seed,'item',p.loadId,i.instanceId]),
     carriedFrom:!i.skipped&&(restorableInstanceKinds as readonly string[]).includes(i.kind)&&exists&&selected&&!registerAgain.has(i.instanceId)?original:null}
   })
   const bySource=new Map(items.map(i=>[i.sourceItemId,i.itemInstanceId]));return {sourceLoadId:p.loadId,loadId:derivedId([...seed,'load',p.loadId]),mappingHash:mappingHash(p.items.map(i=>({localId:i.localId,instanceId:bySource.get(i.instanceId)!}))),items}
  }),created=restored.flatMap(r=>[r.loadId,...r.items.map(i=>i.itemInstanceId)])
  if((await db.query('select id from teloa_industry_loads where id=any($1::uuid[]) union all select instance_id from teloa_industry_load_items where instance_id=any($1::uuid[]) limit 1',[created])).rowCount)throw stale()
  const body={removedLoadIds,restored}
  const skills=this.skills?await preparePackageSkills(db,actor.ownerId,comparison,body.removedLoadIds,restoredIds,this.skills,!!options.lock):undefined
  const knowledge=this.knowledge?await preparePackageKnowledge(db,actor,comparison,body.removedLoadIds,restoredIds,this.knowledge,!!options.lock):undefined
  const applications=await preparePackageApplications(db,actor.ownerId,comparison,body.removedLoadIds,restoredIds,applicationSources,!!options.lock)
  const plan=readTeamPackageRestoration({
   ...body,...knowledge?{knowledgeVersions:knowledge.preview}:{},...skills?{skillVersions:skills.preview}:{},...applications?{applicationVersions:applications.preview}:{},
   ...instanceAdoptions?{instanceAdoptions:instanceAdoptions.preview}:{},...dataImpact?{dataImpact}:{},
   ...(pendingKnowledge.length?{cancelledKnowledgeImports:pendingKnowledge.length}:{}),
   stateHash:teamConfigurationHash({comparison:comparison.comparisonHash,records:[...records.values()],facts,body,...structureHash?{structureHash}:{},
    ...(pendingKnowledge.length?{pendingKnowledge}:{})}),
  },current,target.snapshot)
  const baseRow=(await db.query('select version from teloa_team_configuration_revisions where owner_id=$1 and scope=$2 and record_hash=$3',[actor.ownerId,comparison.scope,comparison.currentRevisionHash])).rows[0]
  if(!baseRow)throw stale()
  const base=await new TeamConfigurationRevisionService(this.loads.pool).getInTransaction(db,actor,{scope:comparison.scope,version:baseRow.version})
  if(!same(base.snapshot,current))throw stale()
  for(const id of plan.removedLoadIds){
   if((await industryUpgradePlanBlockers(db,actor.ownerId,id,tables)).length)throw new WorkError('teloa/conflict','原计划仍有未固定执行配置或结果未知的工作，请先处理原执行。')
   const departing=records.get(id)!.items.filter(item=>detachedHolders.has(item.carriedFrom??item.instanceId))
   if(!departing.length)continue
   const choices={resources:Object.fromEntries(departing.map(item=>[item.localId,'detach' as const])),roles:{},relations:'keep' as const,entrypoints:'keep' as const,positioning:'keep' as const}
   if((await industryUpgradeRunBlockers(db,actor.ownerId,records.get(id)!,affectedEmployees.get(id)!,tables,choices,{items:[]})).length){
    throw new WorkError('teloa/conflict','待解除的实例仍有工作在途，请等待原工作结束。',{reason:'package-instance-work-outstanding'})
   }
  }
  const automations=automationRestorationDifferences(comparison,plan).length?await this.automations.prepareInTransaction(db,actor,comparison,!!options.lock,options.outer,plan):undefined
  const prepared={...automations?{automations}:{},plan,target:materializeTeamPackageRestoration(current,target.snapshot,plan),sources:sources.map(p=>records.get(p.loadId)!),base,pendingKnowledgeLoadIds,applicable:!teamPackageRestorationNeedsResourceWrites(current,target.snapshot,plan)&&!automations?.blockers.length,...applications?{applications}:{},...skills?{skills}:{},...knowledge?{knowledge}:{},...instanceAdoptions?{instanceAdoptions}:{}}
  if(options.lock)this.proofs.set(prepared,{db,tx:(await db.query('select txid_current()::text id')).rows[0].id,digest:teamConfigurationHash(prepared),comparison:historical,...options.selection?{selection:[...options.selection]}:{}})
  return prepared
 }
 async applyInTransaction(db:PoolClient,actor:TeamConfigurationActor,prepared:PreparedTeamPackageRestoration,requestId:string,outer:TeamConfigurationChangeSet,now:string):Promise<void>{
  const proof=this.proofs.get(prepared)
  if(!proof||proof.db!==db||proof.digest!==teamConfigurationHash(prepared)||(await db.query('select txid_current()::text id')).rows[0].id!==proof.tx)throw new WorkError('teloa/forbidden','只能提交当前团队事务中完整核验的包恢复计划。')
  if(!prepared.applicable)throw new WorkError('teloa/conflict','关联资源的恢复写口尚未全部就绪。')
  await assertTeamConfigurationChangeScopes(db,actor.ownerId,[proof.comparison.scope],outer)
  const refreshed=await this.prepareInTransaction(db,actor,proof.comparison,{lock:true,outer,...proof.selection?{selection:proof.selection}:{}});if(!refreshed||!same(refreshed,prepared))throw stale()
  this.proofs.delete(prepared)
  const {plan}=prepared,owner=actor.ownerId,scope=proof.comparison.scope
  const spaces=[...new Set([...prepared.sources.map(s=>s.space.id),...(await db.query('select distinct space_id from teloa_industry_loads where owner_id=$1 and id=any($2::uuid[])',[owner,plan.removedLoadIds])).rows.map(r=>String(r.space_id))])].sort()
  for(const id of spaces)await db.query('select pg_advisory_xact_lock(hashtextextended($1,0))',[JSON.stringify(['industry-load-space',owner,id])])
  await db.query('select id from teloa_business_spaces where owner_id=$1 and id=any($2::uuid[]) order by id for update',[owner,spaces])
  const versions=new Map((await db.query('update teloa_business_spaces set version=version+1,updated_at=$3 where owner_id=$1 and id=any($2::uuid[]) returning id,version',[owner,spaces,now])).rows.map(r=>[r.id,r.version]))
  const retired=await db.query("update teloa_industry_loads set status='superseded' where owner_id=$1 and scope=$2 and status='active' and id=any($3::uuid[]) returning id",[owner,scope,plan.removedLoadIds]);if(retired.rowCount!==plan.removedLoadIds.length)throw stale()
  for(const loadId of prepared.pendingKnowledgeLoadIds)await cancelEmployeeKnowledgeImportBaselinesInTransaction(db,owner,loadId,now)
  for(const mapping of plan.restored){
   const source=prepared.sources.find(s=>s.id===mapping.sourceLoadId)!,pack=prepared.target.packages.find(p=>p.loadId===mapping.loadId)!,ids=new Map(mapping.items.map(i=>[i.sourceItemId,i.itemInstanceId])),relations=source.relations.map(r=>({...r,from:ids.get(r.from)!,to:ids.get(r.to)!}))
   await db.query(`insert into teloa_industry_loads(id,owner_id,content_id,content_hash,template_id,template_version,template_title,domain,scope,description,source_snapshot,space_id,space_version,mapping_hash,relations,entrypoints,created_at,restores,configuration_adoption,standalone_resource_id)
    select $1,owner_id,content_id,content_hash,template_id,template_version,template_title,domain,scope,description,source_snapshot,space_id,$2,$3,$4,$5,$6,id,configuration_adoption,standalone_resource_id from teloa_industry_loads where owner_id=$7 and id=$8`,[mapping.loadId,versions.get(source.space.id),mapping.mappingHash,JSON.stringify(relations),JSON.stringify(pack.entrypoints),now,owner,source.id])
   await db.query(`insert into teloa_industry_load_items(load_id,local_id,instance_id,kind,title,version,required,status,carried_from)
    select $1,i.local_id,m.item_id,i.kind,i.title,i.version,i.required,i.status,m.carried from teloa_industry_load_items i join unnest($3::uuid[],$4::uuid[],$5::uuid[]) m(source_id,item_id,carried) on m.source_id=i.instance_id where i.load_id=$2`,[mapping.loadId,source.id,mapping.items.map(i=>i.sourceItemId),mapping.items.map(i=>i.itemInstanceId),mapping.items.map(i=>i.carriedFrom)])
   const selection=proof.selection?{baseVersion:prepared.base.version,baseHash:prepared.base.hash,keys:proof.selection}:undefined
   await recordIndustryLoadRestoration(db,{ownerId:owner,scope,loadId:mapping.loadId,sourceLoadId:source.id,targetVersion:proof.comparison.target.version,targetHash:proof.comparison.target.hash,requestId,mapping,...selection?{selection}:{}})
   await this.loads.getInTransaction(db,owner,{loadId:mapping.loadId})
  }
  if(prepared.sources.some(source=>source.items.some(item=>item.kind==='plugin'&&item.status!=='skipped'))){
   await assertTeamPluginVersions(db,owner,this.market,plan.restored.map(item=>item.loadId))
  }
  if(prepared.applications){
   const mapped=new Map(plan.restored.flatMap(r=>r.items.map(i=>[r.sourceLoadId+':'+i.sourceItemId,{loadId:r.loadId,itemInstanceId:i.itemInstanceId}] as const))),changes=prepared.applications.changes.map(c=>({...c,...mapped.get(c.loadId+':'+c.itemInstanceId)}))
   for(let i=0;i<changes.length;i+=100)await writeApplicationAdoptions(db,owner,changes.slice(i,i+100),now)
  }
  if(prepared.skills)await applyPackageSkills(db,owner,plan.restored,prepared.skills)
  if(prepared.knowledge)await applyPackageKnowledge(db,owner,plan,prepared.knowledge,now)
  if(prepared.instanceAdoptions)await applyPackageInstanceAdoptions(db,owner,prepared.instanceAdoptions,now)
  if(prepared.automations)await this.automations.applyInTransaction(db,owner,prepared.automations,requestId,now)
 }
}
