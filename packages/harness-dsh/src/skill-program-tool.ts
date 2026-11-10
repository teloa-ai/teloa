import {isDeepStrictEqual} from 'node:util'
import type {Context} from '@deepseek-ai/cordis'
import {defineTool,type ToolExecution,type PreToolDecision} from '@deepseek-ai/dsh-tools'
import {WorkError,readSkillProgramCall,readApplicationSkillHttpSource,skillProgramToolName,type ApplicationSkillHttpSource} from '@teloa/contract'
import type {ExecutorClientOptions} from '@teloa/executor/client'
import {runSkillProgram,type SkillProgramAuthorization,type SkillProgramApplicationRequest} from './skill-program-runner.ts'
import type {PreparedSkillProgram} from './skill-program-source.ts'

export type AuthorizedSkillProgram={source:ApplicationSkillHttpSource;authorization:SkillProgramAuthorization}
export type SkillProgramToolPorts={
 executor:()=>Promise<ExecutorClientOptions>
 /** 宿主解析实际 Run／本人指令，核对固定许可、逐项使用授权及当前撤权。只读元数据，不读取程序文件。 */
 authorize:(exec:ToolExecution,call:ReturnType<typeof readSkillProgramCall>)=>Promise<AuthorizedSkillProgram>
 program:(source:ApplicationSkillHttpSource,script:string,signal:AbortSignal)=>Promise<PreparedSkillProgram>
 application:(parent:ToolExecution,request:SkillProgramApplicationRequest)=>Promise<string>
}
const denied=()=>new WorkError('teloa/forbidden','脚本安装、执行身份或运行许可已变化，请重新准备。')
/** 与正式工具运行器组合；程序附件只在实际执行阶段装配，应用操作仍各自走原生子工具确认。 */
export function registerSkillProgramTool(ctx:Context,ports:SkillProgramToolPorts):void{
 const checked=new Map<ToolExecution,{args:unknown;permit:AuthorizedSkillProgram}>()
 const authorize=async(exec:ToolExecution)=>{
  const call=readSkillProgramCall(exec.arguments),permit=await ports.authorize(exec,call)
  const source=readApplicationSkillHttpSource(permit.source)
  if(source.skill!==call.skill)throw denied()
  exec.signal.throwIfAborted();return {call,permit:{source,authorization:structuredClone(permit.authorization)}}
 }
 ctx.tools.register(defineTool({name:skillProgramToolName,description:'Run one explicitly authorized script from a fixed installed skill in the platform isolated executor. Use skill, declared script ID and parameters (a JSON object encoded as a string). The platform selects the installation and execution identity. Installation, program permission, employee script access and application operations are authorized separately. Script application calls follow each operation’s approval policy. Never provide code, paths, commands, environment, connections or credentials. Do not retry an unknown outcome.',parameters:{skill:{type:'string',required:true},script:{type:'string',required:true},parameters:{type:'string',required:true}},output:{schema:{type:'string'},render:(_args,value)=>[{type:'text',text:value}]},execute:async(_args,exec)=>{
  const prior=checked.get(exec);checked.delete(exec)
  if(!prior||!isDeepStrictEqual(prior.args,exec.arguments))throw denied()
  const {call,permit}=await authorize(exec)
  if(!isDeepStrictEqual(permit,prior.permit))throw denied()
  const current=async()=>{const next=await authorize(exec);if(!isDeepStrictEqual(next.permit,permit))throw denied();return next.permit.authorization}
  const program=await ports.program(permit.source,call.script,exec.signal)
  if(!isDeepStrictEqual(program.source,permit.source)||program.script.id!==call.script)throw denied()
  await current()
  return runSkillProgram(program,call.parameters,{executor:await ports.executor(),authorize:current,application:request=>ports.application(exec,request)},exec.signal)
 }}))
 const pre=ctx.on('tools/pre-execute',async(exec,next):Promise<PreToolDecision>=>{
  if(exec.name!==skillProgramToolName)return next()
  checked.delete(exec)
  try{
   const {permit}=await authorize(exec),decision=await next()
   if(decision.kind==='allow'||decision.kind==='ask'){
    if(checked.size>=256)checked.delete(checked.keys().next().value!)
    checked.set(exec,{args:structuredClone(exec.arguments),permit})
   }
   return decision
  }catch(error){return {kind:'deny',reason:error instanceof WorkError?error.message:'无法核对技能程序许可。'}}
 },{prepend:true})
 const settled=ctx.on('tools/result',exec=>{if(exec.name===skillProgramToolName)checked.delete(exec)})
 ctx.effect(()=>()=>{pre();settled();checked.clear()})
}
