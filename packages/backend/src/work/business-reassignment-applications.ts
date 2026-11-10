import {isDeepStrictEqual} from 'node:util'
import {createHash} from 'node:crypto'
import type {PoolClient} from 'pg'
import {WorkError,readApplicationTargets,parseApplicationTargetReferences,singleEmployeeMention,businessReassignmentApplicationTargets,type BusinessReassignmentInstruction,type BusinessReassignmentApplicationTargets} from '@teloa/contract'
import {readStoredConversationWorkRequest,type ConversationWorkRequest} from './conversation-work.ts'
import {workRequestChildId} from './conversation-work-task-protection.ts'
import {readStoredTask} from './tasks.ts'
import {readTaskTargets,readRunTaskTargets,lockTaskApplicationTargets} from './application-targets.ts'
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
async function incomingReassignment(db:Db,owner:string,request:ConversationWorkRequest){
 const row=(await db.query(`select s.*,n.request_spec new_spec,o.request_spec old_spec,o.session_id old_session_id,o.targets old_targets,
  o.failures old_failures,o.stopped_at old_stopped_at,o.created_at old_created_at
  from teloa_conversation_work_successors s
  left join teloa_conversation_work_requests n on n.owner_id=s.owner_id and n.request_id=s.new_request_id
  left join teloa_conversation_work_requests o on o.owner_id=s.owner_id and o.request_id=s.old_request_id
  where s.owner_id=$1 and s.new_request_id=$2`,[owner,request.requestId])).rows[0]
 if(!row)return undefined
 const snapshot=readStoredReassignmentSnapshot(row),expected=reserveInputFromReassignment(snapshot),old=row.old_spec,oldTarget=Array.isArray(row.old_targets)&&row.old_targets.length===1?row.old_targets[0]:undefined
 if(!isDeepStrictEqual(row.new_spec,expected)||request.sessionId!==expected.sessionId||request.messageId!==expected.messageId||request.messageSeq!==expected.messageSeq||request.sourceText!==expected.sourceText||request.scope!==expected.scope||request.targets.length!==1||request.targets[0]!.roleId!==snapshot.newTarget.roleId||request.targets[0]!.roleVersion!==snapshot.newTarget.roleVersion)throw corrupt()
 if(row.old_session_id!==snapshot.oldSessionId||old?.scope!==snapshot.scope||old.title!==snapshot.title||old.goal!==snapshot.goal||old.sourceText!==snapshot.sourceText||!isDeepStrictEqual(old.reference,snapshot.reference)||!oldTarget||oldTarget.roleId!==snapshot.oldTarget.roleId||oldTarget.roleVersion!==snapshot.oldTarget.roleVersion||oldTarget.name!==snapshot.oldTarget.name)throw corrupt()
 const predecessor=readStoredConversationWorkRequest({request_id:row.old_request_id,session_id:row.old_session_id,request_spec:row.old_spec,targets:row.old_targets,failures:row.old_failures,stopped_at:row.old_stopped_at,created_at:row.old_created_at})
 return {snapshot,predecessor}
}
/** 只沿可核验的后继关系找来源；旧链的当前配置必须进入新的本人确认。 */
async function applicationTargetSource(db:Db,owner:string,request:ConversationWorkRequest,lock=false){
 const seen=new Set<string>(),chain:Array<{requestId:string;snapshotHash:string}>=[]
 for(;;){
  if(seen.has(request.requestId))throw corrupt()
  seen.add(request.requestId)
  const task=await originalTask(db,owner,request)
  if(task&&lock)await lockTaskApplicationTargets(db,owner,task.id,'shared')
  const configuration=task?await readTaskTargets(db,owner,task.id):null
  const reconfirmation=()=>chain.length?{sourceRequestId:request.requestId,legacySteps:chain.length,chainHash:createHash('sha256').update(JSON.stringify(chain)).digest('hex')}:undefined
  if(configuration&&configuration.version>0)return {request,originalTask:{taskId:task!.id,targetVersion:configuration.version},targets:configuration.targets,reconfirmation:reconfirmation()}
  const incoming=await incomingReassignment(db,owner,request)
  if(!incoming)return {request,originalTask:null,targets:undefined,reconfirmation:reconfirmation()}
  if(incoming.snapshot.applicationTargets)return {request,originalTask:null,targets:businessReassignmentApplicationTargets(incoming.snapshot.applicationTargets),reconfirmation:reconfirmation()}
  chain.push({requestId:request.requestId,snapshotHash:incoming.snapshot.snapshotHash})
  request=incoming.predecessor
 }
}
async function successorTargets(db:Db,owner:string,request:ConversationWorkRequest,protectSource=true){
 const incoming=await incomingReassignment(db,owner,request)
 if(!incoming)return undefined
 if(incoming.snapshot.applicationTargets)return businessReassignmentApplicationTargets(incoming.snapshot.applicationTargets)
 const source=await applicationTargetSource(db,owner,request,protectSource)
 // 同一旧消息重试只恢复原回执，不把后来配置追认为当时批准；明确清空同样是一种选择。
 if(source.targets!==undefined||parseApplicationTargetReferences(source.request.sourceText??'').length)throw new WorkError('teloa/dependency-unavailable','旧改派回执未固定应用目标。已有任务可在详情明确配置后准备新运行；也可在业务日常会话中用新的本人消息确认目标并重新准备，保留同一接手员工。旧回执和旧运行不会因此取得新权限。')
 return undefined
}
/** 历史 Task 回执不等于执行许可。只查旧改派；普通任务和已固定依据的改派不追溯历史。 */
export async function assertReassignmentTaskApplicationBasis(db:Db,owner:string,taskId:string,mode:{runId?:string;fresh?:true}={}):Promise<void>{
 if(mode.runId&&await readRunTaskTargets(db,owner,mode.runId,taskId))return
 // 兼容尚无会话交办存储的旧普通任务；已有父表却缺索引/快照表仍按损坏处理。
 if((await db.query("select to_regclass('teloa_conversation_work_requests') as relation")).rows[0]?.relation===null)return
 const row=(await db.query(`select p.* from teloa_tasks t
  join teloa_conversation_work_task_parents c on c.owner_id=t.owner_id and c.child_request_id=t.request_id
  join teloa_conversation_work_requests p on p.owner_id=c.owner_id and p.request_id=c.request_id
  join teloa_conversation_work_successors s on s.owner_id=p.owner_id and s.new_request_id=p.request_id
  where t.owner_id=$1 and t.id=$2 and not (s.snapshot ? 'applicationTargets')`,[owner,taskId])).rows[0]
 // 运行只核验当前依据，不补配置、不占用引用，也不在角色/任务锁之前取得配置锁。
 if(!row)return
 const request=readStoredConversationWorkRequest(row)
 // 明确配置后的新准备可以使用该目标；旧 Run 只能沿自己已保存的依据，不能被后来配置复活。
 if(mode.fresh&&(await readTaskTargets(db,owner,taskId)).version>0){await incomingReassignment(db,owner,request);return}
 await successorTargets(db,owner,request,false)
}
/** C/P 已由改派服务持有；提交阶段先锁定全部旧 Task，再占用原生引用。 */
export async function readReassignmentApplicationTargets(db:Db,owner:string,old:ConversationWorkRequest,instruction:BusinessReassignmentInstruction,claim=false):Promise<BusinessReassignmentApplicationTargets>{
 const source=await applicationTargetSource(db,owner,old,claim)
 let inherited=source.targets
 if(inherited===undefined){
  const original=source.request,employee=singleEmployeeMention(original.sourceText??''),target=original.targets[0]!
  if(employee&&(employee.roleId!==target.roleId||employee.roleVersion!==target.roleVersion))throw corrupt()
  inherited=await conversationApplicationTargets(db,owner,original.sessionId,parseApplicationTargetReferences(original.sourceText??''),{instructionId:applicationInstructionId(owner,original.sessionId,original.messageId,original.messageSeq),...(employee?{employee}:{}),...(claim?{}:{claim:false as const})})
 }
 const employee=singleEmployeeMention(instruction.sourceText)
 if(employee&&(employee.roleId!==instruction.selection.newRoleId||employee.roleVersion!==instruction.selection.expectedNewRoleVersion))throw new WorkError('teloa/forbidden','改派必须使用本条消息明确选择的接手员工，不能隐式换人。')
 const requested=await conversationApplicationTargets(db,owner,instruction.sessionId,parseApplicationTargetReferences(instruction.sourceText),{instructionId:applicationInstructionId(owner,instruction.sessionId,instruction.messageId,instruction.messageSeq),...(employee?{employee}:{}),...(claim?{}:{claim:false as const})})
 // 尚无目标修订的 Task 创建不改变选择；只有实际配置过的目标修订进入批准基线。
 return {originalTask:source.originalTask,inherited:readApplicationTargets(inherited),requested:readApplicationTargets(requested),...(source.reconfirmation?{reconfirmation:source.reconfirmation}:{})}
}
/** 只由已验证父请求的 Task 创建事务调用，不能接受模型传入的目标数组。 */
export async function seedReassignmentTaskTargets(db:Db,owner:string,taskId:string,request:ConversationWorkRequest):Promise<boolean>{
 const targets=await successorTargets(db,owner,request)
 if(targets===undefined)return false
 await db.query('insert into teloa_task_application_targets values($1,$2,1,$3)',[owner,taskId,JSON.stringify({taskId,version:1,targets})])
 return true
}
