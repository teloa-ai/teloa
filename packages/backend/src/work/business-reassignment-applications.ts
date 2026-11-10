import {isDeepStrictEqual} from 'node:util'
import type {PoolClient} from 'pg'
import {WorkError,readApplicationTargets,parseApplicationTargetReferences,singleEmployeeMention,businessReassignmentApplicationTargets,type BusinessReassignmentInstruction,type BusinessReassignmentApplicationTargets} from '@teloa/contract'
import type {ConversationWorkRequest} from './conversation-work.ts'
import {workRequestChildId} from './conversation-work-task-protection.ts'
import {readStoredTask} from './tasks.ts'
import {readTaskTargets} from './application-targets.ts'
import {applicationInstructionId,conversationApplicationTargets} from './application-instruction-targets.ts'
import {readStoredReassignmentSnapshot,reserveInputFromReassignment} from './business-reassignment-snapshot.ts'

type Db=Pick<PoolClient,'query'>
const corrupt=()=>new WorkError('teloa/storage-corrupt','改派应用目标与原请求不一致，请核对原交办。')
async function originalTask(db:Db,owner:string,request:ConversationWorkRequest){
 const target=request.targets[0]
 if(request.kind!=='task'||request.targets.length!==1||!target)throw corrupt()
 const row=(await db.query('select * from teloa_tasks where owner_id=$1 and request_id=$2',[owner,workRequestChildId(request.requestId,'task',target.roleId)])).rows[0]
 if(!row)return null
 const task=readStoredTask(row)
 if(task.scope!==request.scope||task.assigneeRoleId!==target.roleId||task.assigneeRoleVersion!==target.roleVersion)throw corrupt()
 return task
}
/** 只读取已提交的可信后继关系；原正文中的旧引用不因换了消息身份而重新占用。 */
async function successorTargets(db:Db,owner:string,request:ConversationWorkRequest){
 const row=(await db.query(`select s.*,n.request_spec new_spec,o.request_spec old_spec,o.session_id old_session_id,o.targets old_targets
  from teloa_conversation_work_successors s
  join teloa_conversation_work_requests n on n.owner_id=s.owner_id and n.request_id=s.new_request_id
  join teloa_conversation_work_requests o on o.owner_id=s.owner_id and o.request_id=s.old_request_id
  where s.owner_id=$1 and s.new_request_id=$2`,[owner,request.requestId])).rows[0]
 if(!row)return undefined
 const snapshot=readStoredReassignmentSnapshot(row),expected=reserveInputFromReassignment(snapshot),old=row.old_spec,oldTarget=Array.isArray(row.old_targets)&&row.old_targets.length===1?row.old_targets[0]:undefined
 if(!isDeepStrictEqual(row.new_spec,expected)||request.sessionId!==expected.sessionId||request.messageId!==expected.messageId||request.messageSeq!==expected.messageSeq||request.sourceText!==expected.sourceText||request.scope!==expected.scope||request.targets.length!==1||request.targets[0]!.roleId!==snapshot.newTarget.roleId||request.targets[0]!.roleVersion!==snapshot.newTarget.roleVersion)throw corrupt()
 if(row.old_session_id!==snapshot.oldSessionId||old?.scope!==snapshot.scope||old.title!==snapshot.title||old.goal!==snapshot.goal||old.sourceText!==snapshot.sourceText||!isDeepStrictEqual(old.reference,snapshot.reference)||!oldTarget||oldTarget.roleId!==snapshot.oldTarget.roleId||oldTarget.roleVersion!==snapshot.oldTarget.roleVersion||oldTarget.name!==snapshot.oldTarget.name)throw corrupt()
 if(snapshot.applicationTargets)return businessReassignmentApplicationTargets(snapshot.applicationTargets)
 // 旧批准没有目标依据时保留回执，但不能把当前配置追认为当年的批准。
 const oldTask=(await db.query('select id from teloa_tasks where owner_id=$1 and request_id=$2',[owner,workRequestChildId(row.old_request_id,'task',snapshot.oldTarget.roleId)])).rows[0]
 if(parseApplicationTargetReferences(snapshot.sourceText??'').length||oldTask&&(await readTaskTargets(db,owner,oldTask.id)).version>0)throw new WorkError('teloa/dependency-unavailable','旧改派回执未固定应用目标，不能沿用当前账号继续；请核对原任务及目标配置。')
 return undefined
}
/** C/P 已由改派服务持有；提交阶段先锁定全部旧 Task，再占用原生引用。 */
export async function readReassignmentApplicationTargets(db:Db,owner:string,old:ConversationWorkRequest,instruction:BusinessReassignmentInstruction,claim=false):Promise<BusinessReassignmentApplicationTargets>{
 const task=await originalTask(db,owner,old),configuration=task?await readTaskTargets(db,owner,task.id):null
 let inherited=configuration&&configuration.version>0?configuration.targets:await successorTargets(db,owner,old)
 if(inherited===undefined){
  const employee=singleEmployeeMention(old.sourceText??''),target=old.targets[0]!
  if(employee&&(employee.roleId!==target.roleId||employee.roleVersion!==target.roleVersion))throw corrupt()
  inherited=await conversationApplicationTargets(db,owner,old.sessionId,parseApplicationTargetReferences(old.sourceText??''),{instructionId:applicationInstructionId(owner,old.sessionId,old.messageId,old.messageSeq),...(employee?{employee}:{}),...(claim?{}:{claim:false as const})})
 }
 const employee=singleEmployeeMention(instruction.sourceText)
 if(employee&&(employee.roleId!==instruction.selection.newRoleId||employee.roleVersion!==instruction.selection.expectedNewRoleVersion))throw new WorkError('teloa/forbidden','改派必须使用本条消息明确选择的接手员工，不能隐式换人。')
 const requested=await conversationApplicationTargets(db,owner,instruction.sessionId,parseApplicationTargetReferences(instruction.sourceText),{instructionId:applicationInstructionId(owner,instruction.sessionId,instruction.messageId,instruction.messageSeq),...(employee?{employee}:{}),...(claim?{}:{claim:false as const})})
 // 尚无目标修订的 Task 创建不改变选择；只有实际配置过的目标修订进入批准基线。
 return {originalTask:task&&configuration!.version>0?{taskId:task.id,targetVersion:configuration!.version}:null,inherited:readApplicationTargets(inherited),requested:readApplicationTargets(requested)}
}
/** 只由已验证父请求的 Task 创建事务调用，不能接受模型传入的目标数组。 */
export async function seedReassignmentTaskTargets(db:Db,owner:string,taskId:string,request:ConversationWorkRequest):Promise<boolean>{
 const targets=await successorTargets(db,owner,request)
 if(targets===undefined)return false
 await db.query('insert into teloa_task_application_targets values($1,$2,1,$3)',[owner,taskId,JSON.stringify({taskId,version:1,targets})])
 return true
}
