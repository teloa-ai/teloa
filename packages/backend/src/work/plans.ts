import {activateRestoredPlan} from './plan-configuration-activation.ts'
import {initializeTeamConfigurationRevisions,beginTeamConfigurationChange,finishTeamConfigurationChange,assertTeamConfigurationChangeScopes,teamConfigurationPlanScopes,type TeamConfigurationChangeSet} from './team-configuration-revisions.ts'
import type {Pool,PoolClient} from 'pg'
import type {IndustryLoadManagement} from './industry-loads.ts'
import {assertUnrestrictedWorkOutput} from './business-record-provenance.ts'
import {readOwnerPlanSource,readStoredOwnerPlan,createOwnerPlan,changeOwnerPlan,configureOwnerPlan} from './owner-plans.ts'
import type {OwnerPlanAuthority,OwnerPlanGrant} from './owner-plan-authority.ts'
import type {OwnerPlanFields,WorkExecutor} from '@teloa/contract'
import {WorkError,isRecord,roleWriteDefinition,readScheduleTrigger,roleSupportsScope,taskDefinition,readTaskCompletionPolicy,type TaskCompletionPolicy,type ScheduleTrigger} from '@teloa/contract'
import type {MarketContent} from '../market/content-store.ts'
import {assertBusinessScopeRegistered} from './business-scopes.ts'
import {workAccess,combineWorkAccessLeases,type WorkAccessLease} from './work-access.ts'
import {readStoredRole} from './roles.ts'
import {assertRoleWorkRole,authorizeOwnerWork,type OwnerWorkAuthority} from './twin-execution-consents.ts'
import type {BusinessWorkSourceReader} from './business-work-event-source.ts'
import {configurePlanWork} from './plan-work-configuration.ts'
import {readPlanWorkDefinition,type PlanWorkDefinition} from '@teloa/contract'
import {authorizePlanGroupReport} from './plan-group-report.ts'
import {authorizeRoleTaskAssignment} from './role-task-authorization.ts'
import {initializePlanConfigurationRestorations,readStoredPlanConfigurationRestoration,storedPlanConfigurationRestoration} from './plan-configuration-restoration.ts'
import {initializePlanRecoveryBoundaries,recordPlanRecovery} from './plan-recovery-boundary.ts'
import {readPlanIndustrySelection,PlanIndustrySelectionVerifier,planIndustrySource} from './plan-industry-selection.ts'
import {initializePlanTriggerRetirements,readStoredPlanTriggerRetirement,storedPlanTriggerRetirement,assertPlanAcceptsNewTriggers} from './plan-trigger-retirement.ts'

export const planNotificationPolicies=['always','attention','failure','silent'] as const
export type PlanNotificationPolicy=typeof planNotificationPolicies[number]
type PlanFieldValues={groupId?:string|null;title:string;goal:string;scope:string;dataScope:string;delivery:string;roleId:string;trigger:ScheduleTrigger;completionPolicy?:TaskCompletionPolicy}
export type PlanFields=PlanFieldValues&{notificationPolicy:PlanNotificationPolicy}
export type PlanUpdateFields=Pick<PlanFields,'title'|'goal'|'dataScope'|'delivery'|'trigger'|'notificationPolicy'|'completionPolicy'|'groupId'>
type StoredPlanFields=PlanFieldValues&{notificationPolicy?:PlanNotificationPolicy}
export type PlanSource={kind:'method-reuse';artifactId:string;version:number;basisHash:string;taskId?:string;acceptedSource?:{sessionId:string;messageId:string;messageSeq:number;requestId:string}}|{kind:'manual';sessionId?:string}|{kind:'market-content';contentId:string;contentHash:string;resourceId:string;resourceVersion:string}|{kind:'system-digest';roleId:string}
type PlanRecord={configurationRestoration?:import('@teloa/contract').PlanConfigurationRestoration;triggerRetirement?:import('@teloa/contract').PlanTriggerRetirement;workDefinition?:PlanWorkDefinition;id:string;ownerId:string;source:PlanSource;version:number;configVersion:number;state:'paused'|'active'|'archived';archivedReason:string|null;archivedAt:string|null;createdAt:string;updatedAt:string}
export type PersistentPlan=PlanRecord&((StoredPlanFields&{roleVersion:number;executor?:never;ownerGrant?:never})|(OwnerPlanFields&{roleVersion:null;executor:Extract<WorkExecutor,{kind:'owner'}>;ownerGrant:OwnerPlanGrant}))
export type PlanMarketSources={get:(actor:{ownerId:string;kind:'human'},input:{contentId:string})=>Promise<MarketContent>;getInTransaction?:(client:PoolClient,actor:{ownerId:string;kind:'human'},input:{contentId:string})=>Promise<MarketContent>}

const uuid=(value:unknown):value is string=>typeof value==='string'&&/^[a-f0-9]{8}-[a-f0-9]{4}-[1-8][a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i.test(value)
const semver=(value:unknown):value is string=>typeof value==='string'&&value.length<=80&&/^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?(?:\+[0-9A-Za-z.-]+)?$/.test(value)
const hash=(value:unknown):value is string=>typeof value==='string'&&/^[0-9a-f]{64}$/.test(value)
const stableId=(value:unknown):value is string=>typeof value==='string'&&/^[a-zA-Z0-9][a-zA-Z0-9-]{0,119}$/.test(value)
const invalid=()=>new WorkError('teloa/invalid-input','持续计划请求包含未知字段或格式不正确。')
const corrupt=()=>new WorkError('teloa/storage-corrupt','持续计划记录或固定回执损坏，已停止读取。')
const object=(value:unknown,keys:readonly string[]):Record<string,unknown>=>{if(!isRecord(value)||Object.keys(value).some(key=>!keys.includes(key)))throw invalid();return value}
const text=(value:unknown,max:number):string=>{if(typeof value!=='string'||!value.trim()||value.length>max)throw invalid();return value.trim()}
const owner=(value:string):void=>{if(typeof value!=='string'||!value.trim()||value.length>128)throw new WorkError('teloa/forbidden','需要有效的本人身份。')}
const stamp=(value:unknown):string=>{if(!(value instanceof Date)||!Number.isFinite(value.getTime()))throw corrupt();return value.toISOString()}

function source(value:unknown):PlanSource{
 if(!isRecord(value)||typeof value.kind!=='string')throw invalid()
 if(value.kind==='method-reuse')return readOwnerPlanSource(value)
 if(value.kind==='manual'){const row=object(value,['kind','sessionId']);if(Object.hasOwn(row,'sessionId')&&(typeof row.sessionId!=='string'||! /^[a-zA-Z0-9_-]{1,128}$/.test(row.sessionId)))throw invalid();return {kind:'manual',...(typeof row.sessionId==='string'?{sessionId:row.sessionId}:{})}}
 // Auto Dream 的系统计划由服务端自建，roleId 必须与计划负责岗位一致。
 if(value.kind==='system-digest'){const row=object(value,['kind','roleId']);if(!uuid(row.roleId))throw invalid();return {kind:'system-digest',roleId:row.roleId}}
 if(value.kind!=='market-content')throw invalid()
 const row=object(value,['kind','contentId','contentHash','resourceId','resourceVersion'])
 if(!uuid(row.contentId)||!hash(row.contentHash)||!stableId(row.resourceId)||!semver(row.resourceVersion))throw invalid()
 return {kind:'market-content',contentId:row.contentId,contentHash:row.contentHash,resourceId:row.resourceId,resourceVersion:row.resourceVersion}
}
export {source as planSource}
function trigger(value:unknown):ScheduleTrigger{try{return readScheduleTrigger(value)}catch{throw invalid()}}
function policy(value:unknown):PlanNotificationPolicy{if(!planNotificationPolicies.includes(value as PlanNotificationPolicy))throw invalid();return value as PlanNotificationPolicy}
const reportFields=(row:Record<string,unknown>)=>{if(!Object.hasOwn(row,'groupId'))return {};if(row.groupId!==null&&!uuid(row.groupId))throw invalid();return {groupId:row.groupId as string|null}}
const completionFields=(row:Record<string,unknown>)=>row.completionPolicy===undefined?{}:{completionPolicy:readTaskCompletionPolicy(row.completionPolicy)}
function definition(value:unknown,requirePolicy:true):PlanFields
function definition(value:unknown,requirePolicy?:false):StoredPlanFields
function definition(value:unknown,requirePolicy=false):StoredPlanFields{
 const row=object(value,['title','goal','scope','dataScope','delivery','roleId','trigger','notificationPolicy','completionPolicy','groupId']),task=taskDefinition({title:row.title,goal:row.goal,scope:row.scope})
 if(!uuid(row.roleId))throw invalid()
 const notificationPolicy=row.notificationPolicy===undefined?undefined:policy(row.notificationPolicy)
 if(requirePolicy&&notificationPolicy===undefined)throw invalid()
 return {title:task.title,goal:task.goal,scope:task.scope,dataScope:text(row.dataScope,8000),delivery:text(row.delivery,8000),roleId:row.roleId,trigger:trigger(row.trigger),...(notificationPolicy?{notificationPolicy}:{}),...completionFields(row),...reportFields(row)}
}
function creationSpec(value:unknown):{fields:PlanFields;expectedRoleVersion:number;source:PlanSource;normalized:Record<string,unknown>}{
 const row=object(value,['fields','source']),raw=object(row.fields,['title','goal','scope','dataScope','delivery','roleId','expectedRoleVersion','trigger','notificationPolicy','completionPolicy','groupId'])
 if(!Number.isSafeInteger(raw.expectedRoleVersion)||Number(raw.expectedRoleVersion)<1)throw invalid()
 const {expectedRoleVersion:rawExpectedRoleVersion,...rawFields}=raw
 const fields=definition(rawFields,true),expectedRoleVersion=Number(rawExpectedRoleVersion),fixedSource=source(row.source)
 return {fields,expectedRoleVersion,source:fixedSource,normalized:{fields:{...fields,expectedRoleVersion},source:fixedSource}}
}
function updateFields(value:unknown):PlanUpdateFields{
 const row=object(value,['title','goal','dataScope','delivery','trigger','notificationPolicy','completionPolicy','groupId'])
 const base=taskDefinition({title:row.title,goal:row.goal,scope:'general'})
 if(!text(row.dataScope,8000)||!text(row.delivery,8000)||!planNotificationPolicies.includes(row.notificationPolicy as PlanNotificationPolicy))throw invalid()
 return {title:base.title,goal:base.goal,dataScope:text(row.dataScope,8000),delivery:text(row.delivery,8000),trigger:trigger(row.trigger),notificationPolicy:row.notificationPolicy as PlanNotificationPolicy,...completionFields(row),...reportFields(row)}
}
function createInput(input:unknown):{requestId:string;fields:PlanFields;expectedRoleVersion:number;source:PlanSource;spec:Record<string,unknown>}{
 const row=object(input,['requestId','fields','source']);if(!uuid(row.requestId))throw invalid()
 const parsed=creationSpec({fields:row.fields,source:row.source})
 return {requestId:row.requestId,fields:parsed.fields,expectedRoleVersion:parsed.expectedRoleVersion,source:parsed.source,spec:parsed.normalized}
}
export function readStoredPlan(row:Record<string,unknown>):PersistentPlan{
 try{
  readPlanIndustrySelection(row)
  const triggerRetirement=readStoredPlanTriggerRetirement(row),configurationRestoration=readStoredPlanConfigurationRestoration(row)
  if(row.owner_grant!=null)return readStoredOwnerPlan(row)
  if(row.role_id===null||row.role_version===null)throw corrupt()
  const fields=definition(row.definition),fixedSource=source(row.source),storedPolicy=row.notification_policy===null||row.notification_policy===undefined?undefined:policy(row.notification_policy)
  if(fields.notificationPolicy!==storedPolicy)throw Error()
  if(!uuid(row.id)||typeof row.owner_id!=='string'||!row.owner_id||!Number.isSafeInteger(row.role_version)||Number(row.role_version)<1||row.role_id!==fields.roleId||row.scope!==fields.scope||!Number.isSafeInteger(row.version)||Number(row.version)<1||!Number.isSafeInteger(row.config_version)||Number(row.config_version)<1||!['paused','active','archived'].includes(String(row.state)))throw Error()
  const hasRequestId=row.request_id!==undefined,hasRequestSpec=row.request_spec!==undefined
  if(hasRequestId!==hasRequestSpec)throw Error()
  if(hasRequestId){
   if(!uuid(row.request_id))throw Error()
   const requestFields=object((object(row.request_spec,['fields','source'])).fields,['title','goal','scope','dataScope','delivery','roleId','expectedRoleVersion','trigger','notificationPolicy','completionPolicy','groupId'])
   const expectedRoleVersion=requestFields.expectedRoleVersion,{expectedRoleVersion:_expected,...rawFields}=requestFields,request={fields:definition(rawFields),expectedRoleVersion,source:source((row.request_spec as Record<string,unknown>).source)}
   if(!Number.isSafeInteger(request.expectedRoleVersion)||Number(request.expectedRoleVersion)<1||Number(row.config_version)===1&&request.expectedRoleVersion!==row.role_version||request.fields.roleId!==fields.roleId||request.fields.scope!==fields.scope||JSON.stringify(request.source)!==JSON.stringify(fixedSource)||(Number(row.config_version)===1&&JSON.stringify(request.fields)!==JSON.stringify(fields)))throw Error()
  }
  const archived=row.state==='archived'
  if(archived?(typeof row.archived_reason!=='string'||!row.archived_reason.trim()||row.archived_reason.length>4000||row.archived_at===null):(row.archived_reason!==null||row.archived_at!==null))throw Error()
  const workDefinition=row.work_definition==null?undefined:readPlanWorkDefinition(row.work_definition)
  if(workDefinition&&(workDefinition.authorization.kind==='owner'||workDefinition.definitionVersion!==row.config_version||JSON.stringify(workDefinition.completion)!==JSON.stringify(fields.completionPolicy)))throw Error()
  return {...fields,...(configurationRestoration?{configurationRestoration}:{}),...(workDefinition?{workDefinition}:{}),...(triggerRetirement?{triggerRetirement}:{}),id:row.id,ownerId:row.owner_id,roleVersion:Number(row.role_version),source:fixedSource,version:Number(row.version),configVersion:Number(row.config_version),state:row.state as PersistentPlan['state'],archivedReason:archived?row.archived_reason as string:null,archivedAt:archived?stamp(row.archived_at):null,createdAt:stamp(row.created_at),updatedAt:stamp(row.updated_at)}
 }catch(error){if(error instanceof WorkError&&error.code==='teloa/storage-corrupt')throw error;throw corrupt()}
}
export function receiptPlan(value:unknown):PersistentPlan{
 try{
  const row=object(value,['id','ownerId','title','goal','scope','dataScope','delivery','roleId','roleVersion','trigger','notificationPolicy','completionPolicy','groupId','source','version','configVersion','state','archivedReason','archivedAt','createdAt','updatedAt','workDefinition','executor','ownerGrant','triggerRetirement','configurationRestoration'])
  const date=(stampValue:unknown):Date=>{if(typeof stampValue!=='string')throw Error();const parsed=new Date(stampValue);if(!Number.isFinite(parsed.getTime())||parsed.toISOString()!==stampValue)throw Error();return parsed}
  return readStoredPlan({configuration_restoration:row.configurationRestoration===undefined?null:storedPlanConfigurationRestoration(String(row.ownerId),String(row.id),row.configurationRestoration as import('@teloa/contract').PlanConfigurationRestoration),trigger_retirement:row.triggerRetirement===undefined?null:storedPlanTriggerRetirement(String(row.ownerId),String(row.id),row.triggerRetirement as import('@teloa/contract').PlanTriggerRetirement),owner_grant:row.ownerGrant??null,work_definition:row.workDefinition??null,id:row.id,owner_id:row.ownerId,definition:{title:row.title,goal:row.goal,scope:row.scope,dataScope:row.dataScope,delivery:row.delivery,roleId:row.roleId,...(row.executor?{executor:{kind:'owner'}}:{}),trigger:row.trigger,...(Object.hasOwn(row,'notificationPolicy')?{notificationPolicy:row.notificationPolicy}:{}),...completionFields(row),...reportFields(row)},notification_policy:row.notificationPolicy??null,source:row.source,role_id:row.roleId,role_version:row.roleVersion,scope:row.scope,version:row.version,config_version:row.configVersion,state:row.state,archived_reason:row.archivedReason,archived_at:row.archivedAt===null?null:date(row.archivedAt),created_at:date(row.createdAt),updated_at:date(row.updatedAt)})
 }catch{throw corrupt()}
}
function immutablePlan(plan:PersistentPlan):string{return JSON.stringify({title:plan.title,goal:plan.goal,scope:plan.scope,dataScope:plan.dataScope,delivery:plan.delivery,roleId:plan.roleId,roleVersion:plan.roleVersion,trigger:plan.trigger,...(plan.notificationPolicy?{notificationPolicy:plan.notificationPolicy}:{}),...(plan.completionPolicy?{completionPolicy:plan.completionPolicy}:{}),...(Object.hasOwn(plan,'groupId')?{groupId:plan.groupId}:{}),source:plan.source,...(plan.workDefinition?{workDefinition:plan.workDefinition}:{}),configVersion:plan.configVersion,createdAt:plan.createdAt})}
export async function validateRole(db:PoolClient,pool:Pool,ownerId:string,row:Record<string,unknown>,fields:PlanFieldValues,expectedVersion:number,source:PlanSource):Promise<WorkAccessLease>{
 const role=readStoredRole(row)
 assertRoleWorkRole(role,expectedVersion)
 if(source.kind==='system-digest'&&role.kind!=='employee')throw new WorkError('teloa/conflict','Auto Dream 系统小结由在岗员工负责。')
 if(!roleSupportsScope(role.scopes,fields.scope))throw new WorkError('teloa/forbidden','负责角色不支持计划所属业务。')
 await authorizePlanGroupReport(db,ownerId,fields.groupId,role,fields.scope)
 return authorizeRoleTaskAssignment(db,pool,ownerId,role,fields.scope,fields.groupId??undefined)
}

export async function initializePlans(pool:Pool):Promise<void>{
 await pool.query(`create unique index if not exists teloa_roles_identity_owner on teloa_roles(id,owner_id);
 create table if not exists teloa_plans(
  id uuid primary key,owner_id text not null,request_id uuid not null,request_spec jsonb not null check(jsonb_typeof(request_spec)='object'),
  definition jsonb not null check(jsonb_typeof(definition)='object'),source jsonb not null check(jsonb_typeof(source)='object'),notification_policy text check(notification_policy in ('always','attention','failure','silent')),
  role_id uuid not null,role_version integer not null check(role_version>0),scope text not null,
  version integer not null check(version>0),config_version integer not null check(config_version>0),
  state text not null check(state in ('paused','active','archived')),archived_reason text,archived_at timestamptz,
  created_at timestamptz not null,updated_at timestamptz not null,unique(owner_id,request_id),unique(id,owner_id),
  foreign key(role_id,owner_id) references teloa_roles(id,owner_id),
  check((state='archived' and archived_reason is not null and archived_at is not null) or (state<>'archived' and archived_reason is null and archived_at is null))
 );
 create table if not exists teloa_plan_changes(
  owner_id text not null,request_id uuid not null,plan_id uuid not null,request_spec jsonb not null check(jsonb_typeof(request_spec)='object'),
  result jsonb not null check(jsonb_typeof(result)='object'),created_at timestamptz not null,primary key(owner_id,request_id),
  foreign key(plan_id,owner_id) references teloa_plans(id,owner_id)
 );
 alter table teloa_plan_changes add column if not exists result_hash text;
 alter table teloa_plans add column if not exists notification_policy text;
 alter table teloa_plans add column if not exists work_definition jsonb;
 alter table teloa_plans add column if not exists industry_selection jsonb check(industry_selection is null or jsonb_typeof(industry_selection)='object');
 alter table teloa_plans add column if not exists owner_grant jsonb;
 alter table teloa_plans add column if not exists owner_create_result jsonb;
 alter table teloa_plans alter column role_id drop not null;
 alter table teloa_plans alter column role_version drop not null;
 do $$ begin if not exists(select 1 from pg_constraint where conrelid='teloa_plans'::regclass and conname='teloa_plans_executor_check') then alter table teloa_plans add constraint teloa_plans_executor_check check((owner_grant is null and role_id is not null and role_version is not null) or (owner_grant is not null and role_id is null and role_version is null and scope='general' and coalesce(definition->'executor'='{"kind":"owner"}'::jsonb and source->>'kind'='method-reuse',false))); end if; end $$;
 do $$ begin if not exists(select 1 from pg_constraint where conrelid='teloa_plans'::regclass and conname='teloa_plans_notification_policy_check') then alter table teloa_plans add constraint teloa_plans_notification_policy_check check(notification_policy in ('always','attention','failure','silent')); end if; end $$;
 create index if not exists teloa_plans_scheduler_order on teloa_plans(owner_id,id);
 create index if not exists teloa_plans_scope on teloa_plans(owner_id,scope) where role_id is not null`);await initializePlanTriggerRetirements(pool);await initializePlanConfigurationRestorations(pool);await initializePlanRecoveryBoundaries(pool);await initializeTeamConfigurationRevisions(pool)
}

export async function verifyPlanSource(ownerId:string,value:PlanSource,marketSources?:PlanMarketSources,client?:PoolClient,ownerPlans?:OwnerPlanAuthority):Promise<void>{
  // 系统计划的来源由服务端自建，无外部来源可核。
  if(value.kind==='manual'||value.kind==='system-digest')return
  if(value.kind==='method-reuse'){
   if(!ownerPlans||!client)throw new WorkError('teloa/source-unavailable','方法来源须经本人计划授权服务核验。')
   ;(await ownerPlans.verifySource(client,ownerId,value)).assertCurrent();return
  }
  if(!marketSources)throw new WorkError('teloa/source-unavailable','市场来源服务尚未接入。')
  let content:MarketContent
  try{content=client&&marketSources.getInTransaction?await marketSources.getInTransaction(client,{ownerId,kind:'human'},{contentId:value.contentId}):await marketSources.get({ownerId,kind:'human'},{contentId:value.contentId})}catch(error){if(error instanceof WorkError&&error.code==='teloa/storage-corrupt')throw error;throw new WorkError('teloa/source-unavailable','计划来源不存在或当前本人不可读取。')}
  const provided=content.provides.find(item=>item.resourceId===value.resourceId)
  if(content.hash!==value.contentHash||!provided||!['plan','work-template'].includes(provided.kind)||provided.version!==value.resourceVersion)throw new WorkError('teloa/source-unavailable','计划来源身份、版本或内容摘要不匹配。')
}

export class PlanService{
 readonly pool:Pool
 readonly identity:{id:()=>string;now:()=>string}
 readonly marketSources:PlanMarketSources|undefined
 readonly ownerAuthority:OwnerWorkAuthority|undefined
 readonly ownerPlans:OwnerPlanAuthority|undefined
 readonly businessSource:BusinessWorkSourceReader|undefined
 readonly inspectConversation:((owner:string,sessionId:string)=>Promise<{ownerId:string;sessionId:string;status:string}>)|undefined
 constructor(pool:Pool,identity:{id:()=>string;now:()=>string},marketSources?:PlanMarketSources,ownerAuthority?:OwnerWorkAuthority,inspectConversation?:(owner:string,sessionId:string)=>Promise<{ownerId:string;sessionId:string;status:string}>,businessSource?:BusinessWorkSourceReader,ownerPlans?:OwnerPlanAuthority){this.ownerPlans=ownerPlans;this.pool=pool;this.identity=identity;this.marketSources=marketSources;this.ownerAuthority=ownerAuthority;this.inspectConversation=inspectConversation;this.businessSource=businessSource}
 async activateRestoredConfirmed(ownerId:string,input:unknown):Promise<PersistentPlan>{return activateRestoredPlan(this,ownerId,input)}
 async configureWorkConfirmed(ownerId:string,input:unknown):Promise<PersistentPlan>{
  if(isRecord(input)&&uuid(input.planId)&&(await this.get(ownerId,{planId:input.planId})).roleId===null)return configureOwnerPlan(this.pool,this.identity,this.ownerPlans,ownerId,input)
  return configurePlanWork(this.pool,this.identity,this.ownerAuthority,ownerId,input,this.businessSource)
 }
 private verifySource(ownerId:string,value:PlanSource,client?:PoolClient):Promise<void>{return verifyPlanSource(ownerId,value,this.marketSources,client,this.ownerPlans)}
 /**
  * 行业模板创建的计划只能在仍在生效的加载上重新启用：加载已卸载或已被升级替代时，卸载与升级都把它暂停过，
  * 再启用等于让失效血缘继续派工。缺表即视为该装配没有行业来源，判据无从成立，照常放行。
  */
 async verifyIndustryLoad(client:PoolClient,ownerId:string,planId:string):Promise<void>{
  const names=['teloa_industry_plan_sources','teloa_industry_loads']
  const present=(await client.query('select name from unnest($1::text[]) as name where to_regclass(name) is not null',[names])).rows.length
  if(present!==names.length)return
  const row=(await client.query('select to_jsonb(p) plan,to_jsonb(s) source from teloa_plans p join teloa_industry_plan_sources s on s.plan_id=p.id and s.owner_id=p.owner_id where p.id=$1 and p.owner_id=$2',[planId,ownerId])).rows[0]
  if(!row)return
  const source=planIndustrySource(row.plan,{...row.source,created_at:new Date(row.source.created_at)}),selected=readPlanIndustrySelection(row.plan)??{loadId:source.loadId,itemInstanceId:source.itemInstanceId,snapshotDigest:row.source.snapshot_digest}
  await new PlanIndustrySelectionVerifier(client,ownerId).verify(source,row.source.snapshot_digest,selected,true)
 }
 async list(ownerId:string,input:unknown,scope?:string):Promise<PersistentPlan[]>{
  owner(ownerId);object(input,[])
  return (await this.pool.query(`select * from teloa_plans where owner_id=$1
   and ($2::text is null or scope=$2 and ($2<>'general' or source->>'kind'<>'market-content')) order by created_at,id`,[ownerId,scope??null])).rows.map(readStoredPlan)
 }
 /** 宿主调度目录逐行报告坏记录，不改变客户端 list 的完整读取约束。 */
 async schedulerPlans(ownerId:string,input:unknown):Promise<{items:PersistentPlan[];errors?:{planId:string;code:'teloa/storage-corrupt'}[];cursor?:{id:string}}>{
  owner(ownerId);const value=object(input,['limit','cursor'])
  if(!Number.isSafeInteger(value.limit)||Number(value.limit)<1||Number(value.limit)>100)throw invalid()
  const limit=Number(value.limit)
  let cursor:string|undefined
  if(value.cursor!==undefined){
   const row=object(value.cursor,['id']);if(!uuid(row.id))throw invalid();cursor=row.id
   if(!(await this.pool.query('select id from teloa_plans where id=$1 and owner_id=$2',[cursor,ownerId])).rowCount)throw new WorkError('teloa/forbidden','计划扫描游标不存在或不属于当前本人。')
  }
  const rows=(await this.pool.query(`select p.* from teloa_plans p where owner_id=$1 and ($2::uuid is null or id>$2::uuid)
   and not exists(select 1 from teloa_team_purge_fences f where f.owner_id=p.owner_id and f.scope=p.scope) order by id limit $3`,[ownerId,cursor??null,limit+1])).rows
  const entries=rows.slice(0,limit).map(row=>{
   if(!uuid(row.id)||row.owner_id!==ownerId)throw corrupt()
   try{return {id:row.id,plan:readStoredPlan(row)}}
   catch(error){if(!(error instanceof WorkError)||error.code!=='teloa/storage-corrupt')throw error;return {id:row.id,error:{planId:row.id,code:'teloa/storage-corrupt' as const}}}
  })
  const errors=entries.flatMap(entry=>entry.error?[entry.error]:[])
  return {items:entries.flatMap(entry=>entry.plan?[entry.plan]:[]),...(errors.length?{errors}:{}),...(rows.length>limit?{cursor:{id:entries.at(-1)!.id}}:{})}
 }
 async get(ownerId:string,input:unknown,scope?:string,db:Pick<PoolClient,'query'>=this.pool):Promise<PersistentPlan>{
  owner(ownerId);const row=object(input,['planId']);if(!uuid(row.planId))throw invalid()
  const found=(await db.query(`select * from teloa_plans where id=$1 and owner_id=$2
   and ($3::text is null or scope=$3 and ($3<>'general' or source->>'kind'<>'market-content'))`,[row.planId,ownerId,scope??null])).rows[0]
  if(!found)throw new WorkError('teloa/forbidden','持续计划不存在或不属于当前本人。')
  return readStoredPlan(found)
 }
 /**
  * 人类入口（`plan/create` 端点直达）不接受 Auto Dream 的系统计划来源：
  * 系统计划由服务端随员工在岗自动建出（`auto-dream-plans.ts`），且按 `changeInTransaction` 的判据不能归档，
  * 手工建出来的一条会删不掉。服务端自建走 `createInTransaction`，不经这道门。
  */
 async create(ownerId:string,input:unknown,management?:IndustryLoadManagement):Promise<PersistentPlan>{
  owner(ownerId)
  if(isRecord(input)&&isRecord(input.source)&&input.source.kind==='system-digest')throw new WorkError('teloa/forbidden','Auto Dream 的系统计划随员工在岗自动建立，不能手工新建。')
  if(isRecord(input)&&isRecord(input.fields)&&readTaskCompletionPolicy(input.fields.completionPolicy).kind==='verified')throw new WorkError('teloa/forbidden','自动结项策略须由本人明确确认。')
  if(management){
   const value=createInput(input)
   if(value.fields.scope!==management.scope||value.source.kind!=='manual'||management.sessionId&&value.source.sessionId!==management.sessionId)throw new WorkError('teloa/forbidden','只能在当前会话所属范围内新建计划。')
   await management.assertCurrent()
  }
  const client=await this.pool.connect()
  try{await client.query('begin')
   const finalChecks:WorkAccessLease[]=[]
   const plan=await this.createInTransaction(client,ownerId,input,undefined,management?{requireScopedRole:true,finalChecks}:undefined)
   await management?.assertCurrent(client)
   for(const check of finalChecks)check.assertCurrent()
   await client.query('commit');return plan
  }catch(error){await client.query('rollback');throw error}finally{client.release()}
 }
 /** 仅本人专用RPC装配持有authority；未知回包先读原创建回执。 */
 async createOwnerConfirmed(ownerId:string,input:unknown):Promise<PersistentPlan>{return createOwnerPlan(this.pool,this.identity,this.ownerPlans,ownerId,input)}
 async createConfirmed(ownerId:string,input:unknown):Promise<PersistentPlan>{
  if(isRecord(input)&&isRecord(input.fields)&&isRecord(input.fields.executor)&&input.fields.executor.kind==='owner')return this.createOwnerConfirmed(ownerId,input)
  owner(ownerId);const value=createInput(input)
  if(value.source.kind==='system-digest'||!this.ownerAuthority)throw new WorkError('teloa/forbidden','需要本人确认自动结项范围。')
  const db=await this.pool.connect()
  try{await db.query('begin')
   const configurationChange=await beginTeamConfigurationChange(db,ownerId,[value.fields.scope]),finalChecks:WorkAccessLease[]=[]
   await db.query('select pg_advisory_xact_lock(hashtextextended($1,0))',[JSON.stringify(['plan-create',ownerId,value.requestId])])
   const prior=(await db.query('select *,request_spec=$3::jsonb same_request from teloa_plans where owner_id=$1 and request_id=$2',[ownerId,value.requestId,JSON.stringify(value.spec)])).rows[0]
   if(prior){if(!prior.same_request)throw new WorkError('teloa/conflict','原请求已创建不同计划。');const plan=readStoredPlan(prior);await db.query('commit');return plan}
   const lease=await authorizeOwnerWork(this.ownerAuthority,ownerId,{requestId:value.requestId,roleId:value.fields.roleId,operation:'confirm'})
   const result=await this.createInTransaction(db,ownerId,input,lease,{configurationChange,finalChecks});await finishTeamConfigurationChange(db,configurationChange,{kind:'plan-create',requestId:value.requestId},result.createdAt);for(const check of finalChecks)check.assertCurrent();lease.assertCurrent();await db.query('commit');return result
  }catch(error){await db.query('rollback');throw error}finally{db.release()}
 }
 async createInTransaction(client:PoolClient,ownerId:string,input:unknown,confirmed?:WorkAccessLease,options?:{pausedEmployeeDraft?:true;configurationChange?:TeamConfigurationChangeSet;finalChecks?:WorkAccessLease[];requireScopedRole?:true}):Promise<PersistentPlan>{
   owner(ownerId);const value=createInput(input)
   // 系统计划的来源身份必须就是它负责的那位员工：不一致会让每日小结的运行判据与闸永远判不出来。
   if(value.source.kind==='system-digest'&&value.source.roleId!==value.fields.roleId)throw invalid()
   const configurationChange=await beginTeamConfigurationChange(client,ownerId,[value.fields.scope],options?.configurationChange)
   await client.query('select pg_advisory_xact_lock(hashtextextended($1,0))',[JSON.stringify(['plan-create',ownerId,value.requestId])])
   const prior=await client.query('select *,request_spec=$3::jsonb same_request from teloa_plans where owner_id=$1 and request_id=$2',[ownerId,value.requestId,JSON.stringify(value.spec)])
   if(prior.rows[0]){if(!prior.rows[0].same_request)throw new WorkError('teloa/conflict','同一请求不能创建不同的持续计划。');return readStoredPlan(prior.rows[0])}
   if(value.source.kind==='manual'&&value.source.sessionId){
    const conversation=await this.inspectConversation?.(ownerId,value.source.sessionId)
    if(!conversation||conversation.ownerId!==ownerId||conversation.sessionId!==value.source.sessionId||conversation.status!=='ready')throw new WorkError('teloa/forbidden','计划来源会话不存在或不属于当前本人。')
    await assertUnrestrictedWorkOutput(client,ownerId,conversation.sessionId)
   }
   if(value.fields.completionPolicy?.kind==='verified'&&value.source.kind!=='system-digest'&&!confirmed)throw new WorkError('teloa/forbidden','自动结项策略须由本人明确确认。')
   confirmed?.assertCurrent()
   // 一位员工至多一条系统计划：多出来的第二条会让同一天被领取两次。原请求重放已在上一行返回，不受这条影响。
   // 「查不到就建」这一段必须按员工串起来，否则两次并发招聘/复岗各自查空、各插一条。
   if(value.source.kind==='system-digest'){
    await client.query('select pg_advisory_xact_lock(hashtextextended($1,0))',[JSON.stringify(['plan-system-digest',ownerId,value.source.roleId])])
    if((await client.query("select 1 from teloa_plans where owner_id=$1 and source->>'kind'='system-digest' and source->>'roleId'=$2 limit 1",[ownerId,value.source.roleId])).rowCount)throw new WorkError('teloa/conflict','这位员工已经有一条 Auto Dream 的系统计划。')
   }
   // 业务范围必须已登记在标签表（规格 §3.2）；判据在任何写之前，未登记时整笔事务不留痕迹。
   await assertBusinessScopeRegistered(client,ownerId,value.fields.scope)
   await this.verifySource(ownerId,value.source,client)
   const role=(await client.query('select * from teloa_roles where id=$1 and owner_id=$2 for share',[value.fields.roleId,ownerId])).rows[0] as Record<string,unknown>|undefined
   if(!role)throw new WorkError('teloa/forbidden','负责员工不存在或不属于当前本人。')
   if(options?.requireScopedRole&&!readStoredRole(role).scopes.includes(value.fields.scope))throw new WorkError('teloa/forbidden','负责人未配置到当前业务。')
   let assignment:WorkAccessLease
   if(options?.pausedEmployeeDraft){
    // 宿主只能保存固定市场来源的暂停员工计划；此分支不授予任务、群报告或执行许可。
    const paused=readStoredRole(role)
    if(value.source.kind!=='market-content'||value.fields.groupId!==undefined||paused.ownerId!==ownerId||paused.kind!=='employee'||paused.state!=='paused'||!roleSupportsScope(paused.scopes,value.fields.scope))throw new WorkError('teloa/conflict','仅允许为当前业务的暂停员工保存固定方案计划。')
    if(paused.version!==value.expectedRoleVersion)throw new WorkError('teloa/version-conflict','负责员工版本已变化。')
    const {id:_,ownerId:__,version:___,state:____,createdAt:_____,updatedAt:______,...definition}=paused;roleWriteDefinition(definition)
    assignment={assertCurrent(){}}
   }else assignment=await validateRole(client,this.pool,ownerId,role,value.fields,value.expectedRoleVersion,value.source)
   const admission=combineWorkAccessLeases([assignment,await workAccess.authorize({kind:'capability',capability:'automation',ownerId,sessionId:null,objectId:value.requestId,operation:'create'})])
   admission.assertCurrent();options?.finalChecks?.push(admission,...(confirmed?[confirmed]:[]))
   const now=this.identity.now(),inserted=(await client.query(`insert into teloa_plans(id,owner_id,request_id,request_spec,definition,source,notification_policy,role_id,role_version,scope,version,config_version,state,archived_reason,archived_at,created_at,updated_at)
    values($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,1,1,'paused',null,null,$11,$11) returning *`,[this.identity.id(),ownerId,value.requestId,JSON.stringify(value.spec),JSON.stringify(value.fields),JSON.stringify(value.source),value.fields.notificationPolicy,value.fields.roleId,value.expectedRoleVersion,value.fields.scope,now])).rows[0]
   await finishTeamConfigurationChange(client,configurationChange,{kind:'plan-create',requestId:value.requestId},now)
   confirmed?.assertCurrent();admission.assertCurrent();return readStoredPlan(inserted)
 }
 async change(ownerId:string,input:unknown,management?:IndustryLoadManagement):Promise<PersistentPlan>{
  owner(ownerId);await management?.assertCurrent();const client=await this.pool.connect()
  try{await client.query('begin')
   if(management)await this.get(ownerId,{planId:isRecord(input)?input.planId:undefined},management.scope,client)
   const finalChecks:WorkAccessLease[]=[]
   const plan=await this.changeInTransaction(client,ownerId,input,undefined,management?{finalChecks,sourceSessionId:management.sessionId}:undefined)
   if(management&&plan.scope!==management.scope)throw new WorkError('teloa/forbidden','只能在当前会话所属范围内修改计划。')
   await management?.assertCurrent(client)
   for(const check of finalChecks)check.assertCurrent()
   await client.query('commit');return plan
  }catch(error){await client.query('rollback');throw error}finally{client.release()}
 }
 /**
  * 与 `create`/`createInTransaction` 同构：调用方已开事务时复用同一连接，
  * 卸载行业模板要在同一事务里把该加载的计划置为暂停，因此不能自己 `begin`/`commit`。
  * `pause` 的 `note` 只记在变更台账 `teloa_plan_changes.request_spec` 里，
  * `archived_reason` 仍由数据库约束限定为归档专用，计划本身的对外形状不变。
  */
 async changeConfirmed(ownerId:string,input:unknown):Promise<PersistentPlan>{
  owner(ownerId);const row=object(input,['planId','requestId','expectedVersion','expectedConfigVersion','action','note','fields'])
  if(!uuid(row.planId)||!uuid(row.requestId))throw new WorkError('teloa/forbidden','需要本人确认自动结项范围。')
  const db=await this.pool.connect()
  try{await db.query('begin')
   const existing=(await db.query('select * from teloa_plan_changes where owner_id=$1 and request_id=$2',[ownerId,row.requestId])).rows[0]
   if(existing){const result=await this.changeInTransaction(db,ownerId,input);await db.query('commit');return result}
   const stored=(await db.query('select * from teloa_plans where owner_id=$1 and id=$2',[ownerId,row.planId])).rows[0]
   if(!stored)throw new WorkError('teloa/forbidden','计划不属于本人。')
   const plan=readStoredPlan(stored)
   if(plan.roleId===null){const result=await changeOwnerPlan(db,this.identity,this.ownerPlans,ownerId,input,true);await db.query('commit');return result}
   if(!this.ownerAuthority)throw new WorkError('teloa/forbidden','需要本人确认自动结项范围。')
   const lease=await authorizeOwnerWork(this.ownerAuthority,ownerId,{requestId:row.requestId,roleId:plan.roleId,operation:'confirm'})
   const result=await this.changeInTransaction(db,ownerId,input,lease);lease.assertCurrent();await db.query('commit');return result
  }catch(error){await db.query('rollback');throw error}finally{db.release()}
 }
 async changeInTransaction(client:PoolClient,ownerId:string,input:unknown,confirmed?:WorkAccessLease,options?:{pausedEmployeeDraft?:true;configurationChange?:TeamConfigurationChangeSet;finalChecks?:WorkAccessLease[];sourceSessionId?:string|undefined}):Promise<PersistentPlan>{
  owner(ownerId);const row=object(input,['planId','requestId','expectedVersion','expectedConfigVersion','action','note','fields'])
  if(!uuid(row.planId)||!uuid(row.requestId)||!Number.isSafeInteger(row.expectedVersion)||Number(row.expectedVersion)<1||!['enable','pause','archive','update'].includes(String(row.action)))throw invalid()
  const action=row.action as 'enable'|'pause'|'archive'|'update';let note:string|undefined,fields:PlanUpdateFields|undefined
  if(action==='archive')note=text(row.note,4000)
  else if(action==='pause'&&row.note!==undefined)note=text(row.note,4000)
  else if(row.note!==undefined)throw invalid()
  if(action==='update'){if(!Number.isSafeInteger(row.expectedConfigVersion)||Number(row.expectedConfigVersion)<1)throw invalid();fields=updateFields(row.fields)}else if(row.fields!==undefined||row.expectedConfigVersion!==undefined)throw invalid()
  const spec={planId:row.planId,expectedVersion:Number(row.expectedVersion),action,...(action==='update'?{expectedConfigVersion:Number(row.expectedConfigVersion)}:{}),...(note?{note}:{}),...(fields?{fields}:{})}
  const configurationChange=action==='update'?await beginTeamConfigurationChange(client,ownerId,await teamConfigurationPlanScopes(client,ownerId,row.planId),options?.configurationChange):[]
  await client.query('select pg_advisory_xact_lock(hashtextextended($1,0))',[JSON.stringify(['plan-change',ownerId,row.requestId])])
  const currentRow=(await client.query('select * from teloa_plans where id=$1 and owner_id=$2',[row.planId,ownerId])).rows[0] as Record<string,unknown>|undefined
  if(!currentRow)throw new WorkError('teloa/forbidden','持续计划不存在或不属于当前本人。')
  const current=readStoredPlan(currentRow)
  if(current.roleId===null)return changeOwnerPlan(client,this.identity,this.ownerPlans,ownerId,input,false)
  const prior=(await client.query('select *,request_spec=$3::jsonb same_request from teloa_plan_changes where owner_id=$1 and request_id=$2',[ownerId,row.requestId,JSON.stringify(spec)])).rows[0]
  if(prior){
   if(!prior.same_request||prior.plan_id!==current.id)throw new WorkError('teloa/conflict','原请求已记录其他计划操作。')
   const saved=receiptPlan(prior.result),target=action==='enable'?'active':action==='pause'?'paused':action==='archive'?'archived':current.state,receiptAt=stamp(prior.created_at)
   const sameUpdate=action!=='update'||(saved.title===fields!.title&&saved.goal===fields!.goal&&saved.dataScope===fields!.dataScope&&saved.delivery===fields!.delivery&&JSON.stringify(saved.trigger)===JSON.stringify(fields!.trigger)&&saved.notificationPolicy===fields!.notificationPolicy&&JSON.stringify(saved.completionPolicy)===JSON.stringify(fields!.completionPolicy??current.completionPolicy)&&saved.roleId===current.roleId&&saved.scope===current.scope)
   if(saved.id!==current.id||saved.ownerId!==ownerId||saved.version!==Number(row.expectedVersion)+1||saved.state!==target||!sameUpdate||saved.configVersion!==(action==='update'?Number(row.expectedConfigVersion)+1:current.configVersion)||action!=='update'&&immutablePlan(saved)!==immutablePlan(current)||saved.updatedAt!==receiptAt||saved.archivedReason!==(action==='archive'?note!:null)||action==='archive'&&saved.archivedAt!==receiptAt)throw corrupt()
   return saved
  }
  if((fields||note)&&options?.sourceSessionId)await assertUnrestrictedWorkOutput(client,ownerId,options.sourceSessionId)
  const role=(await client.query('select * from teloa_roles where id=$1 and owner_id=$2 for share',[current.roleId,ownerId])).rows[0] as Record<string,unknown>|undefined
  if(!role)throw corrupt()
  const locked=readStoredPlan((await client.query('select * from teloa_plans where id=$1 and owner_id=$2 for update',[current.id,ownerId])).rows[0])
  if(locked.roleId!==current.roleId||locked.scope!==current.scope)throw corrupt()
  if(action==='update')await assertTeamConfigurationChangeScopes(client,ownerId,[locked.scope],options?.configurationChange??configurationChange)
  if(action==='enable'&&locked.workDefinition&&!confirmed)throw new WorkError('teloa/forbidden','长期工作须由本人明确启动。')
  if(action==='update'&&locked.workDefinition)throw new WorkError('teloa/conflict','长期定义请先暂停并通过本人确认的配置入口修改。')
  if(locked.version!==row.expectedVersion||action==='update'&&locked.configVersion!==row.expectedConfigVersion)throw new WorkError('teloa/version-conflict','持续计划版本已变化，请重新核对。')
  if(action==='enable'||action==='update')assertPlanAcceptsNewTriggers(locked)
  if(locked.state==='archived'||action==='enable'&&locked.state!=='paused'||action==='pause'&&locked.state!=='active')throw new WorkError('teloa/conflict','当前持续计划状态不能执行此操作。')
  if(['enable','update'].includes(action)&&(fields?.completionPolicy??locked.completionPolicy)?.kind==='verified'&&locked.source.kind!=='system-digest'&&!confirmed)throw new WorkError('teloa/forbidden','自动结项策略须由本人明确确认。')
  confirmed?.assertCurrent()
  if(locked.source.kind==='system-digest'){
   if(action==='archive')throw new WorkError('teloa/forbidden','Auto Dream 的系统计划不能归档；请暂停它，或暂停这位员工。')
   if(action==='update'){
    const next=fields!
    // 只放行时刻与时区；其余字段任何差异一律 teloa/forbidden，不静默忽略。
    if((next.groupId??null)!==(locked.groupId??null)||next.title!==locked.title||next.goal!==locked.goal||next.dataScope!==locked.dataScope||next.delivery!==locked.delivery||next.notificationPolicy!==locked.notificationPolicy||JSON.stringify(next.completionPolicy??locked.completionPolicy)!==JSON.stringify(locked.completionPolicy)||next.trigger.kind!==locked.trigger.kind||next.trigger.cadence!==locked.trigger.cadence||next.trigger.weekday!==locked.trigger.weekday)throw new WorkError('teloa/forbidden','Auto Dream 的系统计划只能改时刻与时区。')
   }
  }
  /**
   * 用户建的计划按创建时固定的岗位版本核对：岗位改过就该由本人重新核对再启用。
   * Auto Dream 的系统计划相反——它是随岗位生命周期走的附属物，而暂停与复岗本身各把岗位版本加一，
   * 按固定版本核对会让「复岗」这条路径永远启用不回来。改按岗位当前版本核对，
   * 系统小结仍限定员工；普通计划按当前完整职责及已有本人委托核对。
   */
  let assignment:WorkAccessLease|undefined
  if(action==='enable'){await this.verifyIndustryLoad(client,ownerId,locked.id);assignment=await validateRole(client,this.pool,ownerId,role,locked,locked.source.kind==='system-digest'?Number(role.version):locked.roleVersion,locked.source);await this.verifySource(ownerId,locked.source,client)}
  // 系统小结这里只改时刻/时区，不取得执行许可，也不恢复暂停或退役的员工。
  // 实际启用与领取仍核对当前岗位；普通计划编辑仍受冻结岗位版本和委托约束。
  if(action==='update'){
   if(locked.source.kind==='system-digest'){
    const currentRole=readStoredRole(role)
    if(locked.source.roleId!==currentRole.id)throw corrupt()
    if(currentRole.kind!=='employee')throw new WorkError('teloa/conflict','Auto Dream 系统小结由员工负责。')
   }else assignment=await validateRole(client,this.pool,ownerId,role,{...locked,...fields},locked.roleVersion,locked.source)
  }
  const admission=action==='enable'||action==='update'?combineWorkAccessLeases([...(assignment?[assignment]:[]),await workAccess.authorize({kind:'capability',capability:'automation',ownerId,sessionId:null,objectId:locked.id,operation:action==='enable'?'resume':'edit'})]):undefined
  admission?.assertCurrent();options?.finalChecks?.push(...(admission?[admission]:[]),...(confirmed?[confirmed]:[]))
  const state=action==='enable'?'active':action==='pause'?'paused':action==='archive'?'archived':locked.state,now=this.identity.now(),definition=action==='update'?{...locked,...fields}:locked
  if(action==='update')await recordPlanRecovery(client,locked,{now,reason:'configuration-change'})
  const saved=readStoredPlan((await client.query(`update teloa_plans set definition=$3,notification_policy=$4,state=$5,version=version+1,config_version=config_version+$6,archived_reason=$7,archived_at=$8,updated_at=$9 where id=$1 and owner_id=$2 returning *`,[locked.id,ownerId,JSON.stringify({title:definition.title,goal:definition.goal,scope:locked.scope,dataScope:definition.dataScope,delivery:definition.delivery,roleId:locked.roleId,trigger:definition.trigger,notificationPolicy:definition.notificationPolicy,...(definition.completionPolicy?{completionPolicy:definition.completionPolicy}:{}),...reportFields(definition)}),definition.notificationPolicy,state,action==='update'?1:0,action==='archive'?note!:null,action==='archive'?now:null,now])).rows[0])
  if(action==='enable')await recordPlanRecovery(client,locked,{now,reason:'plan-enable',planVersion:saved.version})
  await client.query('insert into teloa_plan_changes(owner_id,request_id,plan_id,request_spec,result,created_at) values($1,$2,$3,$4,$5,$6)',[ownerId,row.requestId,locked.id,JSON.stringify(spec),JSON.stringify(saved),now])
  if(action==='update')await finishTeamConfigurationChange(client,configurationChange,{kind:'plan-edit',requestId:row.requestId},now)
  confirmed?.assertCurrent();admission?.assertCurrent();return saved
 }
}
