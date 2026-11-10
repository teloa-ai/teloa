import {constants} from 'node:fs'
import {lstat,open} from 'node:fs/promises'
import {join} from 'node:path'
import {WorkError,type ApplicationExecutorStatus} from '@teloa/contract'
import type {ApplicationAccessService,ApplicationExecutionIdentity} from '@teloa/backend'
import {executorRuntime,type ExecutorClientOptions} from '@teloa/executor/client'
import {prepareApplicationProgram} from './application-program.ts'

/** 内部接口位置由安装目录固定，不接受模型、浏览器或业务包提供的 socket、令牌或程序路径。 */
export async function readApplicationExecutor(root:string):Promise<ExecutorClientOptions>{
 try{
  const directory=await lstat(join(root,'executor'));if(!directory.isDirectory()||directory.isSymbolicLink()||directory.mode&0o022)throw Error()
  const file=await open(join(root,'executor','control.token'),constants.O_RDONLY|constants.O_NOFOLLOW)
  try{const info=await file.stat();if(!info.isFile()||info.mode&0o027||info.size>128)throw Error();const token=(await file.readFile('utf8')).trim();if(!/^[a-f0-9]{64}$/.test(token))throw Error();return {controlSocket:join(root,'executor','control.sock'),token}}finally{await file.close()}
 }catch{throw new WorkError('teloa/dependency-unavailable','本地程序执行器尚未配置，请在运行节点完成隔离执行器准备。',{reason:'application-executor-unconfigured'})}
}
export async function applicationExecutorStatus(root:string):Promise<ApplicationExecutorStatus>{
 let options:ExecutorClientOptions
 try{options=await readApplicationExecutor(root)}catch{return {state:'unconfigured'}}
 try{await executorRuntime(options,AbortSignal.timeout(5000));return {state:'ready'}}catch{return {state:'unavailable'}}
}
export type ApplicationProgramProvider=(identity:ApplicationExecutionIdentity,signal:AbortSignal)=>Promise<{executor:ExecutorClientOptions;prepared:Awaited<ReturnType<typeof prepareApplicationProgram>>}>
export function createApplicationProgramProvider(owner:string,service:()=>Promise<ApplicationAccessService>,root:string,executor=()=>readApplicationExecutor(root)):ApplicationProgramProvider{return async(identity,signal)=>{
 signal.throwIfAborted();const api=await service(),source=await api.programSource(owner,identity),options=await executor(),runtime=await executorRuntime(options,signal)
 const prepared=await prepareApplicationProgram(root,source.definition,source.lockBytes,runtime,signal)
 await api.assertIdentity(owner,identity);signal.throwIfAborted();return {executor:options,prepared}
}}
