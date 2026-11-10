import {createHash} from 'node:crypto'
import {constants} from 'node:fs'
import {lstat,mkdir,open,readdir} from 'node:fs/promises'
import {isAbsolute,join} from 'node:path'
import {WorkError,readApplicationDefinition,readManagedPackageLock,type ApplicationDefinition} from '@teloa/contract'
import {programPath,type ProgramFile,type ContainerRuntime} from '@teloa/executor'
import {installLockedPackage,managedInstallTimeoutMs,serialInstall} from './managed-package-install.ts'

const fail=()=>new WorkError('teloa/dependency-unavailable','本地 MCP 程序或依赖未通过固定内容核验。',{reason:'application-program-unavailable'})
const digest=(value:Uint8Array|string)=>createHash('sha256').update(value).digest('hex')
/** 只准备代码数据，不运行依赖脚本；真正的程序启动仍须另经当前运行许可与隔离执行器。 */
export async function prepareApplicationProgram(root:string,definition:ApplicationDefinition,lockBytes:Uint8Array,runtime:ContainerRuntime,signal:AbortSignal,npmBin='npm'){
 const fixed=readApplicationDefinition(definition),capabilities=fixed.capabilities
 if(!isAbsolute(root)||capabilities.kind!=='mcp'||capabilities.transport!=='stdio'||!capabilities.program||runtime.kind!=='node'||runtime.platform!=='linux'||!['x64','arm64'].includes(runtime.architecture)||!/@sha256:[a-f0-9]{64}$/.test(runtime.image))throw fail()
 const program=capabilities.program,bytes=Buffer.from(lockBytes)
 if(bytes.length>8*1024*1024||digest(bytes)!==program.dependencyLock.sha256)throw fail()
 let lock:ReturnType<typeof readManagedPackageLock>;try{lock=readManagedPackageLock(JSON.parse(bytes.toString('utf8')),program)}catch{throw fail()}
 // 缓存只由完整程序描述、锁与容器镜像派生，不按包名覆盖；密钥、员工记忆及工作文件不进入这里。
 const key=digest(JSON.stringify({program,runtime,lock:program.dependencyLock.sha256})),parent=join(root,'application-programs'),dir=join(parent,key)
 signal.throwIfAborted();await mkdir(parent,{recursive:true,mode:0o700});const info=await lstat(parent)
 if(!info.isDirectory()||info.isSymbolicLink()||info.mode&0o022)throw fail()
 await serialInstall(async()=>{signal.throwIfAborted();await installLockedPackage(dir,program,lock,npmBin,managedInstallTimeoutMs,undefined,{platform:'linux',architecture:runtime.architecture,signal})})
 const files:ProgramFile[]=[];let total=0
 const walk=async(relative:string):Promise<void>=>{
  signal.throwIfAborted()
  for(const name of (await readdir(join(dir,relative))).sort()){
   if(relative.endsWith('node_modules')&&['.bin','.package-lock.json'].includes(name))continue
   const path=programPath(relative+'/'+name),absolute=join(dir,path),stat=await lstat(absolute)
   if(stat.isSymbolicLink())throw fail()
   if(stat.isDirectory()){await walk(path);continue}
   if(!stat.isFile()||files.length>=16000||(total+=stat.size)>120*1024*1024)throw fail()
   const file=await open(absolute,constants.O_RDONLY|constants.O_NOFOLLOW)
   try{const content=await file.readFile();if(content.length!==stat.size)throw fail();files.push({path,content})}finally{await file.close()}
  }
 }
 await walk('node_modules');signal.throwIfAborted()
 const entry=programPath('node_modules/'+program.package+'/'+program.bin)
 if(!files.some(file=>file.path===entry))throw fail()
 return {digest:key,entry,files,args:[...program.args]}
}
