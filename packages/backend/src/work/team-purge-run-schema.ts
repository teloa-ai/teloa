import type {PoolClient} from 'pg'
import {WorkError} from '@teloa/contract'
import {teamPurgeRunAdapters} from './team-purge-run-adapters.ts'

// 固定的新格式目录；这里只核对，不从运行时目录生成删除规则。
const foreignKeys=[
 ["teloa_notification_deliveries",["run_id"],"teloa_task_runs",["id"],false],
 ["teloa_prepared_run_maintenance",["owner_id","run_id"],"teloa_task_runs",["owner_id","id"],false],
 ["teloa_prepared_run_maintenance_cycles",["owner_id","run_id"],"teloa_prepared_run_maintenance",["owner_id","run_id"],false],
 ["teloa_skill_program_run_permits",["run_id"],"teloa_task_runs",["id"],false],
 ["teloa_task_run_flow_receipts",["flow_id","owner_id"],"teloa_task_run_flows",["flow_id","owner_id"],false],
 ["teloa_task_run_flow_waits",["flow_id","owner_id"],"teloa_task_run_flows",["flow_id","owner_id"],false],
 ["teloa_task_run_flows",["run_id","owner_id"],"teloa_task_runs",["id","owner_id"],false],
 ["teloa_task_run_goal_continuations",["owner_id","run_id","goal_id","revision"],"teloa_task_run_goal_revisions",["owner_id","run_id","goal_id","revision"],false],
 ["teloa_task_run_goal_revisions",["owner_id","run_id"],"teloa_task_run_goals",["owner_id","run_id"],false],
 ["teloa_task_run_goals",["run_id"],"teloa_task_runs",["id"],false],
 ["teloa_task_run_maintenance_dispositions",["run_id","owner_id"],"teloa_task_runs",["id","owner_id"],false],
 ["teloa_task_run_runtime_links",["run_id","owner_id"],"teloa_task_runs",["id","owner_id"],false],
 ["teloa_task_run_skill_refs",["run_id"],"teloa_task_runs",["id"],false],
 ["teloa_task_run_source_followups",["original_run_id","owner_id"],"teloa_task_runs",["id","owner_id"],false],
 ["teloa_task_run_source_followups",["run_id","owner_id"],"teloa_task_runs",["id","owner_id"],false],
 ["teloa_task_run_subagents",["run_id","owner_id"],"teloa_task_runs",["id","owner_id"],false],
 ["teloa_task_run_submissions",["run_id","owner_id"],"teloa_task_runs",["id","owner_id"],false],
 ["teloa_task_run_unpublished_cancellations",["run_id","owner_id"],"teloa_task_runs",["id","owner_id"],false],
 ["teloa_task_run_web_access",["run_id","owner_id"],"teloa_task_runs",["id","owner_id"],false],
 ["teloa_task_runs",["flow_id","id","owner_id"],"teloa_task_run_flows",["flow_id","run_id","owner_id"],true],
 ["teloa_work_progress_rounds",["owner_id","run_id","goal_id"],"teloa_work_stagnation",["owner_id","run_id","goal_id"],false],
 ["teloa_work_recovery_tickets",["run_id"],"teloa_task_runs",["id"],false],
 ["teloa_work_retries",["run_id"],"teloa_task_runs",["id"],false],
 ["teloa_work_retry_claims",["owner_id","operation_id"],"teloa_work_retries",["owner_id","operation_id"],false],
 ["teloa_work_retry_receipts",["owner_id","operation_id"],"teloa_work_retries",["owner_id","operation_id"],false],
 ["teloa_work_stagnation",["run_id"],"teloa_task_runs",["id"],false],
 ["teloa_work_stagnation_allowances",["owner_id","run_id","goal_id"],"teloa_work_stagnation",["owner_id","run_id","goal_id"],false],
] as const
const identityColumns=[
 ["teloa_application_call_audit","run_id"],
 ["teloa_application_run_bindings","run_id"],
 ["teloa_artifact_revision_producers","run_id"],
 ["teloa_artifact_revision_requests","run_id"],
 ["teloa_business_sync_runs","run_id"],
 ["teloa_business_task_result_heads","run_id"],
 ["teloa_business_task_result_receipts","run_id"],
 ["teloa_business_task_result_references","run_id"],
 ["teloa_business_task_source_updates","run_id"],
 ["teloa_employee_api_rounds","run_id"],
 ["teloa_group_messages","run_id"],
 ["teloa_group_reactions","run_id"],
 ["teloa_group_routing_outbox","run_id"],
 ["teloa_group_task_handoffs","run_id"],
 ["teloa_group_work_inputs","observed_run_id"],
 ["teloa_group_work_inputs","run_id"],
 ["teloa_native_session_continuations","run_id"],
 ["teloa_native_session_continuations","scope_run_id"],
 ["teloa_notification_deliveries","run_id"],
 ["teloa_prepared_run_maintenance","run_id"],
 ["teloa_prepared_run_maintenance_cycles","run_id"],
 ["teloa_role_daily_logs","run_id"],
 ["teloa_role_memory_log_sources","run_ids"],
 ["teloa_skill_program_run_permits","run_id"],
 ["teloa_task_run_application_targets","run_id"],
 ["teloa_task_run_flows","run_id"],
 ["teloa_task_run_goal_continuations","run_id"],
 ["teloa_task_run_goal_revisions","run_id"],
 ["teloa_task_run_goals","run_id"],
 ["teloa_task_run_maintenance_dispositions","run_id"],
 ["teloa_task_run_runtime_links","run_id"],
 ["teloa_task_run_skill_refs","run_id"],
 ["teloa_task_run_source_followups","run_id"],
 ["teloa_task_run_source_followups","original_run_id"],
 ["teloa_task_run_subagents","run_id"],
 ["teloa_task_run_submissions","run_id"],
 ["teloa_task_run_unpublished_cancellations","run_id"],
 ["teloa_task_run_web_access","run_id"],
 ["teloa_task_work_lineage","parent_run_id"],
 ["teloa_work_control_progress","pending_run_ids"],
 ["teloa_work_progress_rounds","run_id"],
 ["teloa_work_recovery_tickets","run_id"],
 ["teloa_work_retries","run_id"],
 ["teloa_work_stagnation","run_id"],
 ["teloa_work_stagnation_allowances","run_id"],
] as const
export async function assertTeamPurgeRunSchema(db:PoolClient,check:()=>void):Promise<void>{
 const bad=()=>new WorkError('teloa/dependency-unavailable','运行台账、不可变保护或引用目录尚未完整适配。')
 const tables=teamPurgeRunAdapters.map(a=>a.table)
 const pks=(await db.query(`select c.relname,k.condeferrable,k.convalidated,array(select a.attname::text from unnest(k.conkey) with ordinality x(attnum,ord) join pg_attribute a on a.attrelid=c.oid and a.attnum=x.attnum order by x.ord) columns
  from pg_constraint k join pg_class c on c.oid=k.conrelid where k.contype='p' and c.relnamespace='public'::regnamespace and c.relname=any($1::text[])`,[tables])).rows
 check();const keys=new Map(teamPurgeRunAdapters.map(a=>[a.table,a.keys]))
 if(pks.length!==keys.size||pks.some(p=>p.condeferrable||!p.convalidated||JSON.stringify(p.columns)!==JSON.stringify(keys.get(p.relname))))throw bad()
 const fks=(await db.query(`select n.nspname,c.relname,t.relname target,f.confdeltype,f.confupdtype,f.condeferrable,f.condeferred,f.convalidated,f.confmatchtype,
  array(select a.attname::text from unnest(f.conkey) with ordinality x(attnum,ord) join pg_attribute a on a.attrelid=c.oid and a.attnum=x.attnum order by x.ord) columns,
  array(select a.attname::text from unnest(f.confkey) with ordinality x(attnum,ord) join pg_attribute a on a.attrelid=t.oid and a.attnum=x.attnum order by x.ord) target_columns
  from pg_constraint f join pg_class c on c.oid=f.conrelid join pg_namespace n on n.oid=c.relnamespace join pg_class t on t.oid=f.confrelid
  where f.contype='f' and t.relnamespace='public'::regnamespace and t.relname=any($1::text[])`,[tables])).rows
 check();const expected=new Set(foreignKeys.map(f=>JSON.stringify(f)))
 if(fks.length!==expected.size||fks.some(f=>f.nspname!=='public'||!expected.delete(JSON.stringify([f.relname,f.columns,f.target,f.target_columns,f.condeferrable]))||f.condeferred!==f.condeferrable||f.confdeltype!=='a'||f.confupdtype!=='a'||!f.convalidated||f.confmatchtype!=='s'))throw bad()
 const columns=(await db.query(`select c.relname,a.attname from pg_class c join pg_attribute a on a.attrelid=c.oid where c.relnamespace='public'::regnamespace and c.relkind in ('r','p') and a.attnum>0 and not a.attisdropped and a.attname like '%run_id%'`)).rows
 check();const declared=new Set(identityColumns.map(c=>JSON.stringify(c)))
 if(columns.length!==declared.size||columns.some(c=>!declared.delete(JSON.stringify([c.relname,c.attname]))))throw bad()
 const triggers=(await db.query(`select c.relname,t.tgname,t.tgenabled,t.tgtype,p.proname from pg_trigger t join pg_class c on c.oid=t.tgrelid join pg_proc p on p.oid=t.tgfoid where c.relnamespace='public'::regnamespace and c.relname=any($1::text[]) and not t.tgisinternal`,[tables])).rows
 check()
 for(const [table,name,fn]of [['teloa_task_run_flow_waits','teloa_task_run_flow_waits_immutable','teloa_flow_wait_immutable'],['teloa_task_run_source_followups','teloa_source_followup_guard','teloa_source_followup_guard'],['teloa_task_run_web_access','teloa_task_run_web_access_immutable','teloa_task_run_web_access_immutable']]){
  if(!triggers.some(t=>t.relname===table&&t.tgname===name&&t.proname===fn&&t.tgtype===27&&['O','A'].includes(t.tgenabled)))throw bad()
 }
 for(const table of tables)if(!triggers.some(t=>t.relname===table&&t.tgname==='teloa_run_purge_write_guard'&&t.proname==='teloa_run_purge_write_guard'&&t.tgtype===23&&['O','A'].includes(t.tgenabled)))throw bad()
}
