import type {PoolClient} from 'pg'
import {WorkError,isRecord,isResourceSpec,resourceId,type DigitalRole} from '@teloa/contract'
import {employeeKnowledgeReferenceOrigins,resolveEmployeeKnowledgeReferences} from '../capabilities/employee-knowledge.ts'
import {industryReferenceId} from '../capabilities/industry-reference-catalog.ts'
import {industryKnowledgeDigests} from './industry-knowledge.ts'

export type RoleKnowledgeReadinessPorts={verify:(db:PoolClient,owner:string,role:DigitalRole,resourceIds:readonly string[])=>Promise<void>}
const corrupt=()=>new WorkError('teloa/storage-corrupt','员工必需资料的关联或固定来源记录不完整。')
const unavailable=(role:DigitalRole,reason:string,extra:Record<string,unknown>={})=>new WorkError('teloa/dependency-unavailable','员工的必需资料尚未就绪，请完成资料接入和绑定后再启用。',{reason,roleId:role.id,...extra})

/** 调用方先锁当前加载，再锁员工；检查只读取当前关系，不沿用创建员工时的旧依赖。 */
export async function assertRoleKnowledgeReady(db:PoolClient,owner:string,role:DigitalRole,ports?:RoleKnowledgeReadinessPorts):Promise<void>{
 const tables=(await db.query(`select to_regclass('teloa_industry_role_instances') is not null roles,
  to_regclass('teloa_industry_knowledge_instances') is not null knowledge,
  to_regclass('teloa_resources') is not null and to_regclass('teloa_resource_drafts') is not null resources`)).rows[0]
 if(!tables.roles)return
 const read=async()=>(await db.query(`select l.id as load_id,l.scope,l.source_snapshot,i.instance_id,i.local_id,i.title,i.version,i.required,i.status,i.carried_from,
  ${tables.knowledge?'to_jsonb(k)':'null::jsonb'} as knowledge,
  ${tables.knowledge&&tables.resources?'to_jsonb(d)':'null::jsonb'} as draft
  from teloa_industry_loads l join teloa_industry_load_items ri on ri.load_id=l.id and ri.kind='role'
  join teloa_industry_role_instances r on r.owner_id=l.owner_id and r.item_instance_id=coalesce(ri.carried_from,ri.instance_id)
  join teloa_industry_load_items i on i.load_id=l.id and i.kind='knowledge' and i.required
  ${tables.knowledge?'left join teloa_industry_knowledge_instances k on k.owner_id=l.owner_id and k.item_instance_id=coalesce(i.carried_from,i.instance_id)':''}
  ${tables.knowledge&&tables.resources?'left join teloa_resource_drafts d on d.owner_id=k.owner_id and d.request_id=k.downstream_request_id':''}
  where l.owner_id=$1 and r.role_id=$2 and l.status='active'
  and l.relations @> jsonb_build_array(jsonb_build_object('kind','role-knowledge','from',ri.instance_id::text,'to',i.instance_id::text))
  order by l.id,i.instance_id limit 1001`,[owner,role.id])).rows
 const rows=await read()
 if(rows.length>1000)throw new WorkError('teloa/conflict','员工关联的必需资料超过单次检查上限。')
 if(!rows.length)return
 const required:string[]=[]
 for(const row of rows){
  const fixed=isRecord(row.source_snapshot)&&Array.isArray(row.source_snapshot.resources)?row.source_snapshot.resources.find((value:unknown)=>isRecord(value)&&value.localId===row.local_id):undefined
  if(!resourceId(row.load_id)||!resourceId(row.instance_id)||!isRecord(fixed)||fixed.kind!=='knowledge'||fixed.version!==row.version||fixed.title!==row.title||fixed.required!==true)throw corrupt()
  if(!role.scopes.includes(row.scope))throw unavailable(role,'role-knowledge-scope-missing',{loadId:row.load_id,itemInstanceId:row.instance_id})
  const k=row.knowledge
  if(row.status!=='pending-adapter'||!isRecord(k)||!tables.resources)throw unavailable(role,'role-knowledge-unprepared',{loadId:row.load_id,itemInstanceId:row.instance_id})
  const base={id:k.id,ownerId:k.owner_id,loadId:k.load_id,itemInstanceId:k.item_instance_id,downstreamRequestId:k.downstream_request_id,digest:k.digest}
  if(!resourceId(base.id)||base.ownerId!==owner||!resourceId(base.loadId)||!resourceId(base.itemInstanceId)||!resourceId(base.downstreamRequestId)||typeof base.digest!=='string'||!isResourceSpec(k.spec)||k.scope!==row.scope||k.source_id!==industryReferenceId(base.loadId,base.itemInstanceId)||k.spec.sourceId!==k.source_id||k.spec.sourceVersion!==k.source_version||k.spec.title!==k.title||JSON.stringify(k.spec.scopeIds)!==JSON.stringify([row.scope])||industryKnowledgeDigests.spec(k.spec)!==base.digest||industryKnowledgeDigests.mapping(base as Parameters<typeof industryKnowledgeDigests.mapping>[0])!==k.mapping_digest)throw corrupt()
  if(!['prepared','applying','needs-recovery','failed'].includes(String(k.phase)))throw corrupt()
  if(k.phase==='failed')throw unavailable(role,'role-knowledge-unprepared',{loadId:row.load_id,itemInstanceId:row.instance_id})
  // 资料发布可能已提交、但行业实例尚未收到回包。沿原请求核验正式草案，不重复发布资料。
  // 已写回的资源指针也须与原草案一致，不能换成同名、同摘要的另一份资料投影。
  const d=row.draft
  if(!isRecord(d)||d.status!=='applied'){
   if(k.resource_id!==null)throw corrupt()
   throw unavailable(role,'role-knowledge-unprepared',{loadId:row.load_id,itemInstanceId:row.instance_id})
  }
  if(d.owner_id!==owner||d.request_id!==k.downstream_request_id||k.draft_id!==null&&k.draft_id!==d.id||d.revision!==2||d.applied_version!==1||!isResourceSpec(d.spec)||industryKnowledgeDigests.spec(d.spec)!==k.digest||k.resource_id!==null&&k.resource_id!==d.resource_id)throw corrupt()
  const id=d.resource_id
  if(!resourceId(id))throw unavailable(role,'role-knowledge-unprepared',{loadId:row.load_id,itemInstanceId:row.instance_id})
  required.push(id)
 }
 // 包升级后的基线仍对应原员工绑定；员工自己的合法内容修订也不能被原包正文覆盖。
 const targets=[...new Set(required)],origins=await employeeKnowledgeReferenceOrigins(db,owner,role.id,targets)
 if(origins.length!==targets.length||origins.some(id=>!role.knowledge.some(bound=>bound.toLowerCase()===id.toLowerCase())))throw unavailable(role,'role-knowledge-binding-missing',{resourceIds:targets})
 const effective=await resolveEmployeeKnowledgeReferences(db,owner,role.id,origins)
 if(effective.length!==origins.length)throw unavailable(role,'role-knowledge-unavailable',{resourceIds:targets})
 const ids=[...new Set([...targets,...origins,...effective])].sort()
 const resources=(await db.query('select id,status,spec from teloa_resources where owner_id=$1 and id=any($2::uuid[]) order by id for share',[owner,ids])).rows
 if(resources.length!==ids.length)throw unavailable(role,'role-knowledge-unavailable',{resourceIds:ids})
 for(const resource of resources){
  if(!isResourceSpec(resource.spec))throw corrupt()
  if(resource.status!=='active'||resource.spec.scopeIds.some((scope:string)=>!role.scopes.includes(scope)))throw unavailable(role,'role-knowledge-unavailable',{resourceIds:[resource.id]})
 }
 for(const [index,row] of rows.entries()){
  const k=row.knowledge,resource=resources.find(value=>value.id===required[index])
  if(!resource||industryKnowledgeDigests.spec(resource.spec)!==k.digest)throw corrupt()
 }
 if(!ports)throw unavailable(role,'role-knowledge-source-unverified')
 // 只核验本次必需资料的实际基线和副本，不枚举全库或向模型注入正文。
 await ports.verify(db,owner,role,[...new Set([...targets,...effective])].sort())
 if(JSON.stringify(await read())!==JSON.stringify(rows))throw new WorkError('teloa/version-conflict','员工必需资料的准备记录已变化，请重新核对后启用。')
}
