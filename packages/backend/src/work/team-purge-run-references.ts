import type {PoolClient} from 'pg'
import {WorkError} from '@teloa/contract'
import {teamPurgeManifestEvidenceHash as hash,type TeamPurgeDatabaseRow} from './team-purge-manifests.ts'
import {runPurgeKeySql,type RunPurgeAdapter} from './team-purge-run-adapters.ts'

// 同一来源多条关系合并；引用不是删除授权。全局端口仍负责原生存储及其余 JSON 来源。
export const teamPurgeRunDependencies:readonly RunPurgeAdapter[]=[
 {"table":"teloa_artifact_revision_producers","keys":["owner_id","artifact_id","number"],"where":"t.run_id=any($2::uuid[])"},
 {"table":"teloa_artifact_revision_requests","keys":["owner_id","id"],"where":"t.run_id=any($2::uuid[])"},
 {"table":"teloa_business_task_result_heads","keys":["owner_id","scope_id","mapping_id","object_type","object_id"],"where":"t.run_id=any($2::uuid[])"},
 {"table":"teloa_business_task_result_receipts","keys":["owner_id","run_id","mapping_id"],"where":"t.run_id=any($2::uuid[])"},
 {"table":"teloa_business_task_result_references","keys":["owner_id","run_id","mapping_id","object_type","object_id","object_version"],"where":"t.run_id=any($2::uuid[])"},
 {"table":"teloa_business_task_source_updates","keys":["id"],"where":"t.run_id=any($2::uuid[])"},
 {"table":"teloa_employee_api_rounds","keys":["work_id","round"],"where":"t.run_id=any($2::uuid[])"},
 {"table":"teloa_group_messages","keys":["id"],"where":"t.run_id=any($2::uuid[])"},
 {"table":"teloa_group_reactions","keys":["owner_id","message_id","actor_kind","actor_id","emoji"],"where":"t.run_id=any($2::uuid[])"},
 {"table":"teloa_group_routing_outbox","keys":["id"],"where":"t.run_id=any($2::uuid[])"},
 {"table":"teloa_group_task_handoffs","keys":["owner_id","task_id","position"],"where":"t.run_id=any($2::uuid[])"},
 {"table":"teloa_group_work_inputs","keys":["owner_id","request_id"],"where":"t.observed_run_id=any($2::uuid[]) or t.run_id=any($2::uuid[])"},
 {"table":"teloa_native_session_continuations","keys":["id"],"where":"t.run_id=any($2::uuid[]) or t.scope_run_id=any($2::uuid[])"},
 {"table":"teloa_notification_deliveries","keys":["id"],"where":"t.run_id=any($2::uuid[])"},
 {"table":"teloa_role_daily_logs","keys":["owner_id","id"],"where":"t.run_id=any($2::uuid[])"},
 {"table":"teloa_role_memory_log_sources","keys":["owner_id","memory_id"],"where":"t.run_ids && $2::uuid[]"},
 {"table":"teloa_task_work_lineage","keys":["owner_id","task_id"],"where":"t.parent_run_id=any($2::uuid[])"},
 {"table":"teloa_work_control_progress","keys":["owner_id","control_id"],"where":"t.pending_run_ids && $2::uuid[]"},
 {"table":"teloa_artifact_versions","keys":["owner_id","artifact_id","number"],"where":"t.source->>'kind'='run' and t.source->>'id'=any($2::text[])"},
]
for(const a of teamPurgeRunDependencies){Object.freeze(a.keys);Object.freeze(a)}Object.freeze(teamPurgeRunDependencies)
export type TeamPurgeRunDependency=Readonly<{table:string;key:TeamPurgeDatabaseRow['key'];rowHash:string}>
export async function readTeamPurgeRunReferences(db:PoolClient,ownerId:string,runIds:readonly string[],check:()=>void):Promise<TeamPurgeRunDependency[]>{
 if(!runIds.length)return []
 const queries=teamPurgeRunDependencies.map(a=>`(select '${a.table}' table_name,${runPurgeKeySql(a)} key,encode(sha256(convert_to(to_jsonb(t)::text,'UTF8')),'hex') row_hash from public.${a.table} t where (${a.where}) order by ${a.keys.map(k=>'t.'+k).join(',')} limit 10001)`)
 const references=(await db.query(`with input as(select $1::text owner) select * from (${queries.join(' union all ')}) refs limit 10001`,[ownerId,runIds])).rows;check()
 return references.map(r=>({table:r.table_name,key:r.key,rowHash:r.row_hash}))
}
export async function verifyTeamPurgeRunReferences(db:PoolClient,ownerId:string,runIds:readonly string[],allowed:readonly TeamPurgeDatabaseRow[],check:()=>void){
 const references=await readTeamPurgeRunReferences(db,ownerId,runIds,check),fixed=new Map(allowed.map(r=>[r.table+':'+hash(r.key),r.rowHash]))
 if(references.length>10000)throw new WorkError('teloa/dependency-unavailable','运行引用超过单次清除上限。')
 const blocked=references.filter(r=>fixed.get(r.table+':'+hash(r.key))!==r.rowHash)
 if(blocked.length)throw new WorkError('teloa/conflict','运行仍被其他工作、成果、群、业务或记忆引用，请先完成对应处置。',{reason:'run-purge-dependencies',tables:[...new Set(blocked.map(r=>r.table))].sort()})
}
