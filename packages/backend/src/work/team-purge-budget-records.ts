import type {Pool,PoolClient} from 'pg'
import {WorkError} from '@teloa/contract'
import type {TeamConfigurationActor} from './team-configuration-revisions.ts'
import type {WorkAccessLease} from './work-access.ts'
import {readTeamPurgePreparationContext,assertTeamPurgePreparationArchive} from './team-purge-preparation-context.ts'
import {teamPurgeManifestEvidenceHash as hash,type TeamPurgeDatabaseRow,type TeamPurgeManifestBody} from './team-purge-manifests.ts'

export type TeamPurgeBudgetRecords=Readonly<{area:'budget-records';rows:readonly TeamPurgeDatabaseRow[];blockedBy:TeamPurgeManifestBody['database']['blockedBy'];evidenceHash:string}>
const expectedForeignKeys=[
 ['teloa_work_budget_reservations',['owner_id','budget_account_id'],'teloa_work_budget_accounts',['owner_id','id']],
 ['teloa_work_budget_reservations',['owner_id','round_control_id'],'teloa_work_controls',['owner_id','id']],
]
const guards=[
 ['teloa_work_budget_reservations','teloa_work_budget_record_identity','teloa_sync_work_budget_record_identity',21],
 ['teloa_work_budget_reservations','teloa_work_budget_record_delete','teloa_retire_work_budget_record',11],
 ['teloa_work_budget_record_lifecycle','teloa_work_budget_record_lifecycle_guard','teloa_guard_work_budget_record_lifecycle',31],
 ['teloa_work_budget_record_lifecycle','teloa_work_budget_record_consistent','teloa_check_work_budget_record_consistency',21],
]

/** 实际引用、身份保护及原子记账约束均须存在；新级联关系不能扩张清除范围。 */
export async function assertTeamPurgeBudgetSchema(db:PoolClient,check:()=>void):Promise<void>{
 const bad=()=>new WorkError('teloa/dependency-unavailable','预算回执的引用或用量保留保护尚未完整适配。')
 const fks=(await db.query(`select n.nspname,c.relname,tn.nspname target_schema,t.relname target,f.confdeltype,f.confupdtype,f.condeferrable,f.convalidated,f.confmatchtype,
  array(select a.attname::text from unnest(f.conkey) with ordinality k(attnum,ord) join pg_attribute a on a.attrelid=c.oid and a.attnum=k.attnum order by ord) columns,
  array(select a.attname::text from unnest(f.confkey) with ordinality k(attnum,ord) join pg_attribute a on a.attrelid=t.oid and a.attnum=k.attnum order by ord) target_columns
  from pg_constraint f join pg_class c on c.oid=f.conrelid join pg_namespace n on n.oid=c.relnamespace join pg_class t on t.oid=f.confrelid join pg_namespace tn on tn.oid=t.relnamespace
  where f.contype='f' and (n.nspname='public' and c.relname in ('teloa_work_budget_reservations','teloa_work_budget_record_lifecycle') or tn.nspname='public' and t.relname in ('teloa_work_budget_reservations','teloa_work_budget_record_lifecycle'))`)).rows
 check();const expected=new Set(expectedForeignKeys.map(fk=>JSON.stringify(fk)))
 if(fks.length!==expected.size||fks.some(row=>row.nspname!=='public'||row.target_schema!=='public'||!expected.delete(JSON.stringify([row.relname,row.columns,row.target,row.target_columns]))||row.confdeltype!=='a'||row.confupdtype!=='a'||row.condeferrable||!row.convalidated||row.confmatchtype!=='s'))throw bad()
 const triggers=(await db.query(`select c.relname,t.tgname,p.proname,t.tgtype,t.tgenabled,t.tgdeferrable,t.tginitdeferred from pg_trigger t join pg_class c on c.oid=t.tgrelid join pg_namespace n on n.oid=c.relnamespace join pg_proc p on p.oid=t.tgfoid
  where n.nspname='public' and not t.tgisinternal and t.tgname=any($1::text[])`,[guards.map(g=>g[1])])).rows
 check();const required=new Set(guards.map(guard=>JSON.stringify(guard)))
 if(triggers.length!==required.size||triggers.some(row=>!['O','A'].includes(row.tgenabled)||!required.delete(JSON.stringify([row.relname,row.tgname,row.proname,row.tgtype]))||row.tgname==='teloa_work_budget_record_consistent'&&(!row.tgdeferrable||!row.tginitdeferred)))throw bad()
 const keys=(await db.query(`select c.relname,con.contype,con.condeferrable,con.convalidated,array(select a.attname::text from unnest(con.conkey) with ordinality k(attnum,ord) join pg_attribute a on a.attrelid=c.oid and a.attnum=k.attnum order by ord) columns
  from pg_constraint con join pg_class c on c.oid=con.conrelid join pg_namespace n on n.oid=c.relnamespace where n.nspname='public' and c.relname in ('teloa_work_budget_reservations','teloa_work_budget_record_lifecycle') and con.contype in ('p','u')`)).rows
 check();const actual=new Set(keys.filter(row=>!row.condeferrable&&row.convalidated).map(row=>JSON.stringify([row.relname,row.contype,row.columns])))
 for(const item of [
  ['teloa_work_budget_reservations','p',['id']],['teloa_work_budget_record_lifecycle','p',['owner_id','id']],
  ...['model_hash','provider_hash','receipt_hash'].map(column=>['teloa_work_budget_record_lifecycle','u',['owner_id',column]]),
 ])if(!actual.has(JSON.stringify(item)))throw bad()
}

/** 按实际单轮来源定位；共享预算中其他团队的单轮、本人的路由账户均不并入删除集合。 */
export async function readTeamPurgeBudgetRecords(db:PoolClient,ownerId:string,scope:string,check:()=>void,lock=false):Promise<Omit<TeamPurgeBudgetRecords,'evidenceHash'|'area'>>{
 const rows=(await db.query(`select r.id,r.budget_account_id,r.round_control_id,c.root_task_id,
  claim.batch_id catchup_batch_id,
  encode(sha256(convert_to(to_jsonb(r)::text,'UTF8')),'hex') row_hash,
  coalesce(p.owner_id=r.owner_id and p.definition->>'scope'=$2 and p.request_spec->'fields'->>'scope'=$2 and c.kind='round'
   and c.budget_account_id=r.budget_account_id and r.control_generation<=c.generation
   and exists(select 1 from teloa_task_work_lineage origin where origin.owner_id=r.owner_id and origin.task_id=p.id and origin.root_task_id=p.id and origin.round_control_id=c.id and origin.budget_account_id=r.budget_account_id)
   and l.state='live' and l.budget_account_id=r.budget_account_id and l.model_hash=teloa_work_budget_identity_hash(to_jsonb(r.model_request_id))
   and l.provider_hash is not distinct from (case when r.provider is not null and r.provider_request_id is not null then teloa_work_budget_identity_hash(jsonb_build_array(r.provider,r.provider_request_id)) end)
   and l.receipt_hash is not distinct from (case when r.receipt_id is not null then teloa_work_budget_identity_hash(to_jsonb(r.receipt_id)) end),false) valid,
  coalesce(p.state in ('completed','cancelled') and r.state in ('settled','released') and r.settled_at is not null and (r.state='released' or r.actual_tokens is not null)
   and not exists(select 1 from teloa_task_work_lineage origin join teloa_tasks child on child.owner_id=origin.owner_id and child.id=origin.task_id
    where origin.owner_id=r.owner_id and origin.round_control_id=c.id and child.state not in ('completed','cancelled'))
   and not exists(select 1 from teloa_task_runs run join teloa_task_work_lineage origin on origin.owner_id=run.owner_id and origin.task_id=run.task_id
    where run.owner_id=r.owner_id and origin.round_control_id=c.id and run.state not in ('ended','withdrawn','configuration_failed')),false) finished
  from teloa_work_budget_reservations r left join teloa_work_controls c on c.owner_id=r.owner_id and c.id=r.round_control_id
  left join teloa_tasks p on p.owner_id=c.owner_id and p.id=c.root_task_id
  left join teloa_work_budget_record_lifecycle l on l.owner_id=r.owner_id and l.id=r.id
  left join teloa_plan_task_links link on link.owner_id=c.owner_id and link.task_id=c.root_task_id
  left join teloa_plan_catchup_claims claim on claim.owner_id=link.owner_id and claim.claim_id=link.claim_id
  where r.owner_id=$1 and (p.definition->>'scope'=$2 or p.request_spec->'fields'->>'scope'=$2
   or c.id is null and exists(select 1 from teloa_work_controls origin join teloa_tasks task on task.id=origin.root_task_id and task.owner_id=origin.owner_id
    where origin.owner_id=r.owner_id and origin.budget_account_id=r.budget_account_id and (task.definition->>'scope'=$2 or task.request_spec->'fields'->>'scope'=$2)))
  order by r.id limit 10001${lock?' for update of r nowait':''}`,[ownerId,scope])).rows
 check();if(rows.length>10000)return {rows:[],blockedBy:['limit']}
 if(rows.some(row=>!row.valid))return {rows:[],blockedBy:['unknown-reference']}
 return {blockedBy:rows.some(row=>!row.finished)?['active-writer']:[],rows:rows.map(row=>({table:'teloa_work_budget_reservations',key:{id:row.id},rowHash:row.row_hash,action:'purge',
  referenceHash:hash({schema:'teloa.budget-purge-references/v1',ownerId,scope,budgetAccountId:row.budget_account_id,roundControlId:row.round_control_id,rootTaskId:row.root_task_id,catchupBatchId:row.catchup_batch_id})}))}
}

export function assertTeamPurgeBudgetLease(lease:WorkAccessLease):void{
 if(!lease||typeof lease.assertCurrent!=='function')throw new WorkError('teloa/forbidden','预算清除需要当前本人及引用许可。')
 const value:unknown=lease.assertCurrent();if(value!==undefined){void Promise.resolve(value).catch(()=>{});throw new WorkError('teloa/forbidden','预算清除需要同步许可。')}
}
export async function prepareTeamPurgeBudgetRecords(pool:Pool,actor:TeamConfigurationActor,input:unknown,lease:WorkAccessLease,signal:AbortSignal):Promise<TeamPurgeBudgetRecords>{
 const context=readTeamPurgePreparationContext(actor,input),check=()=>{signal.throwIfAborted();assertTeamPurgeBudgetLease(lease);signal.throwIfAborted()};check()
 const db=await pool.connect()
 try{
  await db.query('begin isolation level repeatable read read only');await assertTeamPurgePreparationArchive(db,context);check()
  await assertTeamPurgeBudgetSchema(db,check)
  const actual=await readTeamPurgeBudgetRecords(db,context.ownerId,context.scope,check),rows=actual.rows.map(row=>Object.freeze({...row,key:Object.freeze({...row.key})}))
  const result=Object.freeze({area:'budget-records' as const,blockedBy:Object.freeze([...actual.blockedBy]),rows:Object.freeze(rows),evidenceHash:hash({context,...actual})})
  check();await db.query('commit');check();return result
 }catch(error){await db.query('rollback').catch(()=>{});throw error}finally{db.release()}
}
