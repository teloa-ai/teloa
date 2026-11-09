import {WorkError} from '@teloa/contract'
import type {PoolClient} from 'pg'

declare const fixedRunKnowledgeRead:unique symbol
/** 仅进程内传递；JSON、模型参数和任意 runId 都不能构造此能力。 */
export type FixedRunKnowledgeRead={readonly [fixedRunKnowledgeRead]:true}
type Reference={id:string;sourceId:string;sourceVersion:string}
const issued=new WeakMap<object,{ownerId:string;runId:string;references:readonly Reference[]}>()
const adopted=new WeakMap<object,{ownerId:string;roleId:string;selections:readonly {originResourceId:string;resourceId:string;revision:number}[]}>()
/** 知识型派生内容只能匹配真实 Run 固定的资料，不能用当前同编号的新正文替换它。 */
export function fixedRunKnowledgeReferences(capability:FixedRunKnowledgeRead|undefined,ownerId:string):readonly Reference[]|undefined{
 const run=capability&&issued.get(capability)
 return run?.ownerId===ownerId?run.references:undefined
}
/** 当前员工实际采用的归档正文；仍逐次复核原绑定、采用序号及当前撤权，不能作为通用归档读取许可。 */
export function createEmployeeKnowledgeSelectionRead(ownerId:string,roleId:string,selections:readonly {originResourceId:string;resourceId:string;revision:number}[]):FixedRunKnowledgeRead{
 const capability=Object.freeze({}) as FixedRunKnowledgeRead
 adopted.set(capability,{ownerId,roleId,selections:Object.freeze(selections.map(value=>Object.freeze({...value})))});return capability
}
export const isEmployeeKnowledgeSelectionRead=(capability:FixedRunKnowledgeRead|undefined,ownerId?:string):boolean=>!!capability&&adopted.has(capability)&&(ownerId===undefined||adopted.get(capability)?.ownerId===ownerId)
export function fixedKnowledgeReadIncludes(capability:FixedRunKnowledgeRead,ownerId:string,resourceId:string):boolean{
 const current=adopted.get(capability),run=issued.get(capability)
 return !!(current?.ownerId===ownerId&&current.selections.some(s=>s.resourceId===resourceId)||run?.ownerId===ownerId&&run.references.some(r=>r.id===resourceId))
}
/** 仅本人索引维护使用；普通来源目录与员工请求不能据此获得其它员工的归档许可。 */
export async function currentEmployeeKnowledgeSelectionRead(db:PoolClient,ownerId:string,resourceId:string):Promise<FixedRunKnowledgeRead|undefined>{
 if(!(await db.query("select to_regclass('teloa_employee_knowledge_selections') is not null and to_regclass('teloa_roles') is not null present")).rows[0]?.present)return
 const row=(await db.query(`select s.role_id,s.origin_resource_id,s.revision from teloa_employee_knowledge_selections s join teloa_roles role on role.owner_id=s.owner_id and role.id=s.role_id
  join teloa_resources original on original.owner_id=s.owner_id and original.id=s.origin_resource_id
  join teloa_resources baseline on baseline.owner_id=s.owner_id and baseline.id=(s.selection->>'baselineResourceId')::uuid
  where s.owner_id=$1 and s.selection->>'resourceId'=$2 and s.selection->>'removed'='false' and role.state<>'retired' and role.definition->'knowledge' ? s.origin_resource_id::text and original.status='active' and baseline.status='active'
  and not exists(select 1 from teloa_employee_knowledge_import_transitions t where t.owner_id=s.owner_id and t.role_id=s.role_id and t.origin_resource_id=s.origin_resource_id and t.state='pending') order by s.role_id,s.origin_resource_id limit 1`,[ownerId,resourceId])).rows[0]
 return row?createEmployeeKnowledgeSelectionRead(ownerId,row.role_id,[{originResourceId:row.origin_resource_id,resourceId,revision:row.revision}]):undefined
}
/** 仅 TaskRunService 在核验真实执行轨迹和当前授权后签发；不从包入口导出。 */
export function createFixedRunKnowledgeRead(ownerId:string,runId:string,references:readonly Reference[]):FixedRunKnowledgeRead{
 const capability=Object.freeze({}) as FixedRunKnowledgeRead
 issued.set(capability,{ownerId,runId,references:Object.freeze(references.map(ref=>Object.freeze({id:ref.id,sourceId:ref.sourceId,sourceVersion:ref.sourceVersion})))})
 return capability
}
export function authorizeFixedRunKnowledgeRead(capability:FixedRunKnowledgeRead|undefined,ownerId:string,resourceId:string|undefined,sourceId:string,sourceVersion:string):string{
 const fixed=capability&&issued.get(capability)
 if(!fixed||fixed.ownerId!==ownerId||!fixed.references.some(ref=>ref.id===resourceId&&ref.sourceId===sourceId&&ref.sourceVersion===sourceVersion))throw new WorkError('teloa/not-found','旧正文仅允许原执行读取自己的固定快照。')
 return fixed.runId
}
export async function assertFixedRunKnowledgeReadInTransaction(db:Pick<PoolClient,'query'>,capability:FixedRunKnowledgeRead|undefined,ownerId:string,resourceId:string|undefined,sourceId:string,sourceVersion:string):Promise<void>{
 const selection=capability&&adopted.get(capability)
 if(selection){
  const selected=selection.ownerId===ownerId&&selection.selections.find(value=>value.resourceId===resourceId)
  if(!selected)throw new WorkError('teloa/not-found','该正文不属于当前员工的实际采用。')
  const found=(await db.query(`select 1 from teloa_employee_knowledge_selections s
   join teloa_roles role on role.owner_id=s.owner_id and role.id=s.role_id
   join teloa_resources r on r.owner_id=s.owner_id and r.id=$4::uuid
   join teloa_resources original on original.owner_id=s.owner_id and original.id=s.origin_resource_id
   join teloa_resources baseline on baseline.owner_id=s.owner_id and baseline.id=(s.selection->>'baselineResourceId')::uuid
   where s.owner_id=$1 and s.role_id=$2 and s.origin_resource_id=$3 and s.revision=$5
   and s.selection->>'resourceId'=$4::text and s.selection->>'removed'='false' and role.state<>'retired' and role.definition->'knowledge' ? s.origin_resource_id::text
   and r.status='active' and original.status='active' and baseline.status='active' and lower(r.spec->>'sourceId')=$6 and r.spec->>'sourceVersion'=$7
   and not exists(select 1 from teloa_employee_knowledge_import_transitions t where t.owner_id=s.owner_id and t.role_id=s.role_id and t.origin_resource_id=s.origin_resource_id and t.state='pending')
   and not exists(select 1 from teloa_employee_knowledge_source_retirements retired where retired.owner_id=r.owner_id and retired.source_id=r.spec->>'sourceId' and retired.source_version=r.spec->>'sourceVersion')`,[ownerId,selection.roleId,selected.originResourceId,resourceId,selected.revision,sourceId.toLowerCase(),sourceVersion])).rowCount
  if(!found)throw new WorkError('teloa/not-found','员工知识采用或当前授权已变化。')
  return
 }
 const runId=authorizeFixedRunKnowledgeRead(capability,ownerId,resourceId,sourceId,sourceVersion)
 if((await db.query("select to_regclass('teloa_task_runs') as present")).rows[0]?.present==null)throw new WorkError('teloa/not-found','原执行固定快照不存在。')
 const found=(await db.query(`select 1 from teloa_task_runs r where r.owner_id=$1 and r.id=$2 and exists(select 1 from jsonb_array_elements(r.role_knowledge) k where k->>'id'=$3 and lower(k->>'sourceId')=$4 and k->>'sourceVersion'=$5) limit 1`,[ownerId,runId,resourceId,sourceId.toLowerCase(),sourceVersion])).rowCount
 if(!found)throw new WorkError('teloa/not-found','旧正文仅允许原执行读取自己的固定快照。')
}
