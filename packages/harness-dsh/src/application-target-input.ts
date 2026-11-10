import type {Agent} from '@deepseek-ai/dsh-agent'
import type {UserMessage} from '@deepseek-ai/dsh-llm'
import {WorkError,parseApplicationTargetReferences,singleEmployeeMention} from '@teloa/contract'

type Preflight={prepare:(agent:Agent,references:string[])=>Promise<void>}
declare module '@deepseek-ai/cordis'{interface Context{readonly teloaApplicationTargetInput:Preflight}}
/** 只接受原生本人输入；固定工作或员工交办不能把本人连接选择当作自己的身份。 */
export function prepareApplicationTargetOwnerInput(agent:Agent,message:UserMessage):Promise<void>|undefined{
 if(message.source.kind!=='user')return
 const text=message.content.filter(part=>part.type==='text').map(part=>part.text).join('\n')
 let references:string[]
 try{
  references=parseApplicationTargetReferences(text)
  if(!references.length)return
  if(singleEmployeeMention(text))throw new WorkError('teloa/forbidden','本条消息选择了本人应用连接，不能同时交办员工；请在员工任务中选择其获准连接。')
 }catch(error){throw new WorkError('teloa/forbidden',error instanceof Error?error.message:'应用目标引用不可用，请重新选择连接。')}
 const preflight=agent.ctx.get('teloaApplicationTargetInput')
 if(!preflight)throw new WorkError('teloa/unavailable','应用目标服务正在准备；原文已保留，请稍后再发。')
 return preflight.prepare(agent,references).catch(error=>{
  if(error instanceof WorkError&&error.code==='teloa/dependency-unavailable')throw new WorkError('teloa/forbidden','所选应用目标已不可用，请重新选择或修复连接；原文已保留。')
  throw error
 })
}
