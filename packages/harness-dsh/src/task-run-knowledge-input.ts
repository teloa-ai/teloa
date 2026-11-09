import {isDeepStrictEqual} from 'node:util'
import {readRunKnowledge,type ResourceService,type TaskRunService} from '@teloa/backend'
import {WorkError} from '@teloa/contract'
import type {RunContextReader,RunKnowledgeRecorder} from './task-run-context-tools.ts'
import {taskKnowledgeAuthorization} from './task-run-dsh.ts'

/** 按需目录、分段读取与检索共用真实 Run 授权；目录回读不登记正文输入。 */
export function createTaskRunKnowledgeInput(ports:{owner:string;runs:()=>Promise<Pick<TaskRunService,'contextSnapshot'>>;resources:()=>Promise<Pick<ResourceService,'readRunKnowledgeInTransaction'|'recordModelInputInTransaction'>>}):{read:RunContextReader;record:RunKnowledgeRecorder}{
 const read:RunContextReader=async(sessionId,signal)=>{
  signal.throwIfAborted()
  const runs=await ports.runs(),resources=await ports.resources()
  const run=await runs.contextSnapshot(ports.owner,sessionId,async(db,fixed,target)=>{
   signal.throwIfAborted()
   const authorization=taskKnowledgeAuthorization(ports.owner,target,fixed.roleSnapshot?.scopes)
   if(fixed.knowledge.length)await resources.readRunKnowledgeInTransaction(db,authorization.actor,target.scope,fixed.knowledge,target.fixedKnowledgeRead)
   signal.throwIfAborted()
  })
  signal.throwIfAborted();return run
 }
 const record:RunKnowledgeRecorder=async(sessionId,contents,signal)=>{
  signal.throwIfAborted()
  const selected=readRunKnowledge(contents),runs=await ports.runs(),resources=await ports.resources()
  const run=await runs.contextSnapshot(ports.owner,sessionId,async(db,fixed,target)=>{
   if(selected.some(item=>!isDeepStrictEqual(item,fixed.knowledge.find(current=>current.id===item.id))))throw new WorkError('teloa/forbidden','实际读取的资料不属于本次运行的固定版本。')
   const authorization=taskKnowledgeAuthorization(ports.owner,target,fixed.roleSnapshot?.scopes)
   await resources.recordModelInputInTransaction(db,authorization.actor,[target.scope],sessionId,selected,target.fixedKnowledgeRead,signal)
  })
  if(!run)throw new WorkError('teloa/forbidden','资料读取的原运行已不可核验。')
  signal.throwIfAborted()
 }
 return {read,record}
}
