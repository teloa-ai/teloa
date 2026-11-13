import {WorkError,isResourceSpec,type TeamConfigurationKnowledge} from '@teloa/contract'
import {industryKnowledgeDigests} from './industry-knowledge.ts'
import {adoptedKnowledgeResource} from './knowledge-adoption-state.ts'

const corrupt=()=>new WorkError('teloa/storage-corrupt','团队知识组合与实际采用记录不一致。')

/** 和包、员工、技能放进同一条 MVCC 查询，只取固定引用与摘要，不读取知识正文。 */
export function teamConfigurationKnowledgeSql(withPackages:boolean):string{return `
 with team_knowledge_employee_references as (
  select distinct r.id role_id,k.id::uuid origin_resource_id
  from teloa_roles r cross join lateral jsonb_array_elements_text(r.definition->'knowledge') k(id)
  where r.owner_id=$1 and r.definition->>'kind'='employee' and r.definition->'scopes' ? $2 and not r.configuration_detached
   and k.id~*'^[a-f0-9]{8}-[a-f0-9]{4}-[1-8][a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$'
 ), team_knowledge_employee_defaults as (
  select e.role_id,e.origin_resource_id,coalesce(base.current_resource_id,e.origin_resource_id) baseline_resource_id,
   coalesce(b.head_resource_id,base.current_resource_id,e.origin_resource_id) resource_id,
   case when b.knowledge_id is not null then jsonb_build_object('knowledgeId',b.knowledge_id,'version',v.body_version,'bytes',v.bytes) end copy,
   case when b.knowledge_id is not null then jsonb_build_object('hash',v.content_hash,'currentVersion',ki.current_version,'storedHash',kv.content_hash,'storedBytes',kv.bytes) end copy_validation,
   exists(select 1 from teloa_employee_knowledge_retirements removed where removed.owner_id=$1 and removed.role_id=e.role_id and removed.origin_resource_id=e.origin_resource_id) removed
  from team_knowledge_employee_references e
  left join teloa_employee_knowledge_baselines base on base.owner_id=$1 and base.role_id=e.role_id and base.origin_resource_id=e.origin_resource_id
  left join teloa_employee_knowledge_bindings b on b.owner_id=$1 and b.role_id=e.role_id and b.origin_resource_id=e.origin_resource_id
  left join teloa_employee_knowledge_versions v on v.owner_id=b.owner_id and v.role_id=b.role_id and v.origin_document_id=b.origin_document_id and v.resource_id=b.head_resource_id
  left join teloa_knowledge_items ki on ki.owner_id=b.owner_id and ki.id=b.knowledge_id
  left join teloa_knowledge_versions kv on kv.owner_id=ki.owner_id and kv.knowledge_id=ki.id and kv.number=ki.current_version
 ), team_knowledge_employee_selections as (
  select e.role_id,e.origin_resource_id,
   case when s.selection is null then e.baseline_resource_id else (s.selection->>'baselineResourceId')::uuid end baseline_resource_id,
   case when s.selection is null then e.resource_id else (s.selection->>'resourceId')::uuid end resource_id,
   case when s.selection is null then e.copy else nullif(s.selection->'copy','null'::jsonb) end copy,
   case when s.selection is null then e.copy_validation when s.selection->'copy'<>'null'::jsonb then
    (select jsonb_build_object('hash',v.content_hash,'currentVersion',v.number,'storedHash',v.content_hash,'storedBytes',v.bytes) from teloa_knowledge_versions v where v.owner_id=$1 and v.knowledge_id=(s.selection->'copy'->>'knowledgeId')::uuid and v.number=(s.selection->'copy'->>'version')::integer) end copy_validation,
   case when s.selection is null then e.removed else (s.selection->>'removed')::boolean end removed
  from team_knowledge_employee_defaults e left join teloa_employee_knowledge_selections s on s.owner_id=$1 and s.role_id=e.role_id and s.origin_resource_id=e.origin_resource_id
 ), team_knowledge_package_selections as (
  ${withPackages?`select l.id load_id,i.instance_id item_instance_id,coalesce(a.resource_id,k.resource_id,d.resource_id) resource_id,coalesce(k.resource_id,d.resource_id) original_resource_id,to_jsonb(k) instance,to_jsonb(a) adoption
   from teloa_industry_loads l join teloa_industry_load_items i on i.load_id=l.id
   join teloa_industry_knowledge_instances k on k.owner_id=l.owner_id and k.item_instance_id=coalesce(i.carried_from,i.instance_id)
   left join teloa_resource_drafts d on d.owner_id=k.owner_id and d.request_id=k.downstream_request_id and d.status='applied'
   left join teloa_package_knowledge_adoptions a on a.owner_id=l.owner_id and a.load_id=l.id and a.item_instance_id=i.instance_id
   where l.owner_id=$1 and l.scope=$2 and l.status='active' and i.kind='knowledge' and i.status<>'skipped' and coalesce(k.resource_id,d.resource_id) is not null`
   :`select null::uuid load_id,null::uuid item_instance_id,null::uuid resource_id,null::uuid original_resource_id,null::jsonb instance,null::jsonb adoption where false`}
 ), team_knowledge_resource_ids as (
  select resource_id from team_knowledge_package_selections union select resource_id from team_knowledge_employee_selections
  union select origin_resource_id from team_knowledge_employee_selections union select baseline_resource_id from team_knowledge_employee_selections
 )
`}
export const teamConfigurationKnowledgeProjection=`jsonb_build_object(
 'resources',coalesce((select jsonb_agg(jsonb_build_object('resourceId',r.id,'spec',r.spec)) from teloa_resources r join team_knowledge_resource_ids selected on selected.resource_id=r.id where r.owner_id=$1),'[]'::jsonb),
 'packages',coalesce((select jsonb_agg(to_jsonb(p)) from team_knowledge_package_selections p),'[]'::jsonb),
 'employees',coalesce((select jsonb_agg(to_jsonb(e)) from team_knowledge_employee_selections e),'[]'::jsonb))`

/** 完整形状和闭合性由共享合同复核；这里核对固定正文版本与实例的持久摘要。 */
export function readTeamConfigurationKnowledgeProjection(value:Record<string,any>,owner:string):TeamConfigurationKnowledge{
 try{
  const resources=value.resources as TeamConfigurationKnowledge['resources'],byId=new Map(resources.map(row=>[row.resourceId,row.spec]))
  const packages=value.packages.map((row:Record<string,any>)=>{
   const instance=row.instance,spec=byId.get(row.resource_id)
   if(!instance||instance.owner_id!==owner||!isResourceSpec(instance.spec)||!spec||industryKnowledgeDigests.spec(instance.spec)!==instance.digest||industryKnowledgeDigests.mapping({id:instance.id,ownerId:owner,loadId:instance.load_id,itemInstanceId:instance.item_instance_id,downstreamRequestId:instance.downstream_request_id,digest:instance.digest})!==instance.mapping_digest)throw corrupt()
   const selected=adoptedKnowledgeResource(row.adoption,{id:row.original_resource_id,digest:instance.digest},owner,row.load_id,row.item_instance_id)
   if(selected.id!==row.resource_id||industryKnowledgeDigests.spec(spec)!==selected.digest)throw corrupt()
   return {loadId:row.load_id,itemInstanceId:row.item_instance_id,resourceId:row.resource_id}
  })
  const employees=value.employees.map((row:Record<string,any>)=>{
   if(row.copy){
    const spec=byId.get(row.resource_id),fixed=row.copy_validation
    if(!fixed||!spec||fixed.hash!==spec.sourceVersion||fixed.hash!==fixed.storedHash||fixed.currentVersion!==row.copy.version||fixed.storedBytes!==row.copy.bytes)throw corrupt()
   }else if(row.copy_validation!==null)throw corrupt()
   return {roleId:row.role_id,originResourceId:row.origin_resource_id,baselineResourceId:row.baseline_resource_id,resourceId:row.resource_id,copy:row.copy,removed:row.removed}
  })
  return {resources,packages,employees}
 }catch{throw corrupt()}
}
