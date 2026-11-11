import {WorkError} from '@teloa/contract'
import type {TeamPurgeManifest,TeamPurgeDatabaseRow} from './team-purge-manifests.ts'

export type RunPurgeAdapter=Readonly<{table:string;keys:readonly string[];where?:string;valid?:string;settled?:string}>
const run='t.run_id=any($2::uuid[])'
/** 只清除固定运行台账；顺序包含 Flow 的已声明延迟环，不删除资源、连接、员工或原生文件。 */
export const teamPurgeRunAdapters:readonly RunPurgeAdapter[]=[
 {table:'teloa_work_retry_claims',keys:['owner_id','request_id'],where:'exists(select 1 from teloa_work_retries p where p.owner_id=t.owner_id and p.operation_id=t.operation_id and p.run_id=any($2::uuid[]))'},
 {table:'teloa_work_retry_receipts',keys:['owner_id','receipt_id'],where:'exists(select 1 from teloa_work_retries p where p.owner_id=t.owner_id and p.operation_id=t.operation_id and p.run_id=any($2::uuid[]))'},
 {table:'teloa_work_retries',keys:['owner_id','operation_id'],settled:"t.state<>'unknown'"},
 {table:'teloa_work_progress_rounds',keys:['owner_id','run_id','goal_id','round']},
 {table:'teloa_work_stagnation_allowances',keys:['owner_id','run_id','goal_id','request_id']},
 {table:'teloa_work_stagnation',keys:['owner_id','run_id','goal_id']},
 {table:'teloa_work_recovery_tickets',keys:['owner_id','request_id','run_id'],settled:"t.state='applied'",valid:"t.candidate->>'runId'=t.run_id::text"},
 {table:'teloa_task_run_goal_continuations',keys:['owner_id','run_id','goal_id','revision','round'],settled:"t.receipt->>'state' in ('accepted','withdrawn')"},
 {table:'teloa_task_run_goal_revisions',keys:['owner_id','run_id','goal_id','revision']},
 {table:'teloa_task_run_goals',keys:['owner_id','run_id']},
 {table:'teloa_task_run_flow_receipts',keys:['owner_id','request_id'],where:'exists(select 1 from teloa_task_run_flows p where p.owner_id=t.owner_id and p.flow_id=t.flow_id and p.run_id=any($2::uuid[]))'},
 {table:'teloa_task_run_flow_waits',keys:['owner_id','flow_id','step_id','binding_version'],where:'exists(select 1 from teloa_task_run_flows p where p.owner_id=t.owner_id and p.flow_id=t.flow_id and p.run_id=any($2::uuid[]))'},
 {table:'teloa_task_run_flows',keys:['flow_id'],settled:"t.state in ('failed','completed','compensated')"},
 {table:'teloa_prepared_run_maintenance_cycles',keys:['owner_id','request_id']},
 {table:'teloa_prepared_run_maintenance',keys:['owner_id','run_id']},
 {table:'teloa_task_run_source_followups',keys:['owner_id','request_id'],where:'(t.run_id=any($2::uuid[]) or t.original_run_id=any($2::uuid[]))',valid:'t.run_id=any($2::uuid[]) and t.original_run_id=any($2::uuid[])'},
 {table:'teloa_task_run_maintenance_dispositions',keys:['owner_id','run_id']},
 {table:'teloa_task_run_unpublished_cancellations',keys:['owner_id','run_id']},
 {table:'teloa_task_run_submissions',keys:['owner_id','run_id','attempt'],settled:"t.state<>'dispatching' and t.settled_at is not null"},
 {table:'teloa_task_run_runtime_links',keys:['owner_id','run_id','kind','native_id'],settled:"case t.kind when 'job' then t.payload->>'record'='owner' or t.payload->>'status' in ('completed','killed','failed') when 'browser' then t.payload->>'status'='closed' when 'external' then t.payload->>'status' in ('completed','failed','aborted') when 'team' then true else false end"},
 {table:'teloa_task_run_subagents',keys:['owner_id','reservation_id'],settled:"t.state in ('ended','abandoned')"},
 {table:'teloa_task_run_skill_refs',keys:['run_id','name']},
 {table:'teloa_skill_program_run_permits',keys:['owner_id','run_id']},
 {table:'teloa_task_run_web_access',keys:['owner_id','run_id','seq']},
 {table:'teloa_task_run_application_targets',keys:['owner_id','run_id']},
 {table:'teloa_application_run_bindings',keys:['owner_id','run_id']},
 {table:'teloa_application_call_audit',keys:['owner_id','id'],settled:"t.outcome in ('complete','not-sent') and t.result is not null"},
 {table:'teloa_task_runs',keys:['id'],where:'t.id=any($2::uuid[])'},
]
for(const a of teamPurgeRunAdapters){Object.freeze(a.keys);Object.freeze(a)}Object.freeze(teamPurgeRunAdapters)
export const runPurgeKeySql=(a:RunPurgeAdapter)=>`jsonb_build_object(${a.keys.map(k=>`'${k}',t.${k}`).join(',')})`
export const runPurgeFactSql=(a:RunPurgeAdapter,lock=false)=>`select '${a.table}' table_name,${runPurgeKeySql(a)} key,
 encode(sha256(convert_to(to_jsonb(t)::text,'UTF8')),'hex') row_hash,coalesce(t.owner_id=$1 and (${a.valid??'true'}),false) valid,coalesce(${a.settled??'true'},false) settled
 from public.${a.table} t where (${a.where??run}) order by ${a.keys.map(k=>'t.'+k).join(',')} limit 10001${lock?' for update of t nowait':''}`
export function teamPurgeRunRows(manifest:TeamPurgeManifest):TeamPurgeDatabaseRow[]{
 const known=new Map(teamPurgeRunAdapters.map(a=>[a.table,a.keys]))
 return manifest.body.database.rows.filter(row=>row.action==='purge'&&known.has(row.table)).map(row=>{
  if(Object.keys(row.key).sort().join(',')!==[...known.get(row.table)!].sort().join(',')||'owner_id'in row.key&&row.key.owner_id!==manifest.body.ownerId)throw new WorkError('teloa/invalid-input','运行清除主键或本人身份不正确。')
  return row
 })
}
