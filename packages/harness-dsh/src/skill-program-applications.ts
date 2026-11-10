import {isDeepStrictEqual} from 'node:util'
import type {Context} from '@deepseek-ai/cordis'
import type {ToolExecution,ToolExecutionInput} from '@deepseek-ai/dsh-tools'
import type {Agent} from '@deepseek-ai/dsh-agent'
import {WorkError,applicationCallToolName,readApplicationCall,readApplicationSkillHttpSource,readSkillProgramCall,skillProgramToolName} from '@teloa/contract'
import type {ApplicationCaller} from '@teloa/backend'
import type {PreparedApplicationCall} from './application-tool.ts'
import type {SkillProgramApplicationRequest} from './skill-program-runner.ts'

const denied=()=>new WorkError('teloa/forbidden','脚本应用调用不属于当前有效的执行。')
const failed=()=>new WorkError('teloa/dependency-unavailable','脚本应用操作未取得可确认结果；请核对原操作，不要自动重跑。')
type Active={parent:ToolExecution;input:ToolExecutionInput;source:ReturnType<typeof readApplicationSkillHttpSource>;assertCurrent:()=>Promise<void>}
/** 只从活动脚本建立原生子工具调用；脚本不能提供 parent、身份、连接或调用 ID。 */
export function createSkillProgramApplicationBridge(ctx:Context,caller:(exec:ToolExecution,args:unknown)=>Promise<ApplicationCaller>){
 const active=new WeakMap<Agent,Map<string,Active>>(),parents=new WeakMap<ToolExecution,{sequence:number;busy:boolean}>()
 const prepare=async(exec:ToolExecution):Promise<PreparedApplicationCall>=>{
  const nested=exec.agent?active.get(exec.agent)?.get(exec.callId):undefined,call=readApplicationCall(exec.arguments)
  if(nested){
   if(exec.name!==applicationCallToolName||exec.parent!==nested.parent.token||exec.rootCallId!==nested.parent.rootCallId||exec.agent!==nested.parent.agent||!isDeepStrictEqual(exec.arguments,nested.input.arguments))throw denied()
   nested.parent.signal.throwIfAborted();nested.input.signal.throwIfAborted();await nested.assertCurrent()
  }
  const run=await caller(exec,exec.arguments);exec.signal.throwIfAborted()
  return {call,run,...(nested?{source:structuredClone(nested.source),requireConfirmed:true as const}:{})}
 }
 const invoke=async(parent:ToolExecution,request:SkillProgramApplicationRequest):Promise<string>=>{
  if(parent.name!==skillProgramToolName||!parent.agent||typeof parent.token!=='symbol')throw denied()
  const source=readApplicationSkillHttpSource(request.source),program=readSkillProgramCall(parent.arguments)
  let calls=active.get(parent.agent);if(!calls){calls=new Map();active.set(parent.agent,calls)}
  let state=parents.get(parent);if(!state){state={sequence:0,busy:false};parents.set(parent,state)}
  if(program.skill!==source.skill||state.busy||state.sequence>=32||request.callId!==parent.callId+'/skill/'+(state.sequence+1)||calls.has(request.callId))throw denied()
  const argumentsValue={application:request.call.application,operation:request.call.operation,parameters:JSON.stringify(request.call.parameters)}
  readApplicationCall(argumentsValue)
  const schema=ctx.tools.schemas(parent.agent).find(item=>item.name===applicationCallToolName)
  if(!schema)throw denied()
  const signal=AbortSignal.any([parent.signal,request.signal]),input:ToolExecutionInput={name:applicationCallToolName,callId:request.callId as ToolExecutionInput['callId'],rootCallId:parent.rootCallId,parent:parent.token,agent:parent.agent,schema,arguments:argumentsValue,signal}
  signal.throwIfAborted();state.sequence++;state.busy=true
  const nested:Active={parent,input,source,assertCurrent:request.assertCurrent};calls.set(request.callId,nested)
  try{
   await request.assertCurrent();signal.throwIfAborted()
   const dispatch={rootCallId:parent.rootCallId,parentCallId:parent.callId,subCallId:input.callId,name:applicationCallToolName,arguments:structuredClone(argumentsValue)}
   // 原生程序子调用记录同时供 Auto 审核和会话展示；只有宿主可写，不让脚本伪造工具日志。
   parent.agent.session.append('tool/ptc-dispatch-start',dispatch)
   // 必须经过原生工具策略、单次确认、应用发送前复核和审计，不能直接调用 HTTP 执行函数。
   const result=await ctx.tools.execute(input)
   parent.agent.session.append('tool/ptc-dispatch',{...dispatch,isError:result.isError,content:result.content,...(result.meta===undefined?{}:{meta:result.meta})})
   signal.throwIfAborted();await request.assertCurrent()
   if(result.isError||typeof result.value!=='string'||result.additionalContexts?.length)throw failed()
   return result.value
  }finally{state.busy=false;calls.delete(request.callId)}
 }
 return {prepare,invoke}
}
