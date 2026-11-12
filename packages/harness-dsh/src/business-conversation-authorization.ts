import type {ToolExecution} from '@deepseek-ai/dsh-tools'
import {WorkError,isBusinessScopeKey,type BusinessConversationBinding} from '@teloa/contract'
import type {ConversationWorkContext} from '@teloa/backend'
import {authorizeOrdinaryConversationMutation} from './conversation-mutation.ts'
import type {TaskToolPolicyReader} from './task-tool-guard.ts'
export type BusinessConversationAuthorizationPorts={
 owner:string
 /** 本人业务写入复核必须绑定已有事务；缺失时不能退回会另借连接的普通读口。 */
 inTransaction?:(db:unknown)=>Promise<BusinessConversationAuthorizationPorts>
 conversation:(sessionId:string)=>Promise<{ownerId:string;sessionId:string;status:'pending'|'ready'}>
 readTaskPolicy:TaskToolPolicyReader
 isRoleConversation:(sessionId:string)=>Promise<boolean>
 /** 员工会话的预约身份；即便正式 role link 缺失也不能降级为本人平台会话。 */
 requestedRoleId?:(sessionId:string)=>Promise<string|null>
 isTaskConversation:(sessionId:string)=>Promise<boolean>
 /** 真实bySession必须保留未bind预约，不能将pending降为undefined。 */
 binding:(sessionId:string)=>Promise<BusinessConversationBinding|undefined>
 context:(sessionId:string)=>Promise<ConversationWorkContext|null>
 scopes:()=>Promise<Array<{scope:string;title:string}>>
}
/** 业务读写共用真实本人会话闸；roleId仅为接手偏好，不能代替真实role link。 */
export async function authorizeBusinessConversation(ports:BusinessConversationAuthorizationPorts,exec:Pick<ToolExecution,'agent'|'signal'>,label:string,db?:unknown,allowGeneral=false){
 if(db){if(!ports.inTransaction)throw new WorkError('teloa/host-unavailable','当前宿主未接入事务内本人业务权限复核，尚未提交修改。');ports=await ports.inTransaction(db)}
 const auth=await authorizeOrdinaryConversationMutation({...ports,...(exec.agent?{agent:exec.agent}:{}),signal:exec.signal},label)
 if(await ports.isRoleConversation(auth.sessionId)||(await ports.requestedRoleId?.(auth.sessionId))!=null||await ports.isTaskConversation(auth.sessionId))throw new WorkError('teloa/forbidden','员工或任务会话不能使用本人业务权限。')
 const binding=await ports.binding(auth.sessionId),context=await ports.context(auth.sessionId)
 if(binding&&(binding.kind!=='daily'||binding.sessionId!==auth.sessionId||binding.draftId!==undefined))throw new WorkError('teloa/forbidden','搭建或尚未绑定的日常会话不能读写正式业务。')
 if(context&&(context.sessionId!==auth.sessionId||!isBusinessScopeKey(context.scopeId))||binding&&binding.scope!==context?.scopeId)throw new WorkError('teloa/forbidden','当前会话的业务归属无法核验。')
 const scope=context?.scopeId??'general'
 let title='通用'
 if(scope==='general'){
  if(!allowGeneral)throw new WorkError('teloa/forbidden','请在已确定业务范围的本人会话中操作。')
 }else{
  const selected=(await ports.scopes()).filter(item=>item.scope===scope)
  if(selected.length!==1||typeof selected[0]!.title!=='string'||!selected[0]!.title.trim())throw new WorkError('teloa/forbidden','当前本人已无权访问该业务。')
  title=selected[0]!.title
 }
 exec.signal.throwIfAborted()
 const actor={ownerId:ports.owner,scopeIds:[scope]}
 return {scope,title,actor,sessionId:auth.sessionId,fingerprint:JSON.stringify([ports.owner,auth.sessionId,context?.scopeId??null,context?.roleId??null,context?.version??null,binding??null])}
}
