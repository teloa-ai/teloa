import {isDeepStrictEqual} from 'node:util'
import type {Context} from '@deepseek-ai/cordis'
import type {Agent} from '@deepseek-ai/dsh-agent'
import type {ToolExecution} from '@deepseek-ai/dsh-tools'
import type {} from '@deepseek-ai/dsh-system-prompt'
import {isAgentLoopRequest} from '@deepseek-ai/dsh-llm'
import {WorkError,skillProgramToolName,type ApplicationSkillHttpSource} from '@teloa/contract'
import type {ApplicationAccessService,ApplicationCaller} from '@teloa/backend'
import type {TaskToolPolicyReader} from './task-tool-guard.ts'
import type {SkillProgramToolPorts} from './skill-program-tool.ts'
import {readConversationInstructionIdentity,type ConversationInstructionIdentity} from './conversation-instruction-identity.ts'
import {filterToolPresentation} from './tool-presentation-filter.ts'

type Execution=Pick<ToolExecution,'agent'|'signal'>
type Ports={owner:string;policy:TaskToolPolicyReader;boundary:(exec:Execution)=>Promise<unknown>;caller:(exec:Execution)=>Promise<ApplicationCaller>;service:()=>Promise<ApplicationAccessService>;visible:(exec:ToolExecution,source:ApplicationSkillHttpSource)=>Promise<boolean>}
type Prepared={instruction:ConversationInstructionIdentity;ready:Promise<ApplicationCaller|null>}
const denied=()=>new WorkError('teloa/forbidden','本轮本人指令未固定可用的技能程序身份，请重新发起工作。')
/** 模型第一次生成前固定本人指令。执行入口只接受已准备记录，不在首次脚本调用时补领许可。 */
export function registerOwnerSkillProgramContext(ctx:Context,ports:Ports):SkillProgramToolPorts['authorize']{
 const prepared=new WeakMap<Agent,Prepared>()
 ctx.on('system-prompt/assemble',async(_assembly,context,next)=>{
  const result=await next(),agent=context.agent,signal=context.signal??new AbortController().signal
  if(!agent)return filterToolPresentation(ctx,result,context,name=>name!==skillProgramToolName)
  try{
   if(await ports.policy(agent.session.id,signal)!==null){prepared.delete(agent);return result}
   // 首次装配早于 user/message 落地，只收窄会话资格；不能拿历史消息准备新指令。
   await ports.boundary({agent,signal});signal.throwIfAborted();return result
  }catch{signal.throwIfAborted()}
  return filterToolPresentation(ctx,result,context,name=>name!==skillProgramToolName)
 })
 ctx.on('llm/stream',async function*(options,next){
  const agent=isAgentLoopRequest(options)&&options.sessionId?ctx.agents.get(options.sessionId):undefined,signal=options.signal??new AbortController().signal
  if(agent)try{
   if(await ports.policy(agent.session.id,signal)!==null)prepared.delete(agent)
   else{
    const instruction=readConversationInstructionIdentity(agent)
    let fixed=prepared.get(agent)
    if(!fixed||!isDeepStrictEqual(fixed.instruction,instruction)){
     // 真实原生消息已受理，首个模型请求尚未派发。失败也固定，后续装配不补领许可。
     fixed={instruction,ready:ports.caller({agent,signal}).catch(()=>null)};prepared.set(agent,fixed)
    }
    await fixed.ready
   }
  }catch{signal.throwIfAborted()}
  signal.throwIfAborted();yield* next()
 },{global:true})
 return async(exec,call)=>{
  const agent=exec.agent,fixed=agent?prepared.get(agent):undefined
  if(!agent||!fixed||!isDeepStrictEqual(readConversationInstructionIdentity(agent),fixed.instruction)||await ports.policy(agent.session.id,exec.signal)!==null)throw denied()
  const caller=await fixed.ready
  if(!caller||!isDeepStrictEqual(await ports.caller(exec),caller))throw denied()
  const service=await ports.service(),input={skill:call.skill,script:call.script,parameters:JSON.stringify(call.parameters)}
  const permit=await service.authorizeSkillProgram(ports.owner,caller,input)
  if(!await ports.visible(exec,permit.source)||!isDeepStrictEqual(await ports.caller(exec),caller)||!isDeepStrictEqual(await service.authorizeSkillProgram(ports.owner,caller,input),permit))throw denied()
  if(prepared.get(agent)!==fixed||!isDeepStrictEqual(readConversationInstructionIdentity(agent),fixed.instruction))throw denied()
  exec.signal.throwIfAborted()
  return {source:permit.source,authorization:{ownerId:ports.owner,subject:{kind:'owner'},runId:caller.id,invocationId:exec.callId,programDigest:permit.digest,permissionVersion:permit.permissionVersion,availabilityVersion:permit.availabilityVersion,state:'granted'}}
 }
}
