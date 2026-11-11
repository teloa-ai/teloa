import type {PoolClient} from 'pg'
import {WorkError} from '@teloa/contract'
import {teamPurgeWorkAdapters} from './team-purge-work-records.ts'

const foreignKeys=[
 ...['teloa_owner_routing_budget_accounts','teloa_task_work_lineage','teloa_work_budget_reservations','teloa_work_controls','teloa_work_plan_bindings','teloa_work_retries'].map(table=>[table,['owner_id','budget_account_id'],'teloa_work_budget_accounts',['owner_id','id']]),
 ...['definition_control_id','round_control_id'].map(column=>['teloa_task_work_lineage',['owner_id',column],'teloa_work_controls',['owner_id','id']]),
 ['teloa_work_budget_reservations',['owner_id','round_control_id'],'teloa_work_controls',['owner_id','id']],
 ...['teloa_work_control_progress','teloa_work_control_requests','teloa_work_recovery_requests'].map(table=>[table,['owner_id','control_id'],'teloa_work_controls',['owner_id','id']]),
 ['teloa_work_plan_bindings',['owner_id','definition_control_id'],'teloa_work_controls',['owner_id','id']],
 ['teloa_work_recovery_tickets',['owner_id','request_id'],'teloa_work_recovery_requests',['owner_id','request_id']],
]
const identityColumns=[
 ...['teloa_owner_routing_budget_accounts','teloa_work_controls','teloa_work_retries','teloa_work_budget_record_lifecycle'].map(table=>[table,'budget_account_id']),
 ...['budget_account_id','definition_control_id','round_control_id'].map(column=>['teloa_task_work_lineage',column]),
 ...['budget_account_id','round_control_id'].map(column=>['teloa_work_budget_reservations',column]),
 ...['budget_account_id','definition_control_id'].map(column=>['teloa_work_plan_bindings',column]),
 ...['teloa_work_control_progress','teloa_work_control_requests','teloa_work_recovery_requests'].map(table=>[table,'control_id']),
]
export async function assertTeamPurgeWorkSchema(db:PoolClient,check:()=>void):Promise<void>{
 const bad=()=>new WorkError('teloa/dependency-unavailable','工作台账主键、谱系保护或引用关系尚未完整适配。')
 const keys=(await db.query(`select c.relname,k.condeferrable,k.convalidated,array(select a.attname::text from unnest(k.conkey) with ordinality x(attnum,ord) join pg_attribute a on a.attrelid=c.oid and a.attnum=x.attnum order by x.ord) columns
  from pg_constraint k join pg_class c on c.oid=k.conrelid join pg_namespace n on n.oid=c.relnamespace where k.contype='p' and n.nspname='public' and c.relname=any($1::text[])`,[teamPurgeWorkAdapters.map(a=>a.table)])).rows
 check();const expectedKeys=new Map(teamPurgeWorkAdapters.map(a=>[a.table,a.keys]))
 if(keys.length!==expectedKeys.size||keys.some(k=>k.condeferrable||!k.convalidated||JSON.stringify(k.columns)!==JSON.stringify(expectedKeys.get(k.relname))))throw bad()
 const fks=(await db.query(`select n.nspname,c.relname,t.relname target,f.confdeltype,f.confupdtype,f.condeferrable,f.convalidated,f.confmatchtype,
  array(select a.attname::text from unnest(f.conkey) with ordinality x(attnum,ord) join pg_attribute a on a.attrelid=c.oid and a.attnum=x.attnum order by x.ord) columns,
  array(select a.attname::text from unnest(f.confkey) with ordinality x(attnum,ord) join pg_attribute a on a.attrelid=t.oid and a.attnum=x.attnum order by x.ord) target_columns
  from pg_constraint f join pg_class c on c.oid=f.conrelid join pg_namespace n on n.oid=c.relnamespace join pg_class t on t.oid=f.confrelid join pg_namespace tn on tn.oid=t.relnamespace
  where f.contype='f' and tn.nspname='public' and t.relname=any($1::text[])`,[teamPurgeWorkAdapters.map(a=>a.table)])).rows
 check();const expected=new Set(foreignKeys.map(f=>JSON.stringify(f)))
 if(fks.length!==expected.size||fks.some(f=>f.nspname!=='public'||!expected.delete(JSON.stringify([f.relname,f.columns,f.target,f.target_columns]))||f.confdeltype!=='a'||f.confupdtype!=='a'||f.condeferrable||!f.convalidated||f.confmatchtype!=='s'))throw bad()
 const columns=(await db.query(`select c.relname,a.attname from pg_class c join pg_namespace n on n.oid=c.relnamespace join pg_attribute a on a.attrelid=c.oid
  where n.nspname='public' and c.relkind in ('r','p') and a.attnum>0 and not a.attisdropped and a.attname in ('control_id','round_control_id','definition_control_id','budget_account_id')`)).rows
 check();const declared=new Set(identityColumns.map(c=>JSON.stringify(c)))
 if(columns.length!==declared.size||columns.some(c=>!declared.delete(JSON.stringify([c.relname,c.attname]))))throw bad()
 const trigger=(await db.query(`select t.tgenabled,t.tgtype,p.proname from pg_trigger t join pg_proc p on p.oid=t.tgfoid where t.tgrelid='public.teloa_task_work_lineage'::regclass and t.tgname='teloa_task_work_lineage_immutable' and not t.tgisinternal`)).rows
 check();if(trigger.length!==1||!['O','A'].includes(trigger[0].tgenabled)||trigger[0].tgtype!==27||trigger[0].proname!=='teloa_reject_work_lineage_mutation')throw bad()
}
