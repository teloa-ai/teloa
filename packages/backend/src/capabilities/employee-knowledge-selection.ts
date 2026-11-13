import type {Pool,PoolClient} from 'pg'
import {artifactPurgeDeleteAdmission} from '../work/team-purge-database-admission.ts'
import {WorkError,isRecord,isResourceSpec,resourceId,resourceVersion,type TeamConfigurationKnowledge,type EmployeeKnowledgeOrigin} from '@teloa/contract'

export type EmployeeKnowledgeSelection=TeamConfigurationKnowledge['employees'][number]
export type StoredEmployeeKnowledgeSelection={revision:number;selection:EmployeeKnowledgeSelection|null}
const corrupt=()=>new WorkError('teloa/storage-corrupt','员工知识采用记录不完整。')
/** 原有归档与当前未采用的编辑链均保留可见历史；参数为本人、员工、原引用。 */
export const retainedEmployeeKnowledgeSql=`select owner_id,role_id,origin_resource_id,knowledge_id,origin_document_id,created_at,binding,versions
 from teloa_employee_knowledge_archives where owner_id=$1 and role_id=$2 and origin_resource_id=$3
 union all select b.owner_id,b.role_id,b.origin_resource_id,b.knowledge_id,b.origin_document_id,s.updated_at,to_jsonb(b),
  (select jsonb_agg(to_jsonb(v) order by v.body_version) from teloa_employee_knowledge_versions v where v.owner_id=b.owner_id and v.role_id=b.role_id and v.origin_document_id=b.origin_document_id)
 from teloa_employee_knowledge_bindings b join teloa_employee_knowledge_selections s on s.owner_id=b.owner_id and s.role_id=b.role_id and s.origin_resource_id=b.origin_resource_id
 where b.owner_id=$1 and b.role_id=$2 and b.origin_resource_id=$3 and s.selection is not null and (s.selection->'copy'->>'knowledgeId') is distinct from b.knowledge_id::text`

/** 采用历史版本不移动编辑链的末端。清除显式采用也保留递增序号，防止旧编辑在 A→B→A 后覆盖。 */
export async function initializeEmployeeKnowledgeSelections(pool:Pool):Promise<void>{await pool.query(`
 create table if not exists teloa_employee_knowledge_selections(
  owner_id text not null,role_id uuid not null,origin_resource_id uuid not null references teloa_resources(id),
  revision integer not null check(revision>0),selection jsonb,updated_at timestamptz not null,
  primary key(owner_id,role_id,origin_resource_id),check(selection is null or jsonb_typeof(selection)='object')
 );
 create index if not exists teloa_employee_knowledge_selection_resource_idx on teloa_employee_knowledge_selections(owner_id,(selection->>'resourceId')) where selection is not null;
 create table if not exists teloa_employee_knowledge_selection_history(
  owner_id text not null,role_id uuid not null,origin_resource_id uuid not null,revision integer not null,
  selection jsonb,updated_at timestamptz not null,primary key(owner_id,role_id,origin_resource_id,revision),
  foreign key(owner_id,role_id,origin_resource_id) references teloa_employee_knowledge_selections(owner_id,role_id,origin_resource_id)
 );
 create or replace function teloa_keep_employee_knowledge_selection() returns trigger language plpgsql as $$ begin
  ${artifactPurgeDeleteAdmission(['owner_id','role_id','origin_resource_id'])}
  if TG_OP='DELETE' or TG_OP='UPDATE' and (new.owner_id,new.role_id,new.origin_resource_id,new.revision) is distinct from (old.owner_id,old.role_id,old.origin_resource_id,old.revision+1) then raise exception 'employee knowledge selection must advance'; end if;
  insert into teloa_employee_knowledge_selection_history values(new.owner_id,new.role_id,new.origin_resource_id,new.revision,new.selection,new.updated_at);return new;
 end $$;
 drop trigger if exists teloa_employee_knowledge_selection_history on teloa_employee_knowledge_selections;
 create trigger teloa_employee_knowledge_selection_history after insert or update or delete on teloa_employee_knowledge_selections for each row execute function teloa_keep_employee_knowledge_selection();
 drop trigger if exists teloa_employee_knowledge_selection_history_immutable on teloa_employee_knowledge_selection_history;
 create trigger teloa_employee_knowledge_selection_history_immutable before update or delete on teloa_employee_knowledge_selection_history for each row execute function teloa_reject_employee_knowledge_history_mutation();
`)}

export function readEmployeeKnowledgeSelection(value:unknown):EmployeeKnowledgeSelection{
 if(!isRecord(value)||Object.keys(value).sort().join(',')!=='baselineResourceId,copy,originResourceId,removed,resourceId,roleId'||![value.roleId,value.originResourceId,value.baselineResourceId,value.resourceId].every(resourceId)||typeof value.removed!=='boolean')throw corrupt()
 if(value.copy===null){if(value.resourceId!==value.baselineResourceId)throw corrupt()}
 else if(!isRecord(value.copy)||Object.keys(value.copy).sort().join(',')!=='bytes,knowledgeId,version'||!resourceId(value.copy.knowledgeId)||!resourceVersion(value.copy.version)||!Number.isSafeInteger(value.copy.bytes)||Number(value.copy.bytes)<1||Number(value.copy.bytes)>2097152)throw corrupt()
 return value as EmployeeKnowledgeSelection
}

export async function employeeKnowledgeSelections(db:Pick<PoolClient,'query'>,owner:string,roleId:string,origins?:readonly string[]):Promise<Map<string,StoredEmployeeKnowledgeSelection>>{
 const rows=(await db.query('select * from teloa_employee_knowledge_selections where owner_id=$1 and role_id=$2 and ($3::uuid[] is null or origin_resource_id=any($3::uuid[]))',[owner,roleId,origins??null])).rows
 return new Map(rows.map(row=>{const selection=row.selection===null?null:readEmployeeKnowledgeSelection(row.selection);if(!resourceVersion(row.revision)||selection&&(selection.roleId!==roleId||selection.originResourceId!==row.origin_resource_id))throw corrupt();return [String(row.origin_resource_id),{revision:row.revision,selection}]}))
}
export async function employeeKnowledgeSelectionsForRoles(db:Pick<PoolClient,'query'>,owner:string,roleIds:readonly string[]):Promise<Map<string,Map<string,StoredEmployeeKnowledgeSelection>>>{
 const result=new Map<string,Map<string,StoredEmployeeKnowledgeSelection>>()
 if(!roleIds.length)return result
 const rows=(await db.query('select role_id,origin_resource_id,revision,selection from teloa_employee_knowledge_selections where owner_id=$1 and role_id=any($2::uuid[])',[owner,roleIds])).rows
 for(const row of rows){const selection=row.selection===null?null:readEmployeeKnowledgeSelection(row.selection);if(!resourceVersion(row.revision)||selection&&(selection.roleId!==row.role_id||selection.originResourceId!==row.origin_resource_id))throw corrupt();let role=result.get(row.role_id);if(!role){role=new Map();result.set(row.role_id,role)}role.set(row.origin_resource_id,{revision:row.revision,selection})}
 return result
}

export async function setEmployeeKnowledgeSelection(db:PoolClient,owner:string,selection:EmployeeKnowledgeSelection,expectedRevision:number,now:string):Promise<number>{
 readEmployeeKnowledgeSelection(selection)
 const row=(await db.query(`insert into teloa_employee_knowledge_selections values($1,$2,$3,1,$4,$6)
  on conflict(owner_id,role_id,origin_resource_id) do update set revision=teloa_employee_knowledge_selections.revision+1,selection=excluded.selection,updated_at=excluded.updated_at
  where teloa_employee_knowledge_selections.revision=$5 returning revision`,[owner,selection.roleId,selection.originResourceId,JSON.stringify(selection),expectedRevision,now])).rows[0]
 if(!row||expectedRevision!==row.revision-1)throw new WorkError('teloa/version-conflict','员工知识采用已变化，请重新核对。')
 return row.revision
}

/** 普通编辑、包升级改变实际采用；只推进已有采用序号，不把未采用过的旧库批量改写。 */
export async function clearEmployeeKnowledgeSelections(db:PoolClient,owner:string,roleIds:readonly string[],origins:readonly string[],now:string):Promise<void>{
 if(!roleIds.length||!origins.length)return
 await db.query('update teloa_employee_knowledge_selections set selection=null,revision=revision+1,updated_at=$4 where owner_id=$1 and role_id=any($2::uuid[]) and origin_resource_id=any($3::uuid[])',[owner,roleIds,origins,now])
}

/** 核对实际副本的不可变映射，归档和当前编辑链使用同一判据；不把标题或相同正文当作资源身份。 */
export async function employeeKnowledgeSelectionEvidence(db:Pick<PoolClient,'query'>,owner:string,selection:EmployeeKnowledgeSelection):Promise<{documentId:string;origin:EmployeeKnowledgeOrigin;editVersion:number}>{
 const {roleId,originResourceId,baselineResourceId,resourceId:chosen,copy}=readEmployeeKnowledgeSelection(selection)
 const row=(await db.query(`select baseline.spec baseline_spec,original.spec original_spec,selected.spec selected_spec,b.origin_document_id baseline_document,
  working.current_version edit_version,
  to_jsonb(active_binding) binding,to_jsonb(version) version,a.binding archived_binding,
  (select v from jsonb_array_elements(a.versions) v where v->>'resource_id'=$5::text and v->>'body_version'=$7::text) archived_version,
  body.content_hash,body.bytes,
  ($3::uuid=$4::uuid or exists(select 1 from teloa_employee_knowledge_baseline_refs ref where ref.owner_id=$1 and ref.role_id=$2 and ref.origin_resource_id=$3 and ref.resource_id=$4)) baseline_known
  from teloa_resources original join teloa_resources baseline on baseline.owner_id=original.owner_id and baseline.id=$4
  join teloa_resources selected on selected.owner_id=original.owner_id and selected.id=$5::uuid
  left join teloa_employee_knowledge_baselines b on b.owner_id=$1 and b.role_id=$2 and b.origin_resource_id=$3
  left join teloa_employee_knowledge_bindings editable on editable.owner_id=$1 and editable.role_id=$2 and editable.origin_resource_id=$3
  left join teloa_knowledge_items working on working.owner_id=$1 and working.id=editable.knowledge_id
  left join teloa_employee_knowledge_bindings active_binding on active_binding.owner_id=$1 and active_binding.role_id=$2 and active_binding.origin_resource_id=$3 and active_binding.knowledge_id=$6
  left join teloa_employee_knowledge_versions version on version.owner_id=active_binding.owner_id and version.role_id=active_binding.role_id and version.origin_document_id=active_binding.origin_document_id and version.body_version=$7::integer and version.resource_id=$5::uuid
  left join teloa_employee_knowledge_archives a on a.owner_id=$1 and a.role_id=$2 and a.origin_resource_id=$3 and a.knowledge_id=$6
  left join teloa_knowledge_versions body on body.owner_id=$1 and body.knowledge_id=$6 and body.number=$7::integer
  where original.owner_id=$1 and original.id=$3`,[owner,roleId,originResourceId,baselineResourceId,chosen,copy?.knowledgeId??null,copy?.version??null])).rows[0]
 if(!row||!row.baseline_known||![row.baseline_spec,row.original_spec,row.selected_spec].every(isResourceSpec))throw corrupt()
 const editVersion=row.edit_version??1
 if(!resourceVersion(editVersion))throw corrupt()
 if(!copy)return {documentId:row.baseline_document??row.original_spec.sourceId,origin:{resourceId:originResourceId,sourceId:row.baseline_spec.sourceId,sourceVersion:row.baseline_spec.sourceVersion},editVersion}
 const binding=row.binding??row.archived_binding,v=row.version??row.archived_version
 if(!isRecord(binding)||!isRecord(v)||binding.owner_id!==owner||binding.role_id!==roleId||binding.origin_resource_id!==originResourceId||binding.knowledge_id!==copy.knowledgeId||v.owner_id!==owner||v.role_id!==roleId||v.origin_document_id!==binding.origin_document_id||v.body_version!==copy.version||v.resource_id!==chosen||v.content_hash!==row.selected_spec.sourceVersion||v.content_hash!==row.content_hash||v.bytes!==copy.bytes||v.bytes!==row.bytes||row.selected_spec.sourceId!=='knowledge_'+copy.knowledgeId||typeof binding.origin_document_id!=='string'||!isRecord(binding.origin)||binding.origin.resourceId!==originResourceId||typeof binding.origin.sourceId!=='string'||binding.origin.sourceVersion!==row.baseline_spec.sourceVersion||binding.origin.sourceId!==row.baseline_spec.sourceId)throw corrupt()
 return {documentId:binding.origin_document_id,origin:binding.origin as EmployeeKnowledgeOrigin,editVersion}
}
