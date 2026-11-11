import {WorkError} from '@teloa/contract'
import {teamPurgeManifestEvidenceHash as hash,type TeamPurgeManifest,type TeamPurgeDatabaseRow} from './team-purge-manifests.ts'

export type PlanPurgeAdapter=Readonly<{table:string;keys:readonly string[];where:string;valid?:string;settled?:string}>
const plan='t.plan_id=any(i.plans)',claim='t.claim_id=any(i.claims)'
/** 固定的计划依赖顺序；不删除员工、事件来源、配置历史或共享预算。 */
export const teamPurgePlanAdapters:readonly PlanPurgeAdapter[]=[
 {table:'teloa_notification_deliveries',keys:['id'],where:plan+' or '+claim,valid:plan+' and '+claim+" and t.task_id=any(i.tasks) and exists(select 1 from teloa_task_runs r where r.id=t.run_id and r.owner_id=i.owner and r.task_id=t.task_id and r.request_id=t.claim_id)",settled:"t.status in ('delivered','failed') and t.lease_expires_at is null"},
 {table:'teloa_plan_catchup_claims',keys:['owner_id','batch_id','origin_key'],where:'t.batch_id=any(i.batches) or t.claim_id=any(i.claims) or t.boundary_id=any(i.boundaries)',valid:'t.batch_id=any(i.batches) and t.claim_id=any(i.claims) and t.boundary_id=any(i.boundaries)'},
 {table:'teloa_plan_scheduler_acks',keys:['claim_id'],where:claim,valid:'t.task_id=any(i.tasks)'},
 {table:'teloa_plan_schedule_coalesces',keys:['owner_id','claim_id'],where:claim},
 {table:'teloa_plan_schedule_skips',keys:['plan_id','config_version','occurrence_id'],where:plan+' or t.blocking_claim_id=any(i.claims)',valid:plan+' and (t.blocking_claim_id is null or t.blocking_claim_id=any(i.claims)) and (t.task_id is null or t.task_id=any(i.tasks))'},
 {table:'teloa_plan_work_events',keys:['owner_id','plan_id','definition_version','source_event_id'],where:plan+' or '+claim,valid:plan+' and (t.claim_id is null or t.claim_id=any(i.claims))'},
 {table:'teloa_plan_task_links',keys:['claim_id'],where:claim,valid:'t.task_id=any(i.tasks)'},
 {table:'teloa_plan_occurrences',keys:['id'],where:plan},
 {table:'teloa_plan_catchup_batches',keys:['id'],where:plan},
 {table:'teloa_plan_recovery_boundaries',keys:['id'],where:plan},
 {table:'teloa_plan_schedule_state',keys:['plan_id'],where:plan},
 {table:'teloa_plan_scheduler_status',keys:['owner_id','plan_id'],where:plan},
 {table:'teloa_plan_changes',keys:['owner_id','request_id'],where:plan,valid:"t.result->>'id'=t.plan_id::text and t.result->>'ownerId'=t.owner_id and t.result->>'scope'=i.scope"},
 {table:'teloa_industry_plan_sources',keys:['plan_id'],where:plan,valid:"t.source_snapshot->>'scope'=i.scope"},
 {table:'teloa_work_plan_bindings',keys:['owner_id','plan_id','config_version'],where:plan},
 {table:'teloa_plans',keys:['id'],where:'t.id=any(i.plans)'},
]
for(const a of teamPurgePlanAdapters){Object.freeze(a.keys);Object.freeze(a)}Object.freeze(teamPurgePlanAdapters)
export type TeamPurgePlanSelection={planIds:string[];claimIds:string[];batchIds:string[];boundaryIds:string[];taskIds:string[]}
export const planPurgeKeySql=(a:Pick<PlanPurgeAdapter,'keys'>)=>`jsonb_build_object(${a.keys.map(k=>`'${k}',t.${k}`).join(',')})`
export const planPurgeFactSql=(a:PlanPurgeAdapter,lock=false)=>`with input as(select $1::text owner,$2::text scope,$3::uuid[] plans,$4::uuid[] claims,$5::uuid[] batches,$6::uuid[] boundaries,$7::uuid[] tasks)
 select '${a.table}' table_name,${planPurgeKeySql(a)} key,encode(sha256(convert_to(to_jsonb(t)::text,'UTF8')),'hex') row_hash,
 coalesce(t.owner_id=i.owner and (${a.valid??'true'}),false) valid,coalesce(${a.settled??'true'},false) settled
 from public.${a.table} t,input i where (${a.where}) order by ${a.keys.map(k=>'t.'+k).join(',')} limit 10001${lock?' for update of t nowait':''}`
export const planPurgeValues=(owner:string,scope:string,s:TeamPurgePlanSelection)=>[owner,scope,s.planIds,s.claimIds,s.batchIds,s.boundaryIds,s.taskIds]
export function teamPurgePlanRows(manifest:TeamPurgeManifest):TeamPurgeDatabaseRow[]{
 const known=new Map(teamPurgePlanAdapters.map(a=>[a.table,a.keys]))
 return manifest.body.database.rows.filter(r=>r.action==='purge'&&known.has(r.table)).map(r=>{
  if(Object.keys(r.key).sort().join(',')!==[...known.get(r.table)!].sort().join(',')||'owner_id'in r.key&&r.key.owner_id!==manifest.body.ownerId)throw new WorkError('teloa/invalid-input','计划清除主键或本人身份不正确。')
  return r
 })
}
export function teamPurgePlanReceiptSelection(manifest:TeamPurgeManifest){const rows=teamPurgePlanRows(manifest);return {ownerId:manifest.body.ownerId,requestId:manifest.body.requestId,step:'plan-records/v1' as const,manifestHash:manifest.manifestHash,selectionHash:hash(rows),deletedCount:rows.length}}
