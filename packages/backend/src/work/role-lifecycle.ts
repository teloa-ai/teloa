import {beginTeamConfigurationChange,finishTeamConfigurationChange,assertTeamConfigurationChangeScopes,teamConfigurationEmployeeScopes,type TeamConfigurationChangeSet} from './team-configuration-revisions.ts'
import type {Pool,PoolClient} from 'pg'
import {WorkError,roleInput,type ApplicationExecutorStatus,type DigitalRole,type RoleLifecycleReceipt} from '@teloa/contract'
import {readStoredRole,type RoleBeforeCommit} from './roles.ts'
import {ensureAutoDreamPlan,pauseAutoDreamPlan,autoDreamRequestId,type AutoDreamPorts} from './auto-dream-plans.ts'
import {renewRoleGrants} from './collaboration.ts'
import {workAccess,type WorkAccessLease} from './work-access.ts'
import {invalidateRoleWorkEligibility} from './twin-execution-consents.ts'
import type {RoleSkillHttpSource} from './role-skill-http-readiness.ts'
import type {RoleIndustrySkillReadinessPorts} from './role-industry-skill-readiness.ts'
import type {RoleKnowledgeReadinessPorts} from './role-knowledge-readiness.ts'
import type {RoleIndustryConnectionReadiness} from './role-industry-connection-readiness.ts'
import {RoleReadinessService} from './role-readiness.ts'
import {roleRetirementOutstanding,storedRoleRetirement} from './role-retirement.ts'
const uuid=(v:unknown):v is string=>typeof v==='string'&&/^[a-f0-9]{8}-[a-f0-9]{4}-[1-5][a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i.test(v)
export type RoleLifecycleResult=RoleLifecycleReceipt
export async function initializeRoleLifecycle(pool:Pool):Promise<void>{
 await pool.query(`create unique index if not exists teloa_tasks_identity_owner on teloa_tasks(id,owner_id);
 create table if not exists teloa_role_transitions (
  role_id uuid not null references teloa_roles(id),base_version integer not null check(base_version>0),
  request_spec jsonb not null check(jsonb_typeof(request_spec)='object'),
  handoff_task_ids jsonb not null check(jsonb_typeof(handoff_task_ids)='array'),created_at timestamptz not null,
  primary key(role_id,base_version)
 );
 create table if not exists teloa_task_handoffs (
  id uuid primary key,task_id uuid not null,from_role_id uuid not null,owner_id text not null,
  role_version integer not null check(role_version>0),task_version integer not null check(task_version>0),
  reason text not null,created_at timestamptz not null,status text not null check(status in ('pending','resolved')),
  foreign key(task_id,owner_id) references teloa_tasks(id,owner_id),
  foreign key(from_role_id,owner_id) references teloa_roles(id,owner_id),unique(task_id,from_role_id)
 )`)
}
function transitionInput(owner:string,input:unknown){
  if(typeof owner!=='string'||!owner.trim()||owner.length>128)throw new WorkError('teloa/forbidden','需要有效的本人身份。')
  const row=roleInput(input,['roleId','expectedVersion','action','reason'])
  if(!uuid(row.roleId)||!Number.isSafeInteger(row.expectedVersion)||(row.expectedVersion as number)<1||typeof row.action!=='string'||!['pause','resume','retire'].includes(row.action)||typeof row.reason!=='string'||!row.reason.trim()||row.reason.length>4000)throw new WorkError('teloa/invalid-input','员工操作、版本或原因不合法。')
  return {roleId:row.roleId,expectedVersion:row.expectedVersion as number,action:row.action,reason:row.reason}
}
export class RoleLifecycleService{
 readonly pool:Pool
 readonly identity:{id:()=>string;now:()=>string}
 /** Auto Dream 的系统计划端口：装配期接上才随岗位同步计划状态，未接线的装配照旧只改岗位。 */
 readonly autoDream:AutoDreamPorts|undefined
 readonly skillHttpSource:RoleSkillHttpSource|undefined
 readonly beforeCommit:RoleBeforeCommit|undefined
 readonly skillReadiness:RoleIndustrySkillReadinessPorts|undefined
 readonly knowledgeReadiness:RoleKnowledgeReadinessPorts|undefined
 readonly executionReadiness:(()=>Promise<ApplicationExecutorStatus>)|undefined
 readonly connectionReadiness:RoleIndustryConnectionReadiness|undefined
 constructor(pool:Pool,identity:{id:()=>string;now:()=>string},autoDream?:AutoDreamPorts,skillHttpSource?:RoleSkillHttpSource,beforeCommit?:RoleBeforeCommit,skillReadiness?:RoleIndustrySkillReadinessPorts,knowledgeReadiness?:RoleKnowledgeReadinessPorts,executionReadiness?:()=>Promise<ApplicationExecutorStatus>,connectionReadiness?:RoleIndustryConnectionReadiness){this.pool=pool;this.identity=identity;this.autoDream=autoDream;this.skillHttpSource=skillHttpSource;this.beforeCommit=beforeCommit;this.skillReadiness=skillReadiness;this.knowledgeReadiness=knowledgeReadiness;this.executionReadiness=executionReadiness;this.connectionReadiness=connectionReadiness}
 async change(owner:string,input:unknown):Promise<RoleLifecycleResult>{
  transitionInput(owner,input)
  const client=await this.pool.connect()
  try{await client.query('begin');const result=await this.changeInTransaction(client,owner,input);await client.query('commit');return result}
  catch(error){await client.query('rollback');throw error}finally{client.release()}
 }
 /** 团队恢复只切换本域的采用。归档历史留在同一员工，重新采用从暂停状态开始。 */
 async changeConfigurationMembershipInTransaction(client:PoolClient,owner:string,scope:string,expected:DigitalRole,membership:'attach'|'detach',outer:TeamConfigurationChangeSet):Promise<DigitalRole>{
  await assertTeamConfigurationChangeScopes(client,owner,[scope],outer)
  const row=(await client.query('select * from teloa_roles where owner_id=$1 and id=$2 for update',[owner,expected.id])).rows[0]
  if(!row)throw new WorkError('teloa/forbidden','员工不存在或不属于当前本人。')
  const role=readStoredRole(row),detaching=membership==='detach'
  if(role.kind!=='employee'||role.scopes.length!==1||role.scopes[0]!==scope||role.version!==expected.version||
   role.state!==expected.state||storedRoleRetirement(row)||(detaching?role.state==='retired'||row.configuration_detached:role.state!=='retired'||!row.configuration_detached)){
   throw new WorkError('teloa/version-conflict','员工采用状态已变化，请重新核对。')
  }
  if(detaching&&await roleRetirementOutstanding(client,owner,role.id))throw new WorkError('teloa/conflict','员工仍有工作在途，请等待收口。',{reason:'role-work-outstanding'})
  const saved=(await client.query('update teloa_roles set state=$3,configuration_detached=$4,version=version+1,updated_at=$5 where owner_id=$1 and id=$2 returning *',
   [owner,role.id,detaching?'retired':'paused',detaching,this.identity.now()])).rows[0]
  const current=readStoredRole(saved)
  if(detaching&&this.autoDream)await pauseAutoDreamPlan(client,this.autoDream,owner,role.id)
  await this.beforeCommit?.(current,client)
  invalidateRoleWorkEligibility(owner,role.id)
  return current
 }
 /** 常驻宿主只推进已经受理的原请求。单个员工暂不可核对时，后续员工继续。 */
 async advancePendingRetirements(owner:string,signal:AbortSignal,report:(roleId:string,code:string)=>void,reconcile?:(roleId:string,signal:AbortSignal)=>Promise<number>):Promise<void>{
  const rows=(await this.pool.query(`select id,version,retirement from teloa_roles where owner_id=$1 and retirement is not null and state<>'retired'
   and retirement_checked_at<=$2::timestamptz-interval '5 seconds' order by retirement_checked_at,id limit 16`,[owner,this.identity.now()])).rows
  for(const row of rows){
   signal.throwIfAborted()
   try{
    const progress=storedRoleRetirement(row)!
    await reconcile?.(row.id,signal)
    signal.throwIfAborted()
    await this.change(owner,{roleId:row.id,expectedVersion:progress.expectedVersion,action:'retire',reason:progress.reason})
   }catch(error){
    report(row.id,error instanceof WorkError?error.code:'teloa/storage-unavailable')
    await this.pool.query("update teloa_roles set retirement_checked_at=greatest(retirement_checked_at,$4) where owner_id=$1 and id=$2 and retirement=$3 and state<>'retired'",[owner,row.id,row.retirement,this.identity.now()])
   }
  }
 }
 /** 与资源升级共用事务；调用方提交失败时，员工状态、系统计划和回执一起回滚。 */
 async changeInTransaction(client:PoolClient,owner:string,input:unknown):Promise<RoleLifecycleResult>{
  const row=transitionInput(owner,input)
  const reason=row.reason.trim(),spec=JSON.stringify({action:row.action,reason})
   const replay=row.action==='resume'&&(await client.query('select 1 from teloa_role_transitions where role_id=$1 and base_version=$2',[row.roleId,row.expectedVersion])).rows.length>0
   const needsPlan=row.action==='resume'&&!replay&&this.autoDream&&!(await client.query("select 1 from teloa_plans where owner_id=$1 and source->>'kind'='system-digest' and source->>'roleId'=$2",[owner,row.roleId])).rowCount
   const configurationChange=needsPlan?await beginTeamConfigurationChange(client,owner,await teamConfigurationEmployeeScopes(client,owner,[row.roleId])):[]
   const readiness=new RoleReadinessService(this.pool,this.identity,{skillHttpSource:this.skillHttpSource,skills:this.skillReadiness,knowledge:this.knowledgeReadiness,executor:this.executionReadiness,connections:this.connectionReadiness})
   const prepared=row.action==='resume'&&!replay?await readiness.prepareInTransaction(client,owner,row.roleId):undefined
   const found=await client.query('select * from teloa_roles where id=$1 and owner_id=$2 for update',[row.roleId,owner])
   if(!found.rows[0])throw new WorkError('teloa/forbidden','员工不存在或不属于当前本人。')
   const stored=found.rows[0],role=readStoredRole(stored),retirement=storedRoleRetirement(stored)
   const original=row.action==='retire'?retirement:undefined
   if(original&&(original.expectedVersion!==row.expectedVersion||original.reason!==reason))throw new WorkError('teloa/version-conflict','员工已有原退役请求，请核对该请求。')
   if(original&&role.state==='retired'){
    const appliedVersion=stored.retirement_applied_version
    if(!Number.isSafeInteger(appliedVersion)||appliedVersion<=original.expectedVersion||appliedVersion>role.version)throw new WorkError('teloa/storage-corrupt','员工归档回执损坏。')
    await this.beforeCommit?.(role,client)
    return {role,appliedVersion,handoffTaskIds:[]}
   }
   const prior=original?undefined:(await client.query('select *,request_spec=$3::jsonb as same_request from teloa_role_transitions where role_id=$1 and base_version=$2',[role.id,row.expectedVersion,spec])).rows[0]
   if(prior){
    if(!prior.same_request)throw new WorkError('teloa/version-conflict','原员工版本已执行不同操作，请复核当前状态。')
    const ids:unknown=prior.handoff_task_ids,appliedVersion=row.expectedVersion+1
    if(appliedVersion>role.version||!Array.isArray(ids)||!ids.every(uuid)||new Set(ids).size!==ids.length)throw new WorkError('teloa/storage-corrupt','员工状态回执损坏，请核对原记录。')
    await this.beforeCommit?.(role,client);return {role,appliedVersion,handoffTaskIds:ids}
   }
   if(!original&&role.version!==row.expectedVersion)throw new WorkError('teloa/version-conflict','员工已变化，请读取新版本后复核。')
   if(role.kind==='twin')throw new WorkError('teloa/conflict','分身身份不能暂停或退役，请单独停用执行委托。')
   if(role.state==='retired'||row.action==='pause'&&role.state!=='active'||row.action==='resume'&&role.state!=='paused')throw new WorkError('teloa/conflict','当前员工状态不能执行此操作。')
   if(row.action==='resume'&&retirement)throw new WorkError('teloa/conflict','员工正在等待归档，不能恢复接单。',{reason:'role-retiring'})
   let needsExecutor=false
   if(row.action==='resume'){
    if(!prepared)throw new WorkError('teloa/storage-corrupt','员工启用缺少当前就绪依据。')
    needsExecutor=await readiness.assertAccessInTransaction(client,owner,role,prepared)
   }
   const now=this.identity.now(),requested=row.action==='retire'?(original??{expectedVersion:row.expectedVersion,reason,startedAt:now}):undefined
   if(requested&&await roleRetirementOutstanding(client,owner,role.id)){
    await client.query('update teloa_roles set retirement=$3,retirement_checked_at=$4 where owner_id=$1 and id=$2',[owner,role.id,requested,now])
    await this.beforeCommit?.(role,client)
    return {role:{...role,retirement:requested},appliedVersion:null,handoffTaskIds:[]}
   }
   const admission=row.action==='resume'?await workAccess.authorize({kind:'capability',capability:'people',ownerId:owner,sessionId:null,objectId:role.id,operation:'resume'}):undefined
   admission?.assertCurrent()
   const state=row.action==='pause'?'paused':row.action==='resume'?'active':'retired'
   if(requested)await client.query('update teloa_roles set retirement=$3,retirement_checked_at=$4,retirement_applied_version=version+1 where owner_id=$1 and id=$2',[owner,role.id,requested,now])
   const updated=await client.query('update teloa_roles set state=$3,version=version+1,updated_at=$4 where id=$1 and owner_id=$2 returning *',[role.id,owner,state,now])
   const current=readStoredRole(updated.rows[0])
   // 恢复在岗同样把岗位版本 +1，群授权因此整体判 `invalidated`：改使命的完整动线是「暂停→改→恢复」，
   // 只在改定义那一笔续签救不回来，恢复这一笔必须照新版本再续一次（`collaboration.ts` 的 `renewRoleGrants`）。
   if(row.action==='resume')await renewRoleGrants(client,owner,current,now)
   // 岗位新状态已经落库，系统计划在同一笔事务里跟上；接线失败一律回滚整笔岗位操作。
   const planChecks:WorkAccessLease[]=[]
   if(this.autoDream){
    if(row.action==='resume'){if(needsPlan)await assertTeamConfigurationChangeScopes(client,owner,current.scopes,configurationChange);await ensureAutoDreamPlan(client,this.autoDream,owner,current,configurationChange,planChecks)}
    else await pauseAutoDreamPlan(client,this.autoDream,owner,current.id)
   }
   if(!requested)await client.query("insert into teloa_role_transitions(role_id,base_version,request_spec,handoff_task_ids,created_at) values($1,$2,$3,'[]',$4)",[role.id,role.version,spec,now])
   if(row.action==='resume'){
    if(!prepared)throw new WorkError('teloa/storage-corrupt','员工启用检查缺少当前就绪依据。')
    await readiness.assertResourcesInTransaction(client,owner,current,prepared,needsExecutor)
   }
   // 来源及文件核验可能等待宿主；最终会话授权必须在这些等待之后再核对。
   await finishTeamConfigurationChange(client,configurationChange,{kind:'plan-create',requestId:autoDreamRequestId(owner,current.id,'create')},now)
   await this.beforeCommit?.(current,client)
   for(const check of planChecks)check.assertCurrent()
   invalidateRoleWorkEligibility(owner,role.id);admission?.assertCurrent()
   return {role:retirement&&state!=='retired'?{...current,retirement}:current,appliedVersion:current.version,handoffTaskIds:[]}
 }
}
