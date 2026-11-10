import test from 'node:test'
import assert from 'node:assert/strict'
import {mkdtemp,readFile,writeFile,mkdir,rm,lstat,access,chmod} from 'node:fs/promises'
import {join} from 'node:path'
import {fileURLToPath} from 'node:url'
import {randomUUID} from 'node:crypto'
import {spawn,execFile} from 'node:child_process'
import {promisify} from 'node:util'
import {startInstallExecutor,installExecutorStatus} from '../src/executor.ts'
import {copyBackupData,restorableRuntimeFiles} from '../src/maintenance.ts'
import {openExecutorProgram} from '../../executor/src/client.ts'
import {DockerEngine} from '../../executor/src/docker.ts'
import type {InstallState} from '../src/contracts.ts'

const root=fileURLToPath(new URL('../../../',import.meta.url)),exec=promisify(execFile)
const fixture=async(t:{after:(action:()=>Promise<unknown>)=>unknown})=>{const home=await mkdtemp('/tmp/teloa-cli-executor-');t.after(()=>rm(home,{recursive:true,force:true}));return {schema:'teloa.install/v1',id:randomUUID(),version:'0.2.31',port:3100,database:{kind:'existing',configFile:join(home,'unused')},phase:'prepared',layout:{home,releaseRoot:root,instanceRoot:home,dshHome:join(home,'dsh'),runtimeRoot:home,workspaceRoot:join(home,'workspace')}} as InstallState}
const socket=async()=>{const host=process.env.DOCKER_HOST??(await exec('docker',['context','inspect','--format','{{.Endpoints.docker.Host}}'])).stdout.trim();assert.ok(host.startsWith('unix://'));return host.slice(7)}
async function gone(state:InstallState){const engine=new DockerEngine(await socket()),filters=encodeURIComponent(JSON.stringify({label:['ai.teloa.executor.installation='+state.id]}));assert.deepEqual(await engine.request('GET','/containers/json?all=1&filters='+filters),[]);assert.deepEqual((await engine.request('GET','/volumes?filters='+filters)).Volumes??[],[]);assert.equal(await engine.request('GET','/containers/teloa-executor-lease-'+state.id+'/json',undefined,AbortSignal.timeout(15000),true),undefined)}

test('CLI 管理真实执行器进程，准备与重启沿用身份，受控调用可用，停止清理本安装实例',{timeout:360000},async t=>{
 const state=await fixture(t),lines:string[]=[],signal=new AbortController();assert.equal(await installExecutorStatus(state),'unconfigured');await assert.rejects(access(join(state.layout.runtimeRoot,'executor')))
 let running=await startInstallExecutor(state,signal.signal,line=>lines.push(line));t.after(async()=>{await running.stop();await gone(state)})
 await running.ready;assert.equal(await installExecutorStatus(state),'ready');const token=await readFile(join(state.layout.runtimeRoot,'executor/control.token'),'utf8'),controlSocket=join(state.layout.runtimeRoot,'executor/control.sock')
 let resolveMessage:(value:unknown)=>void=()=>{};const answer=new Promise(resolve=>{resolveMessage=resolve})
 const program=await openExecutorProgram({controlSocket,token},{isolationKey:'a'.repeat(64),files:[{path:'main.cjs',content:Buffer.from("require('node:readline').createInterface({input:process.stdin}).on('line',line=>{const m=JSON.parse(line);console.log(JSON.stringify({jsonrpc:'2.0',id:m.id,result:{uid:process.getuid(),socket:require('node:fs').existsSync('/var/run/docker.sock')}}))})")}],entry:'main.cjs',args:[],environment:{}},{assertCurrent:async()=>{},message:resolveMessage,closed:()=>{}},AbortSignal.timeout(120000))
 await program.send({jsonrpc:'2.0',id:1,method:'probe'});assert.deepEqual(await answer,{jsonrpc:'2.0',id:1,result:{uid:1000,socket:false}})
 await running.stop();assert.equal(await installExecutorStatus(state),'unavailable');await gone(state)
 running=await startInstallExecutor(state,signal.signal,line=>lines.push(line));await running.ready;assert.equal(await readFile(join(state.layout.runtimeRoot,'executor/control.token'),'utf8'),token);signal.abort();await running.stop();await gone(state)
 assert.ok(lines.some(line=>line.includes('已就绪')));assert.ok(!lines.join('').includes(token));assert.equal((await lstat(join(state.layout.runtimeRoot,'executor/control.token'))).mode&0o777,0o600)
})

test('真实父 supervisor 被杀后 IPC 断开会关闭执行器，不留下活动租约',{timeout:360000},async t=>{
 const state=await fixture(t),script=join(state.layout.home,'parent.mjs')
 await writeFile(script,`import {startInstallExecutor} from ${JSON.stringify(new URL('../src/executor.ts',import.meta.url).href)};const running=await startInstallExecutor(${JSON.stringify(state)},new AbortController().signal,()=>{});await running.ready;console.log('ready');await running.exited;`)
 const child=spawn(process.execPath,[script],{env:{...process.env,NODE_NO_WARNINGS:'1'},stdio:['ignore','pipe','pipe']});t.after(()=>{child.kill('SIGKILL');return Promise.resolve()})
 await new Promise<void>((resolve,reject)=>{let text='';child.stdout.on('data',chunk=>{text+=chunk;if(text.includes('ready'))resolve()});child.once('error',reject);child.once('exit',()=>reject(Error('父进程未准备成功')))})
 child.kill('SIGKILL');await new Promise<void>(resolve=>child.once('close',()=>resolve()))
 const until=Date.now()+20000;while(await installExecutorStatus(state)==='ready'){if(Date.now()>until)assert.fail('父进程消失后执行器仍活跃');await new Promise(resolve=>setTimeout(resolve,50))}
 while(true){try{await gone(state);break}catch(error){if(Date.now()>until)throw error;await new Promise(resolve=>setTimeout(resolve,50))}}
})

test('备份和跨安装恢复不携带执行器控制身份与程序缓存，业务数据及非运行目录同名文件保留',async t=>{
 const state=await fixture(t),source=join(state.layout.home,'source'),target=join(state.layout.home,'backup')
 for(const path of ['executor/control.token','application-programs/cache/program.js','knowledge/report.txt']){await mkdir(join(source,path,'..'),{recursive:true});await writeFile(join(source,path),'data')}
 await copyBackupData(source,target,root,false,{runtimeExecution:true});await assert.rejects(access(join(target,'executor')));await assert.rejects(access(join(target,'application-programs')));assert.equal(await readFile(join(target,'knowledge/report.txt'),'utf8'),'data')
 await copyBackupData(source,join(state.layout.home,'ordinary'),root);await access(join(state.layout.home,'ordinary/executor/control.token'))
 assert.deepEqual(restorableRuntimeFiles({files:['runtime/executor/installation.json','runtime/application-programs/cache/program.js','runtime/knowledge/report.txt'].map(path=>({path,sha256:'a'.repeat(64)}))}).map(row=>row.path),['runtime/knowledge/report.txt'])
})

test('执行器子进程明确报告清理失败时，CLI 停止不能假报成功',async t=>{
 const state=await fixture(t),release=join(state.layout.home,'release'),entry=join(release,'packages/executor/lib/managed-main.js')
 await mkdir(join(entry,'..'),{recursive:true});await writeFile(entry,"process.on('SIGTERM',()=>process.exit(1));console.log(JSON.stringify({ready:true,protocol:'teloa.execution/v1'}));setInterval(()=>{},1000)")
 const running=await startInstallExecutor({...state,layout:{...state.layout,releaseRoot:release}},new AbortController().signal,()=>{})
 t.after(()=>running.stop().catch(()=>{}));await running.ready
 await assert.rejects(running.stop(),/清理/);assert.equal(await running.exited,1)
 await assert.rejects(running.stop(),/清理/)
})

test('启动期间 Docker 探测挂起仍可及时取消，取消后不能迟到创建执行器',{timeout:15000},async t=>{
 const state=await fixture(t),bin=join(state.layout.home,'bin');await mkdir(bin)
 await writeFile(join(bin,'docker'),'#!/bin/sh\nexec /bin/sleep 30\n');await chmod(join(bin,'docker'),0o700)
 const script=`import assert from 'node:assert/strict';import {startInstallExecutor} from ${JSON.stringify(new URL('../src/executor.ts',import.meta.url).href)};const stop=new AbortController(),started=Date.now();setTimeout(()=>stop.abort(),100);await assert.rejects(startInstallExecutor(${JSON.stringify(state)},stop.signal,()=>{}));assert.ok(Date.now()-started<5000);console.log('cancelled');`
 const result=await exec(process.execPath,['--input-type=module','-e',script],{timeout:10000,env:{PATH:bin,DOCKER_HOST:'unix:///fixture.sock',DOCKER_CONTEXT:''}})
 assert.equal(result.stdout.trim(),'cancelled');await assert.rejects(access(join(state.layout.runtimeRoot,'executor')))
})
