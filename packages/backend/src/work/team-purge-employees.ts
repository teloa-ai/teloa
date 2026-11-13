import type {PoolClient} from 'pg'
import {WorkError} from '@teloa/contract'
import {teamPurgeManifestEvidenceHash as hash,type TeamPurgeDatabaseRow,type TeamPurgeManifest} from './team-purge-manifests.ts'

const ownedRole='t.role_id in (select id from employees)'
const ownedMemory='t.memory_id in (select id from memories)'
const employeeSubject="t.subject_key in (select 'employee:'||id::text from employees)"
const receiptSubject="t.result#>>'{subject,kind}'='employee' and t.result#>>'{subject,id}' in(select id::text from employees)"
const receiptSelection="jsonb_typeof(t.result)='array' and exists(select 1 from jsonb_array_elements(case when jsonb_typeof(t.result)='array' then t.result else '[]' end) item) and not exists(select 1 from jsonb_array_elements(case when jsonb_typeof(t.result)='array' then t.result else '[]' end) item where not exists(select 1 from employees where id::text=item->>'roleId'))"
type Table={table:string;keys:readonly string[];where:string;noOwner?:true}
const tables:readonly Table[]=[
 {table:'teloa_object_conversation_requests',keys:['owner_id','request_id'],where:"t.request_spec->>'kind'='role' and t.request_spec->>'objectId' in(select id::text from employees)"},
 {table:'teloa_object_conversations',keys:['owner_id','kind','object_id','session_id'],where:"t.kind='role' and t.object_id in(select id from employees)"},
 {table:'teloa_employee_knowledge_selection_history',keys:['owner_id','role_id','origin_resource_id','revision'],where:ownedRole},
 {table:'teloa_employee_knowledge_selections',keys:['owner_id','role_id','origin_resource_id'],where:ownedRole},
 {table:'teloa_employee_knowledge_operations',keys:['owner_id','request_id'],where:ownedRole},
 {table:'teloa_employee_knowledge_versions',keys:['owner_id','role_id','origin_document_id','body_version'],where:ownedRole},
 {table:'teloa_employee_knowledge_bindings',keys:['owner_id','role_id','origin_document_id'],where:ownedRole},
 {table:'teloa_employee_knowledge_archives',keys:['owner_id','knowledge_id'],where:ownedRole},
 {table:'teloa_employee_knowledge_baseline_refs',keys:['owner_id','role_id','resource_id'],where:ownedRole},
 {table:'teloa_employee_knowledge_baselines',keys:['owner_id','role_id','origin_resource_id'],where:ownedRole},
 {table:'teloa_employee_knowledge_retirements',keys:['owner_id','role_id','origin_resource_id'],where:ownedRole},
 {table:'teloa_employee_knowledge_import_transitions',keys:['owner_id','role_id','origin_resource_id'],where:ownedRole},
 {table:'teloa_role_memory_input_sources',keys:['owner_id','session_id','memory_id','memory_version'],where:ownedMemory},
 {table:'teloa_role_memory_input_backfills',keys:['owner_id','memory_id','generation'],where:ownedMemory},
 {table:'teloa_role_memory_log_sources',keys:['owner_id','memory_id'],where:ownedMemory},
 {table:'teloa_role_memory_knowledge_sources',keys:['owner_id','memory_id'],where:ownedMemory},
 {table:'teloa_role_memory_source_snapshots',keys:['owner_id','memory_id'],where:ownedMemory},
 {table:'teloa_role_memory_preference_versions',keys:['owner_id','memory_id','number'],where:ownedMemory},
 {table:'teloa_role_memory_edits',keys:['owner_id','request_id'],where:ownedMemory},
 {table:'teloa_role_memory_changes',keys:['owner_id','request_id'],where:ownedMemory},
 {table:'teloa_role_memory_creations',keys:['owner_id','request_id'],where:ownedMemory},
 {table:'teloa_role_memory_versions',keys:['owner_id','memory_id','number'],where:ownedMemory},
 {table:'teloa_role_memories',keys:['owner_id','id'],where:ownedRole},
 {table:'teloa_role_daily_log_changes',keys:['owner_id','request_id'],where:'t.log_id in (select id from logs)'},
 {table:'teloa_role_daily_logs',keys:['owner_id','id'],where:ownedRole},
 {table:'teloa_role_configuration_revisions',keys:['owner_id','role_id','version'],where:ownedRole},
 {table:'teloa_role_transitions',keys:['role_id','base_version'],where:ownedRole,noOwner:true},
 {table:'teloa_role_tool_grants',keys:['role_id','base_version'],where:ownedRole,noOwner:true},
 {table:'teloa_role_edits',keys:['role_id','base_version'],where:ownedRole,noOwner:true},
 {table:'teloa_application_changes',keys:['owner_id','request_id'],where:`(${receiptSubject}) or (${receiptSelection})`},
 {table:'teloa_application_management_changes',keys:['owner_id','request_id'],where:ownedRole},
 {table:'teloa_application_mcp_catalogs',keys:['owner_id','binding_id'],where:'t.binding_id in (select id from bindings)'},
 {table:'teloa_application_bindings',keys:['owner_id','id'],where:employeeSubject},
 {table:'teloa_application_default_versions',keys:['owner_id','subject_key','application'],where:employeeSubject},
 {table:'teloa_application_defaults',keys:['owner_id','subject_key','application'],where:employeeSubject},
 {table:'teloa_application_selections',keys:['owner_id','role_id'],where:ownedRole},
]
const tableNames=new Set(tables.map(item=>item.table))
const employeeSql=`with employees as materialized(select id from public.teloa_roles where owner_id=$1 and definition->>'kind'='employee' and definition->'scopes'=jsonb_build_array($2::text)),
 memories as materialized(select id from public.teloa_role_memories where owner_id=$1 and role_id in(select id from employees)),
 logs as materialized(select id from public.teloa_role_daily_logs where owner_id=$1 and role_id in(select id from employees)),
 bindings as materialized(select id from public.teloa_application_bindings where owner_id=$1 and subject_key in(select 'employee:'||id::text from employees))`
const employees:Table={table:'teloa_roles',keys:['id'],where:'t.id in(select id from employees)'}
export const teamPurgeEmployeeTableNames=[...tableNames,employees.table]
const where=(item:Table)=>`(${item.where})${item.noOwner?'':' and t.owner_id=$1'}`
const rowHash="encode(sha256(convert_to(to_jsonb(t)::text,'UTF8')),'hex')"
const conflict=()=>new WorkError('teloa/version-conflict','员工或其历史记录已变化，请核对原清除请求。')

export function teamPurgeEmployeeRows(manifest:TeamPurgeManifest){
 const {ownerId:owner,scope}=manifest.body,referenceHash=hash({owner,scope})
 return manifest.body.database.rows.filter(row=>row.action==='purge'&&row.referenceHash===referenceHash&&(tableNames.has(row.table)||row.table===employees.table))
}

export async function readTeamPurgeEmployees(db:PoolClient,owner:string,scope:string,lock=false){
 const factSql=(item:Table)=>{
  const key=item.keys.map(column=>`'${column}',t.${column}`).join(',')
  return `select '${item.table}' table_name,jsonb_build_object(${key}) key,${rowHash} row_hash from public.${item.table} t
   where ${where(item)} order by ${item.keys.map(column=>'t.'+column).join(',')} limit 10001${lock?' for update of t nowait':''}`
 }
 const referenceHash=hash({owner,scope}),collect=(facts:readonly {table_name:string;key:TeamPurgeDatabaseRow['key'];row_hash:string}[]):TeamPurgeDatabaseRow[]=>{
  if(facts.length>10000)throw new WorkError('teloa/dependency-unavailable','员工与历史记录超过单次清除上限。')
  return facts.map(row=>({table:row.table_name,key:row.key,rowHash:row.row_hash,action:'purge',referenceHash}))
 }
 if(!lock){
  const sql=[employees,...tables].map(item=>`(${factSql(item)})`).join(' union all ')
  return collect((await db.query(`${employeeSql} select * from (${sql}) facts limit 10001`,[owner,scope])).rows)
 }
 const rows=(await db.query(`${employeeSql} ${factSql(employees)}`,[owner,scope])).rows
 if(rows.length>0)for(const item of tables){
  rows.push(...(await db.query(`${employeeSql} ${factSql(item)}`,[owner,scope])).rows)
  if(rows.length>10000)break
 }
 return collect(rows)
}

/** Cross-team use belongs to its own scope. External storage has to be handled before removing the employee. */
export async function checkTeamPurgeEmployeeReferences(db:PoolClient,owner:string,scope:string){
 const rows=await db.query(`${employeeSql}
  select 'employee-shared-references' reason where exists(select 1 from teloa_tasks where owner_id=$1 and assignee_role_id in(select id from employees) and definition->>'scope'<>$2)
    or exists(select 1 from teloa_task_handoffs h join teloa_tasks t on t.id=h.task_id and t.owner_id=h.owner_id where h.owner_id=$1 and h.from_role_id in(select id from employees) and t.definition->>'scope'<>$2)
    or exists(select 1 from teloa_plans where owner_id=$1 and role_id in(select id from employees) and scope<>$2)
    or exists(select 1 from teloa_task_runs r join teloa_tasks t on t.id=r.task_id and t.owner_id=r.owner_id where r.owner_id=$1 and r.role_id in(select id from employees) and t.definition->>'scope'<>$2)
    or exists(select 1 from teloa_role_memories where owner_id=$1 and id in(select id from memories) and visibility->'scopeIds' is distinct from jsonb_build_array($2::text))
    or exists(select 1 from teloa_role_daily_logs where owner_id=$1 and id in(select id from logs) and scope_ids is distinct from jsonb_build_array($2::text))
    or exists(select 1 from teloa_role_daily_logs where owner_id=$1 and scope_ids ? $2 and role_id not in(select id from employees))
    or exists(select 1 from teloa_role_configuration_revisions where owner_id=$1 and role_id in(select id from employees) and (before_definition->'scopes' is distinct from jsonb_build_array($2::text) or after_definition->'scopes' is distinct from jsonb_build_array($2::text)))
    or exists(select 1 from teloa_conversation_work_contexts where owner_id=$1 and role_id in(select id from employees) and scope_id<>$2)
    or exists(select 1 from teloa_object_conversations where owner_id=$1 and kind='role' and (
     object_id in(select id from employees) and scope_id<>$2 or object_id not in(select id from employees) and scope_id=$2))
    or exists(select 1 from teloa_project_employees e join teloa_projects p on p.id=e.project_id where (p.owner_id,p.definition->>'scope') is distinct from ($1,$2) and e.role_id in(select id from employees))
    or exists(select 1 from teloa_group_members m join teloa_groups g on g.id=m.group_id where m.owner_id=$1 and m.role_id in(select id from employees) and g.definition->>'scope'<>$2)
    or exists(select 1 from teloa_group_agent_grants m join teloa_groups g on g.id=m.group_id where m.owner_id=$1 and m.role_id in(select id from employees) and g.definition->>'scope'<>$2)
  union all select 'employee-knowledge' where exists(select 1 from teloa_employee_knowledge_bindings b
    left join teloa_knowledge_items k on k.owner_id=b.owner_id and k.id=b.knowledge_id where b.owner_id=$1 and b.role_id in(select id from employees) and k.scope_ids is distinct from jsonb_build_array($2::text))
    or exists(select 1 from teloa_employee_knowledge_archives a left join teloa_knowledge_items k on k.owner_id=a.owner_id and k.id=a.knowledge_id
    where a.owner_id=$1 and a.role_id in(select id from employees) and k.scope_ids is distinct from jsonb_build_array($2::text))
    or exists(select 1 from teloa_employee_knowledge_import_transitions where owner_id=$1 and role_id in(select id from employees) and state='pending')
  union all select 'employee-external-work' where exists(select 1 from teloa_employee_integrations where owner_id=$1 and role_id in(select id from employees))
    or exists(select 1 from teloa_role_experience_indexes where owner_id=$1 and role_id in(select id from employees))
    or exists(select 1 from teloa_role_work_delegations where owner_id=$1 and role_id in(select id from employees))
    or exists(select 1 from teloa_role_memory_views m join teloa_groups g on g.id=m.group_id where m.owner_id=$1 and m.role_id in(select id from employees) and g.definition->>'scope'<>$2)
    or exists(select 1 from teloa_twin_execution_consents where owner_id=$1 and role_id in(select id from employees))
    or exists(select 1 from teloa_twin_drafts where owner_id=$1 and role_id in(select id from employees))
  union all select 'package-instances' where exists(select 1 from teloa_industry_role_instances r where r.owner_id=$1 and r.role_id in(select id from employees) and r.scope<>$2)
  `,[owner,scope])
 return rows.rows.map(row=>row.reason as string)
}

export async function lockTeamPurgeEmployees(db:PoolClient,manifest:TeamPurgeManifest,check:()=>void){
 const {ownerId,scope,requestId}=manifest.body,rows=teamPurgeEmployeeRows(manifest)
 if(!rows.some(row=>row.table===employees.table))return {rows:[],removeRecords:async()=>{},removeEmployees:async()=>{}}
 const actual=await readTeamPurgeEmployees(db,ownerId,scope,true),fixed=new Set(rows.map(row=>hash(row)))
 check();if(actual.length!==fixed.size||actual.some(row=>!fixed.has(hash(row)))||(await checkTeamPurgeEmployeeReferences(db,ownerId,scope)).length)throw conflict()
 const remove=async(item:Table,validate:()=>void)=>{
  const selected=rows.filter(row=>row.table===item.table)
  if(!selected.length)return
  const key=item.keys.map(column=>`t.${column}=pinned.${column}`).join(' and ')
  const result=await db.query(`${employeeSql} delete from public.${item.table} t using jsonb_to_recordset($3::jsonb) input(key jsonb,hash text),
   lateral jsonb_populate_record(null::public.${item.table},input.key) pinned where ${where(item)} and ${key} and ${rowHash}=input.hash`,
  [ownerId,scope,JSON.stringify(selected.map(row=>({key:row.key,hash:row.rowHash})))])
  validate();if(result.rowCount!==selected.length)throw conflict()
 }
 return {rows,removeRecords:async(validate:()=>void)=>{
  await db.query("select set_config('teloa.team_purge_owner',$1,true),set_config('teloa.team_purge_request',$2,true),set_config('teloa.team_purge_manifest',$3,true),set_config('teloa.team_purge_step','employee-records/v1',true)",[ownerId,requestId,manifest.manifestHash])
  for(const item of tables)await remove(item,validate)
 },removeEmployees:(validate:()=>void)=>remove(employees,validate)}
}
