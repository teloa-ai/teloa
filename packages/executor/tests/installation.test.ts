import test from 'node:test'
import assert from 'node:assert/strict'
import {mkdtemp,readFile,writeFile,rm,unlink,chmod,symlink,lstat} from 'node:fs/promises'
import {join} from 'node:path'
import {randomUUID} from 'node:crypto'
import {createServer} from 'node:http'
import {prepareExecutorInstallation,prepareExecutorImage,executorImage,readExecutorInstallation,assertExecutorEngine} from '../src/installation.ts'

async function fakeEngine(t:{after:(fn:()=>Promise<void>)=>unknown},root:string){
 const socket=join(root,'docker.sock'),state={ID:'engine-original-identity'},requests:string[]=[]
 const server=createServer((req,res)=>{requests.push(req.method+' '+req.url);if(req.url==='/v1.45/info')res.end(JSON.stringify(state));else res.writeHead(404).end()})
 await new Promise<void>(resolve=>server.listen(socket,resolve));t.after(()=>new Promise<void>(resolve=>{server.closeAllConnections();server.close(()=>resolve())}))
 return {socket,state,requests}
}

test('控制身份只创建一次，重启及中断后的令牌投影恢复沿用原身份，不接管其他安装',async t=>{
 const root=await mkdtemp('/tmp/teloa-exec-install-');t.after(()=>rm(root,{recursive:true,force:true}));const id=randomUUID(),directory=join(root,'control'),{socket}=await fakeEngine(t,root)
 const first=await prepareExecutorInstallation(directory,socket,{installationId:id}),before=await readFile(join(directory,'installation.json'))
 assert.equal(first.image,executorImage);assert.equal(first.installationId,id);assert.equal((await lstat(directory)).mode&0o777,0o700);assert.equal((await lstat(join(directory,'control.token'))).mode&0o777,0o600)
 assert.deepEqual(await prepareExecutorInstallation(directory,socket,{installationId:id}),first)
 await unlink(join(directory,'control.token'));assert.deepEqual(await prepareExecutorInstallation(directory,socket,{installationId:id}),first)
 await assert.rejects(prepareExecutorInstallation(directory,socket,{installationId:randomUUID()}));assert.deepEqual(await readFile(join(directory,'installation.json')),before)
 await writeFile(join(directory,'control.token'),'0'.repeat(64));await assert.rejects(prepareExecutorInstallation(directory,socket));assert.equal(await readFile(join(directory,'control.token'),'utf8'),'0'.repeat(64))
 await unlink(join(directory,'installation.json'));await assert.rejects(prepareExecutorInstallation(directory,socket));await assert.rejects(readExecutorInstallation(directory,id))
})

test('控制文件与目录拒绝软链接、公开写入及损坏格式，共享模式仅允许同组读取',async t=>{
 const root=await mkdtemp('/tmp/teloa-exec-mode-');t.after(()=>rm(root,{recursive:true,force:true}));const directory=join(root,'control'),{socket}=await fakeEngine(t,root)
 const config=await prepareExecutorInstallation(directory,socket,{sharedGroup:true});assert.equal((await lstat(directory)).mode&0o777,0o750);assert.equal((await lstat(join(directory,'control.token'))).mode&0o777,0o640)
 await symlink(directory,join(root,'linked'));await assert.rejects(prepareExecutorInstallation(join(root,'linked'),socket))
 await chmod(directory,0o777);await assert.rejects(prepareExecutorInstallation(directory,socket));await chmod(directory,0o750)
 await chmod(join(directory,'installation.json'),0o644);await assert.rejects(prepareExecutorInstallation(directory,socket));await chmod(join(directory,'installation.json'),0o640)
 await writeFile(join(directory,'installation.json'),JSON.stringify({format:'old',installationId:config.installationId,token:config.token}));await assert.rejects(prepareExecutorInstallation(directory,socket))
})

test('安装固定真实 Docker 引擎身份及端点，不能把同路径的新引擎或缺失身份当成原安装',async t=>{
 const root=await mkdtemp('/tmp/teloa-exec-engine-');t.after(()=>rm(root,{recursive:true,force:true}));const directory=join(root,'control'),fake=await fakeEngine(t,root)
 const config=await prepareExecutorInstallation(directory,fake.socket),identity=await readExecutorInstallation(directory,config.installationId);assert.ok(identity)
 assert.equal(identity.engineId,fake.state.ID);assert.equal(identity.socketPath,fake.socket);await assertExecutorEngine(identity)
 fake.state.ID='different-engine';await assert.rejects(assertExecutorEngine(identity));await assert.rejects(prepareExecutorInstallation(directory,fake.socket));assert.deepEqual(await readExecutorInstallation(directory,config.installationId),identity)
 await assert.rejects(prepareExecutorInstallation(directory,join(root,'other.sock')));await assert.rejects(readExecutorInstallation(directory,randomUUID()))
 fake.state.ID='';await assert.rejects(prepareExecutorInstallation(join(root,'unbound'),fake.socket));assert.equal(await readExecutorInstallation(join(root,'unbound'),randomUUID()),undefined)
 assert.ok(fake.requests.every(row=>row==='GET /v1.45/info'))
})

test('固定镜像准备解析 Docker 拉取流并复核能力，失败、取消或自选镜像不能继续',async t=>{
 const root=await mkdtemp('/tmp/teloa-exec-pull-');t.after(()=>rm(root,{recursive:true,force:true}));const requests:string[]=[],socket=join(root,'docker.sock');let present=false,fail=false,hold=false
 const server=createServer((req,res)=>{requests.push(req.method+' '+req.url)
  if(req.url!.startsWith('/v1.45/images/create?')){assert.equal(new URL(req.url!,'http://docker').searchParams.get('fromImage'),executorImage);if(hold)return;res.writeHead(200);res.write(JSON.stringify({status:'Pulling'})+'\n');if(fail)res.end(JSON.stringify({error:'private daemon detail'})+'\n');else{present=true;res.end(JSON.stringify({status:'Complete'})+'\n')}return}
  if(req.url==='/v1.45/info'){res.end(JSON.stringify({ID:'engine-original-identity',OSType:'linux',MemoryLimit:true,CpuCfsQuota:true,PidsLimit:true}));return}
  res.writeHead(present?200:404);res.end(JSON.stringify({Os:'linux',Architecture:'arm64',Config:{}}))
 });await new Promise<void>(resolve=>server.listen(socket,resolve));t.after(()=>{server.closeAllConnections();return new Promise<void>(resolve=>server.close(()=>resolve()))})
 const config=await prepareExecutorInstallation(join(root,'control'),socket)
 await prepareExecutorImage(config,AbortSignal.timeout(5000));assert.equal(requests.filter(r=>r.startsWith('POST')).length,1)
 await prepareExecutorImage(config,AbortSignal.timeout(5000));assert.equal(requests.filter(r=>r.startsWith('POST')).length,1)
 await assert.rejects(prepareExecutorImage({...config,image:'arbitrary:latest'},AbortSignal.timeout(5000)));assert.equal(requests.filter(r=>r.startsWith('POST')).length,1)
 present=false;fail=true;await assert.rejects(prepareExecutorImage(config,AbortSignal.timeout(5000)));assert.equal(present,false)
 hold=true;await assert.rejects(prepareExecutorImage(config,AbortSignal.timeout(30)));assert.equal(present,false)
})
