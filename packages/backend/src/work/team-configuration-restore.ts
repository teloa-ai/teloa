import {TeamAutomationConfigurationRestore,type PreparedTeamAutomationRestoration} from './team-configuration-automation-restore.ts'
import type {Pool,PoolClient} from 'pg'
import {initializeTeamPurgeDatabaseAdmission,artifactPurgeDeleteAdmission} from './team-purge-database-admission.ts'
import {WorkError,compareTeamConfiguration,selectedTeamConfigurationComparison,readTeamConfigurationRestoreRequest,readTeamConfigurationRestoreConfirm,readTeamConfigurationRestorePreview,readTeamConfigurationRestoreReceipt,type DigitalRole,type TeamConfigurationComposition,type TeamConfigurationRestoreRequest,type TeamConfigurationRestoreConfirm,type TeamConfigurationRestorePreview,type TeamConfigurationRestoreReceipt,type TeamConfigurationRestoreBlocker,type TeamConfigurationRestoreEmployee,applicationRestoreRoles,supportsApplicationRestoration,teamPackageApplicationRestoreKeys,teamPackageSkillRestoreKeys,teamPackageKnowledgeRestoreKeys,teamPackageInstanceRestoreKeys} from '@teloa/contract'
import {TeamConfigurationRevisionService,beginTeamConfigurationChange,finishTeamConfigurationChange,type TeamConfigurationActor,type TeamConfigurationChangeSet} from './team-configuration-revisions.ts'
import {teamConfigurationHash,readTeamConfigurationCompositionInTransaction} from './team-configuration-composition.ts'
import {RoleService,readStoredRole} from './roles.ts'
import {RoleLifecycleService} from './role-lifecycle.ts'
import {roleRetirementOutstanding,storedRoleRetirement} from './role-retirement.ts'
import {workAccess,type WorkAccessLease} from './work-access.ts'
import {SkillAdoptionService,type PreparedTeamSkillRestoration} from '../market/skill-adoptions.ts'
import {TeamBusinessConfigurationRestore} from './team-configuration-business.ts'
import {TeamKnowledgeConfigurationRestore,type PreparedTeamKnowledgeRestoration} from './team-configuration-knowledge-restore.ts'
import {KnowledgeAdoptionService,type PreparedKnowledgeAdoption} from './knowledge-adoptions.ts'
import {TeamApplicationConfigurationRestore,type PreparedTeamApplicationRestoration} from './team-configuration-application-restore.ts'
import {ApplicationAdoptionService,type PreparedApplicationAdoption} from './application-adoptions.ts'
import {TeamPackageRestorationPlanner,type PreparedTeamPackageRestoration} from './team-configuration-package-restore.ts'
import {applyPackageSkills,preparePackageSkills,type PreparedPackageSkills} from './team-configuration-package-skills.ts'
import {assertTeamLoadChange} from './team-work-lifecycle.ts'
import type {TeamConfigurationConversation} from '@teloa/contract'

export type TeamConfigurationRestoreAuthority={
 authorize:(actor:TeamConfigurationActor,request:Readonly<TeamConfigurationRestoreConfirm>)=>Promise<WorkAccessLease>
 assertCurrentInTransaction?:(db:PoolClient)=>Promise<void>
 conversation?:TeamConfigurationConversation
}
export async function initializeTeamConfigurationRestores(pool:Pool):Promise<void>{await initializeTeamPurgeDatabaseAdmission(pool);await pool.query(`
 create table if not exists teloa_team_configuration_restores(
  owner_id text not null,request_id uuid not null,scope text not null,target_version integer not null,result_version integer not null,
  request_spec jsonb not null,request_hash text not null,receipt jsonb not null,receipt_hash text not null,created_at timestamptz not null,
  primary key(owner_id,request_id),
  foreign key(owner_id,scope,target_version) references teloa_team_configuration_revisions(owner_id,scope,version),
  foreign key(owner_id,scope,result_version) references teloa_team_configuration_revisions(owner_id,scope,version),
  check(target_version>0 and result_version>target_version),check(request_hash~'^[a-f0-9]{64}$' and receipt_hash~'^[a-f0-9]{64}$')
 );
 create or replace function teloa_reject_team_configuration_restore_mutation() returns trigger language plpgsql as $$ begin ${artifactPurgeDeleteAdmission(['owner_id','request_id'])} raise exception 'team configuration restores are immutable'; end $$;
 drop trigger if exists teloa_team_configuration_restore_immutable on teloa_team_configuration_restores;
 create trigger teloa_team_configuration_restore_immutable before update or delete on teloa_team_configuration_restores for each row execute function teloa_reject_team_configuration_restore_mutation();
`)}
const stale=()=>new WorkError('teloa/version-conflict','团队配置或恢复条件已变化，请重新核对恢复计划。')
const corrupt=()=>new WorkError('teloa/storage-corrupt','团队配置恢复回执不完整。')
const equal=(a:unknown,b:unknown)=>teamConfigurationHash(a)===teamConfigurationHash(b)
const packageBlockers=new Map<string,TeamConfigurationRestoreBlocker['code']>([
 ['package-application-version-conflict','package-application-conflict'],
 ['package-skill-version-conflict','package-skill-conflict'],
 ['package-instance-conflict','package-instance-conflict'],
 ['package-instance-work-outstanding','package-instance-work-outstanding'],
])
type EmployeeEdit=Awaited<ReturnType<RoleService['inspectRestoreInTransaction']>>
type Prepared={automations?:PreparedTeamAutomationRestoration;packages?:PreparedTeamPackageRestoration;adoptions?:PreparedApplicationAdoption;applications?:PreparedTeamApplicationRestoration;packageKnowledge?:PreparedKnowledgeAdoption[];knowledge?:PreparedTeamKnowledgeRestoration;skills?:PreparedTeamSkillRestoration;skillVersions?:PreparedPackageSkills;preview:TeamConfigurationRestorePreview;expected:TeamConfigurationComposition;edits:(EmployeeEdit&{attach?:true})[];departing:DigitalRole[];business?:Awaited<ReturnType<TeamBusinessConfigurationRestore['prepareInTransaction']>>}

/** 整个团队比较、准备、切换和新修订共用事务；只为已接通的资源写口放行，绝不提交部分恢复。 */
export class TeamConfigurationRestoreService{
 readonly automations=new TeamAutomationConfigurationRestore()
 readonly pool:Pool;readonly identity:{now:()=>string};readonly roles:RoleService;readonly lifecycle:RoleLifecycleService;readonly authority:TeamConfigurationRestoreAuthority|undefined;readonly revisions:TeamConfigurationRevisionService
 readonly applications:TeamApplicationConfigurationRestore|undefined;readonly packageKnowledge:KnowledgeAdoptionService|undefined;readonly business:TeamBusinessConfigurationRestore|undefined;readonly skills:SkillAdoptionService|undefined;readonly knowledge:TeamKnowledgeConfigurationRestore|undefined
 readonly adoptions:ApplicationAdoptionService|undefined;readonly packages:TeamPackageRestorationPlanner|undefined
 constructor(pool:Pool,identity:{now:()=>string},roles:RoleService,lifecycle:RoleLifecycleService,authority?:TeamConfigurationRestoreAuthority,business?:TeamBusinessConfigurationRestore,skills?:SkillAdoptionService,knowledge?:TeamKnowledgeConfigurationRestore,packageKnowledge?:KnowledgeAdoptionService,applications?:TeamApplicationConfigurationRestore,adoptions?:ApplicationAdoptionService,packages?:TeamPackageRestorationPlanner){this.pool=pool;this.identity=identity;this.roles=roles;this.lifecycle=lifecycle;this.authority=authority;this.business=business;this.skills=skills;this.knowledge=knowledge;this.packageKnowledge=packageKnowledge;this.applications=applications;this.adoptions=adoptions;this.packages=packages;this.revisions=new TeamConfigurationRevisionService(pool)}
 private async prepare(db:PoolClient,actor:TeamConfigurationActor,request:TeamConfigurationRestoreRequest,lock=false,outer?:TeamConfigurationChangeSet):Promise<Prepared>{
  const {scope,version,selection}=request,historical=await this.revisions.compareInTransaction(db,actor,{scope,version})
  const comparison=selectedTeamConfigurationComparison(historical,selection),blockers:TeamConfigurationRestoreBlocker[]=comparison.unrecordedLayers.map(layer=>({layer,key:layer,code:'unrecorded-layer'})),employees:TeamConfigurationRestoreEmployee[]=[],edits:Prepared['edits']=[],departing:DigitalRole[]=[]
  const business=this.business&&comparison.differences.some(d=>d.layer==='business-configuration')?await this.business.prepareInTransaction(db,actor,comparison,lock,selection?{source:historical.target.snapshot.businessConfiguration}:undefined):undefined
  if(business)blockers.push(...business.blockers)
  let packages:PreparedTeamPackageRestoration|undefined
  const packagePlanDifferences=comparison.differences.filter(d=>d.layer==='package-layout'||d.layer==='package-instances'||d.action==='remove'&&d.key.startsWith('knowledge-adoptions:package:'))
  if(this.packages&&packagePlanDifferences.length){try{packages=await this.packages.prepareInTransaction(db,actor,historical,{lock,...outer?{outer}:{},...selection?{selection}:{}})}catch(error){
   if(!(error instanceof WorkError)||!['teloa/conflict','teloa/forbidden','teloa/source-unavailable','teloa/dependency-unavailable','teloa/model-unavailable'].includes(error.code))throw error
   if(error.details?.reason==='team-restore-selection-dependencies')throw error
   const code=packageBlockers.get(String(error.details?.reason))??'package-unavailable'
   for(const d of packagePlanDifferences)blockers.push({layer:d.layer,key:d.key,code})
  }}
  if(packages?.plan.dataImpact?.impact.blocked)for(const difference of packagePlanDifferences){
   blockers.push({layer:difference.layer,key:difference.key,code:'package-data-incompatible'})
  }
  const applicationKeys=this.applications?comparison.differences.filter(d=>supportsApplicationRestoration(comparison,d)).map(d=>d.key):[],applicationRoles=applicationKeys.length?applicationRestoreRoles(comparison,applicationKeys):[]
  const packageApplicationKeys=teamPackageApplicationRestoreKeys(packages?.plan),adoptionChanges=this.adoptions?comparison.differences.filter(d=>d.layer==='application-adoptions'&&!packageApplicationKeys.has(d.key)):[],adoptionLoadIds=[...new Set(adoptionChanges.map(d=>d.key.split(':')[1]!))].sort()
  // 应用写口统一按团队→应用→员工取得锁；纯撤权无需团队锁。
  if(lock&&(applicationKeys.length||adoptionChanges.length))await db.query('select pg_advisory_xact_lock(hashtextextended($1,0))',['applications:'+actor.ownerId])
  const packageKnowledgeKeys=teamPackageKnowledgeRestoreKeys(packages?.plan),packageChanges=comparison.differences.filter(d=>!packageKnowledgeKeys.has(d.key)&&d.layer==='knowledge-adoptions'&&d.key.startsWith('knowledge-adoptions:package:')&&d.action==='replace')
  if(lock&&(packageChanges.length||adoptionChanges.length)){const loadIds=[...new Set([...adoptionLoadIds,...packageChanges.map(d=>d.key.split(':')[2]!),...comparison.differences.filter(d=>d.layer==='skill-adoptions').map(d=>d.key.split(':')[1]!)])].sort();await db.query('select id from teloa_industry_loads where owner_id=$1 and id=any($2::uuid[]) order by id for update',[actor.ownerId,loadIds])}
  const target=new Map('employees'in comparison.target.snapshot?comparison.target.snapshot.employees.map(e=>[e.roleId,e.definition]):[]),current=new Map('employees'in comparison.current?comparison.current.employees.map(e=>[e.roleId,e.definition]):[])
  const changed=comparison.differences.filter(d=>d.layer==='employee-definitions'),ids=changed.map(d=>d.key.slice('employee-definitions:'.length)).sort()
  const membershipIds=changed.filter(d=>d.action!=='replace').map(d=>d.key.slice('employee-definitions:'.length))
  let skills:PreparedTeamSkillRestoration|undefined,skillVersions:PreparedPackageSkills|undefined
  const packageSkillKeys=teamPackageSkillRestoreKeys(packages?.plan)
  const uncoveredSkills=comparison.differences.filter(d=>d.layer==='skill-adoptions'&&!packageSkillKeys.has(d.key))
  const restoresMembership=!packagePlanDifferences.length&&uncoveredSkills.some(d=>d.action!=='replace')
  const skillChanges=restoresMembership?uncoveredSkills:uncoveredSkills.filter(d=>d.action==='replace')
  if(this.skills&&skillChanges.length){
   try{
    if(restoresMembership)skillVersions=await preparePackageSkills(db,actor.ownerId,comparison,[],[],this.skills,lock)
    else{
     const keys=new Set(skillChanges.map(d=>d.key)),choices=comparison.target.snapshot.skills.filter(s=>keys.has('skill-adoptions:'+s.loadId+':'+s.itemInstanceId)).map(s=>({loadId:s.loadId,itemInstanceId:s.itemInstanceId,targetInstallationId:s.installationId}))
     skills=await this.skills.prepareTeamRestorationInTransaction(db,actor.ownerId,request.scope,choices,lock,outer)
    }
   }
   catch(error){
    if(!(error instanceof WorkError)||!['teloa/conflict','teloa/forbidden','teloa/source-unavailable','teloa/model-unavailable','teloa/dependency-unavailable'].includes(error.code))throw error
    for(const d of skillChanges)blockers.push({layer:d.layer,key:d.key,code:error.code==='teloa/conflict'||error.code==='teloa/forbidden'?'skill-unavailable':'skill-dependency-unavailable'})
   }
  }
  // 批量资源先按固定顺序取得全部员工锁，再进入已有的员工→任务/计划锁序。
  const knowledgeChanges=comparison.differences.filter(d=>d.layer==='knowledge-adoptions'&&d.key.startsWith('knowledge-adoptions:employee:'))
  const adoptionRoleIds=lock&&adoptionLoadIds.length?(await db.query(`select distinct r.role_id from teloa_industry_role_instances r join teloa_industry_load_items i on coalesce(i.carried_from,i.instance_id)=r.item_instance_id join teloa_industry_loads l on l.id=i.load_id and l.owner_id=r.owner_id where r.owner_id=$1 and l.id=any($2::uuid[]) and l.status='active' and i.kind='role' and r.role_id is not null`,[actor.ownerId,adoptionLoadIds])).rows.map(r=>String(r.role_id)):[]
  const lockedIds=[...new Set([...ids,...adoptionRoleIds,...applicationRoles.map(r=>r.roleId),...knowledgeChanges.map(d=>d.key.split(':')[2]!)])].sort()
  if(lock&&lockedIds.length)await db.query('select id from teloa_roles where owner_id=$1 and id=any($2::uuid[]) order by id for update',[actor.ownerId,lockedIds])
  const membershipRows=new Map((membershipIds.length?(await db.query('select * from teloa_roles where owner_id=$1 and id=any($2::uuid[]) order by id',[actor.ownerId,membershipIds])).rows:[]).map(row=>[row.id,row]))
  const automations=packages?.automations??(comparison.differences.some(d=>d.layer==='automation-definitions')?await this.automations.prepareInTransaction(db,actor,comparison,lock,outer):undefined)
  if(automations)blockers.push(...automations.blockers)
  const applications=applicationKeys.length?await this.applications!.prepareInTransaction(db,actor,comparison,lock,outer):undefined
  if(applications)blockers.push(...applications.blockers)
  let adoptions:PreparedApplicationAdoption|undefined
  if(adoptionChanges.length){
   try{adoptions=await this.adoptions!.prepareTeamInTransaction(db,actor,comparison,{lock,...outer?{outer}:{}})}
   catch(error){if(!(error instanceof WorkError)||!['teloa/conflict','teloa/forbidden','teloa/source-unavailable','teloa/dependency-unavailable'].includes(error.code))throw error;for(const d of adoptionChanges)blockers.push({layer:d.layer,key:d.key,code:'application-unavailable'})}
  }
  let packageKnowledge:PreparedKnowledgeAdoption[]|undefined
  if(this.packageKnowledge&&packageChanges.length&&'knowledge'in comparison.target.snapshot){
   const keys=new Set(packageChanges.map(d=>d.key)),choices=comparison.target.snapshot.knowledge.packages.filter(p=>keys.has('knowledge-adoptions:package:'+p.loadId+':'+p.itemInstanceId)).map(p=>({loadId:p.loadId,itemInstanceId:p.itemInstanceId,targetResourceId:p.resourceId}))
   packageKnowledge=[]
   try{for(let i=0;i<choices.length;i+=100)packageKnowledge.push(await this.packageKnowledge.prepareInTransaction(db,actor,{kind:'select',changes:choices.slice(i,i+100)},{lock,...outer?{outer}:{},team:true}))}
   catch(error){if(!(error instanceof WorkError)||!['teloa/conflict','teloa/forbidden','teloa/source-unavailable','teloa/dependency-unavailable'].includes(error.code))throw error;packageKnowledge=undefined;for(const difference of packageChanges)blockers.push({layer:difference.layer,key:difference.key,code:'knowledge-unavailable'})}
  }
  const retiringKnowledgeLoads=packages?.applicable?packages.pendingKnowledgeLoadIds:undefined
  const knowledge=this.knowledge&&knowledgeChanges.length?await this.knowledge.prepareInTransaction(db,actor,comparison,lock,outer,retiringKnowledgeLoads):undefined
  if(knowledge)blockers.push(...knowledge.blockers)
  const restoredKnowledge=new Map<string,Set<string>>()
  const removedKnowledge=new Set(knowledgeChanges.filter(d=>d.action==='remove').map(d=>d.key))
  for(const row of knowledge?.previews??[]){
   if(removedKnowledge.has('knowledge-adoptions:employee:'+row.roleId+':'+row.originResourceId))continue
   const origins=restoredKnowledge.get(row.roleId)??new Set<string>();origins.add(row.originResourceId);restoredKnowledge.set(row.roleId,origins)
  }
  const packageInstanceKeys=teamPackageInstanceRestoreKeys(comparison.current,comparison.target.snapshot,packages?.plan)
  for(const difference of comparison.differences){
   const block=(code:TeamConfigurationRestoreBlocker['code'])=>blockers.push({layer:difference.layer,key:difference.key,code})
   if(difference.layer==='automation-definitions'&&automations)continue
   if(difference.layer==='package-instances'&&packageInstanceKeys.has(difference.key))continue
   if(adoptionChanges.includes(difference)||applications?.preview.keys.includes(difference.key)||difference.layer==='business-configuration'&&business||
    (skills||skillVersions)&&skillChanges.includes(difference)||knowledge&&knowledgeChanges.includes(difference)||this.packageKnowledge&&packageChanges.includes(difference))continue
   if(difference.layer==='package-layout'&&packages?.applicable||difference.layer==='knowledge-adoptions'&&packageKnowledgeKeys.has(difference.key)||difference.layer==='application-adoptions'&&packageApplicationKeys.has(difference.key)||difference.layer==='skill-adoptions'&&packageSkillKeys.has(difference.key))continue
   if(difference.layer!=='employee-definitions'){if(!blockers.some(b=>b.key===difference.key))block('unsupported-change');continue}
   const roleId=difference.key.slice('employee-definitions:'.length),definition=target.get(roleId),before=current.get(roleId),membership=membershipRows.get(roleId)
   const attaching=difference.action==='add',detaching=difference.action==='remove',role=membership?readStoredRole(membership):undefined
   if(attaching!==!before||detaching!==!definition)throw corrupt()
   if([definition,before,role].some(fields=>fields&&(fields.scopes.length!==1||fields.scopes[0]!==scope))){block('shared-employee');continue}
   if(attaching||detaching){
    if(!role||role.kind!=='employee'||role.version>(attaching?2147483645:2147483646)||storedRoleRetirement(membership)||
     (attaching?role.state!=='retired'||membership.configuration_detached!==true:role.state==='retired'||membership.configuration_detached===true)){
     block('employee-unavailable');continue
    }
    if(detaching){
     if(await roleRetirementOutstanding(db,actor.ownerId,roleId)){block('employee-work-outstanding');continue}
     departing.push(role);employees.push({roleId,version:role.version,state:role.state,pause:false,membership:'detach'});continue
    }
   }
   try{
    const edit=await this.roles.inspectRestoreInTransaction(db,actor.ownerId,roleId,definition,lock,restoredKnowledge.get(roleId),retiringKnowledgeLoads,attaching)
    if(!equal(edit.definition,definition))throw new WorkError('teloa/source-unavailable','历史定义需要迁移后再恢复。')
    edits.push({...edit,...attaching?{attach:true}:{}});employees.push({roleId,version:edit.role.version,state:edit.role.state,pause:edit.pause,...attaching?{membership:'attach'}:{}})
   }catch(error){
    if(!(error instanceof WorkError)||!['teloa/conflict','teloa/forbidden','teloa/source-unavailable','teloa/model-unavailable','teloa/invalid-input'].includes(error.code))throw error
    block(error.details?.reason==='role-work-outstanding'?'employee-work-outstanding':error.code==='teloa/conflict'||error.code==='teloa/forbidden'?'employee-unavailable':'employee-dependency-unavailable')
   }
  }
  employees.sort((a,b)=>a.roleId<b.roleId?-1:1);blockers.sort((a,b)=>a.key<b.key?-1:a.key>b.key?1:a.code<b.code?-1:1)
  const body={comparison:historical,...selection?{selection}:{},employees,...automations?{automationConfiguration:automations.preview}:{},...packages?{packageLayout:packages.plan}:{},...adoptions?{applicationAdoptions:adoptions.effects}:{},...applications?{applicationConfiguration:applications.preview}:{},...business?.preview?{businessConfiguration:business.preview}:{},...skills?{skillAdoptions:skills.previews}:{},...skillVersions?{skillVersions:skillVersions.preview}:{},...knowledge?.previews.length?{knowledgeSelections:knowledge.previews}:{},...packageKnowledge?.length?{packageKnowledgeAdoptions:packageKnowledge.map(p=>p.preview)}:{},blockers}
  return {preview:readTeamConfigurationRestorePreview({...body,previewHash:teamConfigurationHash(body)}),expected:packages?.target??comparison.target.snapshot,edits,departing,...automations?{automations}:{},...packages?{packages}:{},...adoptions?{adoptions}:{},...applications?{applications}:{},...business?{business}:{},...skills?{skills}:{},...skillVersions?{skillVersions}:{},...knowledge?{knowledge}:{},...packageKnowledge?{packageKnowledge}:{}}
 }
 async preview(actor:TeamConfigurationActor,input:unknown):Promise<TeamConfigurationRestorePreview>{
  const request=readTeamConfigurationRestoreRequest(input),db=await this.pool.connect()
  // 工作收口检查会短暂持有回执共享锁；预览只读取，但不能使用 PostgreSQL READ ONLY。
  // 可重复读保持各层与员工状态来自同一视图，确认时另取团队/员工写锁重新检查。
  try{await db.query('begin isolation level repeatable read');const {preview}=await this.prepare(db,actor,request);await db.query('commit');return preview}
  catch(error){await db.query('rollback').catch(()=>{});throw error}finally{db.release()}
 }
 private async receipt(db:PoolClient,actor:TeamConfigurationActor,request:TeamConfigurationRestoreConfirm):Promise<TeamConfigurationRestoreReceipt|undefined>{
  const row=(await db.query('select * from teloa_team_configuration_restores where owner_id=$1 and request_id=$2',[actor.ownerId,request.requestId])).rows[0];if(!row)return
  let receipt:TeamConfigurationRestoreReceipt
  try{
   const saved=readTeamConfigurationRestoreConfirm(row.request_spec);receipt=readTeamConfigurationRestoreReceipt(row.receipt);const {receiptHash,...body}=receipt
   if(row.request_hash!==teamConfigurationHash(saved)||row.receipt_hash!==receiptHash||receiptHash!==teamConfigurationHash(body)||!equal(receipt.request,saved)||receipt.ownerId!==actor.ownerId||saved.requestId!==row.request_id||saved.scope!==row.scope||saved.version!==row.target_version||receipt.result.version!==row.result_version||receipt.result.createdAt!==new Date(row.created_at).toISOString())throw corrupt()
  }catch{throw corrupt()}
  if(!equal(receipt.request,request))throw new WorkError('teloa/conflict','同一恢复请求不能更换团队、目标或确认内容。')
  const target=await this.revisions.getInTransaction(db,actor,{scope:request.scope,version:request.version}),result=await this.revisions.getInTransaction(db,actor,{scope:request.scope,version:receipt.result.version})
  const baseline=receipt.packageLayout?.base??receipt.selectionBase
  if(baseline&&!equal(baseline,await this.revisions.getInTransaction(db,actor,{scope:request.scope,version:baseline.version})))throw corrupt()
  if(!equal(target,receipt.target)||!equal(result,receipt.result))throw corrupt();return receipt
 }
 async confirm(actor:TeamConfigurationActor,input:unknown):Promise<TeamConfigurationRestoreReceipt>{
  const request=readTeamConfigurationRestoreConfirm(input)
  const authority=this.authority
  if(!authority)throw new WorkError('teloa/forbidden','恢复团队配置需要本人明确确认。')
  if(request.selection)Object.freeze(request.selection)
  const seal=await authority.authorize(actor,Object.freeze(request));seal.assertCurrent();const db=await this.pool.connect()
  try{
   await db.query('begin')
   await db.query('select pg_advisory_xact_lock(hashtextextended($1,0))',[JSON.stringify(['team-configuration-restore',actor.ownerId,request.requestId])])
   const previous=await this.receipt(db,actor,request)
   if(previous){await authority.assertCurrentInTransaction?.(db);seal.assertCurrent();await db.query('commit');return previous}
   // 完整配置恢复与直接采用共用生命周期准入：等待归档时不能更换卸载目标，
   // 已归档时允许准备配置，但此操作不恢复接单。先于配置、加载和员工锁取得。
   await assertTeamLoadChange(db,actor.ownerId,request.scope)
   const {requestId:_,previewHash:__,...target}=request,outer=await beginTeamConfigurationChange(db,actor.ownerId,[request.scope])
   await authority.assertCurrentInTransaction?.(db)
   const {preview,expected,edits,departing,business,skills,skillVersions,knowledge,packageKnowledge,applications,adoptions,packages,automations}=await this.prepare(db,actor,target,true,outer)
   if(preview.previewHash!==request.previewHash)throw stale()
   if(preview.blockers.length)throw new WorkError('teloa/conflict','恢复计划仍有未解决项，当前配置保持不变。')
   if(!preview.comparison.differences.length)throw new WorkError('teloa/conflict','当前配置内容已相同，无需再次恢复。')
   const leases:WorkAccessLease[]=[seal],pausedRoleIds:string[]=[]
   for(const role of [...edits.map(edit=>edit.role),...departing]){leases.push(await workAccess.authorize({kind:'capability',capability:'people',ownerId:actor.ownerId,sessionId:null,objectId:role.id,operation:'edit'}));seal.assertCurrent()}
   if(automations)for(const plan of automations.preview.plans)leases.push(await workAccess.authorize({kind:'capability',capability:'automation',ownerId:actor.ownerId,sessionId:null,objectId:plan.planId,operation:'edit'}))
   if(packages){for(const lease of leases)lease.assertCurrent();await this.packages!.applyInTransaction(db,actor,packages,request.requestId,outer,this.identity.now())}
   if(automations&&!packages?.automations){for(const lease of leases)lease.assertCurrent();await this.automations.applyInTransaction(db,actor.ownerId,automations,request.requestId,this.identity.now())}
   const applicationPauses=applications?.preview.employees.filter(e=>e.pause)??[]
   for(const role of applicationPauses){leases.push(await workAccess.authorize({kind:'capability',capability:'people',ownerId:actor.ownerId,sessionId:null,objectId:role.roleId,operation:'edit'}));for(const lease of leases)lease.assertCurrent();await this.lifecycle.changeInTransaction(db,actor.ownerId,{roleId:role.roleId,expectedVersion:role.version,action:'pause',reason:'恢复应用连接配置'});pausedRoleIds.push(role.roleId)}
   if(applications){for(const lease of leases)lease.assertCurrent();await this.applications!.applyInTransaction(db,actor.ownerId,applications)}
   if(adoptions){for(const lease of leases)lease.assertCurrent();await this.adoptions!.applyInTransaction(db,actor.ownerId,adoptions)}
   if(business){for(const lease of leases)lease.assertCurrent();await this.business!.applyInTransaction(db,actor,business,outer)}
   if(skills){for(const lease of leases)lease.assertCurrent();await this.skills!.applyTeamRestorationInTransaction(db,actor.ownerId,request.requestId,skills)}
   if(skillVersions){for(const lease of leases)lease.assertCurrent();await applyPackageSkills(db,actor.ownerId,[],skillVersions)}
   if(packageKnowledge)for(const change of packageKnowledge){for(const lease of leases)lease.assertCurrent();await this.packageKnowledge!.applyInTransaction(db,actor.ownerId,change)}
   if(knowledge){for(const lease of leases)lease.assertCurrent();await this.knowledge!.applyInTransaction(db,actor.ownerId,knowledge)}
   for(const role of departing){
    for(const lease of leases)lease.assertCurrent()
    await this.lifecycle.changeConfigurationMembershipInTransaction(db,actor.ownerId,request.scope,role,'detach',outer)
   }
   for(const edit of edits){
    for(const lease of leases)lease.assertCurrent()
    let role=edit.role
    if(edit.attach){role=await this.lifecycle.changeConfigurationMembershipInTransaction(db,actor.ownerId,request.scope,role,'attach',outer);pausedRoleIds.push(role.id)}
    else if(pausedRoleIds.includes(role.id)){const current=(await db.query('select * from teloa_roles where owner_id=$1 and id=$2',[actor.ownerId,role.id])).rows[0];if(!current)throw corrupt();role=readStoredRole(current)}
    if(edit.pause&&!pausedRoleIds.includes(role.id)){role=(await this.lifecycle.changeInTransaction(db,actor.ownerId,{roleId:role.id,expectedVersion:role.version,action:'pause',reason:'恢复团队配置'})).role;pausedRoleIds.push(role.id)}
    await this.roles.editInTransaction(db,actor.ownerId,{roleId:role.id,expectedVersion:role.version,expectedProfile:{name:role.name,...role.avatarKey?{avatarKey:role.avatarKey}:{}},fields:edit.definition},outer,edit.historicalKnowledge)
   }
   const after=await readTeamConfigurationCompositionInTransaction(db,actor.ownerId,request.scope),remaining=compareTeamConfiguration(after,expected)
   if(remaining.differences.length||remaining.unrecordedLayers.length)throw new WorkError('teloa/conflict','未能完整恢复所选配置，已保留原配置。')
   const [result]=await finishTeamConfigurationChange(db,outer,{kind:request.selection?'configuration-restore-selection':'configuration-restore',requestId:request.requestId,
    ...(authority.conversation?{conversation:authority.conversation}:{})},this.identity.now());if(!result)throw corrupt()
   const selectionBase=request.selection&&!packages?await this.revisions.getInTransaction(db,actor,{scope:request.scope,version:result.version-1}):undefined
   if(selectionBase&&!equal(selectionBase.snapshot,preview.comparison.current))throw corrupt()
   const attached=edits.filter(edit=>edit.attach).map(edit=>edit.role.id).sort(),detached=departing.map(role=>role.id).sort()
   const body={ownerId:actor.ownerId,request,target:preview.comparison.target,result,base:{revisionHash:selectionBase?.hash??preview.comparison.currentRevisionHash,snapshotHash:teamConfigurationHash(preview.comparison.current)},pausedRoleIds:pausedRoleIds.sort(),...attached.length||detached.length?{employeeMembership:{attached,detached}}:{},...packages?{packageLayout:{base:packages.base,plan:packages.plan}}:{},...selectionBase?{selectionBase}:{}},receipt=readTeamConfigurationRestoreReceipt({...body,receiptHash:teamConfigurationHash(body)})
   await db.query('insert into teloa_team_configuration_restores values($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)',[actor.ownerId,request.requestId,request.scope,request.version,result.version,JSON.stringify(request),teamConfigurationHash(request),JSON.stringify(receipt),receipt.receiptHash,result.createdAt])
   await authority.assertCurrentInTransaction?.(db)
   for(const lease of leases)lease.assertCurrent();await db.query('commit');return receipt
  }catch(error){await db.query('rollback').catch(()=>{});throw error}finally{db.release()}
 }
}
