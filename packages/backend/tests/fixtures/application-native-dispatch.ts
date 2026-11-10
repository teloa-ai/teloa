import assert from 'node:assert/strict'
import type {ConversationWorkService} from '../../src/work/conversation-work.ts'
import type {TaskService} from '../../src/work/tasks.ts'
import type {TaskRunService} from '../../src/work/task-runs.ts'
import type {ObjectConversationService} from '../../src/work/object-conversations.ts'
import {ConversationWorkDispatch} from '../../../harness-dsh/src/conversation-work-dispatch.ts'

/** 原生工具测试共用真实 Task/Run 派发；不发送模型，也不把领取当成工作完成。 */
export function applicationNativeDispatch({owner,work,tasks,runs,links,now,onClaim}:{owner:string;work:ConversationWorkService;tasks:TaskService;runs:TaskRunService;links:ObjectConversationService;now:()=>string;onClaim:()=>void}){
 return new ConversationWorkDispatch({owner,requests:work,tasks:{request:async()=>assert.fail('不能使用无来源任务读口'),create:async()=>assert.fail('不能使用无来源任务写口')},boundTasks:{request:parent=>tasks.requestForConversation(owner,parent),create:parent=>tasks.createForConversation(owner,parent)},
  link:input=>links.change(owner,{requestId:input.requestId,kind:'task',objectId:input.taskId,expectedObjectVersion:input.expectedTaskVersion,sessionId:input.sessionId,expectedLinkVersion:0,action:'link',sourceOnly:true}),runs:taskId=>runs.list(owner,{taskId}),
  run:async(endpoint,payload,_signal,parent)=>{
   if(endpoint==='task-runs/reconcile')return runs.get(owner,{runId:(payload as {runId:string}).runId})
   if(endpoint==='task-runs/withdraw')return runs.withdraw(owner,{runId:(payload as {runId:string}).runId})
   assert.ok(parent)
   if(endpoint==='task-runs/prepare'){
    const input=payload as {requestId:string;taskId:string;expectedTaskVersion:number},task=(await tasks.list(owner,{})).find(task=>task.id===input.taskId)!,sessionId='task-run-'+input.requestId
    assert.deepEqual(await runs.conversationParent(owner,{taskId:task.id}),parent)
    await links.change(owner,{requestId:input.requestId,kind:'task',objectId:task.id,expectedObjectVersion:task.version,sessionId,expectedLinkVersion:0,action:'link'})
    return runs.prepare(owner,{...input,roleId:task.assigneeRoleId,expectedRoleVersion:task.assigneeRoleVersion,sessionId,expectedLinkVersion:1})
   }
   const {runId}=payload as {runId:string};assert.deepEqual(await runs.conversationParent(owner,{runId}),parent)
   if(endpoint==='task-runs/start'&&(await runs.claim(owner,{runId})).dispatch)onClaim()
   return runs.get(owner,{runId})
  },result:async()=>undefined,publish:async()=>{},now})
}
