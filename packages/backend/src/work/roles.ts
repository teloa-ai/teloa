import type { Pool,PoolClient } from 'pg'
import {isDeepStrictEqual} from 'node:util'
import { WorkError,roleInput,roleDefinition,roleWriteDefinition,readRoleProfile,roleModelsCanSave,type DigitalRole,type ModelOptionsDirectory,type RoleRuntimeConfig } from '@teloa/contract'
import { ensureAutoDreamPlan,type AutoDreamPorts } from './auto-dream-plans.ts'
import { renewRoleGrants } from './collaboration.ts'
import {workAccess,type WorkAccessLease} from './work-access.ts'
import {assertRoleKnowledgeReferences} from '../capabilities/resources.ts'
import {resolveEmployeeKnowledgeReferences} from '../capabilities/employee-knowledge.ts'
import {assertRoleDelegationsInactive,roleWorkOutstanding} from './role-delegations.ts'
import {invalidateRoleWorkEligibility} from './twin-execution-consents.ts'
import {storedRoleRetirement} from './role-retirement.ts'
import {initializeRoleConfigurationRevisions,recordRoleConfigurationRevision,compatibleRoleConfiguration} from './role-configuration-revisions.ts'
import {initializeTeamConfigurationRevisions,beginTeamConfigurationChange,finishTeamConfigurationChange,assertTeamConfigurationChangeScopes,teamConfigurationEmployeeScopes,type TeamConfigurationChangeSet} from './team-configuration-revisions.ts'

export async function initializeRoles(pool:Pool):Promise<void>{
 await pool.query(`create table if not exists teloa_roles (
  id uuid primary key,owner_id text not null,request_id uuid not null,
  request_spec jsonb not null,definition jsonb not null,
  version integer not null check(version>0),state text not null check(state in ('active','paused','retired')),
  created_at timestamptz not null,updated_at timestamptz not null,
  unique(owner_id,request_id),check(jsonb_typeof(definition)='object'),check(jsonb_typeof(request_spec)='object')
 );
 alter table teloa_roles add column if not exists retirement jsonb check(jsonb_typeof(retirement)='object');
 alter table teloa_roles add column if not exists retirement_applied_version integer check(retirement_applied_version>0);
 alter table teloa_roles add column if not exists retirement_checked_at timestamptz;
 alter table teloa_roles add column if not exists configuration_detached boolean not null default false
  check(not configuration_detached or (state='retired' and retirement is null));
 create index if not exists teloa_roles_pending_retirement on teloa_roles(owner_id,retirement_checked_at,id) where retirement is not null and state<>'retired';
 create table if not exists teloa_role_edits (
  role_id uuid not null references teloa_roles(id),base_version integer not null check(base_version>0),
  request_spec jsonb not null check(jsonb_typeof(request_spec)='object'),
  result jsonb not null check(jsonb_typeof(result)='object'),primary key(role_id,base_version)
 )`);await initializeRoleConfigurationRevisions(pool);await initializeTeamConfigurationRevisions(pool)
}
const uuid=(v:unknown):v is string=>typeof v==='string'&&/^[a-f0-9]{8}-[a-f0-9]{4}-[1-5][a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i.test(v)
function ownerId(value:string){if(typeof value!=='string'||!value.trim()||value.length>128)throw new WorkError('teloa/forbidden','需要有效的本人身份。');return value}
/**
 * 分身是个人空间固有的本人代拟入口，而不是用户招聘的岗位。
 * 固定 requestId 让首启、重启和并发装配都收敛到同一条记录。
 */
const personalTwinRequestId='00000000-0000-4000-8000-000000000001'
const personalTwinFields={
 name:'我的分身',kind:'twin' as const,scopes:['general'],
 duty:'按本人确认的偏好整理资料、代拟回复和判断建议。正式批准由本人完成。',
 dataScope:'本人可见且明确提供的资料；私人偏好不自动共享。',
 executionScope:'仅代拟；不能代批、冒充本人或直接外发。',
 // `knowledge` 保存的是资料中心资源 ID，不能用一句说明文字冒充资料引用。
 // 分身的本人偏好由判断力样本承载；未显式保存为资料时保持为空。
 // 代拟与判断属于职责，不伪装成尚未安装的原生 Skill；本人可另行选择真实技能。
 skills:[],knowledge:[],
 responsibility:{
  triggers:['本人需要整理资料、代拟回复或判断建议'],
  autonomousActions:['整理已明确提供的资料并形成候选稿'],
  confirmationPoints:['保存、发送或影响外部对象前交回本人确认'],
  escalationRules:['资料不足、偏好冲突或结论不确定时说明阻塞'],
  deliveryChecks:['候选稿标明依据、待确认事项与不可代替的本人决定'],
 },
}
export function readStoredRole(row:Record<string,unknown>):DigitalRole{
 try{
  const fields=roleDefinition(row.definition)
  if(!uuid(row.id)||typeof row.owner_id!=='string'||!row.owner_id||!Number.isSafeInteger(row.version)||(row.version as number)<1||!['active','paused','retired'].includes(String(row.state)))throw Error('invalid')
  const date=(v:unknown)=>{if(!(v instanceof Date)||!Number.isFinite(v.getTime()))throw Error('invalid');return v.toISOString()}
  return {...fields,id:row.id,ownerId:row.owner_id,version:row.version as number,state:row.state as DigitalRole['state'],createdAt:date(row.created_at),updatedAt:date(row.updated_at)}
 }catch{throw new WorkError('teloa/storage-corrupt','员工记录损坏，已停止读取；请核对原记录。')}
}
function roleWithRetirement(row:Record<string,unknown>):DigitalRole{
 const role=readStoredRole(row),retirement=storedRoleRetirement(row)
 return retirement&&role.state!=='retired'?{...role,retirement}:role
}
/** 编辑入参的四步校验：`edit` 在取连接前先跑一遍，`editInTransaction` 自己也跑，两个入口的拒绝完全一致。 */
function editInput(owner:string,input:unknown){
 ownerId(owner);const row=roleInput(input,['roleId','expectedVersion','fields','expectedProfile']),definition=roleWriteDefinition(row.fields)
 if(!uuid(row.roleId)||!Number.isSafeInteger(row.expectedVersion)||(row.expectedVersion as number)<1)throw new WorkError('teloa/invalid-input','员工身份或版本不合法。')
 return {row,definition,expectedProfile:row.expectedProfile===undefined?undefined:readRoleProfile(row.expectedProfile)}
}
/** 调用者持有岗位排他锁；工作创建、领取及授权也先取该锁，不能在检查后插入旧版本工作。 */
export async function assertEmployeeWorkIdle(client:PoolClient,owner:string,role:DigitalRole,compatible=false):Promise<void>{
 const tables=['teloa_tasks','teloa_task_runs','teloa_plans','teloa_plan_occurrences','teloa_role_work_delegations']
 const present=new Set((await client.query('select name from unnest($1::text[]) name where to_regclass(name) is not null',[tables])).rows.map(row=>row.name as string))
 const busy=()=>new WorkError('teloa/conflict','请先完成或取消关联任务，等待运行及子工作收口；如有活动计划或执行委托，请先暂停后再保存员工资料。',{reason:'role-work-outstanding'})
 // 暂停任务保留原岗位版本；保存下一版定义后，仍须本人显式交接才能新执行。
 if(!compatible&&present.has('teloa_tasks')&&(await client.query("select 1 from teloa_tasks where owner_id=$1 and assignee_role_id=$2 and state not in ('completed','cancelled') and not ($3::boolean and state='paused') limit 1",[owner,role.id,role.state==='paused'])).rowCount)throw busy()
 if(present.has('teloa_task_runs')){
  if(!compatible&&await roleWorkOutstanding(client,owner,role.id))throw busy()
  if(compatible){
   // 历史任务缺完整执行配置时，等待其运行和派生工作收口；不能临时补造固定快照。
   const legacy=(await client.query("select distinct task_id from teloa_task_runs where owner_id=$1 and role_id=$2 and (input_text::jsonb->'role'->>'schema') is distinct from 'teloa.run-role/v2'",[owner,role.id])).rows
   for(const row of legacy)if(await roleWorkOutstanding(client,owner,role.id,{taskId:row.task_id}))throw busy()
  }
 }
 if(!compatible&&present.has('teloa_role_work_delegations')&&(await client.query("select 1 from teloa_role_work_delegations where owner_id=$1 and role_id=$2 and state in ('active','pausing','ending') limit 1",[owner,role.id])).rowCount)throw busy()
 if(present.has('teloa_plans')){
  // 普通计划固定岗位版本；Auto Dream 的未来领取则明确采用当时的当前版本（PlanOccurrenceService.current）。
  if((await client.query("select 1 from teloa_plans where owner_id=$1 and role_id=$2 and state='active' and (source->>'kind'<>'system-digest' or work_definition is not null) and (not $3::boolean or trigger_retirement is null) limit 1",[owner,role.id,compatible])).rowCount)throw busy()
  // 系统计划已领取的轮次也有固定岗位快照。只阻止仍可派发且尚未建任务的回执，失效/已消费回执保留。
  if(present.has('teloa_plan_occurrences')&&(await client.query(`select 1 from teloa_plan_occurrences o join teloa_plans p on p.id=o.plan_id and p.owner_id=o.owner_id
   where p.owner_id=$1 and p.role_id=$2 and p.state='active' and o.plan_version=p.version and o.config_version=p.config_version
   and not exists(select 1 from teloa_tasks t where t.owner_id=o.owner_id and t.request_id=o.task_request_id) limit 1`,[owner,role.id])).rowCount)throw busy()
 }
}
export type RoleBeforeCommit=(role?:DigitalRole,db?:PoolClient)=>Promise<void>
type RoleCreateOptions={state?:'active'|'paused';beforeCommit?:(role:DigitalRole,db:PoolClient)=>Promise<void>}

export class RoleService{
 readonly pool:Pool
 readonly identity:{id:()=>string;now:()=>string}
 /** Auto Dream 的系统计划端口：装配期接上才建计划，未接线的装配（行业模板、旧测试）照旧只写岗位。 */
 readonly autoDream:AutoDreamPorts|undefined
 readonly readModels:(()=>Promise<ModelOptionsDirectory>)|undefined
 readonly beforeCommit:RoleBeforeCommit|undefined
 constructor(pool:Pool,identity:{id:()=>string;now:()=>string},autoDream?:AutoDreamPorts,readModels?:()=>Promise<ModelOptionsDirectory>,beforeCommit?:RoleBeforeCommit){this.pool=pool;this.identity=identity;this.autoDream=autoDream;this.readModels=readModels;this.beforeCommit=beforeCommit}
 /** 只在新写入时核对明确改选；已保存回执与未改模型不依赖后来目录的可用性。 */
 private async assertModels(initial:RoleRuntimeConfig|undefined,runtime:RoleRuntimeConfig|undefined):Promise<void>{
  if(roleModelsCanSave(initial,runtime,undefined))return
  if(!this.readModels)throw new WorkError('teloa/source-unavailable','暂时无法核对岗位模型，请读取模型目录后重试。')
  if(!roleModelsCanSave(initial,runtime,await this.readModels()))throw new WorkError('teloa/model-unavailable','所选岗位模型或推理档位当前不可用，请按模型目录重新选择。')
 }
 /** 恢复预览和正式编辑共用工作、资料和模型检查，不通过试写再回滚来冒充预览。 */
 private async validateEditInTransaction(client:PoolClient,owner:string,role:DigitalRole,definition:ReturnType<typeof roleWriteDefinition>,expectedProfile:ReturnType<typeof readRoleProfile>|undefined,historicalKnowledge?:ReadonlySet<string>,retiringLoadIds?:readonly string[]){
  if(role.state==='retired'||role.kind!==definition.kind)throw new WorkError('teloa/conflict','已退役员工不能修改，员工身份类型不能变更。')
  const compatible=compatibleRoleConfiguration(role,definition)
  // 默认个人身份保持 active；停用执行委托与运行收口后才可改分身定义。
  if(role.kind==='twin'){
   if(role.state!=='active')throw new WorkError('teloa/conflict','个人分身身份当前不可配置。')
   await assertRoleDelegationsInactive(client,owner,role)
  }else if(role.state!=='paused'&&!compatible)throw new WorkError('teloa/conflict','请先暂停员工并核对关联工作。')
  if(role.kind==='employee')await assertEmployeeWorkIdle(client,owner,role,compatible)
  // 与创建同一核对：不能把引用不到资料的资料范围保存进岗位。
  const previousKnowledge=new Set(role.knowledge.map(id=>id.toLowerCase()))
  // 团队恢复已核对固定资料身份和内容；撤回的历史引用可以保留为未就绪。
  const unchecked=definition.knowledge.filter(id=>!historicalKnowledge?.has(id.toLowerCase()))
  const retainedKnowledge=unchecked.filter(id=>previousKnowledge.has(id.toLowerCase())),addedKnowledge=unchecked.filter(id=>!previousKnowledge.has(id.toLowerCase()))
  // 仅锁定当前定义里已存在的逻辑身份可按员工当前有效基线核验；新增引用一律严格核对原资源。
  await assertRoleKnowledgeReferences(client,owner,addedKnowledge)
  await assertRoleKnowledgeReferences(client,owner,await resolveEmployeeKnowledgeReferences(client,owner,role.id,retainedKnowledge,retiringLoadIds))
  await this.assertModels(role.runtimeConfig,definition.runtimeConfig)
  // 旧调用方若没有资料基线，只允许保留当前姓名头像；不能以不变的执行版本覆盖并发身份修改。
  const currentProfile=readRoleProfile({name:role.name,...(role.avatarKey?{avatarKey:role.avatarKey}:{})})
  const profileBaseline=expectedProfile??readRoleProfile({name:definition.name,...(definition.avatarKey?{avatarKey:definition.avatarKey}:{})})
  if(!isDeepStrictEqual(currentProfile,profileBaseline))throw new WorkError('teloa/version-conflict','员工资料已被修改，请刷新后再保存。')
  return compatible
 }
 async inspectRestoreInTransaction(client:PoolClient,owner:string,roleId:string,fields:unknown,lock=false,historicalKnowledge?:ReadonlySet<string>,retiringLoadIds?:readonly string[],reattaching=false){
  ownerId(owner);if(!uuid(roleId))throw new WorkError('teloa/invalid-input','需要有效员工身份。')
  const definition=roleWriteDefinition(fields),stored=(await client.query('select * from teloa_roles where owner_id=$1 and id=$2'+(lock?' for update':''),[owner,roleId])).rows[0]
  if(!stored)throw new WorkError('teloa/forbidden','员工不存在或不属于当前本人。')
  const role=readStoredRole(stored),pause=role.state==='active'&&!compatibleRoleConfiguration(role,definition)
  if(reattaching&&(role.state!=='retired'||stored.configuration_detached!==true))throw new WorkError('teloa/conflict','员工不属于可恢复的历史采用。')
  // 只有确认后才真正暂停；按拟暂停状态检查原工作能否安全收口。
  await this.validateEditInTransaction(client,owner,pause||reattaching?{...role,state:'paused'}:role,definition,{name:role.name,...role.avatarKey?{avatarKey:role.avatarKey}:{}},historicalKnowledge,retiringLoadIds)
  return {role,definition,pause,historicalKnowledge}
 }
 async findByRequest(owner:string,input:unknown):Promise<DigitalRole|null>{
  ownerId(owner);const row=roleInput(input,['requestId','expectedFields']);if(!uuid(row.requestId))throw new WorkError('teloa/invalid-input','需要有效的创建请求 ID。');const expected=roleDefinition(row.expectedFields)
  const found=(await this.pool.query('select *,request_spec=$3::jsonb as same_request from teloa_roles where owner_id=$1 and request_id=$2',[owner,row.requestId,JSON.stringify(expected)])).rows[0]
  if(!found)return null;if(!found.same_request)throw new WorkError('teloa/storage-corrupt','员工创建请求与固定定义不一致。');return readStoredRole(found)
 }
 async list(owner:string,input:unknown,scope?:string):Promise<DigitalRole[]>{
  ownerId(owner);roleInput(input,[])
  const result=await this.pool.query("select * from teloa_roles where owner_id=$1 and ($2::text is null or definition->'scopes' ? $2) order by created_at,id",[owner,scope??null])
  return result.rows.map(roleWithRetirement)
 }
 async get(owner:string,roleId:string,includeRetirement=false):Promise<DigitalRole|null>{
  ownerId(owner)
  if(!uuid(roleId))throw new WorkError('teloa/invalid-input','员工身份不合法。')
  const row=(await this.pool.query('select * from teloa_roles where owner_id=$1 and id=$2',[owner,roleId])).rows[0]
  return row?(includeRetirement?roleWithRetirement(row):readStoredRole(row)):null
 }
 /** 个人空间初始化时确保默认分身存在；历史数据已有分身时复用最早一条，以保留其个人记录。 */
 async ensurePersonalTwin(owner:string):Promise<DigitalRole>{
  ownerId(owner)
  const existing=await this.pool.query("select * from teloa_roles where owner_id=$1 and definition->>'kind'='twin' order by created_at,id limit 1",[owner])
  if(existing.rows[0])return readStoredRole(existing.rows[0])
  return (await this.createOrExistingWithAdmission(owner,{requestId:personalTwinRequestId,fields:personalTwinFields},undefined,true)).role
 }
 /**
  * 用户亲手招聘的岗位创建后直接 `active`：新员工直接在岗，不再要求先恢复一次。
  * `options.state` 只留给行业模板实例化这类**非用户亲手**的创建路径显式要求 `paused`，
  * 它不在 `roleInput` 允许键里，所以 `roles/create` 端点无法从外部指定初始状态。
  */
 async create(owner:string,input:unknown,options?:RoleCreateOptions):Promise<DigitalRole>{return (await this.createOrExisting(owner,input,options)).role}
 /** 同 `create`，另带出本次是否命中同一请求已建的岗位：判定在创建锁内完成，并发同请求恰有一个拿到 `existing:false`。 */
 async createOrExisting(owner:string,input:unknown,options?:RoleCreateOptions):Promise<{role:DigitalRole;existing:boolean}>{return this.createOrExistingWithAdmission(owner,input,options)}
 private async createOrExistingWithAdmission(owner:string,input:unknown,options?:RoleCreateOptions,systemTwin=false):Promise<{role:DigitalRole;existing:boolean}>{
  ownerId(owner);const row=roleInput(input,['requestId','fields'])
  if(!uuid(row.requestId))throw new WorkError('teloa/invalid-input','需要有效的创建请求 ID。')
  const client=await this.pool.connect()
  try{
   await client.query('begin')
   await client.query('select pg_advisory_xact_lock(hashtextextended($1,0))',[JSON.stringify(['role-create',owner,row.requestId])])
   const existing=(await client.query('select * from teloa_roles where owner_id=$1 and request_id=$2 for update',[owner,row.requestId])).rows[0]
   if(existing){
    let expected:ReturnType<typeof roleDefinition>,stored:ReturnType<typeof roleDefinition>
    try{expected=roleDefinition(row.fields)}catch{throw new WorkError('teloa/invalid-input','员工职责、范围或能力声明不合法。')}
    try{stored=roleDefinition(existing.request_spec)}catch{throw new WorkError('teloa/storage-corrupt','员工创建请求与固定定义不一致。')}
    if(JSON.stringify(stored)!==JSON.stringify(expected))throw new WorkError('teloa/conflict','同一请求不能创建不同的员工。')
    const role=readStoredRole(existing)
    await this.beforeCommit?.(role,client);await options?.beforeCommit?.(role,client)
    await client.query('commit');return {role,existing:true}
   }
   const definition=roleWriteDefinition(row.fields),now=this.identity.now()
   const configurationChange=await beginTeamConfigurationChange(client,owner,definition.kind==='employee'?definition.scopes:[])
   // 资料范围先核对本人资源存在：写出引用不到资料的岗位会让之后每次任务准备都固定失败。
   await assertRoleKnowledgeReferences(client,owner,definition.knowledge)
   await this.assertModels(undefined,definition.runtimeConfig)
   // 唯一默认分身初始化不授予使用权；人类招聘、模板建岗均按 people 核对。
   const admission=systemTwin?undefined:await workAccess.authorize({kind:'capability',capability:'people',ownerId:owner,sessionId:null,objectId:row.requestId as string,operation:'create'})
   admission?.assertCurrent()
   const result=await client.query('insert into teloa_roles(id,owner_id,request_id,request_spec,definition,version,state,created_at,updated_at) values($1,$2,$3,$4,$4,1,$6,$5,$5) returning *',[this.identity.id(),owner,row.requestId,JSON.stringify(definition),now,options?.state??'active'])
   const role=readStoredRole(result.rows[0])
   // 接线失败一律回滚整笔岗位创建：不能留下一位没有每日小结的在岗员工。
   const planChecks:WorkAccessLease[]=[]
   if(this.autoDream)await ensureAutoDreamPlan(client,this.autoDream,owner,role,configurationChange,planChecks)
   await finishTeamConfigurationChange(client,configurationChange,{kind:'employee-create',requestId:row.requestId},now)
   await this.beforeCommit?.(role,client);await options?.beforeCommit?.(role,client)
   for(const check of planChecks)check.assertCurrent();admission?.assertCurrent();await client.query('commit');return {role,existing:false}
  }catch(error){await client.query('rollback');throw error}finally{client.release()}
 }
 /** 姓名与头像不改岗位版本；行锁和原资料对照避免并发覆盖，执行快照与群授权保持不变。 */
 async updateProfile(owner:string,input:unknown):Promise<DigitalRole>{
  ownerId(owner)
  const row=roleInput(input,['roleId','expectedVersion','expectedProfile','profile']),profile=readRoleProfile(row.profile),expected=readRoleProfile(row.expectedProfile)
  if(!uuid(row.roleId)||!Number.isSafeInteger(row.expectedVersion)||(row.expectedVersion as number)<1)throw new WorkError('teloa/invalid-input','员工身份或版本不合法。')
  const client=await this.pool.connect()
  try{
   await client.query('begin')
   const configurationChange=await beginTeamConfigurationChange(client,owner,await teamConfigurationEmployeeScopes(client,owner,[row.roleId]))
   const stored=(await client.query('select * from teloa_roles where id=$1 and owner_id=$2 for update',[row.roleId,owner])).rows[0]
   if(!stored)throw new WorkError('teloa/forbidden','员工不存在或不属于当前本人。')
   const role=readStoredRole(stored)
   await assertTeamConfigurationChangeScopes(client,owner,role.kind==='employee'?role.scopes:[],configurationChange)
   if(role.version!==row.expectedVersion)throw new WorkError('teloa/version-conflict','员工已被修改，请读取新版本后复核。')
   if(role.state==='retired')throw new WorkError('teloa/conflict','已退役员工不能修改。')
   const admission=await workAccess.authorize({kind:'capability',capability:'people',ownerId:owner,sessionId:null,objectId:role.id,operation:'edit'})
   admission.assertCurrent()
   const current=readRoleProfile({name:role.name,...(role.avatarKey?{avatarKey:role.avatarKey}:{})})
   if(isDeepStrictEqual(current,profile)){await this.beforeCommit?.(role,client);await client.query('commit');return role}
   if(!isDeepStrictEqual(current,expected))throw new WorkError('teloa/version-conflict','员工资料已被修改，请刷新后再保存。')
   const {name:_name,avatarKey:_avatar,...definition}=roleDefinition(stored.definition)
   const updated=await client.query('update teloa_roles set definition=$3,updated_at=$4 where id=$1 and owner_id=$2 returning *',[role.id,owner,JSON.stringify({...definition,...profile}),this.identity.now()])
   const saved=readStoredRole(updated.rows[0])
   await finishTeamConfigurationChange(client,configurationChange,{kind:'employee-profile',requestId:this.identity.id()},saved.updatedAt)
   await this.beforeCommit?.(saved,client);admission.assertCurrent();await client.query('commit');return saved
  }catch(error){await client.query('rollback');throw error}finally{client.release()}
 }
 async edit(owner:string,input:unknown):Promise<DigitalRole>{
  editInput(owner,input) // 入参不合法就不占用连接
  const client=await this.pool.connect()
  try{
   await client.query('begin')
   const value=await this.editInTransaction(client,owner,input)
   await client.query('commit');return value
  }catch(error){await client.query('rollback');throw error}finally{client.release()}
 }
 /**
  * 与 `edit` 同一判定、同一编辑回执，只是事务由调用方提供：
  * 行业模板升级按 `use-template` 重放模板字段时，岗位改动必须与继任加载同生共死。
  */
 async editInTransaction(client:PoolClient,owner:string,input:unknown,outer?:TeamConfigurationChangeSet,historicalKnowledge?:ReadonlySet<string>):Promise<DigitalRole>{
  const {row,definition,expectedProfile}=editInput(owner,input)
  if(historicalKnowledge?.size&&!outer)throw new WorkError('teloa/forbidden','历史资料绑定需要团队配置事务。')
  const scopes=[...await teamConfigurationEmployeeScopes(client,owner,[row.roleId as string]),...(definition.kind==='employee'?definition.scopes:[])]
  const configurationChange=await beginTeamConfigurationChange(client,owner,scopes,outer)
  const result=await client.query('select * from teloa_roles where id=$1 and owner_id=$2 for update',[row.roleId,owner])
  if(!result.rows[0])throw new WorkError('teloa/forbidden','员工不存在或不属于当前本人。')
  const role=readStoredRole(result.rows[0])
  const receipts=await client.query('select *,request_spec=$3::jsonb as same_request from teloa_role_edits where role_id=$1 and base_version=$2',[role.id,row.expectedVersion,JSON.stringify(definition)])
  if(receipts.rows[0]){
   await this.beforeCommit?.(role,client)
   if(!receipts.rows[0].same_request)throw new WorkError('teloa/version-conflict','原版本已保存不同修改，请读取新版本后复核。')
   try{
    const {id,ownerId,version,state,createdAt,updatedAt,...fields}=roleInput(receipts.rows[0].result,['id','ownerId','version','state','createdAt','updatedAt','name','kind','scopes','duty','dataScope','executionScope','skills','knowledge','responsibility','runtimeConfig','avatarKey'])
    if(typeof createdAt!=='string'||typeof updatedAt!=='string')throw Error()
    const saved=readStoredRole({id,owner_id:ownerId,version,state,created_at:new Date(createdAt),updated_at:new Date(updatedAt),definition:fields})
    if(saved.id!==role.id||saved.ownerId!==owner||saved.version!==(row.expectedVersion as number)+1||saved.version>role.version||JSON.stringify(roleWriteDefinition(fields))!==JSON.stringify(definition))throw Error()
    return saved
   }catch{throw new WorkError('teloa/storage-corrupt','员工编辑回执损坏，已停止返回结果，请核对记录。')}
  }
  if(role.version!==row.expectedVersion)throw new WorkError('teloa/version-conflict','员工已被修改，请读取新版本后复核。')
  await assertTeamConfigurationChangeScopes(client,owner,role.kind==='employee'?role.scopes:[],outer??configurationChange)
  const compatible=await this.validateEditInTransaction(client,owner,role,definition,expectedProfile,historicalKnowledge)
  const admission=await workAccess.authorize({kind:'capability',capability:'people',ownerId:owner,sessionId:null,objectId:role.id,operation:'edit'})
  admission.assertCurrent()
  const now=this.identity.now()
  const updated=await client.query('update teloa_roles set definition=$3,version=version+1,updated_at=$4 where id=$1 and owner_id=$2 returning *',[role.id,owner,JSON.stringify(definition),now])
  const value=readStoredRole(updated.rows[0]);await client.query('insert into teloa_role_edits(role_id,base_version,request_spec,result) values($1,$2,$3,$4)',[role.id,row.expectedVersion,JSON.stringify(definition),JSON.stringify(value)])
  await recordRoleConfigurationRevision(client,role,value)
  // 普通配置修订保留原授权回执；旧运行通过不可变修订链核验原配置。
  // 授权边界变化仍按新岗位版本续签群授权并立即使旧运行许可失效。
  if(!compatible)await renewRoleGrants(client,owner,value,now)
  await finishTeamConfigurationChange(client,configurationChange,{kind:'employee-edit',requestId:this.identity.id()},now)
  await this.beforeCommit?.(value,client)
  if(!compatible)invalidateRoleWorkEligibility(owner,role.id)
  admission.assertCurrent()
  return value
 }
}
