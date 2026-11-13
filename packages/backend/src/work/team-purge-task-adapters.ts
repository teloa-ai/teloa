import {WorkError} from '@teloa/contract'
import {teamPurgeManifestEvidenceHash as hash,type TeamPurgeManifest,type TeamPurgeDatabaseRow} from './team-purge-manifests.ts'
import {teamPurgeRunAdapters} from './team-purge-run-adapters.ts'

/** 固定任务台账及已知引用；仅供内部清单读取，不接受客户端提供表名、关联列或任务集合。 */
type Adapter=Readonly<{table:string;keys:readonly string[];task:string;owner?:string;from?:string;history?:boolean;textTask?:boolean}>
export const teamPurgeTaskAdapters:readonly Adapter[]=[
 {table:'teloa_object_conversation_requests',keys:['owner_id','request_id'],task:"case when t.request_spec->>'kind'='task' then t.request_spec->>'objectId' end",owner:'t.owner_id',textTask:true},
 {table:'teloa_object_conversations',keys:['owner_id','kind','object_id','session_id'],task:"case when t.kind='task' then t.object_id end",owner:'t.owner_id'},
 {table:'teloa_handoff_resolutions',keys:['handoff_id'],task:'h.task_id',owner:'h.owner_id',from:'teloa_handoff_resolutions t join teloa_task_handoffs h on h.id=t.handoff_id'},
 {table:'teloa_task_handoff_changes',keys:['owner_id','request_id'],task:'t.task_id',owner:'t.owner_id'},
 {table:'teloa_task_handoffs',keys:['id'],task:'t.task_id',owner:'t.owner_id'},
 {table:'teloa_task_material_requests',keys:['owner_id','request_id'],task:'t.task_id',owner:'t.owner_id'},
 {table:'teloa_task_materials',keys:['id'],task:'t.task_id',owner:'t.owner_id'},
 {table:'teloa_task_edits',keys:['task_id','base_version'],task:'t.task_id',history:true},
 {table:'teloa_task_draft_requests',keys:['owner_id','request_id'],task:'t.task_id',owner:'t.owner_id',history:true},
 {table:'teloa_task_configuration_requests',keys:['owner_id','request_id'],task:'t.task_id',owner:'t.owner_id',history:true},
 {table:'teloa_task_transitions',keys:['owner_id','request_id'],task:'t.task_id',owner:'t.owner_id',history:true},
 {table:'teloa_task_completions',keys:['owner_id','task_id'],task:'t.task_id',owner:'t.owner_id'},
 {table:'teloa_task_application_targets',keys:['owner_id','task_id'],task:'t.task_id',owner:'t.owner_id'},
 {table:'teloa_tasks',keys:['id'],task:'t.id',owner:'t.owner_id'},
]
// 这些记录由其所属工作／运行／群／项目／计划／成果步骤决定处置，不能因为引用任务就级联删除。
export const teamPurgeTaskDependencies:readonly Adapter[]=[
 {table:'teloa_business_task_source_updates',keys:['id'],task:'t.task_id',owner:'t.owner_id'},
 {table:'teloa_business_task_sources',keys:['task_id'],task:'t.task_id',owner:'t.owner_id'},
 {table:'teloa_business_task_action_sources',keys:['task_id'],task:'t.task_id',owner:'t.owner_id'},
 ...['teloa_employee_api_rounds','teloa_employee_api_round_deliveries'].map(table=>({table,keys:['work_id','round'],task:'t.task_id',owner:'w.owner_id',from:`${table} t join teloa_employee_api_work w on w.id=t.work_id`})),
 {table:'teloa_group_task_handoffs',keys:['owner_id','task_id','position'],task:'t.task_id',owner:'t.owner_id'},
 {table:'teloa_group_task_sources',keys:['task_id'],task:'t.task_id',owner:'t.owner_id'},
 {table:'teloa_group_work_inputs',keys:['owner_id','request_id'],task:'t.task_id',owner:'t.owner_id'},
 {table:'teloa_industry_task_sources',keys:['task_id'],task:'t.task_id',owner:'t.owner_id'},
 {table:'teloa_notification_deliveries',keys:['id'],task:'t.task_id',owner:'t.owner_id'},
 {table:'teloa_plan_schedule_skips',keys:['plan_id','config_version','occurrence_id'],task:'t.task_id',owner:'t.owner_id'},
 {table:'teloa_plan_scheduler_acks',keys:['claim_id'],task:'t.task_id',owner:'t.owner_id'},
 {table:'teloa_plan_task_links',keys:['claim_id'],task:'t.task_id',owner:'t.owner_id'},
 {table:'teloa_security_actions',keys:['id'],task:'t.task_id',owner:'t.owner_id'},
 {table:'teloa_task_runs',keys:['id'],task:'t.task_id',owner:'t.owner_id'},
 ...['task_id','root_task_id'].map(column=>({table:'teloa_task_work_lineage',keys:['owner_id','task_id'],task:'t.'+column,owner:'t.owner_id'})),
 {table:'teloa_work_controls',keys:['owner_id','id'],task:'t.root_task_id',owner:'t.owner_id'},
 {table:'teloa_work_progress',keys:['owner_id','root_task_id'],task:'t.root_task_id',owner:'t.owner_id'},
 // 明确的列／JSON 身份引用没有任务外键，仍须进入协调器的依赖集合。
 ...['teloa_group_delivery_recoveries','teloa_group_messages','teloa_group_routing_outbox'].map(table=>({table,keys:['id'],task:'t.task_id',owner:'t.owner_id'})),
 {table:'teloa_project_work_contexts',keys:['owner_id','task_id','project_id'],task:'t.task_id',owner:'t.owner_id'},
 {table:'teloa_task_run_application_targets',keys:['owner_id','run_id'],task:'t.task_id',owner:'t.owner_id'},
 {table:'teloa_artifact_revision_producers',keys:['owner_id','artifact_id','number'],task:'t.task_id',owner:'t.owner_id'},
 {table:'teloa_artifact_revision_requests',keys:['owner_id','id'],task:'t.task_id',owner:'t.owner_id'},
 {table:'teloa_artifact_versions',keys:['owner_id','artifact_id','number'],task:"case when t.source->>'kind'='task' then t.source->>'id' end",owner:'t.owner_id',textTask:true},
 ...["t.request_spec->'source'->>'taskId'","t.acceptance->>'taskId'"].map(task=>({table:'teloa_method_reuse_requests',keys:['owner_id','request_id'],task,owner:'t.owner_id',textTask:true})),
]
export const teamPurgeTaskForeignKeys=[
 ['teloa_handoff_resolutions',['handoff_id'],'teloa_task_handoffs',['id']],
 ['teloa_task_material_requests',['material_id'],'teloa_task_materials',['id']],
 ...['teloa_business_task_source_updates','teloa_business_task_sources','teloa_group_task_handoffs','teloa_group_task_sources','teloa_group_work_inputs','teloa_industry_task_sources','teloa_security_actions','teloa_task_handoff_changes','teloa_task_handoffs','teloa_task_work_lineage'].map(table=>[table,['task_id','owner_id'],'teloa_tasks',['id','owner_id']]),
 ...['teloa_employee_api_round_deliveries','teloa_employee_api_rounds','teloa_notification_deliveries','teloa_plan_schedule_skips','teloa_plan_scheduler_acks','teloa_plan_task_links','teloa_task_configuration_requests','teloa_task_draft_requests','teloa_task_edits','teloa_task_material_requests','teloa_task_materials','teloa_task_runs','teloa_task_transitions'].map(table=>[table,['task_id'],'teloa_tasks',['id']]),
 ['teloa_task_completions',['owner_id','task_id'],'teloa_tasks',['owner_id','id']],
 ...['teloa_task_work_lineage','teloa_work_controls','teloa_work_progress'].map(table=>[table,['root_task_id','owner_id'],'teloa_tasks',['id','owner_id']]),
] as const
for(const list of [teamPurgeTaskAdapters,teamPurgeTaskDependencies]){for(const adapter of list){Object.freeze(adapter.keys);Object.freeze(adapter)}Object.freeze(list)}

/** 正文只在数据库中做行摘要；最多观察 10001 行，用多出的一行证明超限而非返回截断结果。 */
export function teamPurgeTaskFactSql(adapter:Adapter,lock=false){
 return `select '${adapter.table}' table_name,jsonb_build_object(${adapter.keys.map(key=>`'${key}',t.${key}`).join(',')}) key,
  encode(sha256(convert_to(to_jsonb(t)::text,'UTF8')),'hex') row_hash,p.id task_id,
  ${adapter.owner?`${adapter.owner} is not distinct from p.owner_id`:'true'} owner_valid,
  ${adapter.history?"coalesce(t.result->>'owner_id'=p.owner_id and t.result->>'id'=p.id::text and t.result->'definition'->>'scope'=$3,false)":'true'} history_valid
  from ${adapter.from??adapter.table+' t'} join teloa_tasks p on p.id${adapter.textTask?'::text':''}=${adapter.task}
  where p.owner_id=$1 and p.id=any($2::uuid[]) and p.definition->>'scope'=$3 order by ${adapter.keys.map(key=>'t.'+key).join(',')},p.id limit 10001${lock?' for update of t':''}`
}
export function teamPurgeTaskFactsSql(adapters:readonly Adapter[],dependencies=false){
 const selects=adapters.map(adapter=>'('+teamPurgeTaskFactSql(adapter)+')')
 return `with facts as (${selects.join(' union all ')}) select table_name,key,row_hash,${dependencies?'array_agg(distinct task_id order by task_id) task_ids,bool_and(owner_valid) owner_valid,bool_and(history_valid) history_valid':'task_id,owner_valid,history_valid'} from facts
  ${dependencies?'group by table_name,key,row_hash':''} order by table_name,key::text ${dependencies?'':',task_id'} limit 10001`
}

export function teamPurgeTaskRows(manifest:TeamPurgeManifest):TeamPurgeDatabaseRow[]{
 const known=new Map(teamPurgeTaskAdapters.map(adapter=>[adapter.table,adapter.keys])),deferred=new Set([...teamPurgeTaskDependencies,...teamPurgeRunAdapters].map(adapter=>adapter.table)),rows:TeamPurgeDatabaseRow[]=[]
 const scopeReference=hash({owner:manifest.body.ownerId,scope:manifest.body.scope})
 for(const row of manifest.body.database.rows){
  if(row.action!=='purge'||(['teloa_object_conversation_requests','teloa_object_conversations'].includes(row.table)
   &&row.referenceHash===scopeReference))continue
  const keys=known.get(row.table)
  if(!keys){if((row.table.startsWith('teloa_task')||row.table.startsWith('teloa_handoff'))&&!deferred.has(row.table))throw new WorkError('teloa/dependency-unavailable','该任务记录尚无固定清除适配器。');continue}
  if(Object.keys(row.key).sort().join(',')!==[...keys].sort().join(',')||'owner_id'in row.key&&row.key.owner_id!==manifest.body.ownerId)throw new WorkError('teloa/invalid-input','任务清除主键或本人身份不正确。')
  rows.push(row)
 }
 return rows
}
