import {isDeepStrictEqual as same} from 'node:util'
import {WorkError,workObject,workUuid,readTaskCompletionPolicy,readPlanWorkConfiguration} from '@teloa/contract'
import {readStoredPlan,receiptPlan,validateRole,verifyPlanSource,type PlanService} from './plans.ts'
import {readStoredRole} from './roles.ts'
import {roleWorkOutstanding} from './role-delegations.ts'
import {preparePlanWorkDefinition} from './plan-work-configuration.ts'
import {beginTeamConfigurationChange,finishTeamConfigurationChange,teamConfigurationPlanScopes} from './team-configuration-revisions.ts'
import {teamConfigurationHash as hash} from './team-configuration-composition.ts'
import {authorizeOwnerWork} from './twin-execution-consents.ts'
import {workAccess} from './work-access.ts'
import {recordPlanRecovery} from './plan-recovery-boundary.ts'

/** 本人单独确认启用；采用恢复定义不等于恢复历史许可或重放旧事件。 */
export async function activateRestoredPlan(service:PlanService,owner:string,input:unknown){
 const v=workObject(input,['requestId','planId','expectedVersion','restorationRequestId'])
 if(!owner.trim()||!workUuid(v.requestId)||!workUuid(v.planId)||!workUuid(v.restorationRequestId)||!Number.isSafeInteger(v.expectedVersion)||Number(v.expectedVersion)<1||!service.ownerAuthority)throw new WorkError('teloa/invalid-input','恢复计划的启用请求不完整。')
 const db=await service.pool.connect(),corrupt=()=>new WorkError('teloa/storage-corrupt','恢复计划的启用回执不完整。')
 try{
  await db.query('begin');const outer=await beginTeamConfigurationChange(db,owner,await teamConfigurationPlanScopes(db,owner,v.planId))
  await db.query('select pg_advisory_xact_lock(hashtextextended($1,0))',[JSON.stringify(['plan-change',owner,v.requestId])])
  const observed=(await db.query('select * from teloa_plans where owner_id=$1 and id=$2',[owner,v.planId])).rows[0]
  if(!observed||!observed.role_id)throw new WorkError('teloa/forbidden','原自动化不属于当前本人。')
  const seal=await authorizeOwnerWork(service.ownerAuthority,owner,{requestId:v.requestId,roleId:observed.role_id,operation:'confirm'})
  const prior=(await db.query('select * from teloa_plan_changes where owner_id=$1 and request_id=$2',[owner,v.requestId])).rows[0]
  if(prior){
   if(!same(prior.request_spec,{action:'activate-restored',...v}))throw new WorkError('teloa/conflict','原请求已保存其他计划操作。')
   const result=receiptPlan(prior.result)
   if(prior.plan_id!==v.planId||result.id!==v.planId||result.ownerId!==owner||result.version!==Number(v.expectedVersion)+1||result.state!=='active'||result.configurationRestoration||result.triggerRetirement||hash(result)!==prior.result_hash)throw corrupt()
   seal.assertCurrent();await db.query('commit');return result
  }
  // 与新准备/领取互斥后再锁计划和任务，避免计划→任务与准备的任务→计划反向等待。
  const roleRow=(await db.query('select * from teloa_roles where owner_id=$1 and id=$2 for update',[owner,observed.role_id])).rows[0],role=readStoredRole(roleRow),plan=readStoredPlan((await db.query('select * from teloa_plans where owner_id=$1 and id=$2 for update',[owner,v.planId])).rows[0]),restoration=plan.configurationRestoration,target=restoration?.configuration
  if(plan.version!==v.expectedVersion||!restoration||restoration.retirement.requestId!==v.restorationRequestId)throw new WorkError('teloa/version-conflict','恢复配置已变化，请重新核对。')
  if(!target)throw new WorkError('teloa/conflict','此计划已从当前配置移除；请先选择需要恢复的配置。')
  const rows=(await db.query('select o.plan_version,o.config_version,t.id from teloa_plan_occurrences o left join teloa_tasks t on t.owner_id=o.owner_id and t.request_id=o.task_request_id where o.owner_id=$1 and o.plan_id=$2',[owner,plan.id])).rows
  const tasks=(await db.query('select id,state from teloa_tasks where owner_id=$1 and id=any($2::uuid[]) order by id for update',[owner,rows.flatMap(r=>r.id?[r.id]:[])])).rows
  if(tasks.some(t=>!['completed','cancelled'].includes(t.state))||rows.some(row=>!row.id&&row.plan_version===plan.version&&row.config_version===plan.configVersion)||await roleWorkOutstanding(db,owner,role.id,{taskIds:tasks.map(t=>t.id)}))throw new WorkError('teloa/conflict','原计划还有未结束的工作，请先完成或处理原执行。')
  await service.verifyIndustryLoad(db,owner,plan.id)
  await verifyPlanSource(owner,target.source,service.marketSources,db,service.ownerPlans)
  const {completion,notificationPolicy,...wanted}=target.fields,configVersion=plan.configVersion+1,completionPolicy=readTaskCompletionPolicy(completion.kind==='manual'?completion:{...completion,authorizationVersion:configVersion})
  const fields={...wanted,...notificationPolicy===null?{}:{notificationPolicy},completionPolicy}
  const assignment=await validateRole(db,service.pool,owner,roleRow,fields,role.version,plan.source)
  const permission=await workAccess.authorize({kind:'capability',capability:'automation',ownerId:owner,sessionId:null,objectId:plan.id,operation:'resume'}),now=service.identity.now()
  const work=target.work?await preparePlanWorkDefinition(db,service.pool,service.identity,service.ownerAuthority,owner,v.requestId,role,{...plan,trigger:target.fields.trigger,groupId:target.fields.groupId},readPlanWorkConfiguration({...target.work,completion:completionPolicy}),service.businessSource):undefined
  if(!work&&plan.workDefinition)await db.query("update teloa_work_controls set state='ended',generation=generation+1,version=version+1,updated_at=$3 where owner_id=$1 and id=$2",[owner,plan.workDefinition.definitionControlId,now])
  await recordPlanRecovery(db,plan,{now,reason:'configuration-change'})
  const saved=readStoredPlan((await db.query("update teloa_plans set definition=$3,notification_policy=$4,role_version=$5,work_definition=$6,version=version+1,config_version=$7,state='active',archived_reason=null,archived_at=null,updated_at=$8,trigger_retirement=null,configuration_restoration=null where owner_id=$1 and id=$2 returning *",[owner,plan.id,JSON.stringify({...fields,notificationPolicy:notificationPolicy??undefined}),notificationPolicy,role.version,work?JSON.stringify(work.workDefinition):null,configVersion,now])).rows[0])
  await recordPlanRecovery(db,saved,{now,reason:'plan-enable'})
  await db.query('insert into teloa_plan_changes(owner_id,request_id,plan_id,request_spec,result,result_hash,created_at) values($1,$2,$3,$4,$5,$6,$7)',[owner,v.requestId,plan.id,JSON.stringify({action:'activate-restored',...v}),JSON.stringify(saved),hash(saved),now])
  await finishTeamConfigurationChange(db,outer,{kind:'plan-configuration',requestId:v.requestId},now)
  seal.assertCurrent();assignment.assertCurrent();permission.assertCurrent();work?.lease.assertCurrent();work?.admission.assertCurrent();await db.query('commit');return saved
 }catch(error){await db.query('rollback');throw error}finally{db.release()}
}
