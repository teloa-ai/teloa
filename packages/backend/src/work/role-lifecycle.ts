import {beginTeamConfigurationChange,finishTeamConfigurationChange,assertTeamConfigurationChangeScopes,teamConfigurationEmployeeScopes} from './team-configuration-revisions.ts'
import type {Pool,PoolClient} from 'pg'
import {WorkError,roleInput,readApplicationExecutorStatus,type ApplicationExecutorStatus,type DigitalRole} from '@teloa/contract'
import {readStoredRole} from './roles.ts'
import {ensureAutoDreamPlan,pauseAutoDreamPlan,autoDreamRequestId,type AutoDreamPorts} from './auto-dream-plans.ts'
import {renewRoleGrants} from './collaboration.ts'
import {workAccess,type WorkAccessLease} from './work-access.ts'
import {invalidateRoleWorkEligibility} from './twin-execution-consents.ts'
import {assertRoleApplicationsReady} from './role-application-readiness.ts'
import {MarketContentStore} from '../market/content-store.ts'
import {assertRoleSkillHttpReady,type RoleSkillHttpSource} from './role-skill-http-readiness.ts'
import {prepareRoleIndustrySkills,assertRoleIndustrySkillsReady,type RoleIndustrySkillReadinessPorts} from './role-industry-skill-readiness.ts'
import {assertRoleKnowledgeReady,type RoleKnowledgeReadinessPorts} from './role-knowledge-readiness.ts'
import {prepareRoleSkillPrograms,assertRoleSkillProgramsReady} from './role-skill-programs.ts'
const uuid=(v:unknown):v is string=>typeof v==='string'&&/^[a-f0-9]{8}-[a-f0-9]{4}-[1-5][a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i.test(v)
export type RoleLifecycleResult={role:DigitalRole;appliedVersion:number;handoffTaskIds:string[]}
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
 readonly beforeCommit:((role?:DigitalRole)=>Promise<void>)|undefined
 readonly skillReadiness:RoleIndustrySkillReadinessPorts|undefined
 readonly knowledgeReadiness:RoleKnowledgeReadinessPorts|undefined
 readonly executionReadiness:(()=>Promise<ApplicationExecutorStatus>)|undefined
 constructor(pool:Pool,identity:{id:()=>string;now:()=>string},autoDream?:AutoDreamPorts,skillHttpSource?:RoleSkillHttpSource,beforeCommit?:(role?:DigitalRole)=>Promise<void>,skillReadiness?:RoleIndustrySkillReadinessPorts,knowledgeReadiness?:RoleKnowledgeReadinessPorts,executionReadiness?:()=>Promise<ApplicationExecutorStatus>){this.pool=pool;this.identity=identity;this.autoDream=autoDream;this.skillHttpSource=skillHttpSource;this.beforeCommit=beforeCommit;this.skillReadiness=skillReadiness;this.knowledgeReadiness=knowledgeReadiness;this.executionReadiness=executionReadiness}
 async change(owner:string,input:unknown):Promise<RoleLifecycleResult>{
  transitionInput(owner,input)
  const client=await this.pool.connect()
  try{await client.query('begin');const result=await this.changeInTransaction(client,owner,input);await client.query('commit');return result}
  catch(error){await client.query('rollback');throw error}finally{client.release()}
 }
 /** 与资源升级共用事务；调用方提交失败时，员工状态、系统计划和回执一起回滚。 */
 async changeInTransaction(client:PoolClient,owner:string,input:unknown):Promise<RoleLifecycleResult>{
  const row=transitionInput(owner,input)
  const reason=row.reason.trim(),spec=JSON.stringify({action:row.action,reason})
   const replay=row.action==='resume'&&(await client.query('select 1 from teloa_role_transitions where role_id=$1 and base_version=$2',[row.roleId,row.expectedVersion])).rows.length>0
   const needsPlan=row.action==='resume'&&!replay&&this.autoDream&&!(await client.query("select 1 from teloa_plans where owner_id=$1 and source->>'kind'='system-digest' and source->>'roleId'=$2",[owner,row.roleId])).rowCount
   const configurationChange=needsPlan?await beginTeamConfigurationChange(client,owner,await teamConfigurationEmployeeScopes(client,owner,[row.roleId])):[]
   const programs=row.action==='resume'&&!replay?await prepareRoleSkillPrograms(client,owner,row.roleId):undefined
   const skills=programs?await prepareRoleIndustrySkills(client,owner,row.roleId,programs.installationIds):undefined
   const found=await client.query('select * from teloa_roles where id=$1 and owner_id=$2 for update',[row.roleId,owner])
   if(!found.rows[0])throw new WorkError('teloa/forbidden','员工不存在或不属于当前本人。')
   const role=readStoredRole(found.rows[0])
   const prior=await client.query('select *,request_spec=$3::jsonb as same_request from teloa_role_transitions where role_id=$1 and base_version=$2',[role.id,row.expectedVersion,spec])
   if(prior.rows[0]){
    if(!prior.rows[0].same_request)throw new WorkError('teloa/version-conflict','原员工版本已执行不同操作，请复核当前状态。')
    const ids:unknown=prior.rows[0].handoff_task_ids,appliedVersion=(row.expectedVersion as number)+1
    if(appliedVersion>role.version||!Array.isArray(ids)||!ids.every(uuid)||new Set(ids).size!==ids.length)throw new WorkError('teloa/storage-corrupt','员工状态回执损坏，请核对原记录。')
    await this.beforeCommit?.(role);return {role,appliedVersion,handoffTaskIds:ids}
   }
   if(role.version!==row.expectedVersion)throw new WorkError('teloa/version-conflict','员工已变化，请读取新版本后复核。')
   if(role.kind==='twin')throw new WorkError('teloa/conflict','分身身份不能暂停或退役，请单独停用执行委托。')
   if(role.state==='retired'||row.action==='pause'&&role.state!=='active'||row.action==='resume'&&role.state!=='paused')throw new WorkError('teloa/conflict','当前员工状态不能执行此操作。')
   let needsExecutor=false
   if(row.action==='resume'){
    needsExecutor=await assertRoleApplicationsReady(client,owner,role.id,new MarketContentStore(this.pool,this.identity))
    await assertRoleSkillHttpReady(client,owner,role.id,this.skillHttpSource)
    if(!programs)throw new WorkError('teloa/storage-corrupt','员工启用缺少脚本授权依据。')
    await assertRoleSkillProgramsReady(client,owner,role,programs,this.skillReadiness?.models)
    needsExecutor ||= programs.uses.length>0
   }
   const now=this.identity.now(),handoffTaskIds:string[]=[]
   // 与新交办共用岗位行锁；以后任务接任/结束也须按岗位→任务的次序加锁。
   if(row.action==='retire'){
    const tasks=await client.query("select id,version from teloa_tasks where owner_id=$1 and assignee_role_id=$2 and state not in ('completed','cancelled') order by id for update",[owner,role.id])
    for(const task of tasks.rows){
     if(!uuid(task.id)||!Number.isSafeInteger(task.version)||task.version<1)throw new WorkError('teloa/storage-corrupt','待交接任务身份或版本损坏。')
     await client.query("insert into teloa_task_handoffs(id,task_id,from_role_id,owner_id,role_version,task_version,reason,created_at,status) values($1,$2,$3,$4,$5,$6,$7,$8,'pending')",[this.identity.id(),task.id,role.id,owner,role.version+1,task.version,reason,now])
     handoffTaskIds.push(task.id)
    }
   }
   const admission=row.action==='resume'?await workAccess.authorize({kind:'capability',capability:'people',ownerId:owner,sessionId:null,objectId:role.id,operation:'resume'}):undefined
   admission?.assertCurrent()
   const state=row.action==='pause'?'paused':row.action==='resume'?'active':'retired'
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
   await client.query('insert into teloa_role_transitions(role_id,base_version,request_spec,handoff_task_ids,created_at) values($1,$2,$3,$4,$5)',[role.id,role.version,spec,JSON.stringify(handoffTaskIds),now])
   if(row.action==='resume'){
    if(!skills)throw new WorkError('teloa/storage-corrupt','员工启用检查缺少当前技能依据。')
    await assertRoleIndustrySkillsReady(client,owner,current,skills,this.skillReadiness)
    await assertRoleKnowledgeReady(client,owner,current,this.knowledgeReadiness)
    // 文件核对可能等待外部服务；最终检查节点，失败连同状态、计划和回执一起回滚。
    // 只针对必需本地应用或已明确选用的脚本。普通方法和远程应用不探测执行器。
    if(needsExecutor){
     const node=readApplicationExecutorStatus(await this.executionReadiness?.()??{state:'unconfigured'})
     if(node.state!=='ready')throw new WorkError('teloa/dependency-unavailable',node.state==='unconfigured'?'员工所需运行节点尚未配置，请先完成隔离执行器准备。':'员工所需运行节点暂不可用，请恢复执行器后再启用。',{reason:'role-execution-node-'+node.state,roleId:role.id})
    }
   }
   // 来源及文件核验可能等待宿主；最终会话授权必须在这些等待之后再核对。
   await finishTeamConfigurationChange(client,configurationChange,{kind:'plan-create',requestId:autoDreamRequestId(owner,current.id,'create')},now)
   await this.beforeCommit?.(current)
   for(const check of planChecks)check.assertCurrent()
   invalidateRoleWorkEligibility(owner,role.id);admission?.assertCurrent();return {role:current,appliedVersion:current.version,handoffTaskIds}
 }
}
