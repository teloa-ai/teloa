import {resolveRuntimeEmployeeKnowledge,readStoredRole,fixedRoleConfiguration,sameEmployeeMentionConfiguration,type ResourceService,type TaskRunService,type registerProjectArtifactAccess} from '@teloa/backend'
import {WorkError} from '@teloa/contract'
import type {EmployeeMentionSelection} from './employee-mention-context.ts'

/** 当前员工与业务由宿主选择器核验；目录预检与真正交付分别处理，避免预检制造正文输入。 */
export async function readEmployeeMentionKnowledge(database:{pool:Pick<TaskRunService['pool'],'connect'>;service:Pick<ResourceService,'executionRoleKnowledgeForScopeInTransaction'|'recordModelInput'>},owner:string,selection:EmployeeMentionSelection,signal:AbortSignal){
 const {role}=selection,scopes=[...new Set(['general',selection.scopeId])],actor={ownerId:owner,kind:'agent' as const,scopeIds:scopes},db=await database.pool.connect()
 try{
  signal.throwIfAborted();await db.query('begin isolation level repeatable read')
  const selected=await resolveRuntimeEmployeeKnowledge(db,owner,role,role.knowledge,{scopes,omitOtherScopes:true})
  const {contents}=await database.service.executionRoleKnowledgeForScopeInTransaction(db,actor,scopes,selected.ids,signal,selected.fixedKnowledgeRead)
  signal.throwIfAborted();await db.query('commit')
  return {contents,recordInput:()=>database.service.recordModelInput(actor,scopes,selection.sessionId,contents,selected.fixedKnowledgeRead)}
 }catch(error){await db.query('rollback');throw error}finally{db.release()}
}

/** 通用父会话可从真实本轮提及推导唯一员工业务；不把历史提及或模型自报范围当成许可。 */
export function createEmployeeMentionResourceTarget(owner:string,current:(sessionId:string)=>Promise<EmployeeMentionSelection|null>):NonNullable<Parameters<typeof registerProjectArtifactAccess>[3]>{
 return async(db,actor)=>{
  if(actor.kind!=='ordinary')return undefined
  const selection=await current(actor.sessionId);if(!selection)return undefined
  if(selection.sessionId!==actor.sessionId)throw new WorkError('teloa/forbidden','当前员工资料不属于此会话。')
  await selection.assertCurrent()
  const stored=(await db.query('select * from teloa_roles where owner_id=$1 and id=$2 for share',[owner,selection.role.id])).rows[0]
  if(!stored)throw new WorkError('teloa/forbidden','本轮员工已不可用。')
  const role=await fixedRoleConfiguration(db,readStoredRole(stored),selection.role.version)
  if(!sameEmployeeMentionConfiguration(role,selection.role))throw new WorkError('teloa/forbidden','本轮员工资料授权已变化。')
  const scopes=[...new Set(['general',selection.scopeId])],selected=await resolveRuntimeEmployeeKnowledge(db,owner,role,role.knowledge,{scopes,omitOtherScopes:true})
  return {scope:actor.scope,scopes,ids:selected.ids,...(selected.fixedKnowledgeRead?{fixedKnowledgeRead:selected.fixedKnowledgeRead}:{})}
 }
}
