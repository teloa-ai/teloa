import type {PoolClient} from 'pg'
import {WorkError,readRoleRetirementProgress,type RoleRetirementProgress} from '@teloa/contract'
import {roleWorkOutstanding} from './role-delegations.ts'

export function storedRoleRetirement(row:Record<string,unknown>):RoleRetirementProgress|undefined{
 if(row.retirement==null)return
 try{
  const progress=readRoleRetirementProgress(row.retirement)
  if(typeof row.version!=='number'||progress.expectedVersion>row.version)throw Error()
  return progress
 }catch{throw new WorkError('teloa/storage-corrupt','员工待归档记录损坏。')}
}

/** 新工作的受理方必须持有员工行共享锁直到提交；归档同一行用排他锁。 */
export async function assertRoleAcceptsNewWork(db:PoolClient,owner:string,roleId:string):Promise<void>{
 const role=(await db.query('select state,retirement from teloa_roles where owner_id=$1 and id=$2 for share',[owner,roleId])).rows[0]
 if(!role||role.state==='retired')throw new WorkError('teloa/conflict','员工当前无法接收新工作。')
 if(role.retirement!=null)throw new WorkError('teloa/conflict','员工正在等待归档，已停止接收新工作。',{reason:'role-retiring'})
}

/** 排他员工锁阻止新增受理。普通读核对在途事实，避免反向等待持有工作锁的派发事务。 */
export async function roleRetirementOutstanding(db:PoolClient,owner:string,roleId:string):Promise<boolean>{
 const checks:[string[],string][]=[
  [['teloa_tasks'],`select 1 from teloa_tasks where owner_id=$1 and assignee_role_id=$2 and state not in ('completed','cancelled')`],
  [['teloa_plan_occurrences','teloa_plans','teloa_tasks'],`select 1 from teloa_plan_occurrences o join teloa_plans p on p.owner_id=o.owner_id and p.id=o.plan_id
   where o.owner_id=$1 and p.role_id=$2 and p.state='active' and o.plan_version=p.version and o.config_version=p.config_version
   and not exists(select 1 from teloa_tasks t where t.owner_id=o.owner_id and t.request_id=o.task_request_id)`],
  [['teloa_conversation_work_requests','teloa_tasks'],`select 1 from teloa_conversation_work_requests w
   where w.owner_id=$1 and w.request_spec->>'roleId'=$2::text and w.stopped_at is null
   and not exists(select 1 from teloa_tasks t where t.owner_id=w.owner_id and t.request_id=w.task_child_request_id)`],
  [['teloa_conversation_report_tasks','teloa_conversation_work_requests','teloa_tasks'],`select 1 from teloa_conversation_report_tasks c
   join teloa_conversation_work_requests w on w.owner_id=c.owner_id and w.request_id=c.request_id
   where c.owner_id=$1 and c.role_id=$2 and w.stopped_at is null
   and not exists(select 1 from teloa_tasks t where t.owner_id=c.owner_id and t.request_id=c.child_request_id)`],
  [['teloa_team_native_work'],`select 1 from teloa_team_native_work w where w.owner_id=$1 and $2=any(w.role_ids) and w.state in ('reserved','accepted')`],
  [['teloa_group_messages','teloa_group_routing_decisions','teloa_group_routing_wakes'],`select 1 from teloa_group_routing_wakes w
   join teloa_group_messages m on m.owner_id=w.owner_id and m.group_id=w.group_id and m.id=w.message_id
   where w.owner_id=$1 and w.state in ('pending','leased') and m.author_id='self'
   and m.mention_snapshot @> jsonb_build_array(jsonb_build_object('roleId',$2::text))
   and not exists(select 1 from teloa_group_routing_decisions d where d.owner_id=m.owner_id and d.message_id=m.id)`],
  [['teloa_group_routing_outbox'],`select 1 from teloa_group_routing_outbox o where o.owner_id=$1 and o.role_id=$2
   and (o.state in ('waiting','pending','leased','submitted','unknown')
   or o.reply_execution is not null and (o.reply_execution->>'state' in ('prepared','submitting','accepted','active','unknown')
    or o.reply_execution ? 'nativeMessageId' and not (o.reply_execution ? 'evidence' or o.reply_execution ? 'nativeTerminal')))`],
  [['teloa_group_work_inputs','teloa_tasks'],`select 1 from teloa_group_work_inputs i join teloa_tasks t on t.owner_id=i.owner_id and t.id=i.task_id
   where i.owner_id=$1 and t.assignee_role_id=$2 and i.state in ('reserved','continued','unknown')`],
  [['teloa_employee_api_work'],`select 1 from teloa_employee_api_work where owner_id=$1 and employee_id=$2 and state not in ('succeeded','failed','cancelled')`],
  [['teloa_security_actions','teloa_security_action_executions','teloa_tasks'],`select 1 from teloa_security_action_executions e
   join teloa_security_actions a on a.owner_id=e.owner_id and a.id=e.action_id join teloa_tasks t on t.owner_id=a.owner_id and t.id=a.task_id
   where e.owner_id=$1 and t.assignee_role_id=$2 and e.state in ('dispatching','accepted','effect_unknown')`],
  [['teloa_task_runs'],`select 1 from teloa_task_runs where owner_id=$1 and role_id=$2 and state='submission_unknown'`],
  [['teloa_task_runs','teloa_group_messages'],`select 1 from teloa_task_runs r where r.owner_id=$1 and r.role_id=$2
   and r.state='ended' and r.group_publication is not null
   and not exists(select 1 from teloa_group_messages m where m.owner_id=r.owner_id and m.run_id=r.id)`],
 ]
 const names=[...new Set(checks.flatMap(([tables])=>tables))]
 const present=new Set((await db.query('select name from unnest($1::text[]) name where to_regclass(name) is not null',[names])).rows.map(row=>row.name))
 for(const [tables,sql] of checks)if(tables.every(name=>present.has(name))&&(await db.query(sql+' limit 1',[owner,roleId])).rowCount)return true
 return present.has('teloa_task_runs')&&await roleWorkOutstanding(db,owner,roleId,{roleLocked:true})
}
