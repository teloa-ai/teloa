import type {PoolClient} from 'pg'
import {WorkError,isRecord,isResourceSpec,resourceId} from '@teloa/contract'
import {industryReferenceId} from '../capabilities/industry-reference-catalog.ts'
import {industryKnowledgeDigests} from './industry-knowledge.ts'
import {adoptedKnowledgeResource} from './knowledge-adoption-state.ts'

export type RoleKnowledgeDependency={loadId:string;itemInstanceId:string;scope:string;required:boolean;resourceId:string|null;resourceDigest:string|null;originalResourceIds:string[]}
const corrupt=()=>new WorkError('teloa/storage-corrupt','员工资料的关联或固定来源记录不完整。')

export function preparedIndustryKnowledgeResource(value:unknown,draft:unknown,owner:string,scope:string):{id:string;digest:string}|null{
 if(value===null)return null
 if(!isRecord(value))throw corrupt()
 const k=value,base={id:k.id,ownerId:k.owner_id,loadId:k.load_id,itemInstanceId:k.item_instance_id,downstreamRequestId:k.downstream_request_id,digest:k.digest}
 if(!resourceId(base.id)||base.ownerId!==owner||!resourceId(base.loadId)||!resourceId(base.itemInstanceId)||!resourceId(base.downstreamRequestId)||typeof base.digest!=='string'||!isResourceSpec(k.spec)||k.scope!==scope||k.source_id!==industryReferenceId(base.loadId,base.itemInstanceId)||k.spec.sourceId!==k.source_id||k.spec.sourceVersion!==k.source_version||k.spec.title!==k.title||JSON.stringify(k.spec.scopeIds)!==JSON.stringify([scope])||industryKnowledgeDigests.spec(k.spec)!==base.digest||industryKnowledgeDigests.mapping(base as Parameters<typeof industryKnowledgeDigests.mapping>[0])!==k.mapping_digest)throw corrupt()
 if(!['prepared','applying','needs-recovery','failed'].includes(String(k.phase)))throw corrupt()
 if(k.phase==='failed')return null
 if(!isRecord(draft)||draft.status!=='applied'){if(k.resource_id!==null)throw corrupt();return null}
 const d=draft
 if(d.owner_id!==owner||d.request_id!==k.downstream_request_id||k.draft_id!==null&&k.draft_id!==d.id||d.revision!==2||d.applied_version!==1||!isResourceSpec(d.spec)||industryKnowledgeDigests.spec(d.spec)!==k.digest||k.resource_id!==null&&k.resource_id!==d.resource_id)throw corrupt()
 if(!resourceId(d.resource_id))return null
 return {id:d.resource_id,digest:base.digest}
}

/** 当前包关系决定必需性；原创建加载仅用于辨认升级前的绑定，不按标题或正文猜测身份。 */
export async function readRoleKnowledgeDependencies(db:Pick<PoolClient,'query'>,owner:string,roleId:string,options:{requiredOnly?:boolean;scopes?:readonly string[]}={}):Promise<{dependencies:RoleKnowledgeDependency[];revision:string}>{
 const tables=(await db.query(`select to_regclass('teloa_industry_role_instances') is not null roles,
  to_regclass('teloa_industry_knowledge_instances') is not null knowledge,
  to_regclass('teloa_resources') is not null and to_regclass('teloa_resource_drafts') is not null resources`)).rows[0]
 if(!tables.roles)return {dependencies:[],revision:'[]'}
 const ready=tables.knowledge&&tables.resources
 const rows=(await db.query(`select l.id as load_id,l.scope,i.instance_id,i.local_id,i.title,i.version,i.required,i.status,
  (select fixed from jsonb_array_elements(case when jsonb_typeof(l.source_snapshot->'resources')='array' then l.source_snapshot->'resources' else '[]'::jsonb end) fixed where fixed->>'localId'=i.local_id limit 1) as fixed,
  ${ready?'to_jsonb(k)':'null::jsonb'} as knowledge,${ready?'to_jsonb(d)':'null::jsonb'} as draft,
  ${ready?'to_jsonb(original)':'null::jsonb'} as original,${ready?'to_jsonb(original_draft)':'null::jsonb'} as original_draft,${ready?'to_jsonb(adoption)':'null::jsonb'} adoption
  from teloa_industry_loads l join teloa_industry_load_items ri on ri.load_id=l.id and ri.kind='role'
  join teloa_industry_role_instances r on r.owner_id=l.owner_id and r.item_instance_id=coalesce(ri.carried_from,ri.instance_id)
  join teloa_industry_load_items i on i.load_id=l.id and i.kind='knowledge'
  ${ready?`left join teloa_industry_knowledge_instances k on k.owner_id=l.owner_id and k.item_instance_id=coalesce(i.carried_from,i.instance_id)
  left join teloa_resource_drafts d on d.owner_id=k.owner_id and d.request_id=k.downstream_request_id
  left join teloa_package_knowledge_adoptions adoption on adoption.owner_id=l.owner_id and adoption.load_id=l.id and adoption.item_instance_id=i.instance_id
  left join teloa_industry_load_items oi on oi.load_id=r.load_id and oi.local_id=i.local_id and oi.kind='knowledge'
  left join teloa_industry_knowledge_instances original on original.owner_id=l.owner_id and original.item_instance_id=coalesce(oi.carried_from,oi.instance_id)
  left join teloa_resource_drafts original_draft on original_draft.owner_id=original.owner_id and original_draft.request_id=original.downstream_request_id`:''}
  where l.owner_id=$1 and r.role_id=$2 and l.status='active' and ($3::boolean=false or i.required)
  and ($4::text[] is null or l.scope=any($4::text[]))
  and l.relations @> jsonb_build_array(jsonb_build_object('kind','role-knowledge','from',ri.instance_id::text,'to',i.instance_id::text))
  order by l.id,i.instance_id limit 1001`,[owner,roleId,!!options.requiredOnly,options.scopes??null])).rows
 if(rows.length>1000)throw new WorkError('teloa/conflict','员工关联的资料超过单次检查上限。')
 const dependencies=rows.map(row=>{
  const fixed=row.fixed
  if(!resourceId(row.load_id)||!resourceId(row.instance_id)||typeof row.scope!=='string'||typeof row.required!=='boolean'||!isRecord(fixed)||fixed.kind!=='knowledge'||fixed.version!==row.version||fixed.title!==row.title||fixed.required!==row.required)throw corrupt()
  const fixedResource=row.status==='pending-adapter'?preparedIndustryKnowledgeResource(row.knowledge,row.draft,owner,row.scope):null
  const current=fixedResource?adoptedKnowledgeResource(row.adoption,fixedResource,owner,row.load_id,row.instance_id):null
  const original=preparedIndustryKnowledgeResource(row.original,row.original_draft,owner,row.scope)
  return {loadId:row.load_id,itemInstanceId:row.instance_id,scope:row.scope,required:row.required,resourceId:current?.id??null,resourceDigest:current?.digest??null,originalResourceIds:[...new Set([...(original?[original.id]:[]),...(fixedResource?[fixedResource.id]:[])])]}
 })
 return {dependencies,revision:JSON.stringify(rows)}
}
