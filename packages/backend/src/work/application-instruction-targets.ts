import {createHash} from 'node:crypto'
import type {PoolClient} from 'pg'
import {WorkError,industryUpdateCanonical,parseApplicationTargetReferences,readApplicationTargetReferenceIds,readApplicationTargetReferenceRequest,singleEmployeeMention,encodeEmployeeMention,type EmployeeMentionReference,type ApplicationTarget} from '@teloa/contract'

type Db=Pick<PoolClient,'query'>
/** 普通对话与派生任务使用同一原消息身份；业务请求号不是消息身份。 */
export function applicationInstructionId(owner:string,sessionId:string,messageId:string,seq:number):string{
 const h=createHash('sha256').update(industryUpdateCanonical(['application-conversation/v1',owner,sessionId,messageId,seq])).digest('hex')
 return h.slice(0,8)+'-'+h.slice(8,12)+'-5'+h.slice(13,16)+'-a'+h.slice(17,20)+'-'+h.slice(20,32)
}
/** claim 与调用者同事务提交；行锁使普通对话准备和任务创建也不能跨指令复用引用。 */
export async function conversationApplicationTargets(db:Db,owner:string,sessionId:string,references:string[],context:{instructionId?:string;employee?:EmployeeMentionReference;claim?:false;requireClaim?:true}={}):Promise<ApplicationTarget[]>{
 const ids=readApplicationTargetReferenceIds(references)
 if(!ids.length)return []
 const conversationId=context.instructionId,claim=conversationId!==undefined&&context.claim!==false
 const rows=(await db.query('select * from teloa_application_conversation_target_references where owner_id=$1 and id=any($2::uuid[]) order by id'+(claim?' for update':''),[owner,ids])).rows
 if(rows.length!==ids.length)throw new WorkError('teloa/forbidden','应用目标引用不可用，请在当前消息中重新选择连接。')
 const targets=new Map<string,ApplicationTarget>()
 for(const row of rows){
  let request:ReturnType<typeof readApplicationTargetReferenceRequest>
  try{request=readApplicationTargetReferenceRequest(row.value);if(request.requestId!==row.id||request.sessionId!==row.session_id)throw Error()}catch{throw new WorkError('teloa/storage-corrupt','应用目标引用记录不完整。')}
  if(row.session_id!==sessionId)throw new WorkError('teloa/forbidden','应用目标属于其他会话，请重新选择连接。')
  if((request.employee?encodeEmployeeMention(request.employee):null)!==(context.employee?encodeEmployeeMention(context.employee):null))throw new WorkError('teloa/conflict','应用目标的接手员工已变化，请为本条消息重新选择连接；原文已保留。')
  if(context.requireClaim&&row.conversation_id===null)throw new WorkError('teloa/dependency-unavailable','旧应用目标未记录原指令归属，请在任务详情确认目标后准备新的运行。')
  if(row.conversation_id!==null&&row.conversation_id!==conversationId)throw new WorkError('teloa/conflict','应用目标已用于另一条指令，请为本条消息重新选择连接。')
  const previous=targets.get(request.target.application)
  if(previous&&previous.connectionId!==request.target.connectionId)throw new WorkError('teloa/conflict','同一应用选择了不同连接，请明确本条消息的目标。')
  targets.set(request.target.application,request.target)
 }
 if(claim)await db.query('update teloa_application_conversation_target_references set conversation_id=$3 where owner_id=$1 and id=any($2::uuid[])',[owner,ids,conversationId])
 return [...targets.values()]
}
/** 仅新建原交办任务时执行；不复制账号、绑定或权限，失败与任务创建一起回滚。 */
export async function seedConversationTaskTargets(db:Db,owner:string,taskId:string,source:{sessionId:string;messageId:string;messageSeq:number;sourceText?:string},executor:{roleId:string|null;roleVersion:number|null}):Promise<void>{
 const refs=parseApplicationTargetReferences(source.sourceText??'')
 if(!refs.length)return
 const employee=singleEmployeeMention(source.sourceText??'')
 if(employee&&(employee.roleId!==executor.roleId||employee.roleVersion!==executor.roleVersion))throw new WorkError('teloa/forbidden','应用目标必须交给原指令选定的员工执行，不能换人或借用本人身份。')
 const targets=await conversationApplicationTargets(db,owner,source.sessionId,refs,{instructionId:applicationInstructionId(owner,source.sessionId,source.messageId,source.messageSeq),...(employee?{employee}:{})})
 await db.query('insert into teloa_task_application_targets values($1,$2,1,$3)',[owner,taskId,JSON.stringify({taskId,version:1,targets})])
}
