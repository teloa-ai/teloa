import {isStandaloneIndustryWork,readStandaloneWorkEmployee} from './standalone-industry-work.ts'
import {assertUnrestrictedWorkOutput} from './business-record-provenance.ts'
import {planSelectedLoad,readPlanIndustrySelection} from './plan-industry-selection.ts'
import type {WorkAccessLease} from './work-access.ts'
import {initializeTeamConfigurationRevisions,beginTeamConfigurationChangeForLoads,finishTeamConfigurationChange} from './team-configuration-revisions.ts'
import {createHash} from 'node:crypto'
import type {Pool,PoolClient} from 'pg'
import {WorkError,isRecord,readScheduleTrigger,readRolePlanDraftFields,type ScheduleTrigger} from '@teloa/contract'
import {planNotificationPolicies,readStoredPlan,type PersistentPlan,type PlanNotificationPolicy,type PlanService} from './plans.ts'
import type {IndustryPlanSnapshot,IndustryPlanSource} from './industry-plan-source.ts'
import type {IndustryLoadManagement} from './industry-loads.ts'

export type IndustryPlanRecord=IndustryPlanSnapshot&{planId:string;ownerId:string;requestId:string;goal:string;delivery:string;notificationPolicy?:PlanNotificationPolicy;selectedTrigger:ScheduleTrigger;createdRole:{roleId:string;roleVersion:number};createdAt:string}
type CurrentIndustryPlanRecord=IndustryPlanRecord&{notificationPolicy:PlanNotificationPolicy}
export type IndustryPlanPage={items:(IndustryPlanRecord&{selection?:import('@teloa/contract').IndustryPlanSelection})[]}
const uuid=(v:unknown):v is string=>typeof v==='string'&&/^[a-f0-9]{8}-[a-f0-9]{4}-[1-8][a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i.test(v),invalid=()=>new WorkError('teloa/invalid-input','行业持续计划请求格式不正确。'),corrupt=()=>new WorkError('teloa/storage-corrupt','行业持续计划来源记录损坏，已停止读取。')
const exact=(v:unknown,keys:readonly string[])=>{if(!isRecord(v)||Object.keys(v).some(k=>!keys.includes(k)))throw invalid();return v}
const forbidden=()=>new WorkError('teloa/forbidden','只能操作当前业务的持续计划。')
const triggerTuple=(v:ScheduleTrigger)=>[v.kind,v.cadence,v.weekday,v.time,v.timezone]
const workTuple=(v:IndustryPlanRecord['work'])=>[v.loadId,v.itemInstanceId,v.itemLocalId,v.contentId,v.contentHash,v.templateId,v.templateVersion,v.fileHash,v.title,v.method,v.requirements,v.output,v.skills.map(x=>[x.id,x.title,x.version]),v.scope]
const digest=(v:IndustryPlanRecord)=>createHash('sha256').update(JSON.stringify([v.planId,v.ownerId,v.requestId,v.loadId,v.itemInstanceId,v.itemLocalId,v.contentId,v.contentHash,v.planVersion,v.planFileHash,v.title,workTuple(v.work),v.dataScope,triggerTuple(v.trigger),v.scope,v.goal,v.delivery,...(v.notificationPolicy===undefined?[]:[v.notificationPolicy]),triggerTuple(v.selectedTrigger),[v.createdRole.roleId,v.createdRole.roleVersion],v.createdAt,...v.resourceId===undefined?[]:[v.resourceId]])).digest('hex')
const recordKeys=['planId','ownerId','requestId','loadId','itemInstanceId','itemLocalId','contentId','contentHash','planVersion','planFileHash','title','work','dataScope','trigger','scope','goal','delivery','notificationPolicy','selectedTrigger','createdRole','createdAt'] as const
const legacyRecordKeys=recordKeys.filter(key=>key!=='notificationPolicy')
function validWork(v:unknown,p:IndustryPlanRecord){const stable=(x:unknown)=>typeof x==='string'&&/^[a-zA-Z0-9][a-zA-Z0-9-]{0,119}$/.test(x),semver=(x:unknown)=>typeof x==='string'&&x.length<=80&&/^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?(?:\+[0-9A-Za-z.-]+)?$/.test(x);if(!isRecord(v)||Object.keys(v).length!==14||Object.keys(v).some(k=>!['loadId','itemInstanceId','itemLocalId','contentId','contentHash','templateId','templateVersion','fileHash','title','method','requirements','output','skills','scope'].includes(k))||v.loadId!==p.loadId||!uuid(v.contentId)||typeof v.contentHash!=='string'||!/^[a-f0-9]{64}$/.test(v.contentHash)||v.contentId===p.contentId&&v.contentHash!==p.contentHash||v.scope!==p.scope||v.itemInstanceId===p.itemInstanceId||!uuid(v.itemInstanceId)||!stable(v.itemLocalId)||!stable(v.templateId)||!semver(v.templateVersion)||typeof v.fileHash!=='string'||!/^[a-f0-9]{64}$/.test(v.fileHash)||typeof v.title!=='string'||!v.title.trim()||v.title.length>120||typeof v.method!=='string'||!v.method.trim()||v.method.length>2000||!Array.isArray(v.requirements)||v.requirements.length<1||v.requirements.length>100||v.requirements.some(x=>typeof x!=='string'||!x.trim()||x.length>500)||typeof v.output!=='string'||!v.output.trim()||v.output.length>2000||!Array.isArray(v.skills)||v.skills.length>100||v.skills.some(x=>!isRecord(x)||Object.keys(x).length!==3||Object.keys(x).some(k=>!['id','title','version'].includes(k))||!stable(x.id)||typeof x.title!=='string'||!x.title.trim()||x.title.length>120||!semver(x.version)))throw Error()}
export async function initializeIndustryPlans(pool:Pool){await pool.query(`create unique index if not exists teloa_plans_identity_owner on teloa_plans(id,owner_id);create table if not exists teloa_industry_plan_sources(plan_id uuid primary key,owner_id text not null,request_id uuid not null,request_spec jsonb not null check(jsonb_typeof(request_spec)='object'),source_snapshot jsonb not null check(jsonb_typeof(source_snapshot)='object'),snapshot_digest text not null check(snapshot_digest ~ '^[0-9a-f]{64}$'),created_at timestamptz not null,unique(owner_id,request_id),foreign key(plan_id,owner_id) references teloa_plans(id,owner_id))`);await initializeTeamConfigurationRevisions(pool)}
export function readIndustryPlanRecord(row:Record<string,unknown>):IndustryPlanRecord{
  try{
   const raw=row.source_snapshot
   if(!isRecord(raw))throw Error()
   const legacy=!Object.hasOwn(raw,'notificationPolicy'),hasResourceId=Object.hasOwn(raw,'resourceId')
   const keys=[...(legacy?legacyRecordKeys:recordKeys),...(hasResourceId?['resourceId']:[])]
   if(Object.keys(raw).length!==keys.length||Object.keys(raw).some(key=>!keys.includes(key as never)))throw Error()
   const value=raw as unknown as IndustryPlanRecord
   if(!uuid(value.planId)||!uuid(value.requestId)||value.planId!==row.plan_id||value.ownerId!==row.owner_id||value.requestId!==row.request_id||!(row.created_at instanceof Date)||value.createdAt!==row.created_at.toISOString()||digest(value)!==row.snapshot_digest||!uuid(value.loadId)||!uuid(value.itemInstanceId)||!uuid(value.contentId)||typeof value.itemLocalId!=='string'||!/^[a-zA-Z0-9][a-zA-Z0-9-]{0,119}$/.test(value.itemLocalId)||typeof value.planVersion!=='string'||value.planVersion.length>80||!/^[a-f0-9]{64}$/.test(value.contentHash)||!/^[a-f0-9]{64}$/.test(value.planFileHash)||typeof value.title!=='string'||!value.title||typeof value.dataScope!=='string'||!value.dataScope||typeof value.scope!=='string'||!value.scope||typeof value.goal!=='string'||!value.goal||typeof value.delivery!=='string'||!value.delivery||!isRecord(value.createdRole)||!uuid(value.createdRole.roleId)||!Number.isSafeInteger(value.createdRole.roleVersion)||value.createdRole.roleVersion<1)throw Error()
   if(hasResourceId&&(typeof value.resourceId!=='string'||!/^[a-zA-Z0-9][a-zA-Z0-9-]{0,119}$/.test(value.resourceId)||value.resourceId===value.itemLocalId))throw Error()
   if(!legacy&&!planNotificationPolicies.some(policy=>policy===value.notificationPolicy))throw Error()
   validWork(value.work,value);readScheduleTrigger(value.trigger);readScheduleTrigger(value.selectedTrigger)
   const spec=row.request_spec,planSpec=row.plan_request_spec,planSource=row.plan_source,current=row.plan_current_definition
   if(!isRecord(spec)||!isRecord(planSpec)||!isRecord(planSpec.fields)||!isRecord(planSource)||!isRecord(current))throw Error()
   readRolePlanDraftFields({...current,notificationPolicy:current.notificationPolicy??'attention',expectedRoleVersion:value.createdRole.roleVersion})
   const originalPolicy=planSpec.fields.notificationPolicy,planHasPolicy=Object.hasOwn(planSpec.fields,'notificationPolicy'),currentHasPolicy=Object.hasOwn(current,'notificationPolicy'),storedPolicy=row.plan_notification_policy
   const edited=Number.isSafeInteger(row.plan_config_version)&&Number(row.plan_config_version)>1
   const currentPolicyMatches=!currentHasPolicy&&storedPolicy===null||currentHasPolicy&&planNotificationPolicies.some(policy=>policy===storedPolicy)&&current.notificationPolicy===storedPolicy
   const legacyPlanPolicyMatches=(!planHasPolicy||planNotificationPolicies.some(policy=>policy===originalPolicy))&&currentPolicyMatches&&(edited||!planHasPolicy&&!currentHasPolicy||planSpec.fields.notificationPolicy===storedPolicy)
   const policyMatches=legacy
    ? !Object.hasOwn(spec,'notificationPolicy')&&legacyPlanPolicyMatches
    : spec.notificationPolicy===value.notificationPolicy&&planSpec.fields.notificationPolicy===value.notificationPolicy&&currentPolicyMatches&&(edited||storedPolicy===value.notificationPolicy)
   if(!policyMatches||spec.loadId!==value.loadId||spec.itemInstanceId!==value.itemInstanceId||spec.goal!==value.goal||spec.delivery!==value.delivery||spec.roleId!==value.createdRole.roleId||spec.expectedRoleVersion!==value.createdRole.roleVersion||JSON.stringify(spec.trigger)!==JSON.stringify(value.selectedTrigger))throw Error()
   if(row.plan_request_id!==value.requestId||planSpec.fields.title!==value.title||planSpec.fields.goal!==value.goal||planSpec.fields.scope!==value.scope||planSpec.fields.dataScope!==value.dataScope||planSpec.fields.delivery!==value.delivery||planSpec.fields.roleId!==value.createdRole.roleId||planSpec.fields.expectedRoleVersion!==value.createdRole.roleVersion||JSON.stringify(planSpec.fields.trigger)!==JSON.stringify(value.selectedTrigger)||planSource.kind!=='market-content'||planSource.contentId!==value.contentId||planSource.contentHash!==value.contentHash||planSource.resourceId!==(value.resourceId??value.itemLocalId)||planSource.resourceVersion!==value.planVersion||current.scope!==value.scope||current.roleId!==value.createdRole.roleId||!edited&&(current.title!==value.title||current.goal!==value.goal||current.dataScope!==value.dataScope||current.delivery!==value.delivery||JSON.stringify(current.trigger)!==JSON.stringify(value.selectedTrigger)))throw Error()
   return value
  }catch{throw corrupt()}
 }
export class IndustryPlanService{
 private readonly pool:Pool;private readonly identity:{now:()=>string};private readonly sourceReader:Pick<IndustryPlanSource,'read'|'assertModelsReady'>;private readonly plans:Pick<PlanService,'createInTransaction'>
 constructor(pool:Pool,identity:{now:()=>string},sourceReader:Pick<IndustryPlanSource,'read'|'assertModelsReady'>,plans:Pick<PlanService,'createInTransaction'>){this.pool=pool;this.identity=identity;this.sourceReader=sourceReader;this.plans=plans}
 private async record(db:Pool|PoolClient,owner:string,planId:string){const row=(await db.query('select s.*,p.request_id plan_request_id,p.request_spec plan_request_spec,p.source plan_source,p.definition plan_current_definition,p.notification_policy plan_notification_policy,p.config_version plan_config_version from teloa_industry_plan_sources s join teloa_plans p on p.id=s.plan_id and p.owner_id=s.owner_id where s.plan_id=$1 and s.owner_id=$2',[planId,owner])).rows[0];return row?readIndustryPlanRecord(row):null}
 async preview(owner:string,input:unknown,management?:IndustryLoadManagement){
  const value=exact(input,['loadId','itemInstanceId']);if(!uuid(value.loadId)||!uuid(value.itemInstanceId))throw invalid()
  await management?.assertCurrent()
  const snapshot=await this.sourceReader.read(owner,value.loadId.toLowerCase(),value.itemInstanceId.toLowerCase(),undefined,management?.scope)
  await management?.assertCurrent()
  return snapshot
 }
 async source(owner:string,input:unknown,management?:IndustryLoadManagement){
  if(typeof owner!=='string'||!owner)throw new WorkError('teloa/forbidden','需要有效的本人身份。')
  const value=exact(input,['planId']);if(!uuid(value.planId))throw invalid()
  await management?.assertCurrent()
  if(!(await this.pool.query('select id from teloa_plans where id=$1 and owner_id=$2 and ($3::text is null or scope=$3)',[value.planId,owner,management?.scope??null])).rows[0])throw forbidden()
  const source=await this.record(this.pool,owner,value.planId.toLowerCase())
  if(management&&source&&source.scope!==management.scope)throw forbidden()
  await management?.assertCurrent()
  return source
 }
 async list(owner:string,input:unknown):Promise<IndustryPlanPage>{if(typeof owner!=='string'||!owner)throw new WorkError('teloa/forbidden','需要有效的本人身份。');const value=exact(input,['loadId']);if(value.loadId!==undefined&&!uuid(value.loadId))throw invalid();const rows=(await this.pool.query(`select s.*,p.industry_selection,p.request_id plan_request_id,p.request_spec plan_request_spec,p.source plan_source,p.definition plan_current_definition,p.notification_policy plan_notification_policy,p.config_version plan_config_version from teloa_industry_plan_sources s join teloa_plans p on p.id=s.plan_id and p.owner_id=s.owner_id where s.owner_id=$1 and ($2::text is null or ${planSelectedLoad()}=$2::text) order by s.created_at,s.plan_id`,[owner,value.loadId??null])).rows;return {items:rows.map(row=>{const source=readIndustryPlanRecord(row),selected=readPlanIndustrySelection({id:row.plan_id,owner_id:row.owner_id,source:row.plan_source,industry_selection:row.industry_selection});if(selected&&selected.snapshotDigest!==row.snapshot_digest)throw corrupt();return {...source,...selected?{selection:{loadId:selected.loadId,itemInstanceId:selected.itemInstanceId}}:{}}})}}
 async executionContextInTransaction(db:PoolClient,owner:string,taskId:string){const row=(await db.query(`select s.*,p.request_id plan_request_id,p.request_spec plan_request_spec,p.source plan_source,p.definition plan_current_definition,p.notification_policy plan_notification_policy,p.config_version plan_config_version from teloa_tasks t join teloa_plan_occurrences o on o.task_request_id=t.request_id and o.owner_id=t.owner_id join teloa_industry_plan_sources s on s.plan_id=o.plan_id and s.owner_id=o.owner_id join teloa_plans p on p.id=s.plan_id and p.owner_id=s.owner_id where t.id=$1 and t.owner_id=$2`,[taskId,owner])).rows[0];if(!row)return undefined;const source=readIndustryPlanRecord(row);await this.sourceReader.assertModelsReady(owner,source,db);return {sourceDigest:row.snapshot_digest as string,method:source.work.method,requirements:source.work.requirements,output:source.work.output,skills:source.work.skills}}
 async create(owner:string,input:unknown,management?:IndustryLoadManagement):Promise<{plan:PersistentPlan;source:IndustryPlanRecord}>{return this.createWithState(owner,input,false,management)}
 /** 仅宿主完整方案准备调用：真实员工保持暂停，计划也只保存为暂停态。RPC create 不接收此选项。 */
 async createPaused(owner:string,input:unknown):Promise<{plan:PersistentPlan;source:IndustryPlanRecord}>{return this.createWithState(owner,input,true)}
 private async createWithState(owner:string,input:unknown,pausedEmployeeDraft:boolean,management?:IndustryLoadManagement):Promise<{plan:PersistentPlan;source:IndustryPlanRecord}>{
  if(typeof owner!=='string'||!owner)throw new WorkError('teloa/forbidden','需要有效的本人身份。')
  const value=exact(input,['requestId','loadId','itemInstanceId','goal','delivery','notificationPolicy','trigger','roleId','expectedRoleVersion'])
  if(!uuid(value.requestId)||!uuid(value.loadId)||!uuid(value.itemInstanceId)||!uuid(value.roleId)||!Number.isSafeInteger(value.expectedRoleVersion)||Number(value.expectedRoleVersion)<1||typeof value.goal!=='string'||!value.goal.trim()||value.goal.length>8000||typeof value.delivery!=='string'||!value.delivery.trim()||value.delivery.length>8000||!planNotificationPolicies.some(policy=>policy===value.notificationPolicy))throw invalid()
  let trigger:ScheduleTrigger
  try{trigger=readScheduleTrigger(value.trigger)}catch{throw invalid()}
  const requestId=value.requestId.toLowerCase(),loadId=value.loadId.toLowerCase(),itemInstanceId=value.itemInstanceId.toLowerCase(),roleId=value.roleId.toLowerCase(),notificationPolicy=value.notificationPolicy as PlanNotificationPolicy
  const spec={loadId,itemInstanceId,goal:value.goal.trim(),delivery:value.delivery.trim(),notificationPolicy,trigger,roleId,expectedRoleVersion:value.expectedRoleVersion as number}
  await management?.assertCurrent()
  const db=await this.pool.connect()
  try{
   await db.query('begin')
   if(management&&!(await db.query('select 1 from teloa_industry_loads where owner_id=$1 and id=$2 and scope=$3',[owner,loadId,management.scope])).rowCount)throw forbidden()
   const configurationChange=await beginTeamConfigurationChangeForLoads(db,owner,[loadId]),finalChecks:WorkAccessLease[]=[]
   await db.query('select pg_advisory_xact_lock(hashtextextended($1,0))',[JSON.stringify(['plan-create',owner,requestId])])
   const prior=(await db.query(`select s.*,s.request_spec=$3::jsonb same_request,p.request_id plan_request_id,p.request_spec plan_request_spec,p.source plan_source,
    p.definition plan_current_definition,p.notification_policy plan_notification_policy,p.config_version plan_config_version
    from teloa_industry_plan_sources s join teloa_plans p on p.id=s.plan_id and p.owner_id=s.owner_id
    where s.owner_id=$1 and s.request_id=$2`,[owner,requestId,JSON.stringify(spec)])).rows[0]
   if(prior){
    if(!prior.same_request)throw new WorkError('teloa/conflict','同一请求不能创建不同的行业持续计划。')
    const source=readIndustryPlanRecord(prior),planRow=(await db.query('select * from teloa_plans where id=$1 and owner_id=$2',[source.planId,owner])).rows[0]
    if(!planRow)throw corrupt()
    const plan=readStoredPlan(planRow)
    if(management&&(source.scope!==management.scope||plan.scope!==management.scope))throw forbidden()
    await management?.assertCurrent(db)
    await db.query('commit')
    return {plan,source}
   }
   if((await db.query('select id from teloa_plans where owner_id=$1 and request_id=$2',[owner,requestId])).rows[0])throw new WorkError('teloa/conflict','该请求已被普通持续计划使用。')
   if(management?.sessionId)await assertUnrestrictedWorkOutput(db,owner,management.sessionId)
   const snapshot=await this.sourceReader.read(owner,loadId,itemInstanceId,db,management?.scope)
   if(await isStandaloneIndustryWork(db,owner,snapshot.scope,loadId,itemInstanceId))await readStandaloneWorkEmployee(db,owner,snapshot.scope,roleId)
   else{
    const linked=await db.query(`select i.role_id from teloa_industry_loads l cross join lateral jsonb_array_elements(l.relations) relation
     join teloa_industry_load_items ri on ri.load_id=l.id and ri.kind='role' and ri.instance_id=(relation->>'from')::uuid
     join teloa_industry_role_instances i on i.owner_id=l.owner_id and i.item_instance_id=coalesce(ri.carried_from,ri.instance_id)
     join teloa_roles role on role.id=i.role_id and role.owner_id=i.owner_id and role.request_id=i.downstream_request_id and role.request_spec=i.definition
     where l.id=$1 and l.owner_id=$2 and relation->>'kind'='role-work' and relation->>'to'=$3 and i.role_id=$4`,[loadId,owner,itemInstanceId,roleId])
    if(!linked.rows[0])throw new WorkError('teloa/conflict','负责员工不是该行业持续计划关联的真实员工。')
   }
   const plan=await this.plans.createInTransaction(db,owner,{
    requestId,fields:{title:snapshot.title,goal:spec.goal,scope:snapshot.scope,dataScope:snapshot.dataScope,delivery:spec.delivery,roleId,expectedRoleVersion:spec.expectedRoleVersion,trigger,notificationPolicy},
    source:{kind:'market-content',contentId:snapshot.contentId,contentHash:snapshot.contentHash,resourceId:snapshot.resourceId??snapshot.itemLocalId,resourceVersion:snapshot.planVersion},
   },undefined,{...(pausedEmployeeDraft?{pausedEmployeeDraft:true as const}:{}),configurationChange,finalChecks})
   const createdAt=this.identity.now(),source:CurrentIndustryPlanRecord={...snapshot,planId:plan.id,ownerId:owner,requestId,goal:spec.goal,delivery:spec.delivery,notificationPolicy,selectedTrigger:trigger,createdRole:{roleId,roleVersion:spec.expectedRoleVersion},createdAt}
   await db.query('insert into teloa_industry_plan_sources values($1,$2,$3,$4,$5,$6,$7)',[plan.id,owner,requestId,JSON.stringify(spec),JSON.stringify(source),digest(source),createdAt])
   await finishTeamConfigurationChange(db,configurationChange,{kind:'plan-create',requestId},createdAt)
   await management?.assertCurrent(db)
   for(const check of finalChecks)check.assertCurrent()
   await db.query('commit')
   return {plan,source}
  }catch(error){await db.query('rollback');throw error}finally{db.release()}
 }
}
