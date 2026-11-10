import {readFile,lstat} from 'node:fs/promises'
import {isAbsolute} from 'node:path'
import {startExecutorService,type ExecutorServiceOptions} from './service.ts'
import {record,controlToken} from './wire.ts'
import {unavailable} from './protocol.ts'

try{
 const path=process.argv[2];if(!path||process.argv.length!==3||!isAbsolute(path))throw unavailable()
 const raw=record(JSON.parse(await readFile(path,'utf8')),['format','socketPath','image','installationId','controlSocket','tokenFile','sharedGroup'])
 if(raw.format!=='teloa.executor-config/v1'||typeof raw.tokenFile!=='string'||!isAbsolute(raw.tokenFile))throw unavailable()
 const info=await lstat(raw.tokenFile);if(!info.isFile()||info.isSymbolicLink()||info.mode&0o007||info.mode&0o022)throw unavailable()
 const token=controlToken((await readFile(raw.tokenFile,'utf8')).trim()),{format:_,tokenFile:__,...config}=raw
 const service=await startExecutorService({...config,token} as ExecutorServiceOptions)
 process.stdout.write('{"ready":true,"protocol":"teloa.execution/v1"}\n')
 let stopping=false;const stop=()=>{if(stopping)return;stopping=true;void service.close().catch(()=>{})}
 void service.closed.then(()=>process.exit(stopping?0:1),()=>process.exit(1))
 process.on('SIGTERM',stop);process.on('SIGINT',stop)
}catch{process.stderr.write('隔离执行器启动失败；请检查本安装的配置、Docker 和现存实例。\n');process.exitCode=1}
