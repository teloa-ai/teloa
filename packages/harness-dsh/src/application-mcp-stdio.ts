import {JSONRPCMessageSchema,type JSONRPCMessage} from '@modelcontextprotocol/sdk/types.js'
import type {Transport} from '@modelcontextprotocol/sdk/shared/transport.js'
import {openExecutorProgram,type ExecutorClientOptions} from '@teloa/executor/client'
import type {ContainerProgram,ExecutionPorts,RunningProgram} from '@teloa/executor'
import {WorkError} from '@teloa/contract'

const unavailable=()=>new WorkError('teloa/dependency-unavailable','本地 MCP 隔离实例已停止或协议不可用。',{reason:'application-mcp-stdio-unavailable'})
export type ContainerMcpPorts=Pick<ExecutionPorts,'assertCurrent'|'request'>&{beforeSend:(message:JSONRPCMessage)=>Promise<void>}
/** SDK 协议通过内部执行器转发；不调用宿主 stdio transport，也不自动重连、重放或继承宿主环境。 */
export class ContainerMcpTransport implements Transport{
 onclose?:()=>void
 onerror?:(error:Error)=>void
 onmessage?:<T extends JSONRPCMessage>(message:T)=>void
 protocolVersion?:string
 private options:ExecutorClientOptions
 private program:ContainerProgram
 private ports:ContainerMcpPorts
 private signal:AbortSignal
 private stop=new AbortController()
 private opening?:Promise<RunningProgram>
 private run?:RunningProgram
 private closing?:Promise<void>
 private notified=false
 constructor(options:ExecutorClientOptions,program:ContainerProgram,ports:ContainerMcpPorts,signal:AbortSignal){this.options={...options};this.program=program;this.ports=ports;this.signal=signal}
 private ended(){if(this.notified)return;this.notified=true;this.stop.abort();this.onclose?.()}
 async start(){
  if(this.opening||this.stop.signal.aborted)throw unavailable()
  this.opening=openExecutorProgram(this.options,this.program,{assertCurrent:this.ports.assertCurrent,...(this.ports.request?{request:this.ports.request}:{}),closed:()=>this.ended(),message:value=>{
   if(this.stop.signal.aborted)return
   try{this.onmessage?.(JSONRPCMessageSchema.parse(value))}catch{try{this.onerror?.(unavailable())}finally{void this.close().catch(()=>{})}}
  }},AbortSignal.any([this.stop.signal,this.signal]))
  try{this.run=await this.opening;if(this.stop.signal.aborted)throw unavailable()}catch(error){this.ended();throw error}
 }
 setProtocolVersion(version:string){this.protocolVersion=version}
 async send(message:JSONRPCMessage){
  if(this.stop.signal.aborted||!this.run)throw unavailable()
  const fixed=JSONRPCMessageSchema.parse(message)
  // 协议取消不能保证第三方停止后台网络；终止该隔离实例，不将其他身份放在同一实例中。
  if('method' in fixed&&fixed.method==='notifications/cancelled'){await this.close();return}
  await this.ports.beforeSend(fixed);if(this.stop.signal.aborted)throw unavailable();await this.run.send(fixed)
 }
 close():Promise<void>{
  if(this.closing)return this.closing
  this.closing=Promise.resolve().then(async()=>{const run=this.run??await this.opening;await run?.close()})
  this.stop.abort();this.ended()
  return this.closing
 }
}
