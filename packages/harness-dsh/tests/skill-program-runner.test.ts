import test,{before,after} from 'node:test'
import assert from 'node:assert/strict'
import {mkdtemp,readFile,rm,writeFile} from 'node:fs/promises'
import {join} from 'node:path'
import {randomBytes,randomUUID} from 'node:crypto'
import {execFile} from 'node:child_process'
import {promisify} from 'node:util'
import {createServer} from 'node:http'
import {startExecutorService} from '@teloa/executor/service'
import {DockerEngine} from '../../executor/src/docker.ts'
import {WorkError} from '@teloa/contract'
import {runSkillProgram,type SkillProgramPorts,type SkillProgramAuthorization} from '../src/skill-program-runner.ts'
import {scriptFixture} from './fixtures/skill-program.ts'

const exec=promisify(execFile),installationId=randomUUID(),token=randomBytes(32).toString('hex')
let dir:string,engine:DockerEngine,service:Awaited<ReturnType<typeof startExecutorService>>
const filters=encodeURIComponent(JSON.stringify({label:['ai.teloa.executor.installation='+installationId]}))
before(async()=>{
 dir=await mkdtemp('/tmp/teloa-script-')
 const host=process.env.DOCKER_HOST??(await exec('docker',['context','inspect','--format','{{.Endpoints.docker.Host}}'],{timeout:15000})).stdout.trim();assert.ok(host.startsWith('unix://'));const socketPath=host.slice(7)
 engine=new DockerEngine(socketPath);const image=(await readFile(new URL('../../../Dockerfile',import.meta.url),'utf8')).match(/^FROM (\S+)/)![1]!
 if(!await engine.request('GET','/images/'+encodeURIComponent(image)+'/json',undefined,AbortSignal.timeout(15000),true))await exec('docker',['--host',host,'pull',image],{timeout:180000,maxBuffer:1024*1024})
 service=await startExecutorService({socketPath,image,installationId,token,controlSocket:join(dir,'control.sock')})
})
after(async()=>{
 try{await service?.close();if(engine){assert.deepEqual(await containers(),[]);assert.deepEqual((await engine.request('GET','/volumes?filters='+filters)).Volumes??[],[])}}finally{if(dir)await rm(dir,{recursive:true,force:true})}
})
const containers=()=>engine.request('GET','/containers/json?all=1&filters='+filters)
const signal=()=>AbortSignal.timeout(90000)
function ports(fixture:ReturnType<typeof scriptFixture>,patch:Partial<SkillProgramPorts>={}):SkillProgramPorts{
 return {executor:{controlSocket:join(dir,'control.sock'),token},authorize:async()=>structuredClone(fixture.authority),application:async()=>{throw Error('unexpected application request')},...patch}
}
function gate(){let resolve=()=>{};const promise=new Promise<void>(yes=>{resolve=yes});return {promise,resolve}}

test('真实 Node 脚本读取固定附件，非特权运行且不能访问宿主、控制口或直接网络',{timeout:120000},async()=>{
 const hostFile=join(dir,'host-secret');await writeFile(hostFile,'host-private');process.env.TELOA_SCRIPT_HOST_SECRET='host-private'
 const fixture=scriptFixture(`
 import fs from 'node:fs';import net from 'node:net';
 export default async function(input){
  console.log('diagnostic-only');
  const old=fs.existsSync('/work/value');fs.writeFileSync('/work/value','private-work');
  let readOnly=false;try{fs.writeFileSync('/bundle/skill/data.json','bad')}catch{readOnly=true}
  const network=await new Promise(resolve=>{const socket=net.connect({host:'198.51.100.25',port:443});const timer=setTimeout(()=>{socket.destroy();resolve(false)},200);socket.on('connect',()=>{clearTimeout(timer);socket.destroy();resolve(true)});socket.on('error',()=>{clearTimeout(timer);resolve(false)})});
  return {input,old,uid:process.getuid(),readOnly,network,data:JSON.parse(fs.readFileSync(new URL('../data.json',import.meta.url),'utf8')),host:fs.existsSync(input.hostFile),docker:fs.existsSync('/var/run/docker.sock'),inherited:process.env.TELOA_SCRIPT_HOST_SECRET??null};
 }`,[],{'data.json':'{"value":"固定附件"}'})
 try{
  const one=JSON.parse(await runSkillProgram(fixture.prepared,{hostFile,text:'输入'},ports(fixture),signal()))
  assert.deepEqual(one,{input:{hostFile,text:'输入'},old:false,uid:1000,readOnly:true,network:false,data:{value:'固定附件'},host:false,docker:false,inherited:null});assert.deepEqual(await containers(),[])
  const second=JSON.parse(await runSkillProgram(fixture.prepared,{hostFile},ports(fixture),signal()));assert.equal(second.old,false,'同一安装再次调用也不继承上一工作目录');assert.deepEqual(await containers(),[])
 }finally{delete process.env.TELOA_SCRIPT_HOST_SECRET}
})

test('脚本只发送声明过的应用操作，HTTP 凭据停留在宿主且返回前已清理容器',{timeout:120000},async()=>{
 const fixture=scriptFixture(`export default async function(input,api){const first=await api.callApplication('example.apps/logs','search',{query:input.query});const next=await api.callApplication('example.apps/logs','search',{query:'再次'});return {first:JSON.parse(first),next:JSON.parse(next),env:Object.keys(process.env)};}`)
 const calls:string[]=[],seen:string[]=[],upstream=createServer((req,res)=>{assert.equal(req.headers.authorization,'Bearer synthetic-host-only-key');seen.push(req.url!);res.setHeader('content-type','application/json');res.end(JSON.stringify({query:new URL(req.url!,'http://test').searchParams.get('q')}))})
 await new Promise<void>(resolve=>upstream.listen(0,'127.0.0.1',resolve));const base='http://127.0.0.1:'+(upstream.address() as {port:number}).port
 try{
  const result=JSON.parse(await runSkillProgram(fixture.prepared,{query:'告警'},ports(fixture,{application:async request=>{
   calls.push(request.callId);assert.deepEqual(request.source,fixture.source);assert.equal(request.call.application,'example.apps/logs');assert.equal(request.call.operation,'search')
   await request.assertCurrent();const response=await fetch(base+'/?q='+encodeURIComponent(String(request.call.parameters.query)),{headers:{authorization:'Bearer synthetic-host-only-key'},signal:request.signal});return response.text()
  }}),signal()))
  assert.deepEqual(result.first,{query:'告警'});assert.deepEqual(result.next,{query:'再次'});assert.equal(seen.length,2);assert.deepEqual(calls,[fixture.authority.invocationId+'/skill/1',fixture.authority.invocationId+'/skill/2']);assert.ok(!JSON.stringify(result).includes('synthetic-host-only-key'));assert.deepEqual(await containers(),[])
 }finally{upstream.closeAllConnections();await new Promise<void>(resolve=>upstream.close(()=>resolve()))}
})

test('代码许可拒绝、来源摘要和主体核验在创建容器前完成',{timeout:120000},async()=>{
 const fixture=scriptFixture('export default()=>42');let sends=0
 const invalid=[{state:'revoked'},{programDigest:'0'.repeat(64)},{ownerId:randomUUID()},{permissionVersion:0}]
 for(const patch of invalid)await assert.rejects(runSkillProgram(fixture.prepared,{},ports(fixture,{authorize:async()=>({...fixture.authority,...patch}) as SkillProgramAuthorization,application:async()=>{sends++;return ''}}),signal()))
 await assert.rejects(runSkillProgram(fixture.prepared,{},ports(fixture,{authorize:async()=>{throw new WorkError('teloa/forbidden','synthetic-private-message')}}),signal()),error=>error instanceof Error&&!error.message.includes('synthetic-private-message'))
 assert.equal(sends,0);assert.deepEqual(await containers(),[])
})

test('脚本不能通过协议伪造身份、未声明应用或重复操作序号',{timeout:120000},async()=>{
 const attacks=[
  `export default async function(_,api){return api.callApplication('example.apps/other','search',{})}`,
  `export default async function(_,api){return api.callApplication('example.apps/logs','delete',{})}`,
  `export default async function(){process.stdout.write(JSON.stringify({kind:'application',id:1,call:{application:'example.apps/logs',operation:'search',parameters:'{}',employeeId:'forged'}})+'\\n');return new Promise(()=>{})}`,
  `export default async function(){process.stdout.write(JSON.stringify({kind:'application',id:2,call:{application:'example.apps/logs',operation:'search',parameters:'{}'}})+'\\n');return new Promise(()=>{})}`,
 ]
 let sends=0
 for(const code of attacks){const fixture=scriptFixture(code);await assert.rejects(runSkillProgram(fixture.prepared,{},ports(fixture,{application:async()=>{sends++;return 'should not run'}}),signal()));assert.deepEqual(await containers(),[])}
 assert.equal(sends,0)
})

test('应用确认可以等待超过网络转发时限，仍只发送一次',{timeout:120000},async()=>{
 const fixture=scriptFixture(`export default async function(_,api){return api.callApplication('example.apps/logs','search',{})}`);let calls=0,checks=0
 const result=await runSkillProgram(fixture.prepared,{},ports(fixture,{authorize:async()=>{checks++;return fixture.authority},application:async request=>{calls++;await new Promise(resolve=>setTimeout(resolve,16000));await request.assertCurrent();return '已确认'}}),signal())
 assert.equal(JSON.parse(result),'已确认');assert.equal(calls,1);assert.ok(checks>10);assert.deepEqual(await containers(),[])
})

test('等待确认时撤销代码许可，不发送后续操作也不释放结果',{timeout:120000},async()=>{
 const fixture=scriptFixture(`export default async function(_,api){return api.callApplication('example.apps/logs','search',{})}`),entered=gate(),release=gate();let authority=structuredClone(fixture.authority),sends=0
 const running=runSkillProgram(fixture.prepared,{},ports(fixture,{authorize:async()=>authority,application:async request=>{entered.resolve();await release.promise;await request.assertCurrent();sends++;return 'late'}}),signal());void running.catch(()=>{})
 await Promise.race([entered.promise,running]);authority={...authority,permissionVersion:2};release.resolve();await assert.rejects(running);assert.equal(sends,0);assert.deepEqual(await containers(),[])
})

test('取消等待中的应用请求立即清理，忽略晚到的回调，不自动重试',{timeout:120000},async()=>{
 const fixture=scriptFixture(`export default async function(_,api){return api.callApplication('example.apps/logs','search',{})}`),entered=gate(),release=gate(),cancel=new AbortController();let requestSignal:AbortSignal|undefined,calls=0
 const running=runSkillProgram(fixture.prepared,{},ports(fixture,{application:async request=>{requestSignal=request.signal;calls++;entered.resolve();await release.promise;return 'late'}}),cancel.signal);void running.catch(()=>{})
 await Promise.race([entered.promise,running]);cancel.abort();await assert.rejects(running);assert.equal(requestSignal!.aborted,true);assert.equal(calls,1);assert.deepEqual(await containers(),[]);release.resolve()
})

test('应用结果未知、脚本异常和非法或超大输出停止整个脚本，错误不含原始材料',{timeout:120000},async()=>{
 const fixture=scriptFixture(`export default async function(_,api){try{return await api.callApplication('example.apps/logs','search',{})}catch{return api.callApplication('example.apps/logs','search',{})}}`);let calls=0
 await assert.rejects(runSkillProgram(fixture.prepared,{},ports(fixture,{application:async()=>{calls++;throw Error('synthetic-private-upstream')}}),signal()),error=>error instanceof Error&&!error.message.includes('synthetic-private-upstream'))
 assert.equal(calls,1)
 for(const code of ['throw Error("synthetic-program-private")','export default()=>NaN','export default()=>undefined','export default()=>({value:"x".repeat(300000)})','export default()=>{process.stdout.write("x".repeat(3*1024*1024));return new Promise(()=>{})}']){
  const invalid=scriptFixture(code,[]);await assert.rejects(runSkillProgram(invalid.prepared,{},ports(invalid),signal()),error=>error instanceof Error&&!error.message.includes('synthetic-program-private'));assert.deepEqual(await containers(),[])
 }
})

test('大段中文与引号跨多帧传输保持原字节，不因分片损坏或截断',{timeout:120000},async()=>{
 const fixture=scriptFixture(`export default async function(input,api){const value=await api.callApplication('example.apps/logs','search',{});return {value,input}}`),value='汉字"\\'.repeat(18000)
 const result=JSON.parse(await runSkillProgram(fixture.prepared,{input:'参数'},ports(fixture,{application:async()=>value}),signal()))
 assert.equal(result.value,value);assert.deepEqual(result.input,{input:'参数'});assert.deepEqual(await containers(),[])
})

test('两个主体同时运行同一 Skill 时目录和隔离身份独立，撤权一个不影响另一个',{timeout:120000},async()=>{
 const fixture=scriptFixture(`import fs from 'node:fs';export default async function(input,api){fs.writeFileSync('/work/value',input.value);await api.callApplication('example.apps/logs','search',{});return fs.readFileSync('/work/value','utf8')}`)
 const enterA=gate(),enterB=gate(),release=gate();let first=true
 const second={...fixture.authority,subject:{kind:'employee' as const,id:randomUUID()},runId:randomUUID(),invocationId:'second-'+randomUUID()}
 const a=runSkillProgram(fixture.prepared,{value:'one'},ports(fixture,{authorize:async()=>{if(!first)throw new WorkError('teloa/forbidden','revoked');return fixture.authority},application:async request=>{enterA.resolve();await release.promise;await request.assertCurrent();return 'ok'}}),signal())
 const b=runSkillProgram(fixture.prepared,{value:'two'},ports(fixture,{authorize:async()=>second,application:async request=>{enterB.resolve();await release.promise;await request.assertCurrent();return 'ok'}}),signal());void a.catch(()=>{});void b.catch(()=>{})
 try{
  await Promise.all([Promise.race([enterA.promise,a]),Promise.race([enterB.promise,b])])
  const active=await containers();assert.equal(active.length,2);assert.notEqual(active[0].Labels['ai.teloa.executor.identity'],active[1].Labels['ai.teloa.executor.identity'])
  first=false;release.resolve();await assert.rejects(a);assert.equal(JSON.parse(await b),'two');assert.deepEqual(await containers(),[])
 }finally{release.resolve()}
})

test('脚本本地计算期间许可变化，晚到输出不作为成功交付',{timeout:120000},async()=>{
 const fixture=scriptFixture(`export default async function(){await new Promise(resolve=>setTimeout(resolve,500));return 'late-result'}`);let allowed=true,checks=0
 const running=runSkillProgram(fixture.prepared,{},ports(fixture,{authorize:async()=>{checks++;if(!allowed)throw new WorkError('teloa/forbidden','revoked');return fixture.authority}}),signal());void running.catch(()=>{})
 // 容器已启动才撤权，验证结果交付边界，不把启动前拒绝误作执行中撤权。
 const deadline=Date.now()+10000;while(!(await containers()).some((row:any)=>row.State==='running')){if(Date.now()>deadline)throw Error('container did not start');await new Promise(resolve=>setTimeout(resolve,20))}
 await new Promise(resolve=>setTimeout(resolve,150));allowed=false;await assert.rejects(running);assert.ok(checks>5);assert.deepEqual(await containers(),[])
})

test('取消仍在等待的首次授权立即结束，不在权限晚返回后启动容器',{timeout:120000},async()=>{
 const fixture=scriptFixture('export default()=>1'),entered=gate(),release=gate(),cancel=new AbortController()
 const running=runSkillProgram(fixture.prepared,{},ports(fixture,{authorize:async()=>{entered.resolve();await release.promise;return fixture.authority}}),cancel.signal);void running.catch(()=>{})
 await entered.promise;cancel.abort();await assert.rejects(running);release.resolve();assert.deepEqual(await containers(),[])
})

test('容器清理期间撤权，已算出的结果仍不交付',{timeout:120000},async()=>{
 const fixture=scriptFixture('export default()=>42'),original=DockerEngine.prototype.request;let allowed=true
 DockerEngine.prototype.request=async function(...args:Parameters<DockerEngine['request']>){
  const value=await original.apply(this,args)
  if(args[0]==='DELETE'&&/^\/containers\/teloa-exec-[a-f0-9-]+\?/.test(args[1]))allowed=false
  return value
 }
 try{
  await assert.rejects(runSkillProgram(fixture.prepared,{},ports(fixture,{authorize:async()=>{if(!allowed)throw new WorkError('teloa/forbidden','revoked');return fixture.authority}}),signal()),{code:'teloa/forbidden'});assert.equal(allowed,false);assert.deepEqual(await containers(),[])
 }finally{DockerEngine.prototype.request=original}
})

test('程序已返回结果但容器删除失败时，不报告成功；恢复删除后可清理',{timeout:120000},async()=>{
 const fixture=scriptFixture(`export default async function(_,api){await api.callApplication('example.apps/logs','search',{});return 'completed'}`),original=DockerEngine.prototype.request;let reached=false
 DockerEngine.prototype.request=async function(...args:Parameters<DockerEngine['request']>){
  if(args[0]==='DELETE'&&/^\/containers\/teloa-exec-[a-f0-9-]+\?/.test(args[1]))throw Error('synthetic-delete-failure')
  return original.apply(this,args)
 }
 try{
  await assert.rejects(runSkillProgram(fixture.prepared,{},ports(fixture,{application:async()=>{reached=true;return 'ok'}}),signal()),{code:'executor/cleanup-unverified'})
  assert.equal(reached,true);assert.equal((await containers()).length,1)
 }finally{DockerEngine.prototype.request=original;await service.close()}
 assert.deepEqual(await containers(),[])
})
