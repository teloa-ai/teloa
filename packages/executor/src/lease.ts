import {randomUUID} from 'node:crypto'
import type {Duplex} from 'node:stream'
import {DockerEngine} from './docker.ts'
import {ExecutorError,unavailable} from './protocol.ts'

const installationLabel='ai.teloa.executor.installation',leaseLabel='ai.teloa.executor.lease',ownerLabel='ai.teloa.executor.lease-owner'
const heartbeatProgram="let timer;const reset=()=>{clearTimeout(timer);timer=setTimeout(()=>process.exit(1),10000)};process.stdin.on('data',reset);process.stdin.on('end',()=>process.exit(0));process.stdin.on('error',()=>process.exit(1));reset();"

/** Docker 中唯一命名的心跳进程跨服务进程／PID 命名空间仲裁；不从本机 PID 猜另一部署是否还存活。 */
export async function acquireExecutorLease(engine:DockerEngine,image:string,installationId:string,lost:()=>void){
 const name='teloa-executor-lease-'+installationId,owner=randomUUID(),labels={[leaseLabel]:installationId,[ownerLabel]:owner}
 let id='',socket:Duplex|undefined,timer:ReturnType<typeof setInterval>|undefined,released=false,live=false
 const stop=new AbortController()
 const fail=()=>{if(released||!live)return;live=false;clearInterval(timer);lost()}
 const previous=await engine.request('GET','/containers/'+name+'/json',undefined,AbortSignal.timeout(15000),true)
 if(previous){
  if(previous.Config?.Labels?.[leaseLabel]!==installationId)throw unavailable()
  if(previous.State?.Running||previous.State?.Restarting||previous.State?.Status==='created'&&Date.now()-Date.parse(previous.Created)<60000)throw new ExecutorError('executor/already-running')
  await engine.request('DELETE','/containers/'+previous.Id+'?force=1&v=1')
 }
 const release=async()=>{
  released=true;live=false;clearInterval(timer);socket?.destroy();stop.abort()
  const current=await engine.request('GET','/containers/'+(id||name)+'/json',undefined,AbortSignal.timeout(15000),true)
  if(current){if(current.Config?.Labels?.[ownerLabel]!==owner)return;await engine.request('DELETE','/containers/'+current.Id+'?force=1&v=1')}
 }
 try{
  const created=await engine.request('POST','/containers/create?name='+name,{Image:image,User:'1000:1000',Entrypoint:['/usr/local/bin/node','-e',heartbeatProgram],Cmd:[],OpenStdin:true,StdinOnce:true,AttachStdin:true,AttachStdout:true,AttachStderr:true,Tty:false,NetworkDisabled:true,Labels:labels,Healthcheck:{Test:['NONE']},HostConfig:{NetworkMode:'none',ReadonlyRootfs:true,CapDrop:['ALL'],SecurityOpt:['no-new-privileges:true'],Memory:128*1024*1024,MemorySwap:128*1024*1024,NanoCpus:100_000_000,PidsLimit:16,LogConfig:{Type:'none'},RestartPolicy:{Name:'no'}}})
  if(typeof created?.Id!=='string'||!/^[a-f0-9]{64}$/.test(created.Id))throw unavailable();id=created.Id
  const attached=await engine.attach(id,stop.signal);socket=attached.socket;socket.on('data',()=>{});socket.on('error',fail);socket.on('close',fail)
  await engine.request('POST','/containers/'+id+'/start');live=true
  const beat=()=>{if(!live||released)return;if(!socket||socket.destroyed||socket.writableLength>1024){fail();return}socket.write('alive\n')}
  beat();timer=setInterval(beat,2000);timer.unref()
  const current=await engine.request('GET','/containers/'+id+'/json');if(!live||!current.State?.Running)throw unavailable()
  return {assertCurrent:()=>{if(!live||released||socket?.destroyed)throw unavailable()},release}
 }catch(error){await release();throw error}
}

/** 只能在持有本安装独占租约时调用；只回收其他执行器代次的资源，不触碰当前运行。 */
export async function removeAbandonedExecutions(engine:DockerEngine,installationId:string,currentInstance:string,assertLease:()=>void){
 assertLease();const filters=encodeURIComponent(JSON.stringify({label:[installationLabel+'='+installationId]}))
 const containers=await engine.request('GET','/containers/json?all=1&filters='+filters)
 for(const container of containers){
  assertLease();if(container.Labels?.[installationLabel]!==installationId||!container.Labels?.['ai.teloa.executor']||container.Labels['ai.teloa.executor']===currentInstance)continue
  await engine.request('DELETE','/containers/'+container.Id+'?force=1&v=1')
 }
 const volumes=await engine.request('GET','/volumes?filters='+filters)
 for(const volume of volumes.Volumes??[]){
  assertLease();if(volume.Labels?.[installationLabel]!==installationId||!volume.Labels?.['ai.teloa.executor']||volume.Labels['ai.teloa.executor']===currentInstance)continue
  await engine.request('DELETE','/volumes/'+encodeURIComponent(volume.Name))
 }
 assertLease()
}
