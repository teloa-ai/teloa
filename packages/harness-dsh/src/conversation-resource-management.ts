import type {ToolExecution} from '@deepseek-ai/dsh-tools'
import type {Context} from '@deepseek-ai/cordis'
import type {Agent} from '@deepseek-ai/dsh-agent'
import type {} from '@deepseek-ai/dsh-system-prompt'
import {WorkError} from '@teloa/contract'
import type {BusinessResourceDraftProject} from '@teloa/backend'
import {authorizeBusinessConversation,type BusinessConversationAuthorizationPorts} from './business-conversation-authorization.ts'
import {readConversationInstructionIdentity,type ConversationInstructionIdentity} from './conversation-instruction-identity.ts'
import {filterToolPresentation,hasPresentedTools} from './tool-presentation-filter.ts'

export type ResourceManagementAuthorization={
 sessionId:string;scope:string;fingerprint:string;instruction?:ConversationInstructionIdentity;project?:BusinessResourceDraftProject
 assertCurrent:(db?:unknown)=>Promise<void>
}
export type ResourceManagementPorts=BusinessConversationAuthorizationPorts&{
 projectContext?:(sessionId:string,scope:string,db?:unknown)=>Promise<BusinessResourceDraftProject>
}
const changed=()=>new WorkError('teloa/version-conflict','业务范围、会话身份或本人指令已变化，请在当前业务内重新准备本次资源修改。')
/** 配置权限只来自所选业务的平台会话，不接受工具参数决定管理范围。 */
export async function authorizeResourceManagement(ports:ResourceManagementPorts,exec:Pick<ToolExecution,'agent'|'signal'>,write:boolean,allowGeneral=false):Promise<ResourceManagementAuthorization>{
 if(!exec.agent)throw new WorkError('teloa/forbidden','资源管理需要已选择业务的本人平台会话。')
 const instruction=write?readConversationInstructionIdentity(exec.agent):undefined
 const read=async(db?:unknown)=>{
  const business=await authorizeBusinessConversation(ports,exec,'业务资源管理',db,allowGeneral)
  const project=await ports.projectContext?.(business.sessionId,business.scope,db)
  const current=write?readConversationInstructionIdentity(exec.agent!):undefined
  if(JSON.stringify(instruction)!==JSON.stringify(current))throw changed()
  return {sessionId:exec.agent!.session.id,scope:business.scope,fingerprint:business.fingerprint,...(project?{project}:{}),...(current?{instruction:current}:{})}
 }
 const fixed=await read()
 return {...fixed,assertCurrent:async db=>{if(JSON.stringify(await read(db))!==JSON.stringify(fixed))throw changed();exec.signal.throwIfAborted()}}
}
export function assertResourceManagementAuthorization(expected:ResourceManagementAuthorization|undefined,actual:ResourceManagementAuthorization){
 if(!expected||expected.sessionId!==actual.sessionId||expected.scope!==actual.scope||expected.fingerprint!==actual.fingerprint||JSON.stringify(expected.project)!==JSON.stringify(actual.project)||JSON.stringify(expected.instruction)!==JSON.stringify(actual.instruction))throw changed()
}
export function assertManagedRoleScope(role:{kind:string;scopes:readonly string[]},scope:string){
 if(role.kind!=='employee'||role.scopes.length!==1||role.scopes[0]!==scope)throw new WorkError('teloa/forbidden','只能修改当前业务独立使用的员工；跨业务共用员工需要先在页面明确调整归属。')
}

/** 把审批前核验与实际执行绑定到同一个可信业务，而不是只再次检查当前仍有某个业务。 */
export function createResourceManagementGate(ports:ResourceManagementPorts,owner:string,allowGeneral=false){
 const checked=new WeakMap<object,ResourceManagementAuthorization>()
 return async(exec:Pick<ToolExecution,'agent'|'signal'>,initial=false,write=true)=>{
  if(ports.owner!==owner)throw new WorkError('teloa/forbidden','草案管理主体与当前本人不一致。')
  const authorization=await authorizeResourceManagement(ports,exec,write,allowGeneral)
  if(initial)checked.set(exec,authorization);else assertResourceManagementAuthorization(checked.get(exec),authorization)
  return authorization
 }
}

/** 仅过滤明确登记的配置工具，不扩大或替代各工具自身的执行授权。 */
export function registerResourceManagementProjection(ctx:Context,ports:ResourceManagementPorts,names:readonly string[]):()=>void{
 const managed=new Set(names),checks=new WeakMap<Agent,ResourceManagementAuthorization>()
 const offAssembly=ctx.on('system-prompt/assemble',async(_assembly,context,next)=>{
  const result=await next(),agent=context.agent
  if(agent)checks.delete(agent)
  if(!hasPresentedTools(ctx,result,context,managed))return result
  if(agent){
   const signal=context.signal??new AbortController().signal
   try{const authorization=await authorizeResourceManagement(ports,{agent,signal},false);checks.set(agent,authorization);return result}
   catch{signal.throwIfAborted()}
  }
  return filterToolPresentation(ctx,result,context,name=>!managed.has(name))
 })
 const offStream=ctx.on('llm/stream',async function*(options,next){
  const agent=options.sessionId?ctx.agents.get(options.sessionId):undefined
  if(agent)await checks.get(agent)?.assertCurrent()
  options.signal?.throwIfAborted();yield* next()
 },{global:true})
 return ()=>{offStream();offAssembly()}
}
