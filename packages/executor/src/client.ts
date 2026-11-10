import {WebSocket} from 'ws'
import {request} from 'node:http'
import type {ContainerProgram,ExecutionPorts,RunningProgram,ContainerRuntime} from './index.ts'
import {ExecutorError,unavailable,maxMessageBytes,networkRequest} from './protocol.ts'
import {controlPath,controlToken,executorRoute,maxProgramFrame,programToWire,record,responseToWire} from './wire.ts'

export type ExecutorClientOptions={controlSocket:string;token:string}
/** 只返回平台执行环境；依赖准备使用容器平台，不能猜宿主操作系统。 */
export async function executorRuntime(options:ExecutorClientOptions,signal:AbortSignal):Promise<ContainerRuntime>{
 record(options,['controlSocket','token']);const socketPath=controlPath(options.controlSocket),token=controlToken(options.token)
 return new Promise((resolve,reject)=>{
  const req=request({socketPath,path:'/v1/health',headers:{authorization:'Bearer '+token},signal:AbortSignal.any([signal,AbortSignal.timeout(10000)])},res=>{
   const chunks:Buffer[]=[];let size=0
   res.on('data',(chunk:Buffer)=>{if((size+=chunk.length)>4096){res.destroy();reject(unavailable())}else chunks.push(chunk)});res.on('error',()=>reject(unavailable()))
   res.on('end',()=>{try{if(res.statusCode!==200)throw unavailable();const row=record(JSON.parse(Buffer.concat(chunks).toString()),['ready','protocol','runtime']),runtime=record(row.runtime,['kind','platform','architecture','image']);if(row.ready!==true||row.protocol!=='teloa.execution/v1'||runtime.kind!=='node'||runtime.platform!=='linux'||!['x64','arm64'].includes(runtime.architecture as string)||typeof runtime.image!=='string'||!/@sha256:[a-f0-9]{64}$/.test(runtime.image))throw unavailable();resolve(runtime as ContainerRuntime)}catch{reject(unavailable())}})
  });req.on('error',()=>reject(unavailable()));req.end()
 })
}

/** 应用宿主只使用本客户端，不持有 Docker socket；每条连接固定一个真实执行上下文，不自动重连或重放。 */
export async function openExecutorProgram(options:ExecutorClientOptions,program:ContainerProgram,ports:ExecutionPorts,signal:AbortSignal):Promise<RunningProgram>{
 record(options,['controlSocket','token']);const path=controlPath(options.controlSocket),token=controlToken(options.token);signal.throwIfAborted()
 const ws=new WebSocket('ws+unix:'+path+':'+executorRoute,{headers:{authorization:'Bearer '+token},perMessageDeflate:false,maxPayload:maxMessageBytes,handshakeTimeout:10000}),requests=new Map<string,AbortController>()
 let id='',ended=false,submitted=false,acknowledged=false,notified=false,closePromise:Promise<void>|undefined,resolveReady=()=>{},rejectReady=(_e:unknown)=>{},resolveClosed=()=>{},rejectClosed=(_e:unknown)=>{}
 const ready=new Promise<void>((resolve,reject)=>{resolveReady=resolve;rejectReady=reject}),closed=new Promise<void>((resolve,reject)=>{resolveClosed=resolve;rejectClosed=reject});void ready.catch(()=>{});void closed.catch(()=>{})
 const timeout=setTimeout(()=>{rejectReady(unavailable());ws.terminate()},90000)
 const notify=()=>{if(notified)return;notified=true;try{ports.closed()}catch{}}
 const send=(value:unknown,limit=maxMessageBytes)=>{const text=JSON.stringify(value);if(ended||ws.readyState!==WebSocket.OPEN||ws.bufferedAmount>4*maxMessageBytes||Buffer.byteLength(text)>limit)throw unavailable();ws.send(text)}
 const finish=()=>{ended=true;clearTimeout(timeout);signal.removeEventListener('abort',onAbort);for(const item of requests.values())item.abort();requests.clear();rejectReady(unavailable());if(!acknowledged)rejectClosed(new ExecutorError('executor/cleanup-unverified'));notify()}
 const close=():Promise<void>=>closePromise??=Promise.resolve().then(async()=>{
  for(const item of requests.values())item.abort();requests.clear()
  if(!ended){try{send({type:'close'})}catch{ws.terminate()}}
  const timer=setTimeout(()=>{rejectClosed(new ExecutorError('executor/cleanup-unverified'));ws.terminate()},15000)
  try{await closed}finally{clearTimeout(timer);ws.terminate();finish()}
 })
 const onAbort=()=>{void close().catch(()=>{})};signal.addEventListener('abort',onAbort,{once:true})
 const rpc=async(value:Record<string,unknown>)=>{
  if(typeof value.id!=='string'||requests.has(value.id)||requests.size>=16)throw unavailable()
  const id=value.id,stop=new AbortController();requests.set(id,stop)
  try{
   let result:unknown
   if(value.type==='check'){record(value,['type','id']);await ports.assertCurrent()}
   else{record(value,['type','id','request']);if(!ports.request)throw unavailable();const response=await ports.request(networkRequest(value.request),stop.signal);result=await responseToWire(response,stop.signal)}
   if(!stop.signal.aborted&&!ended&&requests.get(id)===stop)send({type:'reply',id,ok:true,...(result===undefined?{}:{value:result})})
  }catch{if(!stop.signal.aborted&&!ended&&requests.get(id)===stop)try{send({type:'reply',id,ok:false})}catch{ws.terminate()}}
  finally{if(requests.get(id)===stop)requests.delete(id)}
 }
 ws.on('open',()=>{try{signal.throwIfAborted();if(closePromise)throw unavailable();submitted=true;send({type:'open',program:programToWire(program)},maxProgramFrame)}catch{ws.terminate()}})
 ws.on('error',()=>{ws.terminate();finish()});ws.on('close',finish)
 ws.on('message',(data,binary)=>{
  try{
   if(binary||ended)throw unavailable();const value=record(JSON.parse(data.toString()),['type','id','containerId','request','message'])
   if(closePromise&&['check','network','message'].includes(value.type as string))return
   if(value.type==='ready'){record(value,['type','containerId']);if(id||typeof value.containerId!=='string'||!/^[a-f0-9]{64}$/.test(value.containerId))throw unavailable();id=value.containerId;clearTimeout(timeout);resolveReady();return}
   if(value.type==='check'||value.type==='network'){void rpc(value).catch(()=>ws.terminate());return}
   if(value.type==='cancel'){record(value,['type','id']);if(typeof value.id!=='string')throw unavailable();requests.get(value.id)?.abort();requests.delete(value.id);return}
   if(value.type==='message'&&id){record(value,['type','message']);ports.message(value.message);return}
   if(value.type==='closed'){record(value,['type']);acknowledged=true;resolveClosed();ws.close();finish();return}
   throw unavailable()
  }catch{ws.terminate();finish()}
 })
 try{await ready;signal.throwIfAborted();if(ended)throw unavailable();return {containerId:id,get closed(){return ended||!!closePromise},send:async message=>{signal.throwIfAborted();if(closePromise)throw unavailable();send({type:'message',message})},close}}
 catch{try{await close()}catch(error){if(submitted)throw error}throw unavailable()}
}
