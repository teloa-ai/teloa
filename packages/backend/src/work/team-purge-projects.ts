import type {PoolClient} from 'pg'
import {WorkError} from '@teloa/contract'
import {teamPurgeManifestEvidenceHash as hash,type TeamPurgeDatabaseRow,type TeamPurgeManifest} from './team-purge-manifests.ts'

const project='t.project_id in(select id from projects)'
const scopeSql=`with projects as materialized(select id from public.teloa_projects where owner_id=$1 and definition->>'scope'=$2),
 entries as materialized(select id from public.teloa_project_context_entries where project_id in(select id from projects)),
 shares as materialized(select id,request_id from public.teloa_project_context_shares where source_project_id in(select id from projects) or target_project_id in(select id from projects))`
type Adapter={table:string;keys:readonly string[];where:string;hasOwner?:true}
// Remove fixed project records and revoked or in-team shares before deleting the project identity.
const tables:readonly Adapter[]=[
 {table:'teloa_project_knowledge_reads',keys:['owner_id','session_id','generation','project_resource_id'],where:project,hasOwner:true},
 {table:'teloa_project_context_uses',keys:['id'],where:project,hasOwner:true},
 {table:'teloa_project_runtime_requests',keys:['owner_id','request_id'],where:"t.spec->>'projectId' in(select id::text from projects)",hasOwner:true},
 {table:'teloa_project_conversation_memberships',keys:['owner_id','session_id'],where:project,hasOwner:true},
 {table:'teloa_project_extraction_retries',keys:['owner_id','request_id'],where:project,hasOwner:true},
 {table:'teloa_project_extraction_candidates',keys:['owner_id','id'],where:project,hasOwner:true},
 {table:'teloa_project_extraction_events',keys:['owner_id','event_id'],where:project,hasOwner:true},
 {table:'teloa_project_context_requests',keys:['owner_id','request_id'],where:"t.spec->>'projectId' in(select id::text from projects) or t.request_id in(select request_id from shares) or t.spec#>>'{change,shareId}' in(select id::text from shares)",hasOwner:true},
 {table:'teloa_project_context_shares',keys:['id'],where:'t.id in(select id from shares)'},
 {table:'teloa_project_context_revisions',keys:['entry_id','version'],where:'t.entry_id in(select id from entries)'},
 {table:'teloa_project_context_entries',keys:['id'],where:project},
 {table:'teloa_project_contexts',keys:['project_id'],where:project},
 {table:'teloa_project_employee_changes',keys:['owner_id','request_id'],where:project,hasOwner:true},
 {table:'teloa_project_employees',keys:['project_id','role_id'],where:project},
 {table:'teloa_project_employee_rosters',keys:['project_id'],where:project},
 {table:'teloa_project_work_contexts',keys:['owner_id','task_id','project_id'],where:project,hasOwner:true},
 {table:'teloa_project_runtime_settings',keys:['project_id'],where:project},
 {table:'teloa_application_changes',keys:['owner_id','request_id'],where:"t.result->>'projectId' in(select id::text from projects)",hasOwner:true},
 {table:'teloa_project_application_targets',keys:['owner_id','project_id'],where:project,hasOwner:true},
 {table:'teloa_project_edits',keys:['project_id','base_version'],where:project},
 {table:'teloa_projects',keys:['id'],where:'t.id in(select id from projects)',hasOwner:true},
]
const names=new Set(tables.filter(item=>item.table!=='teloa_application_changes').map(item=>item.table))
const where=(item:Adapter)=>`(${item.where})${item.hasOwner?' and t.owner_id=$1':''}`
const sqlHash="encode(sha256(convert_to(to_jsonb(t)::text,'UTF8')),'hex')"
const conflict=()=>new WorkError('teloa/version-conflict','项目、成员或项目资料与原清除请求不一致。')

export async function readTeamPurgeProjects(db:PoolClient,owner:string,scope:string){
 const queries=tables.map(item=>{
  const key=item.keys.map(column=>`'${column}',t.${column}`).join(',')
  return `(select '${item.table}' table_name,jsonb_build_object(${key}) key,${sqlHash} row_hash from public.${item.table} t
   where ${where(item)} order by ${item.keys.map(column=>'t.'+column).join(',')} limit 10001)`
 })
 const {rows}=await db.query(`${scopeSql} select * from (${queries.join(' union all ')}) facts limit 10001`,[owner,scope])
 if(rows.length>10000)throw new WorkError('teloa/dependency-unavailable','项目及其历史记录超过单次清除上限。')
 const referenceHash=hash({owner,scope,area:'projects'})
 return rows.map(row=>({table:row.table_name,key:row.key,rowHash:row.row_hash,action:'purge' as const,referenceHash})) satisfies TeamPurgeDatabaseRow[]
}

export function teamPurgeProjectRows(manifest:TeamPurgeManifest){
 const {ownerId:owner,scope}=manifest.body,receiptRef=hash({owner,scope,area:'projects'})
 return manifest.body.database.rows.filter(row=>row.action==='purge'&&(names.has(row.table)||row.table==='teloa_application_changes'&&row.referenceHash===receiptRef))
}

export async function checkTeamPurgeProjectReferences(db:PoolClient,owner:string,scope:string){
 const {rows}=await db.query(`${scopeSql}
  select 'shared-references' reason where exists(select 1 from teloa_project_context_shares s where s.id in(select id from shares) and
   (s.source_project_id not in(select id from projects) or s.target_project_id not in(select id from projects)) and (not s.revoked or exists(
    select 1 from teloa_projects p where p.id in(s.source_project_id,s.target_project_id) and p.owner_id<>$1)))
  or exists(select 1 from teloa_project_work_contexts w join teloa_tasks t on t.owner_id=w.owner_id and t.id=w.task_id where w.owner_id=$1 and w.project_id in(select id from projects) and t.definition->>'scope'<>$2)
  or exists(select 1 from teloa_project_conversation_memberships m where m.owner_id=$1 and m.project_id in(select id from projects) and m.scope<>$2)
  or exists(select 1 from teloa_project_conversation_memberships m where m.owner_id<>$1 and m.project_id in(select id from projects))
  or exists(select 1 from teloa_conversation_work_requests w where w.owner_id=$1 and w.project_origin->>'projectId' in(select id::text from projects))
  or exists(select 1 from teloa_artifact_source_snapshots s join teloa_artifact_versions v on v.owner_id=s.owner_id and v.artifact_id=s.artifact_id and v.number=s.number
   where s.owner_id=$1 and v.source->>'scope'<>$2 and exists(select 1 from jsonb_array_elements(s.provenance->'projects') p where p->>'projectId' in(select id::text from projects)))
  or exists(select 1 from teloa_role_memory_source_snapshots s join teloa_role_memories m on m.owner_id=s.owner_id and m.id=s.memory_id
   where s.owner_id=$1 and m.visibility->'scopeIds' is distinct from jsonb_build_array($2::text)
    and exists(select 1 from jsonb_array_elements(s.provenance->'projects') p where p->>'projectId' in(select id::text from projects)))
  union all select 'project-extraction' where exists(select 1 from teloa_project_extraction_events where owner_id=$1 and project_id in(select id from projects) and status in('queued','processing'))
 `,[owner,scope])
 return rows.map(row=>row.reason as string)
}

export async function verifyTeamPurgeProjects(db:PoolClient,manifest:TeamPurgeManifest){
 const {ownerId,scope}=manifest.body,rows=teamPurgeProjectRows(manifest),actual=await readTeamPurgeProjects(db,ownerId,scope),expected=new Set(rows.map(row=>hash(row)))
 if(actual.length!==expected.size||actual.some(row=>!expected.has(hash(row))))throw conflict()
 return rows
}

export async function lockTeamPurgeProjects(db:PoolClient,manifest:TeamPurgeManifest,check:()=>void){
 const {ownerId,scope}=manifest.body,fixed=teamPurgeProjectRows(manifest)
 if(!fixed.length)return {rows:fixed,remove:async(_validate:()=>void)=>{}}
 // Match the project and context writers' lock order. A competing writer can finish and the original command can be retried.
 const lock=await db.query('select pg_try_advisory_xact_lock(hashtextextended($1,0)) held',[JSON.stringify(['teloa/project-context',ownerId])])
 if(!lock.rows[0]?.held)throw new WorkError('teloa/conflict','项目记录正在更新，请沿原清除请求重试。')
 await db.query("select id from teloa_projects where owner_id=$1 and definition->>'scope'=$2 order by id for update nowait",[ownerId,scope])
 const rows=await verifyTeamPurgeProjects(db,manifest)
 if((await checkTeamPurgeProjectReferences(db,ownerId,scope)).length)throw conflict()
 check()
 return {rows,remove:async(validate:()=>void)=>{
  for(const item of tables){
   const selected=rows.filter(row=>row.table===item.table)
   if(!selected.length)continue
   const keys=item.keys.map(column=>`t.${column}=pinned.${column}`).join(' and ')
   const result=await db.query(`${scopeSql} delete from public.${item.table} t using jsonb_to_recordset($3::jsonb) input(key jsonb,hash text),
    lateral jsonb_populate_record(null::public.${item.table},input.key) pinned where ${where(item)} and ${keys} and ${sqlHash}=input.hash`,
   [ownerId,scope,JSON.stringify(selected.map(row=>({key:row.key,hash:row.rowHash})))])
   validate();if(result.rowCount!==selected.length)throw conflict()
  }
 }}
}
