import {spawn} from 'node:child_process'
import {lstat,readFile} from 'node:fs/promises'
import {join} from 'node:path'
import {pathToFileURL} from 'node:url'
import {localDockerSocket} from './database.ts'
import {command} from './process.ts'
import type {InstallState} from './contracts.ts'

const unavailable=()=>Error('本地程序执行器未就绪；请用 teloa doctor 检查 Docker 与执行器状态。')
/** 与本次 supervisor 同生共停；只有这个可信子进程持有 Docker 配置，模型宿主不接收安装令牌。 */
export async function startInstallExecutor(state:InstallState,signal:AbortSignal,log:(line:string)=>void){
 signal.throwIfAborted();const socket=await localDockerSocket(signal);signal.throwIfAborted()
 const entry=join(state.layout.releaseRoot,'packages/executor/lib/managed-main.js'),info=await lstat(entry)
 if(!info.isFile()||info.isSymbolicLink())throw unavailable()
 const child=spawn(process.execPath,[entry,join(state.layout.runtimeRoot,'executor'),socket,'private',state.id],{cwd:state.layout.releaseRoot,env:{PATH:process.env.PATH,NODE_NO_WARNINGS:'1'},stdio:['ignore','pipe','pipe','ipc']})
 let stopping=false,settled=false,output='',stopPromise:Promise<void>|undefined,resolveReady=()=>{},rejectReady=(_error:unknown)=>{}
 const ready=new Promise<void>((resolve,reject)=>{resolveReady=resolve;rejectReady=reject});void ready.catch(()=>{})
 const exited=new Promise<number|null>(resolve=>{child.once('error',()=>{rejectReady(unavailable());resolve(null)});child.once('close',code=>{clearTimeout(timer);signal.removeEventListener('abort',abort);rejectReady(unavailable());if(!stopping)log('本地程序执行器已停止；应用不回退到宿主执行。\n');resolve(code)})})
 const stop=():Promise<void>=>stopPromise??=(async()=>{
  stopping=true;clearTimeout(timer);rejectReady(unavailable())
  if(child.exitCode===null&&child.signalCode===null)child.kill('SIGTERM')
  const stopTimer=setTimeout(()=>child.kill('SIGKILL'),30000)
  try{if(await exited!==0||child.signalCode!==null)throw Error('执行器未完成正常清理，请检查 Docker 中本安装的残留实例。')}finally{clearTimeout(stopTimer)}
 })()
 const abort=()=>{void stop().catch(()=>{})},timer=setTimeout(()=>{rejectReady(unavailable());void stop().catch(()=>{})},310000);timer.unref()
 signal.addEventListener('abort',abort,{once:true});if(signal.aborted)abort()
 child.stdout!.on('data',(chunk:Buffer)=>{if(settled)return;output+=chunk.toString('utf8');if(output.length>4096){settled=true;rejectReady(unavailable());void stop().catch(()=>{});return}if(output.includes('\n')){settled=true;try{const value=JSON.parse(output.trim());if(value.ready!==true||value.protocol!=='teloa.execution/v1'||Object.keys(value).length!==2)throw Error();clearTimeout(timer);resolveReady();log('本地程序执行器已就绪。\n')}catch{rejectReady(unavailable());void stop().catch(()=>{})}}})
 child.stderr!.on('data',()=>{})
 return {ready,stop,exited}
}
/** 只读诊断，不创建目录、启动进程或拉取镜像。 */
export async function installExecutorStatus(state:InstallState):Promise<'ready'|'unconfigured'|'unavailable'>{
 const directory=join(state.layout.runtimeRoot,'executor');let token:string
 try{const parent=await lstat(directory),info=await lstat(join(directory,'control.token'));if(!parent.isDirectory()||parent.isSymbolicLink()||parent.mode&0o022||!info.isFile()||info.isSymbolicLink()||info.mode&0o027||info.size>128)throw Error();token=(await readFile(join(directory,'control.token'),'utf8')).trim();if(!/^[a-f0-9]{64}$/.test(token))throw Error()}catch{return 'unconfigured'}
 try{const client=await import(pathToFileURL(join(state.layout.releaseRoot,'packages/executor/lib/client.js')).href);await client.executorRuntime({controlSocket:join(directory,'control.sock'),token},AbortSignal.timeout(5000));return 'ready'}catch{return 'unavailable'}
}
/** 不依赖进程是否存在来猜清理结果；异常退出后的 stop 同样取得真实引擎的独占租约并核对资源。 */
export async function finishInstallExecutor(state:InstallState):Promise<void>{
 const directory=join(state.layout.runtimeRoot,'executor'),entry=join(state.layout.releaseRoot,'packages/executor/lib/managed-main.js')
 const parent=await lstat(directory).catch(error=>{if((error as NodeJS.ErrnoException).code==='ENOENT')return;throw error});if(!parent)return
 const info=await lstat(entry);if(!info.isFile()||info.isSymbolicLink())throw unavailable()
 const result=await command(process.execPath,[entry,'--cleanup',directory,state.id],{cwd:state.layout.releaseRoot,env:{PATH:process.env.PATH,NODE_NO_WARNINGS:'1'},timeout:75000})
 try{const value=JSON.parse(result.stdout);if(result.code!==0||value.cleaned!==true||value.protocol!=='teloa.execution/v1'||Object.keys(value).length!==2)throw Error()}catch{throw Error('本安装的执行器清理尚未确认；请恢复原 Docker 引擎后重试 teloa stop，勿切换安装身份。')}
}
