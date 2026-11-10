import test from 'node:test'
import assert from 'node:assert/strict'
import {mkdtemp,mkdir,cp,readFile,writeFile,rm} from 'node:fs/promises'
import {join,dirname} from 'node:path'
import {fileURLToPath} from 'node:url'
import {createRequire} from 'node:module'
import {randomUUID} from 'node:crypto'
import {execFile} from 'node:child_process'
import {promisify} from 'node:util'
import {executorImage} from '../src/installation.ts'
import {DockerEngine} from '../src/docker.ts'

const exec=promisify(execFile),repo=fileURLToPath(new URL('../../../',import.meta.url)),require=createRequire(new URL('../package.json',import.meta.url))
test('真实 Compose 执行器与非 root 调用容器共享只读控制卷，Docker socket 只挂执行器，重启保留身份',{timeout:300000},async t=>{
 const directory=await mkdtemp('/tmp/teloa-compose-exec-'),project='teloa-exec-test-'+randomUUID().slice(0,8),image=project+':test',compose=join(directory,'compose.json')
 const docker=(args:string[],timeout=180000)=>exec('docker',args,{cwd:repo,timeout,maxBuffer:4*1024*1024}),run=(args:string[])=>docker(['compose','-p',project,'-f',compose,...args])
 let created=false,built=false
 t.after(async()=>{try{if(created)await run(['down','--volumes','--remove-orphans'])}finally{if(built)await docker(['image','rm',image]);await rm(directory,{recursive:true,force:true})}})
 // 镜像只携带正式构建的执行器与同版 ws；服务隔离、入口与挂载来自实际 Compose 定义。
 const serviceConfig=JSON.parse((await docker(['compose','-f',join(repo,'compose.yaml'),'config','--format','json'])).stdout),source=serviceConfig.services.executor
 assert.equal(source.network_mode,'none');assert.equal(source.read_only,true);assert.equal(source.user,'0:1000');assert.deepEqual(source.cap_drop,['ALL']);assert.ok(!source.privileged)
 assert.equal(serviceConfig.services.app.volumes.some((v:any)=>v.type==='bind'&&v.target.includes('docker.sock')),false)
 const appControl=serviceConfig.services.app.volumes.find((v:any)=>v.target==='/data/teloa/executor');assert.equal(appControl.read_only,true)
 await mkdir(join(directory,'packages/executor'),{recursive:true});await cp(join(repo,'packages/executor/lib'),join(directory,'packages/executor/lib'),{recursive:true});await writeFile(join(directory,'packages/executor/package.json'),JSON.stringify({type:'module'}));await mkdir(join(directory,'node_modules'),{recursive:true});await cp(dirname(require.resolve('ws/package.json')),join(directory,'node_modules/ws'),{recursive:true})
 await writeFile(join(directory,'Dockerfile'),`FROM ${executorImage}\nWORKDIR /app\nCOPY packages ./packages\nCOPY node_modules ./node_modules\nRUN mkdir -p /run/teloa-executor && chown root:1000 /run/teloa-executor && chmod 750 /run/teloa-executor\n`)
 await docker(['build','--tag',image,directory]);built=true
 const {build:_build,...definition}=source
 const client=String.raw`import assert from 'node:assert/strict';import {readFile,writeFile,access} from 'node:fs/promises';import {executorRuntime,openExecutorProgram} from './packages/executor/lib/client.js';
const directory='/data/teloa/executor',token=(await readFile(directory+'/control.token','utf8')).trim(),options={controlSocket:directory+'/control.sock',token};assert.equal(process.getuid(),1000);await assert.rejects(access('/run/docker.sock'));await assert.rejects(writeFile(directory+'/forbidden','no'));
const runtime=await executorRuntime(options,AbortSignal.timeout(5000));assert.equal(runtime.platform,'linux');let resolve;const result=new Promise(done=>{resolve=done});const code="require('node:readline').createInterface({input:process.stdin}).on('line',line=>{const m=JSON.parse(line);console.log(JSON.stringify({jsonrpc:'2.0',id:m.id,result:{uid:process.getuid(),docker:require('node:fs').existsSync('/run/docker.sock')}}))})";
const program=await openExecutorProgram(options,{isolationKey:'b'.repeat(64),files:[{path:'main.cjs',content:Buffer.from(code)}],entry:'main.cjs',args:[],environment:{}},{assertCurrent:async()=>{},message:resolve,closed:()=>{}},AbortSignal.timeout(60000));await program.send({jsonrpc:'2.0',id:1,method:'probe'});assert.deepEqual(await result,{jsonrpc:'2.0',id:1,result:{uid:1000,docker:false}});await program.close();console.log('isolated-call-ok');`
 const config={name:project,services:{executor:{...definition,image,volumes:source.volumes.map((v:any)=>v.type==='volume'?{...v,source:'control'}:v)},client:{image,user:'1000:1000',network_mode:'none',read_only:true,cap_drop:['ALL'],security_opt:['no-new-privileges:true'],volumes:[{...appControl,source:'control'}],command:['node','--input-type=module','-e',client]}},volumes:{control:{}}}
 await writeFile(compose,JSON.stringify(config));created=true;await run(['up','-d','executor'])
 const id=(await run(['ps','-q','executor'])).stdout.trim();assert.ok(id)
 const deadline=Date.now()+60000
 while(true){const inspect=JSON.parse((await docker(['inspect',id])).stdout)[0];if(inspect.State.Health?.Status==='healthy')break;if(Date.now()>deadline)assert.fail('Compose 执行器未就绪');await new Promise(resolve=>setTimeout(resolve,250))}
 const identity=JSON.parse((await run(['exec','-T','executor','cat','/run/teloa-executor/installation.json'])).stdout)
 assert.equal((await run(['run','--rm','--no-deps','client'])).stdout.trim(),'isolated-call-ok')
 const inspect=JSON.parse((await docker(['inspect',id])).stdout)[0];assert.equal(JSON.stringify(inspect.Config).includes(identity.token),false);assert.equal((await run(['logs','--no-color','executor'])).stdout.includes(identity.token),false)
 await run(['restart','executor'])
 const readyUntil=Date.now()+45000
 while(true){try{await run(['exec','-T','executor','node','packages/executor/lib/managed-main.js','--health','/run/teloa-executor']);break}catch{if(Date.now()>readyUntil)assert.fail('重启后控制通道未就绪');await new Promise(resolve=>setTimeout(resolve,250))}}
 assert.deepEqual(JSON.parse((await run(['exec','-T','executor','cat','/run/teloa-executor/installation.json'])).stdout),identity)
 assert.equal((await run(['run','--rm','--no-deps','client'])).stdout.trim(),'isolated-call-ok');await run(['stop','executor'])
 const host=process.env.DOCKER_HOST??(await docker(['context','inspect','--format','{{.Endpoints.docker.Host}}'])).stdout.trim(),engine=new DockerEngine(host.slice(7)),filters=encodeURIComponent(JSON.stringify({label:['ai.teloa.executor.installation='+identity.installationId]}))
 assert.deepEqual(await engine.request('GET','/containers/json?all=1&filters='+filters),[]);assert.deepEqual((await engine.request('GET','/volumes?filters='+filters)).Volumes??[],[]);assert.equal(await engine.request('GET','/containers/teloa-executor-lease-'+identity.installationId+'/json',undefined,AbortSignal.timeout(5000),true),undefined)
})
