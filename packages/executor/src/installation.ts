import {constants} from 'node:fs'
import {chmod,lstat,mkdir,open,link,unlink,readdir} from 'node:fs/promises'
import {join,isAbsolute} from 'node:path'
import {randomBytes,randomUUID} from 'node:crypto'
import {controlPath,controlToken,record} from './wire.ts'
import {unavailable} from './protocol.ts'
import {DockerEngine} from './docker.ts'
import {createContainerExecutor} from './index.ts'
import type {ExecutorServiceOptions} from './service.ts'

export const executorImage='node:24-bookworm@sha256:6449e19d8184d84062525b6a7524def03146c2cb04a7f08b076680d0e8e4240a'
const uuid=(value:unknown):value is string=>typeof value==='string'&&/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/.test(value)
const engineIdentity=(value:unknown):value is string=>typeof value==='string'&&/^[A-Za-z0-9][A-Za-z0-9:._-]{7,255}$/.test(value)
export type ExecutorInstallation={format:'teloa.executor-installation/v1';installationId:string;token:string;socketPath:string;engineId:string}
const parseInstallation=(text:string):ExecutorInstallation=>{
 const value=record(JSON.parse(text),['format','installationId','token','socketPath','engineId'])
 if(value.format!=='teloa.executor-installation/v1'||!uuid(value.installationId)||typeof value.socketPath!=='string'||!isAbsolute(value.socketPath)||value.socketPath.includes('\0')||!engineIdentity(value.engineId))throw unavailable()
 controlToken(value.token as string);return value as ExecutorInstallation
}
async function readPrivate(path:string):Promise<string>{
 const file=await open(path,constants.O_RDONLY|constants.O_NOFOLLOW)
 try{const info=await file.stat();if(!info.isFile()||info.size>4096||info.mode&0o027||process.getuid&&info.uid!==process.getuid())throw unavailable();return await file.readFile('utf8')}finally{await file.close()}
}
async function createPrivate(path:string,text:string,mode:number):Promise<void>{
 const temporary=path+'.'+randomUUID()+'.tmp',file=await open(temporary,'wx',mode)
 try{
  try{await file.writeFile(text);await file.chmod(mode);await file.sync()}finally{await file.close()}
  try{await link(temporary,path)}catch(error){if((error as NodeJS.ErrnoException).code!=='EEXIST')throw error}
 }finally{await unlink(temporary)}
}
/** 新安装的控制身份单独持久保存；重启不轮换令牌，缺少投影文件可从同一原身份恢复。 */
export async function prepareExecutorInstallation(directory:string,socketPath:string,options:{installationId?:string;sharedGroup?:boolean}={},signal=AbortSignal.timeout(30000)):Promise<ExecutorServiceOptions>{
 const controlSocket=controlPath(join(directory,'control.sock')),sharedGroup=options.sharedGroup??false
 if(!isAbsolute(directory)||!isAbsolute(socketPath)||typeof sharedGroup!=='boolean'||options.installationId!==undefined&&!uuid(options.installationId))throw unavailable()
 await mkdir(directory,{recursive:true,mode:sharedGroup?0o750:0o700});const parent=await lstat(directory)
 if(!parent.isDirectory()||parent.isSymbolicLink()||parent.mode&0o022||process.getuid&&parent.uid!==process.getuid())throw unavailable()
 await chmod(directory,sharedGroup?0o750:0o700)
 const identityPath=join(directory,'installation.json'),tokenPath=join(directory,'control.token')
 let saved:string
 try{saved=await readPrivate(identityPath)}catch(error){
  if((error as NodeJS.ErrnoException).code!=='ENOENT')throw error
  // 没有原身份却有控制材料时不能猜测归属或静默接管。
  for(const path of [tokenPath,controlSocket]){const info=await lstat(path).catch(error=>{if((error as NodeJS.ErrnoException).code==='ENOENT')return;throw error});if(info)throw unavailable()}
  const info=await new DockerEngine(socketPath).request('GET','/info',undefined,signal)
  if(!engineIdentity(info?.ID))throw unavailable()
  await createPrivate(identityPath,JSON.stringify({format:'teloa.executor-installation/v1',installationId:options.installationId??randomUUID(),token:randomBytes(32).toString('hex'),socketPath,engineId:info.ID}),sharedGroup?0o640:0o600);saved=await readPrivate(identityPath)
 }
 const identity=parseInstallation(saved)
 if(identity.socketPath!==socketPath||options.installationId!==undefined&&identity.installationId!==options.installationId)throw unavailable()
 await assertExecutorEngine(identity,signal)
 const token=identity.token
 await createPrivate(tokenPath,token,sharedGroup?0o640:0o600)
 if((await readPrivate(tokenPath)).trim()!==token)throw unavailable()
 return {socketPath,image:executorImage,installationId:identity.installationId,controlSocket,token,sharedGroup}
}
/** 只读原安装身份，不使用当前 shell 的 Docker context，也不补写缺失或旧格式信息。 */
export async function readExecutorInstallation(directory:string,expectedId:string):Promise<ExecutorInstallation|undefined>{
 if(!isAbsolute(directory)||!uuid(expectedId))throw unavailable()
 const parent=await lstat(directory).catch(error=>{if((error as NodeJS.ErrnoException).code==='ENOENT')return;throw error})
 if(!parent)return
 if(!parent.isDirectory()||parent.isSymbolicLink()||parent.mode&0o022||process.getuid&&parent.uid!==process.getuid())throw unavailable()
 let text:string
 try{text=await readPrivate(join(directory,'installation.json'))}catch(error){if((error as NodeJS.ErrnoException).code==='ENOENT'&&(await readdir(directory)).length===0)return;throw error}
 const identity=parseInstallation(text);if(identity.installationId!==expectedId)throw unavailable();return identity
}
export async function assertExecutorEngine(identity:ExecutorInstallation,signal=AbortSignal.timeout(15000)):Promise<void>{
 const info=await new DockerEngine(identity.socketPath).request('GET','/info',undefined,signal)
 if(info?.ID!==identity.engineId)throw unavailable()
}
/** 只准备本发行固定的公开运行镜像，不读取用户 registry 凭据或接受业务包指定镜像。 */
export async function prepareExecutorImage(options:ExecutorServiceOptions,signal:AbortSignal):Promise<void>{
 signal.throwIfAborted();if(options.image!==executorImage)throw unavailable()
 const engine=new DockerEngine(options.socketPath)
 if(!await engine.request('GET','/images/'+encodeURIComponent(executorImage)+'/json',undefined,signal,true))await engine.pull(executorImage,signal)
 signal.throwIfAborted();await createContainerExecutor({socketPath:options.socketPath,image:options.image,installationId:options.installationId}).runtime();signal.throwIfAborted()
}
