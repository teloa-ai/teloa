import type {PoolClient} from 'pg'
import {WorkError,isResourceSpec,type DigitalRole} from '@teloa/contract'
import {employeeKnowledgeReferenceOrigins,resolveEmployeeKnowledgeReferences} from '../capabilities/employee-knowledge.ts'
import {employeeKnowledgeSelections} from '../capabilities/employee-knowledge-selection.ts'
import {createEmployeeKnowledgeSelectionRead,type FixedRunKnowledgeRead} from '../capabilities/fixed-run-knowledge-read.ts'
import {readRoleKnowledgeDependencies} from './industry-knowledge-dependencies.ts'
import {industryKnowledgeDigests} from './industry-knowledge.ts'

export type RoleKnowledgeReadinessPorts={verify:(db:PoolClient,owner:string,role:DigitalRole,resourceIds:readonly string[],selection?:{capability:FixedRunKnowledgeRead;ids:readonly string[]})=>Promise<void>}
const corrupt=()=>new WorkError('teloa/storage-corrupt','员工必需资料的关联或固定来源记录不完整。')
const unavailable=(role:DigitalRole,reason:string,extra:Record<string,unknown>={})=>new WorkError('teloa/dependency-unavailable','员工的必需资料尚未就绪，请完成资料接入和绑定后再启用。',{reason,roleId:role.id,...extra})

/** 调用方先锁当前加载，再锁员工；检查只读取当前关系，不沿用创建员工时的旧依赖。 */
export async function assertRoleKnowledgeReady(db:PoolClient,owner:string,role:DigitalRole,ports?:RoleKnowledgeReadinessPorts):Promise<void>{
 const read=()=>readRoleKnowledgeDependencies(db,owner,role.id,{requiredOnly:true})
 const {dependencies,revision}=await read()
 if(!dependencies.length)return
 const required:string[]=[]
 for(const dependency of dependencies){
  const details={loadId:dependency.loadId,itemInstanceId:dependency.itemInstanceId}
  if(!role.scopes.includes(dependency.scope))throw unavailable(role,'role-knowledge-scope-missing',details)
  if(!dependency.resourceId)throw unavailable(role,'role-knowledge-unprepared',details)
  required.push(dependency.resourceId)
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
 for(const [index,dependency] of dependencies.entries()){
  const resource=resources.find(value=>value.id===required[index])
  if(!resource||industryKnowledgeDigests.spec(resource.spec)!==dependency.resourceDigest)throw corrupt()
 }
 if(!ports)throw unavailable(role,'role-knowledge-source-unverified')
 // 只核验本次必需资料的实际基线和副本，不枚举全库或向模型注入正文。
 const selections=await employeeKnowledgeSelections(db,owner,role.id,origins),fixed=[...selections].flatMap(([origin,row])=>row.selection&&!row.selection.removed?[{originResourceId:origin,resourceId:row.selection.resourceId,revision:row.revision}]:[])
 await ports.verify(db,owner,role,[...new Set([...targets,...effective])].sort(),fixed.length?{capability:createEmployeeKnowledgeSelectionRead(owner,role.id,fixed),ids:fixed.map(s=>s.resourceId)}:undefined)
 if((await read()).revision!==revision)throw new WorkError('teloa/version-conflict','员工必需资料的准备记录已变化，请重新核对后启用。')
}
