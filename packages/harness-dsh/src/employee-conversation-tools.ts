import type {Context} from '@deepseek-ai/cordis'
import type {Agent} from '@deepseek-ai/dsh-agent'
import type {ToolExecution} from '@deepseek-ai/dsh-tools'
import {WorkError,projectKnowledgeToolNames} from '@teloa/contract'
import {employeeKnowledgeReadToolNames} from './employee-knowledge-tools.ts'
import type {readWorkConversationIdentity} from './role-conversation-context.ts'
import {resolveSessionLineage} from './subagent-lineage.ts'
import {createNativeToolPresentationScope,filterNativeToolPresentation} from './tool-presentation-filter.ts'
import {toolLoaderName} from './tool-loading.ts'

const denied=()=>new WorkError('teloa/forbidden','当前工作会话只能使用获准的工具和资料。请通过正式交办执行其他工作。')
const changed=()=>new WorkError('teloa/version-conflict','员工会话身份已变化，请重新发起本轮。')
const conversational=new Set<string>(['ask_user_question',toolLoaderName,...employeeKnowledgeReadToolNames,...projectKnowledgeToolNames])

/** 员工单聊没有独立运行授权。发现、原生 schema 与实际调用共用真实岗位关联。 */
export function registerEmployeeConversationTools(ctx:Context,read:(sessionId:string)=>ReturnType<typeof readWorkConversationIdentity>){
 const presented=new WeakMap<Agent,string>()
 const checked=new WeakMap<ToolExecution,string|null>()
 const presentation=createNativeToolPresentationScope(ctx)
 const scope=async(agent:Agent,signal?:AbortSignal)=>{
  signal?.throwIfAborted()
  const {root,ancestors}=resolveSessionLineage(ctx,agent.session),identity=await read(root.id)
  signal?.throwIfAborted()
  if(identity?.kind==='task')return {key:JSON.stringify([root.id,identity.binding.id,'task']),allowed:(name:string)=>ancestors.length===0&&name==='ask_user_question'}
  if(identity?.role.kind!=='employee')return null
  const {binding,link,role}=identity,child=ancestors.length>0
  const key=JSON.stringify([root.id,binding.id,link,role.id,role.version,role.state,child])
  return {key,allowed:(name:string)=>!child&&(conversational.has(name)||name==='skill'&&role.skills.length>0)}
 }
 const offAssembly=ctx.on('system-prompt/assemble',async(_assembly,context,next)=>{
  const result=await next(),agent=(context.agent??context.scope) as Agent|undefined
  if(!agent?.session||ctx.agents.get(agent.id)!==agent)return result
  presented.delete(agent)
  const current=await scope(agent,context.signal)
  if(!current)return result
  const projected=filterNativeToolPresentation(ctx,result,context,current.allowed)
  presentation.ensure(agent)
  presented.set(agent,current.key)
  return projected
 })
 const offStream=ctx.on('llm/stream',async function*(options,next){
  const agent=options.sessionId?ctx.agents.get(options.sessionId):undefined
  if(agent&&presented.has(agent)&&(await scope(agent,options.signal))?.key!==presented.get(agent))throw changed()
  yield* next()
 },{global:true})
 const authorize=async(exec:ToolExecution)=>{
  if(!exec.agent)return null
  const current=await scope(exec.agent,exec.signal)
  if(!current)return null
  if(!current.allowed(exec.name))throw denied()
  if(exec.name===toolLoaderName&&presented.get(exec.agent)!==current.key)throw changed()
  return current.key
 }
 const offPre=ctx.on('tools/pre-execute',async(exec,next)=>{
  try{checked.set(exec,await authorize(exec))}
  catch(error){return {kind:'deny' as const,reason:error instanceof WorkError?error.message:denied().message}}
  return next()
 },{global:true,prepend:true})
 const offExecute=ctx.on('tools/execute',async(exec,next)=>{
  const prior=checked.get(exec),current=await authorize(exec)
  if((current!==null||prior!=null)&&prior!==current)throw changed()
  const result=await next()
  if(current!==null&&await authorize(exec)!==current)throw changed()
  return result
 },{global:true,prepend:true})
 return ()=>{offStream();offAssembly();offExecute();offPre();presentation.dispose()}
}
