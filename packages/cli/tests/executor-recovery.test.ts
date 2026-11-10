import test from 'node:test'
import assert from 'node:assert/strict'
import {mkdtemp,mkdir,readFile,writeFile,rm,symlink} from 'node:fs/promises'
import {join,dirname} from 'node:path'
import {fileURLToPath} from 'node:url'
import {randomUUID} from 'node:crypto'
import {spawn,execFile} from 'node:child_process'
import {promisify} from 'node:util'
import {createServer,request} from 'node:http'
import {connect,type Socket} from 'node:net'
import {resolveLayout} from '../src/layout.ts'
import {writeInstall,readInstall} from '../src/state.ts'
import {stopService} from '../src/service.ts'
import {finishInstallExecutor} from '../src/executor.ts'
import {openExecutorProgram} from '../../executor/src/client.ts'
import {DockerEngine} from '../../executor/src/docker.ts'
import {readExecutorInstallation,executorImage} from '../../executor/src/installation.ts'
import {recoverExecutorInstallation} from '../../executor/src/recovery.ts'
import type {InstallState} from '../src/contracts.ts'

const root=fileURLToPath(new URL('../../../',import.meta.url)),exec=promisify(execFile)
const host=process.env.DOCKER_HOST??(await exec('docker',['context','inspect','--format','{{.Endpoints.docker.Host}}'])).stdout.trim()
assert.ok(host.startsWith('unix://'));const socketPath=host.slice(7),engine=new DockerEngine(socketPath)
async function until(check:()=>Promise<boolean>){const until=Date.now()+20000;while(!await check()){assert.ok(Date.now()<until,'执行器状态未在期限内收敛');await new Promise(resolve=>setTimeout(resolve,100))}}
const filter=(id:string)=>encodeURIComponent(JSON.stringify({label:['ai.teloa.executor.installation='+id]}))
async function gone(id:string){assert.deepEqual(await engine.request('GET','/containers/json?all=1&filters='+filter(id)),[]);assert.deepEqual((await engine.request('GET','/volumes?filters='+filter(id))).Volumes??[],[]);assert.equal(await engine.request('GET','/containers/teloa-executor-lease-'+id+'/json',undefined,AbortSignal.timeout(5000),true),undefined)}
async function fixture(t:{after:(fn:()=>Promise<void>)=>unknown},socket=socketPath){
 if(!await engine.request('GET','/images/'+encodeURIComponent(executorImage)+'/json',undefined,AbortSignal.timeout(15000),true))await exec('docker',['--host',host,'pull',executorImage],{timeout:180000,maxBuffer:1024*1024})
 const home=await mkdtemp('/tmp/teloa-rcv-'),layout=await resolveLayout({home,version:'0.2.31'}),state:InstallState={schema:'teloa.install/v1',id:randomUUID(),version:'0.2.31',phase:'failed',port:65498,layout,database:{kind:'existing',configFile:join(home,'missing-database.json')}}
 await mkdir(dirname(layout.releaseRoot),{recursive:true});await symlink(root,layout.releaseRoot);await writeInstall(state)
 const directory=join(layout.runtimeRoot,'executor'),child=spawn(process.execPath,[join(layout.releaseRoot,'packages/executor/lib/managed-main.js'),directory,socket,'private',state.id],{stdio:['ignore','pipe','pipe'],env:{PATH:process.env.PATH,NODE_NO_WARNINGS:'1'}})
 const closed=new Promise<void>(resolve=>child.once('close',()=>resolve()));child.stderr.resume()
 const stop=async(signal:NodeJS.Signals='SIGTERM')=>{if(child.exitCode===null&&child.signalCode===null)child.kill(signal);await closed}
 t.after(async()=>{await stop();await until(async()=>!(await engine.request('GET','/containers/teloa-executor-lease-'+state.id+'/json',undefined,AbortSignal.timeout(5000),true))?.State?.Running);await recoverExecutorInstallation(directory,state.id,AbortSignal.timeout(30000));await gone(state.id);await rm(home,{recursive:true,force:true})})
 await new Promise<void>((resolve,reject)=>{let output='';const timer=setTimeout(()=>reject(Error('执行器未就绪')),30000);child.stdout.on('data',chunk=>{output+=chunk;if(output.includes('"ready":true')){clearTimeout(timer);resolve()}});child.once('error',reject);child.once('close',()=>{clearTimeout(timer);reject(Error('执行器提前退出'))})})
 const identity=await readExecutorInstallation(directory,state.id);assert.ok(identity)
 let result:(value:any)=>void=()=>{},sequence=0
 const program=await openExecutorProgram({controlSocket:join(directory,'control.sock'),token:identity.token},{isolationKey:state.id.replaceAll('-','')+'a'.repeat(32),entry:'main.cjs',args:[],environment:{},files:[{path:'main.cjs',content:Buffer.from("let count=0;require('node:readline').createInterface({input:process.stdin}).on('line',line=>{const m=JSON.parse(line);console.log(JSON.stringify({jsonrpc:'2.0',id:m.id,result:++count}))})")}]},{assertCurrent:async()=>{},message:value=>result(value),closed:()=>{}},AbortSignal.timeout(30000))
 const call=()=>new Promise<number>((resolve,reject)=>{const id=++sequence,timer=setTimeout(()=>reject(Error('程序没有返回')),10000);result=value=>{if(value.id===id){clearTimeout(timer);resolve(value.result)}};void program.send({jsonrpc:'2.0',id,method:'count'}).catch(reject)})
 return {state,directory,identity,stop,call,containerId:program.containerId}
}

test('停止拒绝活跃租约；服务 SIGKILL 后实际回收残留，其他安装继续工作，重复停止仍核对真实资源',{timeout:300000},async t=>{
 const first=await fixture(t),other=await fixture(t)
 assert.equal(await first.call(),1);assert.equal(await other.call(),1)
 await assert.rejects(stopService(first.state),/清理尚未确认/);assert.equal((await readInstall(first.state.layout))!.phase,'failed');assert.equal(await first.call(),2)
 await first.stop('SIGKILL');await until(async()=>!(await engine.request('GET','/containers/teloa-executor-lease-'+first.state.id+'/json',undefined,AbortSignal.timeout(5000),true))?.State?.Running)
 assert.ok((await engine.request('GET','/containers/json?all=1&filters='+filter(first.state.id))).length>0,'确认保留真实残留后再验收恢复')
 const previous=process.env.DOCKER_HOST;process.env.DOCKER_HOST='unix:///wrong-current-context.sock'
 try{await stopService(first.state)}finally{if(previous===undefined)delete process.env.DOCKER_HOST;else process.env.DOCKER_HOST=previous}
 assert.equal((await readInstall(first.state.layout))!.phase,'stopped');await gone(first.state.id);assert.equal(await other.call(),2)
 await stopService((await readInstall(first.state.layout))!);await gone(first.state.id)
 assert.deepEqual(await readExecutorInstallation(first.directory,first.state.id),first.identity)
})

async function dockerProxy(t:{after:(fn:()=>Promise<void>)=>unknown}){
 const directory=await mkdtemp('/tmp/teloa-rcv-proxy-'),socket=join(directory,'engine.sock'),fault={engine:false,deletion:false,deletionId:'',volumes:false},requests:string[]=[],peers=new Set<Socket>()
 const server=createServer((req,res)=>{
  requests.push(req.method+' '+req.url)
  if(fault.engine&&req.url==='/v1.45/info'){res.end(JSON.stringify({ID:'different-engine-identity'}));return}
  if(fault.volumes&&req.url?.startsWith('/v1.45/volumes?')){res.end('{}');return}
  if(fault.deletion&&req.method==='DELETE'&&req.url?.startsWith('/v1.45/containers/'+fault.deletionId+'?')){res.writeHead(503).end('{}');return}
  const upstream=request({socketPath,path:req.url,method:req.method,headers:req.headers},response=>{res.writeHead(response.statusCode!,response.headers);response.pipe(res)})
  upstream.on('error',()=>res.destroy());req.pipe(upstream)
 })
 server.on('connection',socket=>{peers.add(socket);socket.on('close',()=>peers.delete(socket))})
 server.on('upgrade',(req,socket,head)=>{const upstream=connect({path:socketPath},()=>{upstream.write(req.method+' '+req.url+' HTTP/1.1\r\n'+Object.entries(req.headers).map(([key,value])=>key+': '+value).join('\r\n')+'\r\n\r\n');if(head.length)upstream.write(head);socket.pipe(upstream).pipe(socket)});upstream.on('error',()=>socket.destroy());socket.on('error',()=>upstream.destroy());socket.on('close',()=>upstream.destroy())})
 await new Promise<void>(resolve=>server.listen(socket,resolve))
 t.after(async()=>{for(const socket of peers)socket.destroy();await new Promise<void>(resolve=>server.close(()=>resolve()));await rm(directory,{recursive:true,force:true})})
 return {socket,fault,requests}
}

test('引擎身份变化及 Docker 删除故障不能写停止状态，恢复后只清理同一安装而不重跑程序',{timeout:300000},async t=>{
 const proxy=await dockerProxy(t)
 await t.test('实际 Docker 故障恢复',async inner=>{
 const local=await fixture(inner,proxy.socket);assert.equal(await local.call(),1)
 try{
  await local.stop('SIGKILL');await until(async()=>!(await engine.request('GET','/containers/teloa-executor-lease-'+local.state.id+'/json',undefined,AbortSignal.timeout(5000),true))?.State?.Running)
  const before=await readFile(join(local.state.layout.instanceRoot,'state.json'),'utf8'),start=proxy.requests.length
  proxy.fault.engine=true;await assert.rejects(stopService(local.state),/清理尚未确认/);assert.equal(proxy.requests.slice(start).some(row=>row.startsWith('DELETE')),false)
  proxy.fault.engine=false;proxy.fault.deletionId=local.containerId;proxy.fault.deletion=true
  for(let attempt=0;attempt<2;attempt++){await assert.rejects(stopService(local.state),/清理尚未确认/);assert.equal(await readFile(join(local.state.layout.instanceRoot,'state.json'),'utf8'),before)}
  proxy.fault.deletion=false;proxy.fault.volumes=true;await assert.rejects(stopService(local.state),/清理尚未确认/);assert.equal(await readFile(join(local.state.layout.instanceRoot,'state.json'),'utf8'),before)
  proxy.fault.volumes=false;await stopService(local.state);await gone(local.state.id)
  assert.equal((await readInstall(local.state.layout))!.phase,'stopped');assert.equal(proxy.requests.slice(start).some(row=>row.startsWith('POST /v1.45/containers/create?name=teloa-exec-')),false)
 }finally{proxy.fault.engine=false;proxy.fault.deletion=false;proxy.fault.volumes=false;await until(async()=>!(await engine.request('GET','/containers/teloa-executor-lease-'+local.state.id+'/json',undefined,AbortSignal.timeout(5000),true))?.State?.Running);await recoverExecutorInstallation(local.directory,local.state.id,AbortSignal.timeout(30000))}
 })
})

test('缺失或损坏安装身份时停止不猜测引擎、不改写状态，也不删除控制现场',{timeout:300000},async t=>{
 const local=await fixture(t);await local.stop();const path=join(local.directory,'installation.json'),identity=await readFile(path)
 try{await writeFile(path,'{}');await assert.rejects(finishInstallExecutor(local.state));await assert.rejects(stopService(local.state));assert.equal((await readInstall(local.state.layout))!.phase,'failed');assert.equal(await readFile(path,'utf8'),'{}')}
 finally{await writeFile(path,identity)}
})
