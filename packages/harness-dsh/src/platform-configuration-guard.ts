import type {Context} from '@deepseek-ai/cordis'
import type {Agent} from '@deepseek-ai/dsh-agent'
import type {ToolExecution} from '@deepseek-ai/dsh-tools'
import type {} from '@deepseek-ai/dsh-system-prompt'
import {WorkError} from '@teloa/contract'
import {authorizeOrdinaryConversationMutation} from './conversation-mutation.ts'
import type {BusinessConversationAuthorizationPorts} from './business-conversation-authorization.ts'
import {platformConfigurationToolNames} from './platform-configuration-tools.ts'
import {filterToolPresentation,hasPresentedTools} from './tool-presentation-filter.ts'

type Ports=Pick<BusinessConversationAuthorizationPorts,'owner'|'conversation'|'readTaskPolicy'|'isRoleConversation'|'requestedRoleId'|'isTaskConversation'>&{
 /** 当前原生用户轮实际选择的员工；不是历史提及或模型参数。 */
 employeeSelected:(sessionId:string)=>Promise<boolean>
}
const names=new Set(platformConfigurationToolNames)
/** 身份底线：通过不表示有权管理目标资源，具体工具继续核对业务、目标及提交版本。 */
export function registerPlatformConfigurationGuard(ctx:Context,ports:Ports):()=>void{
 const authorize=async(exec:Pick<ToolExecution,'agent'|'signal'>)=>{
  const auth=await authorizeOrdinaryConversationMutation({...ports,...(exec.agent?{agent:exec.agent}:{}),signal:exec.signal},'平台配置')
  if(await ports.isRoleConversation(auth.sessionId)||(await ports.requestedRoleId?.(auth.sessionId))!=null||await ports.isTaskConversation(auth.sessionId)||await ports.employeeSelected(auth.sessionId))throw new WorkError('teloa/forbidden','员工、任务或选定员工的对话不能维护平台资源、绑定或授权；请在本人的平台会话中配置。')
  exec.signal.throwIfAborted();return auth
 }
 const checked=new WeakSet<object>()
 const offPre=ctx.on('tools/pre-execute',async(exec,next)=>{
  if(!names.has(exec.name))return next()
  try{await authorize(exec);checked.add(exec)}catch(error){return {kind:'deny' as const,reason:error instanceof WorkError?error.message:'平台配置的会话身份暂不可核对。'}}
  return next()
 },{global:true,prepend:true})
 const offExecute=ctx.on('tools/execute',async(exec,next)=>{
  if(!names.has(exec.name))return next()
  if(!checked.has(exec))throw new WorkError('teloa/forbidden','平台配置缺少本次调用的真实会话核验。')
  await authorize(exec)
  const result=await next()
  await authorize(exec)
  return result
 },{global:true,prepend:true})
 const visible=new WeakMap<Agent,()=>Promise<unknown>>()
 const offAssembly=ctx.on('system-prompt/assemble',async(_assembly,context,next)=>{
  const result=await next(),agent=context.agent
  if(agent)visible.delete(agent)
  if(!hasPresentedTools(ctx,result,context,names))return result
  if(agent){
   const exec={agent,signal:context.signal??new AbortController().signal}
   try{await authorize(exec);visible.set(agent,()=>authorize(exec));return result}catch{exec.signal.throwIfAborted()}
  }
  return filterToolPresentation(ctx,result,context,name=>!names.has(name))
 })
 const offStream=ctx.on('llm/stream',async function*(options,next){
  const agent=options.sessionId?ctx.agents.get(options.sessionId):undefined
  if(agent)await visible.get(agent)?.()
  options.signal?.throwIfAborted();yield* next()
 },{global:true})
 return ()=>{offStream();offAssembly();offExecute();offPre()}
}
