import type {PoolClient} from 'pg'
import {WorkError,roleSupportsScope,type ProjectDefinition,type ProjectContextUseSource} from '@teloa/contract'
import type {ResourceService} from '../capabilities/resources.ts'
import {BusinessScopeService} from './business-scopes.ts'
import {requireProjectEmployee} from './project-employees.ts'
import {projectKnowledgePinsCurrent} from './project-knowledge.ts'
import {RoleMemoryService} from './role-memory.ts'
import type {ProjectRuntimeService,ProjectRuntimeActor} from './project-runtime.ts'
import {registerArtifactSourceAuthority,type ArtifactSourceAdmission} from './artifact-provenance.ts'
import {registerBusinessRecordSourceAuthority,type BusinessRecordSourceAdmission} from './business-record-provenance.ts'
import {readStoredRole} from './roles.ts'

const unavailable=()=>new WorkError('teloa/source-unavailable','内容的项目资料来源已失效，不能继续用于新的工作。')
const denied=()=>new WorkError('teloa/forbidden','当前工作无权读取此内容，请核对项目成员和业务范围。')
const actorKey=(actor:ProjectRuntimeActor)=>JSON.stringify([actor.sessionId,actor.kind,actor.roleId??null,actor.roleKind??null,actor.scope,[...(actor.scopes??[])].sort(),actor.taskId??null])
/** 本人历史查看不经过此入口；模型工具、历史重放、员工经验和最终外发统一走新消费准入。 */
export function registerProjectArtifactAccess(owner:string,runtime:ProjectRuntimeService,resources:ResourceService){
 const memories=new RoleMemoryService(runtime.pool,runtime.identity)
 const check=async(db:PoolClient,actor:string,input:ArtifactSourceAdmission|BusinessRecordSourceAdmission)=>{
  if(actor!==owner)throw denied()
  await authorize(db,owner,input,runtime,resources,memories)
 }
 const artifact=registerArtifactSourceAuthority(runtime.pool,owner,check),record=registerBusinessRecordSourceAuthority(runtime.pool,owner,check)
 return()=>{artifact();record()}
}
async function authorize(db:PoolClient,owner:string,input:ArtifactSourceAdmission|BusinessRecordSourceAdmission,runtime:ProjectRuntimeService,resources:ResourceService,memories:RoleMemoryService){
 if(!input.sessionId)throw denied()
 const inspect=()=>runtime.ports.inspectInTransaction?runtime.ports.inspectInTransaction(db,owner,input.sessionId!):runtime.ports.inspect(owner,input.sessionId!)
 const actor=await inspect()
 if(actor.sessionId!==input.sessionId)throw denied()
 const binding=(await db.query('select project_id from teloa_project_conversation_memberships where owner_id=$1 and session_id=$2 for share',[owner,input.sessionId])).rows[0]
 const projects=new Map<string,ProjectDefinition>(),members=new Set<string>()
 const project=async(id:string)=>{
  let definition=projects.get(id)
  if(!definition){
   const row=(await db.query('select definition from teloa_projects where owner_id=$1 and id=$2 for share',[owner,id])).rows[0]
   if(!row||!await BusinessScopeService.registered(db,owner,row.definition.scope))throw unavailable()
   definition=row.definition as ProjectDefinition;projects.set(id,definition)
  }
  if(actor.roleId&&!members.has(id)){await requireProjectEmployee(db,owner,id,actor.roleId);members.add(id)}
  return definition
 }
 const publications=input.publications??[]
 if(publications.length){
  const scope=actor.scope
  if(publications.some(publication=>publication.target.scope!==scope)||!await BusinessScopeService.registered(db,owner,scope))throw denied()
  if(actor.roleId){
   const stored=(await db.query('select * from teloa_roles where owner_id=$1 and id=$2 for share',[owner,actor.roleId])).rows[0]
   if(!stored)throw denied();const role=readStoredRole(stored)
   if(role.state!=='active'||!roleSupportsScope(role.scopes,scope))throw denied()
  }else if(actor.kind==='employee'||actor.kind==='subagent')throw denied()
  const targetIds=new Set(publications.flatMap(publication=>publication.target.kind==='project'?[publication.target.projectId]:[]))
  for(const id of targetIds)if(binding?.project_id!==id||(await project(id)).scope!==scope)throw denied()
 }
 if(!input.projects.length){if(actorKey(await inspect())!==actorKey(actor))throw denied();return}
 if(!binding?.project_id)throw denied()
 const target=await project(binding.project_id)
 if(actor.scope!==target.scope)throw denied()
 const originalProjects=new Set(input.projects.map(source=>source.projectId))
 // 跨项目读取必须是该项目中的明确成果关联，并仍满足所有来源项目的资格。
 const artifactId='artifactId' in input.reference?input.reference.artifactId:undefined
 if(!originalProjects.has(binding.project_id)&&(!artifactId||![...target.links,...target.references??[]].some(link=>link.kind==='artifact'&&link.id===artifactId)))throw denied()
 const checked=new Set<string>()
 const entry=async(projectId:string,source:ProjectContextUseSource)=>{
  const row=(await db.query('select e.kind,e.state,r.hash from teloa_project_context_entries e join teloa_project_context_revisions r on r.entry_id=e.id and r.version=$3 where e.project_id=$1 and e.id=$2 for share of e',[projectId,source.id,source.version])).rows[0]
  if(!row||row.kind!==source.kind||row.state!=='active'||row.hash!==source.hash||await runtime.ports.memoryAvailable?.(db,owner,{entryId:source.id,entryVersion:source.version})===false)throw unavailable()
 }
 for(const origin of input.projects){
  const definition=await project(origin.projectId)
  if(!await projectKnowledgePinsCurrent(db,owner,origin.projectId,origin.resources,resources))throw unavailable()
  for(const source of origin.sources){
   const key=JSON.stringify([origin.projectId,source.kind,source.id,source.version,source.hash]);if(checked.has(key))continue;checked.add(key)
   if(source.kind==='project')continue
   if(source.kind==='brief'){
    const row=(await db.query('select version,brief from teloa_project_contexts where project_id=$1 for share',[origin.projectId])).rows[0]
    if(source.id!==origin.projectId||!row?.brief?.trim()||row.version<source.version)throw unavailable()
   }else if(source.kind==='rule'||source.kind==='memory')await entry(origin.projectId,source)
   else if(source.kind==='share'){
    const row=(await db.query('select * from teloa_project_context_shares where id=$1 and target_project_id=$2 for share',[source.id,origin.projectId])).rows[0]
    if(!row||row.revoked||row.entry_version!==source.version)throw unavailable()
    await project(row.source_project_id)
    const kind=(await db.query('select kind from teloa_project_context_entries where id=$1',[row.entry_id])).rows[0]?.kind
    if(kind!=='rule'&&kind!=='memory')throw unavailable()
    await entry(row.source_project_id,{...source,id:row.entry_id,kind})
   }else if(source.kind==='resource'){
    if(origin.resources.some(pin=>pin.resource.id===source.id&&pin.resource.version===source.version&&pin.resource.sourceVersion===source.hash))continue
    // 旧启动快照没有按需读取记录，只沿仍保留的原显式关联检查，不能凭历史ID扩大项目目录。
    const settings=(await db.query('select resources from teloa_project_runtime_settings where project_id=$1',[origin.projectId])).rows[0]
    const links=[...definition.links,...definition.references??[]].filter(link=>link.kind==='resource').map(link=>link.id)
    if(!links.includes(source.id)&&!settings?.resources?.some((ref:{resourceId:string})=>ref.resourceId===source.id))throw unavailable()
    if(!runtime.ports.resource)throw unavailable()
    await runtime.ports.resource(db,owner,source.id,[definition.scope])
   }else if(source.kind==='personal'){
    const current=(await db.query('select state,version from teloa_personal_memory_entries where owner_id=$1 and id=$2 for share',[owner,source.id])).rows[0]
    const policy=(await db.query('select read_personal from teloa_project_runtime_settings where project_id=$1',[binding.project_id])).rows[0]
    if(!current||current.state!=='active'||current.version<source.version)throw unavailable()
    if(!policy?.read_personal)throw denied()
   }else if(source.kind==='role')await memories.assertDerivedSource(db,owner,{...actor.roleId?{roleId:actor.roleId}:{},scope:actor.scope,id:source.id,version:source.version,hash:source.hash})
  }
 }
 if(actorKey(await inspect())!==actorKey(actor))throw denied()
}
