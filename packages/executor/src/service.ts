import {createServer,type IncomingMessage} from 'node:http'
import {chmod,lstat,mkdir,unlink} from 'node:fs/promises'
import {dirname} from 'node:path'
import {randomUUID,timingSafeEqual} from 'node:crypto'
import {WebSocket,WebSocketServer} from 'ws'
import {createContainerExecutor,type ContainerExecutorOptions,type RunningProgram} from './index.ts'
import {DockerEngine} from './docker.ts'
import {acquireExecutorLease,removeAbandonedExecutions} from './lease.ts'
import {ExecutorError,unavailable,maxMessageBytes} from './protocol.ts'
import {controlPath,controlToken,executorRoute,maxProgramFrame,programFromWire,record,responseFromWire} from './wire.ts'

export type ExecutorServiceOptions=ContainerExecutorOptions&{controlSocket:string;token:string;sharedGroup?:boolean}

/** 仅宿主内部调用者能通过 Unix socket 和安装令牌连接；工作容器不挂载此 socket。 */
export async function startExecutorService(options:ExecutorServiceOptions){
 record(options,['socketPath','image','installationId','controlSocket','token','sharedGroup'])
 const path=controlPath(options.controlSocket),token=Buffer.from(controlToken(options.token)),sharedGroup=options.sharedGroup??false
 if(typeof sharedGroup!=='boolean')throw unavailable()
 const driver=createContainerExecutor({socketPath:options.socketPath,image:options.image,installationId:options.installationId}),engine=new DockerEngine(options.socketPath)
 const runtime=await driver.runtime()
 const wss=new WebSocketServer({noServer:true,perMessageDeflate:false,maxPayload:maxProgramFrame}),peers=new Set<()=>Promise<void>>()
 let ready=false,starting=true,closing:Promise<void>|undefined,lease:Awaited<ReturnType<typeof acquireExecutorLease>>|undefined,reaper:ReturnType<typeof setInterval>|undefined,sweeping=false,bound=false
 let resolveClosed=()=>{},rejectClosed=(_error:unknown)=>{}
 const closed=new Promise<void>((resolve,reject)=>{resolveClosed=resolve;rejectClosed=reject});void closed.catch(()=>{})
 const authorized=(request:IncomingMessage)=>{const value=request.headers.authorization;if(typeof value!=='string'||!value.startsWith('Bearer ')||request.headers.origin!==undefined)return false;const actual=Buffer.from(value.slice(7));return actual.length===token.length&&timingSafeEqual(actual,token)}
 const server=createServer({maxHeaderSize:8192,requestTimeout:10000,headersTimeout:10000},(req,res)=>{res.setHeader('cache-control','no-store');if(!authorized(req)){res.writeHead(401).end();return}if(ready&&req.method==='GET'&&req.url==='/v1/health'){res.writeHead(200,{'content-type':'application/json'}).end(JSON.stringify({ready:true,protocol:'teloa.execution/v1',runtime}));return}res.writeHead(404).end()})
 const close=():Promise<void>=>{if(closing)return closing;closing=Promise.resolve().then(async()=>{
  ready=false;clearInterval(reaper)
  try{await Promise.allSettled([...peers].map(finish=>finish()));await driver.dispose()}
  finally{for(const ws of wss.clients)ws.terminate();await new Promise<void>(resolve=>server.close(()=>resolve()));await new Promise<void>(resolve=>wss.close(()=>resolve()));await lease?.release();if(bound)await unlink(path).catch(()=>{})}
 });void closing.then(resolveClosed,rejectClosed);return closing}
 const accept=(ws:WebSocket)=>{
  const stop=new AbortController(),pending=new Map<string,{resolve:(v:unknown)=>void;reject:(e:unknown)=>void}>()
  let run:RunningProgram|undefined,opening:Promise<RunningProgram>|undefined,finishing:Promise<void>|undefined,commands=Promise.resolve(),queued=0,opened=false
  const first=setTimeout(()=>{void finish()},30000);first.unref()
  const send=(value:unknown)=>{const text=JSON.stringify(value);if(ws.readyState!==WebSocket.OPEN||ws.bufferedAmount>4*maxMessageBytes||Buffer.byteLength(text)>maxMessageBytes)throw unavailable();ws.send(text)}
  const finish=():Promise<void>=>finishing??=Promise.resolve().then(async()=>{
   clearTimeout(first);stop.abort();for(const item of pending.values())item.reject(unavailable());pending.clear()
   try{await opening?.catch(error=>{if(error instanceof ExecutorError&&error.code==='executor/cleanup-unverified')throw error});await commands.catch(()=>{});await run?.close();send({type:'closed'})}catch{try{send({type:'error'})}catch{}}
   finally{peers.delete(finish);ws.close();const timer=setTimeout(()=>ws.terminate(),1000);timer.unref()}
  })
  peers.add(finish)
  const rpc=(kind:'check'|'network',value?:unknown,signal=stop.signal)=>{
   const id=randomUUID(),cancel=AbortSignal.any([signal,stop.signal,AbortSignal.timeout(15000)])
   return new Promise<unknown>((resolve,reject)=>{
    if(cancel.aborted||pending.size>=16){reject(unavailable());return}
    const end=()=>{cancel.removeEventListener('abort',abort);pending.delete(id)},abort=()=>{end();try{send({type:'cancel',id})}catch{}reject(unavailable())}
    pending.set(id,{resolve:value=>{end();resolve(value)},reject:error=>{end();reject(error)}});cancel.addEventListener('abort',abort,{once:true})
    try{send({type:kind,id,...(kind==='network'?{request:value}:{})})}catch(error){end();reject(error)}
   })
  }
  ws.on('error',()=>{void finish()});ws.on('close',()=>{void finish()})
  ws.on('message',(data,binary)=>{
   try{
    if(binary||finishing)throw unavailable();const text=data.toString();if(opened&&Buffer.byteLength(text)>maxMessageBytes)throw unavailable()
    const value=record(JSON.parse(text),['type','program','id','ok','value','message'])
    if(!opened){
     record(value,['type','program']);if(value.type!=='open')throw unavailable();opened=true;clearTimeout(first)
     const program=programFromWire(value.program)
     opening=driver.open(program,{assertCurrent:async()=>{lease!.assertCurrent();await rpc('check');lease!.assertCurrent()},message:message=>send({type:'message',message}),closed:()=>{void finish()},request:async(request,signal)=>responseFromWire(await rpc('network',{...request,body:Buffer.from(request.body).toString('base64')},signal))},stop.signal)
     void opening.then(value=>{run=value;if(finishing)return;send({type:'ready',containerId:value.containerId})}).catch(()=>{void finish()});return
    }
    if(value.type==='reply'){record(value,['type','id','ok','value']);if(typeof value.id!=='string'||typeof value.ok!=='boolean')throw unavailable();const callback=pending.get(value.id);if(callback){if(value.ok)callback.resolve(value.value);else callback.reject(unavailable())}return}
    if(value.type==='close'){record(value,['type']);void finish();return}
    if(value.type==='message'&&run){record(value,['type','message']);if(++queued>32)throw unavailable();commands=commands.then(()=>run!.send(value.message)).finally(()=>{queued--});void commands.catch(()=>{void finish()});return}
    throw unavailable()
   }catch{void finish()}
  })
 }
 server.on('upgrade',(req,socket,head)=>{
  socket.on('error',()=>{})
  if(!ready||!authorized(req)||req.url!==executorRoute||peers.size>=16){socket.end('HTTP/1.1 401 Unauthorized\r\nConnection: close\r\n\r\n');socket.destroy();return}
  try{lease!.assertCurrent();wss.handleUpgrade(req,socket,head,accept)}catch{socket.destroy()}
 })
 try{
  lease=await acquireExecutorLease(engine,options.image,options.installationId,()=>{if(!starting)void close().catch(()=>{})})
  await removeAbandonedExecutions(engine,options.installationId,driver.instanceId,lease.assertCurrent)
  await mkdir(dirname(path),{recursive:true,mode:sharedGroup?0o750:0o700});const parent=await lstat(dirname(path));if(!parent.isDirectory()||parent.isSymbolicLink()||parent.mode&0o022||process.getuid&&parent.uid!==process.getuid())throw unavailable()
  const old=await lstat(path).catch(error=>{if((error as NodeJS.ErrnoException).code==='ENOENT')return undefined;throw error});if(old){if(!old.isSocket())throw unavailable();await unlink(path)}
  lease.assertCurrent();if(closing)throw unavailable()
  await new Promise<void>((resolve,reject)=>{server.once('error',reject);server.listen(path,()=>{server.removeListener('error',reject);resolve()})});bound=true;await chmod(path,sharedGroup?0o660:0o600);lease.assertCurrent();starting=false;ready=true
  server.on('error',()=>{void close().catch(()=>{})})
  reaper=setInterval(()=>{if(sweeping||!ready)return;sweeping=true;void removeAbandonedExecutions(engine,options.installationId,driver.instanceId,lease!.assertCurrent).catch(()=>{void close().catch(()=>{})}).finally(()=>{sweeping=false})},30000);reaper.unref()
  return {close,closed,get ready(){return ready},instanceId:driver.instanceId}
 }catch(error){await close();throw error}
}
