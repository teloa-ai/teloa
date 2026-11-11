import type {Pool,PoolClient} from 'pg'
import {WorkError} from '@teloa/contract'
import type {TeamConfigurationActor} from './team-configuration-revisions.ts'
import type {WorkAccessLease} from './work-access.ts'
import {readTeamPurgePreparationContext,assertTeamPurgePreparationArchive} from './team-purge-preparation-context.ts'
import {teamPurgeManifestEvidenceHash as hash,type TeamPurgeDatabaseRow,type TeamPurgeManifest,type TeamPurgeManifestBody} from './team-purge-manifests.ts'
import {assertTeamPurgeBudgetLease} from './team-purge-budget-records.ts'
import {assertTeamPurgeWorkSchema} from './team-purge-work-schema.ts'
import {selectTeamPurgePlans} from './team-purge-plan-selection.ts'

type Adapter=Readonly<{table:string;keys:readonly string[];where:string;valid?:string}>
/** 明确的依赖顺序。只纳入同事务计划的长期定义；共享账户保留，实际 Run 由运行步骤处理。 */
export const teamPurgeWorkAdapters:readonly Adapter[]=[
 {table:'teloa_work_control_requests',keys:['owner_id','request_id'],where:'t.control_id=any(i.controls)',valid:"t.result->>'ownerId'=t.owner_id and t.result->>'id'=t.control_id::text"},
 {table:'teloa_work_control_progress',keys:['owner_id','control_id'],where:'t.control_id=any(i.controls)'},
 {table:'teloa_work_recovery_requests',keys:['owner_id','request_id'],where:'t.control_id=any(i.controls)',valid:"t.spec->>'controlId'=t.control_id::text and t.result->>'id'=t.control_id::text and t.result->>'ownerId'=t.owner_id"},
 {table:'teloa_work_progress_receipts',keys:['owner_id','request_id'],where:"t.request->>'rootTaskId'=any(i.tasks::text[]) or t.result->>'rootTaskId'=any(i.tasks::text[])",valid:"t.request->>'rootTaskId'=t.result->>'rootTaskId'"},
 {table:'teloa_work_progress',keys:['owner_id','root_task_id'],where:'t.root_task_id=any(i.tasks)',valid:"t.progress->>'rootTaskId'=t.root_task_id::text and t.progress->>'version'=t.version::text"},
 {table:'teloa_task_work_lineage',keys:['owner_id','task_id'],where:'t.task_id=any(i.tasks)'},
 {table:'teloa_work_controls',keys:['owner_id','id'],where:'t.id=any(i.controls)'},
 {table:'teloa_work_budget_changes',keys:['owner_id','request_id'],where:"t.request->>'budgetAccountId'=any(i.budgets::text[]) or t.result->>'budgetAccountId'=any(i.budgets::text[])",valid:"t.request->>'budgetAccountId'=t.result->>'budgetAccountId'"},
 {table:'teloa_work_budget_accounts',keys:['owner_id','id'],where:'t.id=any(i.budgets)'},
]
for(const adapter of teamPurgeWorkAdapters){Object.freeze(adapter.keys);Object.freeze(adapter)}Object.freeze(teamPurgeWorkAdapters)
export type TeamPurgeWorkSelection={taskIds:string[];controlIds:string[];budgetIds:string[];planIds:string[]}
export type TeamPurgeWorkRecords=Readonly<{area:'work-records';rows:readonly TeamPurgeDatabaseRow[];blockedBy:TeamPurgeManifestBody['database']['blockedBy'];evidenceHash:string}>
export const workPurgeFactSql=(adapter:Adapter,lock=false)=>`with input as(select $1::text owner,$2::uuid[] tasks,$3::uuid[] controls,$4::uuid[] budgets)
 select '${adapter.table}' table_name,jsonb_build_object(${adapter.keys.map(k=>`'${k}',t.${k}`).join(',')}) key,
 encode(sha256(convert_to(to_jsonb(t)::text,'UTF8')),'hex') row_hash,coalesce(${adapter.valid??'true'},false) valid
 from public.${adapter.table} t,input i where t.owner_id=i.owner and (${adapter.where}) order by ${adapter.keys.map(k=>'t.'+k).join(',')} limit 10001${lock?' for update of t nowait':''}`

export function teamPurgeWorkRows(manifest:TeamPurgeManifest):TeamPurgeDatabaseRow[]{
 const known=new Map(teamPurgeWorkAdapters.map(a=>[a.table,a.keys]))
 return manifest.body.database.rows.filter(row=>row.action==='purge'&&known.has(row.table)).map(row=>{
  if(row.key.owner_id!==manifest.body.ownerId||Object.keys(row.key).sort().join(',')!==[...known.get(row.table)!].sort().join(','))throw new WorkError('teloa/invalid-input','工作清除主键或本人身份不正确。')
  return row
 })
}

/** 在同一快照中确定全部任务、真实单轮、选中计划的长期定义与独占账户；正文留在库内摘要。 */
export async function selectTeamPurgeWork(db:PoolClient,ownerId:string,scope:string,check:()=>void,lock=false,planIds:readonly string[]=[]):Promise<TeamPurgeWorkSelection&{blockedBy:TeamPurgeWorkRecords['blockedBy']}>{
 const tasks=(await db.query(`select t.id,t.state,t.definition->>'scope' scope,t.request_spec->'fields'->>'scope' original_scope,
  l.root_task_id,l.round_control_id,l.definition_control_id,l.budget_account_id,l.control_generation,
  coalesce(l.lineage->>'ownerId'=t.owner_id and l.lineage->>'rootTaskId'=l.root_task_id::text and l.lineage->>'roundControlId'=l.round_control_id::text
   and l.lineage->>'budgetAccountId'=l.budget_account_id::text and l.lineage->>'controlGeneration'=l.control_generation::text,false) valid
  from teloa_tasks t left join teloa_task_work_lineage l on l.owner_id=t.owner_id and l.task_id=t.id
  where t.owner_id=$1 and (t.definition->>'scope'=$2 or t.request_spec->'fields'->>'scope'=$2) order by t.id limit 10001${lock?' for update of t nowait':''}`,[ownerId,scope])).rows
 check();const taskIds=tasks.map(t=>t.id as string),empty=(blockedBy:TeamPurgeWorkRecords['blockedBy'])=>({taskIds:[],controlIds:[],budgetIds:[],planIds:[],blockedBy})
 if(tasks.length>10000)return empty(['limit']);if(!tasks.length&&!planIds.length)return empty([])
 const taskSet=new Set(taskIds)
 if(tasks.some(t=>!t.valid||t.scope!==scope||t.original_scope!==scope||!taskSet.has(t.root_task_id)))return empty(['unknown-reference'])
 const bindings=planIds.length?(await db.query('select b.*,p.scope from teloa_work_plan_bindings b left join teloa_plans p on p.owner_id=b.owner_id and p.id=b.plan_id where b.owner_id=$1 and b.plan_id=any($2::uuid[]) order by b.plan_id,b.config_version limit 10001',[ownerId,planIds])).rows:[];check()
 if(bindings.length>10000)return empty(['limit']);if(bindings.some(b=>b.scope!==scope))return empty(['unknown-reference'])
 const definitions=new Map(bindings.map(b=>[b.definition_control_id,b]))
 if(planIds.length&&tasks.some(t=>t.definition_control_id!==null&&!definitions.has(t.definition_control_id)))return empty(['unknown-reference'])
 const controls=(await db.query(`select c.id,c.root_task_id,c.budget_account_id,c.state,c.generation,p.generation progress_generation,p.pending_run_ids,p.unknown_operation_ids
  from teloa_work_controls c left join teloa_work_control_progress p on p.owner_id=c.owner_id and p.control_id=c.id
  where c.owner_id=$1 and ((c.kind='round' and c.root_task_id=any($2::uuid[])) or (c.kind='definition' and c.id=any($3::uuid[]))) order by c.id limit 10001${lock?' for update of c nowait':''}`,[ownerId,taskIds,[...definitions.keys()]])).rows
 check();if(controls.length>10000)return empty(['limit'])
 const controlIds=controls.map(c=>c.id as string),byId=new Map(controls.map(c=>[c.id,c]))
 if(controls.length!==new Set(tasks.map(t=>t.round_control_id)).size+definitions.size||tasks.some(t=>{const c=byId.get(t.round_control_id);return !c||c.root_task_id!==t.root_task_id||c.budget_account_id!==t.budget_account_id||c.generation<t.control_generation})||bindings.some(b=>byId.get(b.definition_control_id)?.budget_account_id!==b.budget_account_id)||controls.some(c=>c.progress_generation!==null&&c.progress_generation!==c.generation))return empty(['unknown-reference'])
 const crossed=(await db.query('select 1 from teloa_task_work_lineage where owner_id=$1 and (root_task_id=any($2::uuid[]) or round_control_id=any($3::uuid[]) or definition_control_id=any($3::uuid[])) and not(task_id=any($2::uuid[])) limit 1',[ownerId,taskIds,controlIds])).rowCount
 check();if(crossed)return empty(['unknown-reference'])
 const accounts=(await db.query(`select a.id from teloa_work_budget_accounts a where a.owner_id=$1 and a.id=any($2::uuid[])
  and not exists(select 1 from teloa_work_controls c where c.owner_id=a.owner_id and c.budget_account_id=a.id and not(c.id=any($3::uuid[])))
  and not exists(select 1 from teloa_owner_routing_budget_accounts r where r.owner_id=a.owner_id and r.budget_account_id=a.id)
  and not exists(select 1 from teloa_work_plan_bindings p where p.owner_id=a.owner_id and p.budget_account_id=a.id and not(p.plan_id=any($4::uuid[])))
  order by a.id${lock?' for update of a nowait':''}`,[ownerId,[...new Set(controls.map(c=>c.budget_account_id))],controlIds,planIds])).rows
 check();const pendingRestart=(await db.query("select 1 from teloa_work_control_planned_restarts where owner_id=$1 and exists(select 1 from jsonb_each_text(results) r where r.key=any($2::text[]) and r.value='pending') limit 1",[ownerId,controlIds])).rowCount
 check();return {taskIds,controlIds,budgetIds:accounts.map(a=>a.id as string),planIds:[...planIds],blockedBy:pendingRestart||tasks.some(t=>!['completed','cancelled'].includes(t.state))||controls.some(c=>['pausing','ending'].includes(c.state)||c.pending_run_ids?.length||c.unknown_operation_ids?.length)?['active-writer']:[]}
}

export async function readTeamPurgeWorkFacts(db:PoolClient,ownerId:string,scope:string,selection:TeamPurgeWorkSelection,check:()=>void,lock=false):Promise<{rows:TeamPurgeDatabaseRow[];blockedBy:TeamPurgeWorkRecords['blockedBy']}>{
 if(!selection.taskIds.length&&!selection.controlIds.length)return {rows:[],blockedBy:[]}
 const rows:TeamPurgeDatabaseRow[]=[],referenceHash=hash({schema:'teloa.work-purge-references/v1',ownerId,scope,...selection})
 for(const adapter of teamPurgeWorkAdapters){
  const facts=(await db.query(workPurgeFactSql(adapter,lock),[ownerId,selection.taskIds,selection.controlIds,selection.budgetIds])).rows;check()
  if(rows.length+facts.length>10000)return {rows:[],blockedBy:['limit']}
  if(facts.some(f=>!f.valid))return {rows:[],blockedBy:['unknown-reference']}
  rows.push(...facts.map(f=>({table:f.table_name,key:f.key,rowHash:f.row_hash,action:'purge' as const,referenceHash})))
 }
 return {rows,blockedBy:[]}
}

export async function prepareTeamPurgeWorkRecords(pool:Pool,actor:TeamConfigurationActor,input:unknown,lease:WorkAccessLease,signal:AbortSignal,includePlans=false):Promise<TeamPurgeWorkRecords>{
 if(typeof includePlans!=='boolean')throw new WorkError('teloa/invalid-input','计划工作清除选择不正确。')
 const context=readTeamPurgePreparationContext(actor,input),check=()=>{signal.throwIfAborted();assertTeamPurgeBudgetLease(lease);signal.throwIfAborted()};check()
 const db=await pool.connect()
 try{
  await db.query('begin isolation level repeatable read read only');await assertTeamPurgePreparationArchive(db,context);check()
  await assertTeamPurgeWorkSchema(db,check)
  const plans=includePlans?await selectTeamPurgePlans(db,context.ownerId,context.scope,check):{planIds:[],blockedBy:[]}
  const {blockedBy,...selected}=await selectTeamPurgeWork(db,context.ownerId,context.scope,check,false,plans.planIds),facts=await readTeamPurgeWorkFacts(db,context.ownerId,context.scope,selected,check)
  const rows=Object.freeze(facts.rows.map(row=>Object.freeze({...row,key:Object.freeze({...row.key})}))),blocked=Object.freeze([...new Set([...plans.blockedBy,...blockedBy,...facts.blockedBy])])
  const result=Object.freeze({area:'work-records' as const,rows,blockedBy:blocked,evidenceHash:hash({context,selected,rows,blockedBy:blocked})})
  check();await db.query('commit');check();return result
 }catch(error){await db.query('rollback').catch(()=>{});throw error}finally{db.release()}
}
