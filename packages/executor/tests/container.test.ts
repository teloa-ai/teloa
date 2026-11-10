import test from 'node:test'
import assert from 'node:assert/strict'
import {readFile,mkdtemp,writeFile,rm} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {createHash,randomUUID} from 'node:crypto'
import {createServer} from 'node:http'
import {execFile} from 'node:child_process'
import {promisify} from 'node:util'
import {createContainerExecutor,type RunningProgram,type ContainerProgram,type ExecutionPorts} from '../src/index.ts'
import {DockerEngine} from '../src/docker.ts'
import {programArchive} from '../src/archive.ts'
import {networkRequest} from '../src/protocol.ts'

const exec=promisify(execFile),installationId=randomUUID()
const dockerfile=await readFile(new URL('../../../Dockerfile',import.meta.url),'utf8'),image=dockerfile.match(/^FROM (\S+)/)![1]!
let socketPath:string,engine:DockerEngine
const setup=(async()=>{
 const host=process.env.DOCKER_HOST??(await exec('docker',['context','inspect','--format','{{.Endpoints.docker.Host}}'],{timeout:15000})).stdout.trim()
 assert.ok(host.startsWith('unix://'),'真实容器测试需要本机 Docker Unix socket');socketPath=host.slice(7);engine=new DockerEngine(socketPath)
 if(!await engine.request('GET','/images/'+encodeURIComponent(image)+'/json',undefined,AbortSignal.timeout(15000),true))await exec('docker',['--host',host,'pull',image],{timeout:180000,maxBuffer:1024*1024})
})()
void setup.catch(()=>{})
const source=String.raw`
const fs=require('node:fs'),net=require('node:net'),{createHash}=require('node:crypto');let count=0;
const deny=path=>{try{fs.writeFileSync(path,'bad');return false;}catch{return true;}};
const network=()=>new Promise(resolve=>{const s=net.connect({host:'198.51.100.25',port:443});const timer=setTimeout(()=>{s.destroy();resolve('timeout')},300);s.on('connect',()=>{clearTimeout(timer);s.destroy();resolve('connected')});s.on('error',e=>{clearTimeout(timer);resolve(e.code)});});
require('node:readline').createInterface({input:process.stdin}).on('line',async line=>{
 const message=JSON.parse(line);let result;
 try{
 if(message.method==='inspect'){
  const old=fs.existsSync('/work/value')?fs.readFileSync('/work/value','utf8'):null;fs.writeFileSync('/work/value',process.env.TEST_KEY);
  result={count:++count,old,uid:process.getuid(),keyHash:createHash('sha256').update(process.env.TEST_KEY).digest('hex'),inherited:process.env.TELOA_TEST_HOST_SECRET??null,docker:fs.existsSync('/var/run/docker.sock'),hostFile:fs.existsSync(message.params.hostFile),readOnly:deny('/bundle/program.cjs'),rootReadOnly:deny('/root-file'),network:await network(),status:fs.readFileSync('/proc/self/status','utf8')};
 }else if(message.method==='fetch'){
  const response=await fetch(process.env.SERVICE_BASE+message.params.path,{method:'POST',headers:{'content-type':'application/json',authorization:'Bearer '+process.env.TEST_KEY},body:JSON.stringify({value:message.params.value})});result={status:response.status,body:await response.text()};
 }else if(message.method==='flood'){process.stdout.write('x'.repeat(3*1024*1024));return;}
 else if(message.method==='stderr'){process.stderr.write(process.env.TEST_KEY);result='ok';}
 else if(message.method==='pid'){result=process.pid;}
 else if(message.method==='wait'){await new Promise(resolve=>setTimeout(resolve,200));result='late-secret-result';}
 else throw Error();
 process.stdout.write(JSON.stringify({jsonrpc:'2.0',id:message.id,result})+'\n');
 }catch{process.stdout.write(JSON.stringify({jsonrpc:'2.0',id:message.id,error:{code:-32000,message:'failed'}})+'\n');}
});
`
const spec=(key:string,content=source):ContainerProgram=>({isolationKey:hash(key),entry:'program.cjs',args:[],files:[{path:'program.cjs',content:Buffer.from(content)}],environment:{TEST_KEY:key},baseUrlVariable:'SERVICE_BASE'})
const hash=(value:string)=>createHash('sha256').update(value).digest('hex')
function peer(){
 const waiting=new Map<number,{resolve:(v:any)=>void;reject:(e:Error)=>void;timer:ReturnType<typeof setTimeout>}>();let seq=0,closedCount=0
 let onClosed=()=>{};const whenClosed=new Promise<void>(resolve=>{onClosed=resolve})
 const ports:Pick<ExecutionPorts,'message'|'closed'>={message(value){const row=value as {id:number;result:unknown;error?:unknown},entry=waiting.get(row.id);if(entry){clearTimeout(entry.timer);waiting.delete(row.id);if(row.error)entry.reject(Error('fixture operation failed'));else entry.resolve(row.result)}},closed(){closedCount++;onClosed();for(const value of waiting.values()){clearTimeout(value.timer);value.reject(Error('closed'))}waiting.clear()}}
 return {ports,whenClosed,get closedCount(){return closedCount},call:async(run:RunningProgram,method:string,params:unknown={})=>{
  const id=++seq,result=new Promise<any>((resolve,reject)=>{waiting.set(id,{resolve,reject,timer:setTimeout(()=>{waiting.delete(id);reject(Error('response timeout'))},20000)})});void result.catch(()=>{});try{await run.send({jsonrpc:'2.0',id,method,params})}catch(error){const item=waiting.get(id);if(item){clearTimeout(item.timer);waiting.delete(id);item.reject(error as Error)}}return result
 }}
}
const cleanup=async()=>{
 const filters=encodeURIComponent(JSON.stringify({label:['ai.teloa.executor.installation='+installationId]}))
 assert.deepEqual(await engine.request('GET','/containers/json?all=1&filters='+filters),[],'关闭后不残留本测试的容器')
 const volumes=await engine.request('GET','/volumes?filters='+filters);assert.deepEqual(volumes.Volumes??[],[],'释放后不残留程序卷')
}

test('新格式程序拒绝宿主路径、链接式逃逸、未固定镜像及执行环境覆盖',()=>{
 for(const path of ['../x','/x','a/../x','a//x','.teloa-bootstrap.cjs'])assert.throws(()=>programArchive([{path,content:Buffer.from('x')}],''),{code:'executor/invalid-input'})
 assert.throws(()=>programArchive([{path:'a',content:Buffer.from('x')},{path:'a/b',content:Buffer.from('y')}],''),{code:'executor/invalid-input'})
 assert.throws(()=>createContainerExecutor({installationId,socketPath:'/tmp/test.sock',image:'node:latest'}),{code:'executor/invalid-input'})
 for(const path of ['https://outside.example/x','//outside.example/x','/\\outside','/x#fragment'])assert.throws(()=>networkRequest({method:'GET',path,headers:{},body:''}),{code:'executor/invalid-input'})
 assert.throws(()=>networkRequest({method:'CONNECT',path:'/x',headers:{},body:''}),{code:'executor/invalid-input'})
 const a=programArchive([{path:'a',content:Buffer.from('x')},{path:'b',content:Buffer.from('y')}],'boot'),b=programArchive([{path:'b',content:Buffer.from('y')},{path:'a',content:Buffer.from('x')}],'boot');assert.equal(a.digest,b.digest)
})

test('真实容器保留同实例状态，身份之间隔离，代码只读且没有直接网络、宿主文件或 Docker 控制权',{timeout:240000},async()=>{
 await setup;const executor=createContainerExecutor({socketPath,image,installationId}),dir=await mkdtemp(join(tmpdir(),'teloa-executor-test-')),hostFile=join(dir,'host-secret'),a=peer(),b=peer()
 await writeFile(hostFile,'host-only');process.env.TELOA_TEST_HOST_SECRET='host-only'
 try{
  const one=await executor.open(spec('synthetic-account-one'),{...a.ports,assertCurrent:async()=>{}},new AbortController().signal)
  const first=await a.call(one,'inspect',{hostFile});assert.equal(first.uid,1000);assert.equal(first.old,null);assert.equal(first.inherited,null);assert.equal(first.docker,false);assert.equal(first.hostFile,false);assert.equal(first.readOnly,true);assert.equal(first.rootReadOnly,true);assert.notEqual(first.network,'connected');assert.match(first.status,/CapEff:\s+0+\n/);assert.match(first.status,/NoNewPrivs:\s+1\n/);assert.equal(first.keyHash,hash('synthetic-account-one'))
  const again=await a.call(one,'inspect',{hostFile});assert.equal(again.count,2);assert.equal(again.old,'synthetic-account-one')
  const two=await executor.open(spec('synthetic-account-two'),{...b.ports,assertCurrent:async()=>{}},new AbortController().signal)
  const other=await b.call(two,'inspect',{hostFile});assert.equal(other.count,1);assert.equal(other.old,null);assert.equal(other.keyHash,hash('synthetic-account-two'));assert.notEqual(one.containerId,two.containerId)
  const inspect=await engine.request('GET','/containers/'+one.containerId+'/json');assert.equal(inspect.HostConfig.NetworkMode,'none');assert.equal(inspect.HostConfig.PidsLimit,64);assert.equal(inspect.HostConfig.Memory,256*1024*1024);assert.equal(inspect.HostConfig.LogConfig.Type,'none');assert.equal(inspect.HostConfig.Privileged,false);assert.equal(inspect.HostConfig.Binds,null);assert.ok(!JSON.stringify(inspect).includes('synthetic-account-one'));assert.equal(inspect.Mounts.find((m:any)=>m.Destination==='/bundle')?.RW,false)
  await a.call(one,'stderr');await one.close();await one.close();assert.equal(a.closedCount,1);assert.equal(one.closed,true);assert.equal(await b.call(two,'pid')>0,true)
 }finally{delete process.env.TELOA_TEST_HOST_SECRET;await executor.dispose();await rm(dir,{recursive:true,force:true})}
 await cleanup()
})

test('真实 HTTP 只经授权转发，撤权中返回的数据不交给程序，取消会终止容器和在途网络',{timeout:240000},async()=>{
 await setup;const executor=createContainerExecutor({socketPath,image,installationId}),a=peer();let allowed=true,networkCalls=0,waitingResolve=()=>{},replyResolve=()=>{}
 const waiting=new Promise<void>(resolve=>{waitingResolve=resolve}),reply=new Promise<void>(resolve=>{replyResolve=resolve})
 const server=createServer(async(req,res)=>{networkCalls++;const chunks:Buffer[]=[];for await(const chunk of req)chunks.push(chunk as Buffer);assert.equal(req.headers.authorization,'Bearer synthetic-http-account');if(req.url==='/slow'){waitingResolve();await reply}res.setHeader('content-type','application/json');res.end(JSON.stringify({path:req.url,body:JSON.parse(Buffer.concat(chunks).toString()),secret:'test-result'}))})
 await new Promise<void>(resolve=>server.listen(0,'127.0.0.1',resolve));const address=server.address() as {port:number},origin='http://127.0.0.1:'+address.port
 const stopped=new AbortController();let observedSignal:AbortSignal|undefined
 try{
  const run=await executor.open(spec('synthetic-http-account'),{...a.ports,assertCurrent:async()=>{if(!allowed)throw Error('revoked')},request:async(input,signal)=>{observedSignal=signal;const target=new URL(input.path,origin);assert.equal(target.origin,origin);return fetch(target,{method:input.method,headers:input.headers,body:Buffer.from(input.body),signal,redirect:'manual'})}},stopped.signal)
  const result=await a.call(run,'fetch',{path:'/search',value:3});assert.equal(result.status,200);assert.equal(JSON.parse(result.body).body.value,3);assert.equal(networkCalls,1)
  const pending=a.call(run,'fetch',{path:'/slow',value:4});void pending.catch(()=>{});await waiting;allowed=false;replyResolve();await assert.rejects(pending,/closed/);assert.equal(networkCalls,2)
  await assert.rejects(a.call(run,'pid'),{code:'executor/unavailable'});assert.equal(run.closed,true);await run.close()
  let enteredResolve=()=>{};const entered=new Promise<void>(resolve=>{enteredResolve=resolve})
  allowed=true;const b=peer(),cancelPeer=await executor.open(spec('synthetic-http-account'),{...b.ports,assertCurrent:async()=>{},request:async(_input,signal)=>{observedSignal=signal;enteredResolve();return new Promise<Response>((_resolve,reject)=>signal.addEventListener('abort',()=>reject(Error('cancelled')),{once:true}))}},stopped.signal)
  const cancelled=b.call(cancelPeer,'fetch',{path:'/blocked',value:5});void cancelled.catch(()=>{});await entered;stopped.abort();await assert.rejects(cancelled);await cancelPeer.close();assert.equal(observedSignal?.aborted,true);assert.equal(cancelPeer.closed,true)
 }finally{replyResolve();await executor.dispose();server.closeAllConnections();await new Promise<void>(resolve=>server.close(()=>resolve()))}
 await cleanup()
})

test('网络口拒绝重定向、超大响应和原始错误，未配置转发时不可联网',{timeout:240000},async()=>{
 await setup;const executor=createContainerExecutor({socketPath,image,installationId}),a=peer();let calls=0
 try{
  const run=await executor.open(spec('synthetic-boundary'),{...a.ports,assertCurrent:async()=>{},request:async input=>{calls++;if(input.path==='/redirect')return new Response(null,{status:302,headers:{location:'https://outside.example'}});if(input.path==='/large')return new Response('x'.repeat(1024*1024+1));throw Error('raw-provider-secret-message')}},new AbortController().signal)
  for(const path of ['/redirect','/large','/error'])assert.deepEqual(await a.call(run,'fetch',{path,value:1}),{status:502,body:''})
  assert.equal(calls,3);assert.deepEqual(await a.call(run,'fetch',{path:'//outside.example',value:1}),{status:403,body:''});assert.equal(calls,3)
  const b=peer(),offline=await executor.open(spec('synthetic-offline'),{...b.ports,assertCurrent:async()=>{}},new AbortController().signal)
  assert.deepEqual(await b.call(offline,'fetch',{path:'/search',value:2}),{status:502,body:''})
 }finally{await executor.dispose()}
 await cleanup()
})

test('程序本地计算期间撤权后不释放晚到结果，容器随之终止',{timeout:240000},async()=>{
 await setup;const executor=createContainerExecutor({socketPath,image,installationId}),a=peer();let allowed=true
 try{
  const run=await executor.open(spec('synthetic-late-result'),{...a.ports,assertCurrent:async()=>{if(!allowed)throw Error('revoked')}},new AbortController().signal)
  await a.call(run,'pid');const pending=a.call(run,'wait');void pending.catch(()=>{});await new Promise(resolve=>setImmediate(resolve));allowed=false;await assert.rejects(pending,/closed/);await run.close();assert.equal(run.closed,true)
 }finally{await executor.dispose()}
 await cleanup()
})

test('Docker 已创建容器但回复延迟时释放执行器，等待原创建结束并清理，不留下孤立程序',{timeout:240000},async()=>{
 await setup;const executor=createContainerExecutor({socketPath,image,installationId}),a=peer(),original=DockerEngine.prototype.request
 let createdResolve=()=>{},releaseResolve=()=>{};const created=new Promise<void>(resolve=>{createdResolve=resolve}),release=new Promise<void>(resolve=>{releaseResolve=resolve})
 DockerEngine.prototype.request=async function(...args:Parameters<DockerEngine['request']>){const result=await original.apply(this,args);if(args[0]==='POST'&&args[1].startsWith('/containers/create')&&(args[2] as {User?:string})?.User==='1000:1000'){createdResolve();await release}return result}
 try{
  const opening=executor.open(spec('synthetic-delayed-create'),{...a.ports,assertCurrent:async()=>{}},new AbortController().signal);void opening.catch(()=>{});await created
  let finished=false;const disposing=executor.dispose().then(()=>{finished=true});await new Promise(resolve=>setImmediate(resolve));assert.equal(finished,false)
  releaseResolve();await disposing;await assert.rejects(opening,{code:'executor/unavailable'});assert.equal(a.closedCount,1)
 }finally{releaseResolve();DockerEngine.prototype.request=original;await executor.dispose()}
 await cleanup()
})

test('执行前拒绝和异常程序退出不留下可运行实例，过大输出被终止且不保存 stderr',{timeout:240000},async()=>{
 await setup;const executor=createContainerExecutor({socketPath,image,installationId}),a=peer()
 try{
  await assert.rejects(executor.open({...spec('not-started'),environment:{NODE_OPTIONS:'--inspect'}},{...a.ports,assertCurrent:async()=>{}},new AbortController().signal),{code:'executor/invalid-input'})
  await assert.rejects(executor.open(spec('not-started'),{...a.ports,assertCurrent:async()=>{throw Error('revoked')}},new AbortController().signal),{code:'executor/unavailable'})
  const b=peer(),bad=await executor.open(spec('synthetic-flood'),{...b.ports,assertCurrent:async()=>{}},new AbortController().signal)
  await assert.rejects(b.call(bad,'flood'));await bad.close();assert.equal(b.closedCount,1)
  const crashed=peer();let failed:RunningProgram|undefined
  try{failed=await executor.open(spec('synthetic-start-failure','throw Error(process.env.TEST_KEY)'),{...crashed.ports,assertCurrent:async()=>{}},new AbortController().signal)}catch(error){assert.equal((error as {code:string}).code,'executor/unavailable')}
  await crashed.whenClosed;await failed?.close();assert.equal(crashed.closedCount,1)
 }finally{await executor.dispose()}
 await cleanup()
})

test('权限读取尚在等待时取消，不等待旧查询返回，也不会随后启动程序',{timeout:240000},async()=>{
 await setup;const executor=createContainerExecutor({socketPath,image,installationId}),a=peer(),stop=new AbortController()
 let enteredResolve=()=>{},releaseResolve=()=>{};const entered=new Promise<void>(resolve=>{enteredResolve=resolve}),release=new Promise<void>(resolve=>{releaseResolve=resolve})
 try{
  const opening=executor.open(spec('synthetic-waiting-authorization'),{...a.ports,assertCurrent:async()=>{enteredResolve();await release}},stop.signal);void opening.catch(()=>{});await entered;stop.abort()
  await assert.rejects(opening,{code:'executor/unavailable'});assert.equal(a.closedCount,1);releaseResolve();await executor.dispose()
 }finally{releaseResolve();await executor.dispose()}
 await cleanup()
})

test('创建已提交但回包丢失时按原容器名清理，不能重新发起创建',{timeout:240000},async()=>{
 await setup;const executor=createContainerExecutor({socketPath,image,installationId}),a=peer(),original=DockerEngine.prototype.request;let creations=0
 DockerEngine.prototype.request=async function(...args:Parameters<DockerEngine['request']>){const result=await original.apply(this,args);if(args[0]==='POST'&&args[1].startsWith('/containers/create')&&(args[2] as {User?:string})?.User==='1000:1000'){creations++;throw Error('lost response after create')}return result}
 try{await assert.rejects(executor.open(spec('synthetic-lost-create'),{...a.ports,assertCurrent:async()=>{}},new AbortController().signal),{code:'executor/unavailable'});assert.equal(creations,1);assert.equal(a.closedCount,1)}finally{DockerEngine.prototype.request=original;await executor.dispose()}
 await cleanup()
})
