import {readFile} from 'node:fs/promises'
import {join} from 'node:path'
import {prepareExecutorInstallation,prepareExecutorImage,readExecutorInstallation,assertExecutorEngine} from './installation.ts'
import {startExecutorService} from './service.ts'
import {executorRuntime} from './client.ts'
import {recoverExecutorInstallation} from './recovery.ts'

const [directory,socketPath,mode,installationId]=process.argv.slice(2)
let service:Awaited<ReturnType<typeof startExecutorService>>|undefined,stopping=false
const stop=new AbortController(),terminate=()=>{stopping=true;stop.abort();void service?.close().catch(()=>{process.exitCode=1})}
process.once('SIGTERM',terminate);process.once('SIGINT',terminate);process.once('disconnect',terminate)
try{
 if(process.argv.length===4&&directory==='--health'&&socketPath){
  await executorRuntime({controlSocket:join(socketPath,'control.sock'),token:(await readFile(join(socketPath,'control.token'),'utf8')).trim()},AbortSignal.timeout(5000))
 }else if(process.argv.length===5&&directory==='--cleanup'&&socketPath&&mode){
  await recoverExecutorInstallation(socketPath,mode,AbortSignal.any([stop.signal,AbortSignal.timeout(60000)]))
  process.stdout.write('{"cleaned":true,"protocol":"teloa.execution/v1"}\n')
 }else{
  if(!directory||!socketPath||!['private','shared-group'].includes(mode??'')||process.argv.length<5||process.argv.length>6)throw Error()
  const config=await prepareExecutorInstallation(directory,socketPath,{...(installationId?{installationId}:{}),sharedGroup:mode==='shared-group'},stop.signal)
  await prepareExecutorImage(config,AbortSignal.any([stop.signal,AbortSignal.timeout(300000)]));stop.signal.throwIfAborted()
  const identity=await readExecutorInstallation(directory,config.installationId);if(!identity)throw Error();await assertExecutorEngine(identity,stop.signal)
  service=await startExecutorService(config)
  if(stopping)await service.close()
  else process.stdout.write('{"ready":true,"protocol":"teloa.execution/v1"}\n')
  await service.closed
  if(!stopping)process.exitCode=1
 }
}catch{if(!stopping||service){process.stderr.write('隔离执行器未就绪或清理未完成；请检查 Docker、固定镜像访问和本安装的控制目录。\n');process.exitCode=1}}finally{if(process.connected)process.disconnect()}
