import {randomUUID} from 'node:crypto'
import {DockerEngine} from './docker.ts'
import {acquireExecutorLease,removeAbandonedExecutions} from './lease.ts'
import {readExecutorInstallation,assertExecutorEngine,executorImage} from './installation.ts'
import {unavailable} from './protocol.ts'

/** 安装停止后的清理入口：不监听控制 socket、不运行业务程序、不重放调用。 */
export async function recoverExecutorInstallation(directory:string,installationId:string,signal:AbortSignal):Promise<void>{
 signal.throwIfAborted();const identity=await readExecutorInstallation(directory,installationId);if(!identity)return
 await assertExecutorEngine(identity,signal)
 const engine=new DockerEngine(identity.socketPath),lease=await acquireExecutorLease(engine,executorImage,installationId,()=>{})
 try{
  const assertCurrent=()=>{signal.throwIfAborted();lease.assertCurrent()}
  assertCurrent();await assertExecutorEngine(identity,signal)
  await removeAbandonedExecutions(engine,installationId,randomUUID(),assertCurrent)
  const filters=encodeURIComponent(JSON.stringify({label:['ai.teloa.executor.installation='+installationId]}))
  assertCurrent();const containers=await engine.request('GET','/containers/json?all=1&filters='+filters,undefined,signal)
  assertCurrent();const volumes=await engine.request('GET','/volumes?filters='+filters,undefined,signal)
  if(!Array.isArray(containers)||containers.length||!volumes||!Object.hasOwn(volumes,'Volumes')||!Array.isArray(volumes.Volumes??[])||(volumes.Volumes??[]).length)throw unavailable()
  await assertExecutorEngine(identity,signal);assertCurrent()
 }finally{await lease.release()}
 // 租约释放失败或引擎换代都不能成为已清理的回执。
 await assertExecutorEngine(identity,signal)
 if(await engine.request('GET','/containers/teloa-executor-lease-'+installationId+'/json',undefined,signal,true))throw unavailable()
}
