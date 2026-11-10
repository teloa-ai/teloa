import type {Agent} from '@deepseek-ai/dsh-agent'
import type {UserMessage} from '@deepseek-ai/dsh-llm'
import {WorkError,parseApplicationTargetReferences,singleEmployeeMention,type EmployeeMentionReference} from '@teloa/contract'

type Preflight={prepare:(agent:Agent,references:string[],employee?:EmployeeMentionReference)=>Promise<void>}
declare module '@deepseek-ai/cordis'{interface Context{readonly teloaApplicationTargetInput:Preflight}}
/** 只接受原生本人输入；按本条消息员工核验选择，不授予任何调用身份。 */
export function prepareApplicationTargetOwnerInput(agent:Agent,message:UserMessage):Promise<void>|undefined{
 if(message.source.kind!=='user')return
 const text=message.content.filter(part=>part.type==='text').map(part=>part.text).join('\n')
 let references:string[],employee:EmployeeMentionReference|undefined
 try{
  references=parseApplicationTargetReferences(text)
  if(!references.length)return
  employee=singleEmployeeMention(text)
 }catch(error){throw new WorkError('teloa/forbidden',error instanceof Error?error.message:'应用目标引用不可用，请重新选择连接。')}
 const preflight=agent.ctx.get('teloaApplicationTargetInput')
 if(!preflight)throw new WorkError('teloa/unavailable','应用目标服务正在准备；原文已保留，请稍后再发。')
 return preflight.prepare(agent,references,employee).catch(error=>{
  if(error instanceof WorkError&&error.code==='teloa/dependency-unavailable')throw new WorkError('teloa/forbidden','所选应用目标已不可用，请重新选择或修复连接；原文已保留。')
  throw error
 })
}
