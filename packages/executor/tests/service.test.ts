import test from 'node:test'
import assert from 'node:assert/strict'
import {mkdtemp,readFile,writeFile,lstat,rm} from 'node:fs/promises'
import {join} from 'node:path'
import {fileURLToPath} from 'node:url'
import {createHash,randomBytes,randomUUID} from 'node:crypto'
import {spawn,execFile} from 'node:child_process'
import {promisify} from 'node:util'
import {createServer,request} from 'node:http'
import {WebSocket} from 'ws'
import {executorRuntime,openExecutorProgram} from '../src/client.ts'
import {startExecutorService} from '../src/service.ts'
import {DockerEngine} from '../src/docker.ts'
import type {ContainerProgram,ExecutionPorts,RunningProgram} from '../src/index.ts'

const exec=promisify(execFile),main=fileURLToPath(new URL('../src/main.ts',import.meta.url))
const image=(await readFile(new URL('../../../Dockerfile',import.meta.url),'utf8')).match(/^FROM (\S+)/)![1]!
let engine:DockerEngine,socketPath:string
const setup=(async()=>{
 const host=process.env.DOCKER_HOST??(await exec('docker',['context','inspect','--format','{{.Endpoints.docker.Host}}'],{timeout:15000})).stdout.trim()
 assert.ok(host.startsWith('unix://'));socketPath=host.slice(7);engine=new DockerEngine(socketPath)
 if(!await engine.request('GET','/images/'+encodeURIComponent(image)+'/json',undefined,AbortSignal.timeout(15000),true))await exec('docker',['--host',host,'pull',image],{timeout:180000,maxBuffer:1024*1024})
})();void setup.catch(()=>{})
const hash=(value:string)=>createHash('sha256').update(value).digest('hex')
const source=String.raw`
let count=0;require('node:readline').createInterface({input:process.stdin}).on('line',async line=>{
 const message=JSON.parse(line);let result;
 if(message.method==='count')result={count:++count,pid:process.pid};
 else if(message.method==='fetch'){const response=await fetch(process.env.SERVICE_BASE+message.params.path,{method:'POST',headers:{authorization:'Bearer '+process.env.TEST_KEY},body:message.params.value});result={status:response.status,body:await response.text()};}
 else if(message.method==='stderr'){process.stderr.write(process.env.TEST_KEY);result='ok';}
 else if(message.method==='wait'){await new Promise(resolve=>setTimeout(resolve,200));result='late-result';}
 else return;
 process.stdout.write(JSON.stringify({jsonrpc:'2.0',id:message.id,result})+'\n');
});`
const spec=(key:string):ContainerProgram=>({isolationKey:hash(key),entry:'program.cjs',args:[],files:[{path:'program.cjs',content:Buffer.from(source)}],environment:{TEST_KEY:key},baseUrlVariable:'SERVICE_BASE'})
function peer(){
 let sequence=0,closed=0,resolveClosed=()=>{}
 const ended=new Promise<void>(resolve=>{resolveClosed=resolve}),pending=new Map<number,{resolve:(value:any)=>void;reject:(error:unknown)=>void;timer:ReturnType<typeof setTimeout>}>()
 const ports:Pick<ExecutionPorts,'message'|'closed'>={message(value){const row=value as {id:number;result:unknown},item=pending.get(row.id);if(item){pending.delete(row.id);clearTimeout(item.timer);item.resolve(row.result)}},closed(){closed++;resolveClosed();for(const item of pending.values()){clearTimeout(item.timer);item.reject(Error('closed'))}pending.clear()}}
 return {ports,ended,get closed(){return closed},async call(run:RunningProgram,method:string,params:unknown={}){
  const id=++sequence,result=new Promise<any>((resolve,reject)=>pending.set(id,{resolve,reject,timer:setTimeout(()=>{pending.delete(id);reject(Error('fixture timeout'))},15000)}));void result.catch(()=>{})
  try{await run.send({jsonrpc:'2.0',id,method,params})}catch(error){const item=pending.get(id);if(item){pending.delete(id);clearTimeout(item.timer);item.reject(error)}}return result
 }}
}
async function configuration(){
 await setup;const dir=await mkdtemp('/tmp/teloa-exec-'),installationId=randomUUID(),controlSocket=join(dir,'control.sock'),token=randomBytes(32).toString('hex'),tokenFile=join(dir,'token'),file=join(dir,'config.json')
 await writeFile(tokenFile,token,{mode:0o600});await writeFile(file,JSON.stringify({format:'teloa.executor-config/v1',socketPath,image,installationId,controlSocket,tokenFile}),{mode:0o600})
 return {dir,installationId,controlSocket,token,file,client:{controlSocket,token}}
}
function launch(file:string){
 const child=spawn(process.execPath,[main,file],{stdio:['ignore','pipe','pipe'],env:{PATH:process.env.PATH,NODE_NO_WARNINGS:'1'}})
 let stdout='',stderr='',resolveReady=()=>{},rejectReady=(error:unknown)=>{}
 const ready=new Promise<void>((resolve,reject)=>{resolveReady=resolve;rejectReady=reject}),timer=setTimeout(()=>rejectReady(Error('service readiness timeout')),20000)
 void ready.then(()=>clearTimeout(timer),()=>clearTimeout(timer))
 child.stdout.on('data',chunk=>{stdout+=chunk.toString();if(stdout.includes('{"ready":true,"protocol":"teloa.execution/v1"}'))resolveReady()});child.stderr.on('data',chunk=>{stderr+=chunk.toString()})
 const exited=new Promise<{code:number|null;signal:NodeJS.Signals|null}>((resolve,reject)=>{child.once('error',reject);child.once('exit',(code,signal)=>{rejectReady(Error('service exited before readiness'));resolve({code,signal})})});void exited.catch(rejectReady)
 return {ready,exited,get output(){return stdout+stderr},kill(){child.kill('SIGKILL')},async stop(){if(child.exitCode!==null||child.signalCode!==null)return exited;child.kill('SIGTERM');const deadline=setTimeout(()=>child.kill('SIGKILL'),20000);try{return await exited}finally{clearTimeout(deadline)}}}
}
const health=(config:Awaited<ReturnType<typeof configuration>>,headers:Record<string,string>={authorization:'Bearer '+config.token})=>new Promise<{status:number;body:string}>((resolve,reject)=>{
 const req=request({socketPath:config.controlSocket,path:'/v1/health',headers},response=>{let body='';response.on('data',chunk=>{body+=chunk});response.on('end',()=>resolve({status:response.statusCode!,body}))});req.on('error',reject);req.end()
})
async function gone(config:Awaited<ReturnType<typeof configuration>>){
 const filters=encodeURIComponent(JSON.stringify({label:['ai.teloa.executor.installation='+config.installationId]}))
 assert.deepEqual(await engine.request('GET','/containers/json?all=1&filters='+filters),[])
 assert.deepEqual((await engine.request('GET','/volumes?filters='+filters)).Volumes??[],[])
 assert.equal(await engine.request('GET','/containers/teloa-executor-lease-'+config.installationId+'/json',undefined,AbortSignal.timeout(15000),true),undefined)
}
async function until(check:()=>Promise<boolean>,ms=15000){
 const deadline=Date.now()+ms;while(!await check()){if(Date.now()>deadline)throw Error('observed state did not converge');await new Promise(resolve=>setTimeout(resolve,100))}
}
async function raw(config:Awaited<ReturnType<typeof configuration>>,headers:Record<string,string>,frame?:unknown){
 return new Promise<number>((resolve,reject)=>{
  const ws=new WebSocket('ws+unix:'+config.controlSocket+':/v1/executions',{headers,handshakeTimeout:5000}),timer=setTimeout(()=>{ws.terminate();reject(Error('raw peer timeout'))},5000)
  const end=(status:number)=>{clearTimeout(timer);resolve(status)}
  ws.on('unexpected-response',(_req,res)=>{res.resume();ws.terminate();end(res.statusCode!)});ws.on('error',()=>{});ws.on('open',()=>{if(frame!==undefined)ws.send(JSON.stringify(frame))});ws.on('close',()=>end(101))
 })
}

test('独立服务仅接受安装令牌和新协议，浏览器 Origin、无凭据和旧格式均不能创建工作容器',{timeout:240000},async()=>{
 const config=await configuration(),service=launch(config.file)
 try{
  await service.ready;const runtime=await executorRuntime(config.client,new AbortController().signal);assert.equal(runtime.platform,'linux');assert.ok(['x64','arm64'].includes(runtime.architecture));assert.equal(runtime.image,image);assert.deepEqual(await health(config),{status:200,body:JSON.stringify({ready:true,protocol:'teloa.execution/v1',runtime})});assert.equal((await lstat(config.controlSocket)).mode&0o777,0o600)
  assert.equal((await health(config,{})).status,401);assert.equal((await health(config,{authorization:'Bearer '+config.token,origin:'https://example.test'})).status,401)
  assert.equal(await raw(config,{}),401);assert.equal(await raw(config,{authorization:'Bearer '+config.token,origin:'https://example.test'}),401)
  assert.equal(await raw(config,{authorization:'Bearer '+config.token},{type:'open',program:{command:'node',args:['arbitrary.js']}}),101)
  const a=peer();await assert.rejects(openExecutorProgram({...config.client,token:'0'.repeat(64)},spec('synthetic-rejected'),{...a.ports,assertCurrent:async()=>{throw Error('must not be called')}},new AbortController().signal))
  const filters=encodeURIComponent(JSON.stringify({label:['ai.teloa.executor.installation='+config.installationId]}));assert.deepEqual(await engine.request('GET','/containers/json?all=1&filters='+filters),[])
 }finally{assert.equal((await service.stop()).code,0);await rm(config.dir,{recursive:true,force:true})}
 await gone(config)
})

test('跨进程通道复用同一实例、分开身份，并将 HTTP 与权限检查交回宿主；凭据不写服务输出',{timeout:240000},async()=>{
 const config=await configuration(),service=launch(config.file),a=peer(),b=peer();let checks=0,requests=0
 const upstream=createServer(async(req,res)=>{const chunks:Buffer[]=[];for await(const chunk of req)chunks.push(chunk as Buffer);assert.equal(req.headers.authorization,'Bearer synthetic-service-key');requests++;res.end(req.url+':'+Buffer.concat(chunks).toString())})
 await new Promise<void>(resolve=>upstream.listen(0,'127.0.0.1',resolve));const origin='http://127.0.0.1:'+(upstream.address() as {port:number}).port
 try{
  await service.ready
  const one=await openExecutorProgram(config.client,spec('synthetic-service-key'),{...a.ports,assertCurrent:async()=>{checks++},request:async(input,signal)=>{const url=new URL(input.path,origin);assert.equal(url.origin,origin);return fetch(url,{method:input.method,headers:input.headers,body:Buffer.from(input.body),signal,redirect:'manual'})}},new AbortController().signal)
  const first=await a.call(one,'count'),second=await a.call(one,'count');assert.equal(first.count,1);assert.equal(second.count,2);assert.equal(first.pid,second.pid)
  const two=await openExecutorProgram(config.client,spec('synthetic-another-identity'),{...b.ports,assertCurrent:async()=>{}},new AbortController().signal);assert.notEqual(one.containerId,two.containerId);assert.equal((await b.call(two,'count')).count,1)
  assert.deepEqual(await a.call(one,'fetch',{path:'/search',value:'payload'}),{status:200,body:'/search:payload'});assert.equal(requests,1);assert.ok(checks>6)
  assert.equal(await a.call(one,'stderr'),'ok');assert.ok(!service.output.includes('synthetic-service-key'));assert.ok(!service.output.includes(config.token))
  const closing=one.close();assert.equal(one.closed,true);await assert.rejects(one.send({jsonrpc:'2.0',id:900,method:'count'}));await closing;assert.equal(a.closed,1);assert.equal(await engine.request('GET','/containers/'+one.containerId+'/json',undefined,AbortSignal.timeout(15000),true),undefined)
  assert.equal((await b.call(two,'count')).count,2);await two.close()
 }finally{await service.stop();upstream.closeAllConnections();await new Promise<void>(resolve=>upstream.close(()=>resolve()));await rm(config.dir,{recursive:true,force:true})}
 await gone(config)
})

test('独占安装租约拒绝第二个服务，不清理仍工作的实例；其他安装独立运行',{timeout:240000},async()=>{
 const config=await configuration(),other=await configuration(),service=launch(config.file),another=launch(other.file),a=peer(),b=peer()
 try{
  await Promise.all([service.ready,another.ready])
  const one=await openExecutorProgram(config.client,spec('synthetic-first-service'),{...a.ports,assertCurrent:async()=>{}},new AbortController().signal)
  const second=launch(config.file);try{await assert.rejects(second.ready);assert.equal((await second.exited).code,1)}finally{await second.stop()}
  assert.equal((await a.call(one,'count')).count,1)
  const two=await openExecutorProgram(other.client,spec('synthetic-other-installation'),{...b.ports,assertCurrent:async()=>{}},new AbortController().signal)
  await service.stop();assert.equal((await b.call(two,'count')).count,1);await two.close();await gone(config)
 }finally{await service.stop();await another.stop();await rm(config.dir,{recursive:true,force:true});await rm(other.dir,{recursive:true,force:true})}
 await gone(other)
})

test('跨进程撤权拒绝晚到结果，取消中止在途 HTTP 并等待真实容器删除',{timeout:240000},async()=>{
 const config=await configuration(),service=launch(config.file),a=peer();let allowed=true,observed:AbortSignal|undefined,resolveEntered=()=>{},resolveReply=(value:Response)=>{}
 const entered=new Promise<void>(resolve=>{resolveEntered=resolve}),reply=new Promise<Response>(resolve=>{resolveReply=resolve})
 try{
  await service.ready
  const run=await openExecutorProgram(config.client,spec('synthetic-revocation'),{...a.ports,assertCurrent:async()=>{if(!allowed)throw Error('revoked')},request:async(_input,signal)=>{observed=signal;resolveEntered();return reply}},new AbortController().signal)
  const pending=a.call(run,'fetch',{path:'/slow',value:'input'});void pending.catch(()=>{});await entered;allowed=false;resolveReply(new Response('late-secret'));await assert.rejects(pending,/closed/);await run.close();assert.equal(a.closed,1)
  const b=peer(),stop=new AbortController();let enteredAgain=()=>{};const again=new Promise<void>(resolve=>{enteredAgain=resolve})
  const next=await openExecutorProgram(config.client,spec('synthetic-cancel'),{...b.ports,assertCurrent:async()=>{},request:async(_input,signal)=>{observed=signal;enteredAgain();return new Promise<Response>((_resolve,reject)=>signal.addEventListener('abort',()=>reject(Error('cancelled')),{once:true}))}},stop.signal)
  const cancelled=b.call(next,'fetch',{path:'/pending',value:'input'});void cancelled.catch(()=>{});await again;stop.abort();await assert.rejects(cancelled,/closed/);await next.close();assert.equal(observed!.aborted,true)
  assert.equal(await engine.request('GET','/containers/'+next.containerId+'/json',undefined,AbortSignal.timeout(15000),true),undefined)
 }finally{resolveReply(new Response(null));await service.stop();await rm(config.dir,{recursive:true,force:true})}
 await gone(config)
})

test('服务 SIGKILL 后连接不重放且清理状态未核验；重启持租约后回收旧容器和卷',{timeout:240000},async()=>{
 const config=await configuration(),service=launch(config.file),a=peer();let replacement:ReturnType<typeof launch>|undefined
 try{
  await service.ready
  const run=await openExecutorProgram(config.client,spec('synthetic-crash-recovery'),{...a.ports,assertCurrent:async()=>{}},new AbortController().signal)
  assert.equal((await a.call(run,'count')).count,1);const inspect=await engine.request('GET','/containers/'+run.containerId+'/json'),oldVolume=inspect.Mounts.find((mount:any)=>mount.Destination==='/bundle').Name
  service.kill();assert.equal((await service.exited).signal,'SIGKILL');await a.ended;await assert.rejects(run.close(),{code:'executor/cleanup-unverified'})
  await until(async()=>{const lease=await engine.request('GET','/containers/teloa-executor-lease-'+config.installationId+'/json',undefined,AbortSignal.timeout(15000),true);return !lease?.State?.Running})
  replacement=launch(config.file);await replacement.ready
  assert.equal(await engine.request('GET','/containers/'+run.containerId+'/json',undefined,AbortSignal.timeout(15000),true),undefined);assert.equal(await engine.request('GET','/volumes/'+oldVolume,undefined,AbortSignal.timeout(15000),true),undefined)
  const b=peer(),fresh=await openExecutorProgram(config.client,spec('synthetic-crash-recovery'),{...b.ports,assertCurrent:async()=>{}},new AbortController().signal)
  assert.notEqual(fresh.containerId,run.containerId);assert.equal((await b.call(fresh,'count')).count,1);assert.equal(a.closed,1);await fresh.close()
 }finally{await service.stop();await replacement?.stop();await rm(config.dir,{recursive:true,force:true})}
 await gone(config)
})

test('运行租约意外失效时服务终止全部实例并以失败状态退出',{timeout:240000},async()=>{
 const config=await configuration(),service=launch(config.file),a=peer()
 try{
  await service.ready;const run=await openExecutorProgram(config.client,spec('synthetic-lost-lease'),{...a.ports,assertCurrent:async()=>{}},new AbortController().signal)
  await engine.request('POST','/containers/teloa-executor-lease-'+config.installationId+'/kill')
  assert.equal((await service.exited).code,1);await a.ended;assert.equal(run.closed,true);await assert.rejects(run.send({jsonrpc:'2.0',id:1,method:'count'}));await run.close().catch(()=>{})
 }finally{await service.stop();await rm(config.dir,{recursive:true,force:true})}
 await gone(config)
})

test('创建回复丢失且 Docker 暂时无法删除时不返回清理成功，原实例保留核对后再释放',{timeout:240000},async()=>{
 const config=await configuration(),service=await startExecutorService({socketPath,image,installationId:config.installationId,...config.client}),original=DockerEngine.prototype.request,a=peer();let created=0,blocked=''
 DockerEngine.prototype.request=async function(...args:Parameters<DockerEngine['request']>){
  if(blocked&&args[0]==='DELETE'&&args[1].startsWith('/containers/'+blocked))throw Error('simulated Docker deletion outage')
  const value=await original.apply(this,args)
  if(args[0]==='POST'&&args[1].startsWith('/containers/create?name=teloa-exec-')&&(args[2] as {Labels?:Record<string,string>})?.Labels?.['ai.teloa.executor.installation']===config.installationId){created++;blocked=args[1].split('name=')[1]!;throw Error('reply lost after successful create')}
  return value
 }
 try{
  await assert.rejects(openExecutorProgram(config.client,spec('synthetic-unverified-create'),{...a.ports,assertCurrent:async()=>{}},new AbortController().signal),{code:'executor/cleanup-unverified'});assert.equal(created,1)
  assert.ok(await original.call(engine,'GET','/containers/'+blocked+'/json'));assert.equal(a.closed,1)
 }finally{DockerEngine.prototype.request=original;await service.close();await rm(config.dir,{recursive:true,force:true})}
 await gone(config)
})
