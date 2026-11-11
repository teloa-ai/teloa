import test from 'node:test'
import assert from 'node:assert/strict'
import {createHash,randomUUID} from 'node:crypto'
import {mkdtemp,mkdir,readdir,readFile,rm,lstat,writeFile,symlink,rename} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {join,dirname} from 'node:path'
import {spawn} from 'node:child_process'
import {once} from 'node:events'
import {createRequire} from 'node:module'
import {pathToFileURL,fileURLToPath} from 'node:url'
import ts from 'typescript'
import {Context} from '@deepseek-ai/cordis'
import {Session,SessionId,SessionSeq,type SessionHeader,type SessionEvent} from '@deepseek-ai/dsh-session'
import type {SessionPersistence} from '@deepseek-ai/dsh-session-persistence'
import '@deepseek-ai/dsh-session-title'
import {patchedNativePackage} from './fixtures/native-patched-package.ts'
import {deferred} from './fixtures/native-subagent-admission.ts'
import {readTeamPurgeManifestBody} from '@teloa/backend'
type Command={requestId:string;snapshotHash:string;manifestHash:string}
type Snapshot={sessionId:string;header:SessionHeader;events:readonly SessionEvent[];inheritedEventCount:number;snapshotHash:string;manifestHash:string;files:readonly {name:string;bytes:number;sha256:string}[]}
type Candidate=Command&Snapshot&{signal:AbortSignal}
type Receipt=Command&{schema:'teloa.native-session-purge/v1';sessionId:string;acceptedAt:string;completedAt:string;files:readonly {name:string;bytes:number;sha256:string}[]}
type PurgeStore=SessionPersistence&{inspectPurgeSnapshot(id:SessionId,options?:{signal?:AbortSignal}):Promise<Snapshot>;purgeWithAdmission(id:SessionId,request:Command,admission:(candidate:Candidate)=>unknown,options?:{signal?:AbortSignal}):Promise<Receipt>}
const hash=(value:string|Uint8Array)=>createHash('sha256').update(value).digest('hex')
const canonical=(v:any):any=>Array.isArray(v)?v.map(canonical):v&&typeof v==='object'?Object.fromEntries(Object.entries(v).sort(([a],[b])=>a<b?-1:a>b?1:0).map(([k,x])=>[k,canonical(x)])):v
const lease=()=>Object.freeze({assertCurrent(){return undefined}})
async function fixture(t:any,compression:'none'|'zstd'='none'){
 const seam=await patchedNativePackage<typeof import('@deepseek-ai/dsh-session-persistence')>(t,{packageName:'@deepseek-ai/dsh-session-persistence',compatBasename:'dsh-session-persistence-0.2.1-rc.2-open-admission'})
 const backend=await patchedNativePackage<typeof import('@deepseek-ai/dsh-session-persistence-jsonl')>(t,{packageName:'@deepseek-ai/dsh-session-persistence-jsonl',compatBasename:'dsh-session-persistence-jsonl-0.2.1-rc.2-open-admission',overrides:{'@deepseek-ai/dsh-session-persistence':seam.root}})
 const root=await mkdtemp(join(tmpdir(),'teloa-native-purge-'));t.after(()=>rm(root,{recursive:true,force:true}))
 const contexts:Context[]=[];t.after(async()=>{for(const ctx of contexts.reverse())await ctx.fiber.dispose()})
 const mount=async()=>{const ctx=new Context();contexts.push(ctx);await ctx.plugin(backend.namespace,{root,compression});return {ctx,store:ctx.sessionPersistence as PurgeStore}}
 const {ctx,store}=await mount(),id=SessionId('purge-'+randomUUID()),session=Session.create(id)
 const events:SessionEvent[]=[{type:'session/title',seq:SessionSeq(0),time:1,data:{title:'sensitive native conversation',messageSeqs:[],source:{kind:'user'}}}]
 const writer=await store.create(session.header);await writer.append(events);await writer.flush();await writer.close()
 const path=join(root,(await readdir(root,{recursive:true})).find(name=>name.endsWith('.jsonl'+(compression==='zstd'?'.zstd':'')))!),directory=dirname(path),bytes=await readFile(path)
 const snapshot=await store.inspectPurgeSnapshot(id)
 const reader=await store.open(id,'read');const current=await reader.read();const command={requestId:randomUUID(),snapshotHash:hash(JSON.stringify(canonical({header:reader.header,events:current.events,inheritedEventCount:Number(reader.inheritedEventCount)}))),manifestHash:snapshot.manifestHash};await reader.close()
 return {ctx,store,root,id,path,directory,bytes,command,session,events,mount,seam,backend}
}
for(const compression of ['none','zstd'] as const)test('真实 '+compression+' 日志经固定内容确认清除，保留锁与回执且重启后不能复活原身份',async t=>{
 const f=await fixture(t,compression),before=await lstat(join(f.directory,'session.lock')),reader=await f.store.open(f.id,'read');t.after(()=>reader.close())
 const neighborId=SessionId('retained-neighbor'),neighbor=Session.create(neighborId,[],{...Session.create(neighborId).header,cwd:'/retained-project'}),neighborWriter=await f.store.create(neighbor.header);await neighborWriter.append(f.events);await neighborWriter.flush();await neighborWriter.close()
 let checks=0;const receipt=await f.store.purgeWithAdmission(f.id,f.command,candidate=>{checks++;assert.equal(candidate.sessionId,f.id);assert.deepEqual(candidate.events,f.events);assert.equal(candidate.snapshotHash,f.command.snapshotHash);assert.ok(Object.isFrozen(candidate)&&Object.isFrozen(candidate.header)&&Object.isFrozen(candidate.events)&&Object.isFrozen(candidate.events[0]!.data));return lease()})
 assert.equal(checks,1);assert.equal(receipt.files[0]!.sha256,hash(f.bytes));assert.equal(receipt.files[0]!.bytes,f.bytes.length);assert.ok(!JSON.stringify(receipt).includes('sensitive'))
 await assert.rejects(readFile(f.path),{code:'ENOENT'});assert.equal((await lstat(join(f.directory,'session.lock'))).ino,before.ino)
 assert.equal(await f.store.stat(f.id),undefined);assert.deepEqual((await f.store.list()).map(row=>row.header.id),[neighbor.id]);await assert.rejects(reader.read(),/not found/)
 await assert.rejects(f.store.create(f.session.header),/not found/);await assert.rejects(f.store.create({...f.session.header,cwd:'/another-project'}),/not found/)
 await f.ctx.fiber.dispose();const restarted=await f.mount();assert.deepEqual(await restarted.store.purgeWithAdmission(f.id,f.command,()=>{throw Error('已接受的清除不能再次索取正文授权')}),receipt)
 assert.equal(await restarted.store.stat(f.id),undefined);assert.deepEqual((await restarted.store.list()).map(row=>row.header.id),[neighbor.id]);await assert.rejects(restarted.store.open(f.id,'write'),/not found/)
 const retainedReader=await restarted.store.open(neighbor.id,'read');try{assert.deepEqual((await retainedReader.read()).events,f.events)}finally{await retainedReader.close()}
 await assert.rejects(restarted.store.purgeWithAdmission(f.id,{...f.command,requestId:randomUUID()},lease),/purge record/)
})
test('摘要不符、拒绝、最终授权失效或不合法票据都保持原字节，并释放写锁',async t=>{
 const f=await fixture(t);let calls=0
 await assert.rejects(f.store.purgeWithAdmission(f.id,{...f.command,snapshotHash:'0'.repeat(64)},()=>{calls++;return lease()}),/purge record/);assert.equal(calls,0)
 for(const admission of [()=>{throw Error('denied')},()=>({assertCurrent(){}}),()=>Object.freeze({async assertCurrent(){}})])await assert.rejects(f.store.purgeWithAdmission(f.id,f.command,admission),/denied|admission/)
 let current=true;const target=f.store as any,original=target.writeSyncedTempFile
 target.writeSyncedTempFile=async(...args:any[])=>{const value=await original.apply(target,args);current=false;return value}
 await assert.rejects(f.store.purgeWithAdmission(f.id,f.command,()=>Object.freeze({assertCurrent(){if(!current)throw Error('revoked')}})),/revoked/);target.writeSyncedTempFile=original
 assert.deepEqual(await readFile(f.path),f.bytes);assert.deepEqual((await readdir(f.directory)).sort(),['session.lock','session.v4.jsonl']);const writer=await f.store.open(f.id,'write');await writer.close()
})
test('现有写入者和另一存储实例的内核写锁都拒绝清除，回调不执行',async t=>{
 const f=await fixture(t),other=await f.mount();let calls=0;const admission=()=>{calls++;return lease()},writer=await f.store.open(f.id,'write')
 try{await assert.rejects(f.store.purgeWithAdmission(f.id,f.command,admission),/owned|owner|ownership/);await assert.rejects(other.store.purgeWithAdmission(f.id,f.command,admission),/owned|owner|ownership/)}finally{await writer.close()}
 assert.equal(calls,0);assert.deepEqual(await readFile(f.path),f.bytes);await other.store.purgeWithAdmission(f.id,f.command,admission);assert.equal(calls,1)
})
test('等待确认时取消释放原写锁，迟到的许可不删除内容',async t=>{
 const f=await fixture(t),entered=deferred<void>(),pending=deferred<unknown>(),abort=new AbortController()
 const operation=f.store.purgeWithAdmission(f.id,f.command,()=>{entered.resolve();return pending.promise},{signal:abort.signal});await entered.promise;abort.abort(Error('cancelled'))
 await assert.rejects(operation,/cancelled/);pending.resolve(lease());await new Promise<void>(resolve=>setImmediate(resolve));assert.deepEqual(await readFile(f.path),f.bytes)
 const writer=await f.store.open(f.id,'write');await writer.close();assert.deepEqual((await readdir(f.directory)).sort(),['session.lock','session.v4.jsonl'])
})
for(const boundary of ['intent','deleted','completed'] as const)test('在 '+boundary+' 边界失败后沿原请求完成，已接受内容不可再读取或重建',async t=>{
 const f=await fixture(t),target=f.store as any,original=target.publishPurgeFile
 target.publishPurgeFile=async(directory:string,name:string,...args:any[])=>{
  if(boundary==='deleted'&&name==='session.purge.completed.json')throw Error('injected crash')
  const result=await original.call(target,directory,name,...args)
  if(boundary==='intent'&&name==='session.purge.json'||boundary==='completed'&&name==='session.purge.completed.json')throw Error('injected crash')
  return result
 }
 await assert.rejects(f.store.purgeWithAdmission(f.id,f.command,lease),/injected crash/)
 assert.equal(await f.store.stat(f.id),undefined);assert.deepEqual(await f.store.list(),[]);await assert.rejects(f.store.open(f.id,'read'),/not found/);await assert.rejects(f.store.create(f.session.header),/not found/)
 await f.ctx.fiber.dispose();const retry=await f.mount(),receipt=await retry.store.purgeWithAdmission(f.id,f.command,()=>{throw Error('原授权已持久接受')})
 assert.equal(receipt.requestId,f.command.requestId);await assert.rejects(readFile(f.path),{code:'ENOENT'});assert.deepEqual((await readdir(f.directory)).sort(),['session.lock','session.purge.completed.json','session.purge.json'])
 assert.deepEqual(await retry.store.purgeWithAdmission(f.id,f.command,lease),receipt)
})
test('落盘前遗留的元数据临时文件可重试，未接受的请求仍须重新确认',async t=>{
 const f=await fixture(t),target=f.store as any,original=target.writeSyncedTempFile
 target.writeSyncedTempFile=async(...args:any[])=>{await original.apply(target,args);throw Error('staging interrupted')}
 await assert.rejects(f.store.purgeWithAdmission(f.id,f.command,lease),/staging interrupted/);assert.deepEqual(await readFile(f.path),f.bytes);assert.ok((await readdir(f.directory)).some(name=>name.endsWith('.tmp')))
 await f.ctx.fiber.dispose();const retry=await f.mount();let authorized=0;await retry.store.purgeWithAdmission(f.id,f.command,()=>{authorized++;return lease()});assert.equal(authorized,1)
 assert.ok(!(await readdir(f.directory)).some(name=>name.endsWith('.tmp')))
})
test('未知附件、替换的文件和受管目录软链均拒绝，不能跟随路径删除外部内容',async t=>{
 const f=await fixture(t),extra=join(f.directory,'external.txt');await writeFile(extra,'not owned by session log')
 await assert.rejects(f.store.purgeWithAdmission(f.id,f.command,lease),/purge record/);assert.deepEqual(await readFile(f.path),f.bytes);await rm(extra)
 const foreign=join(f.root,'outside-body');await writeFile(foreign,f.bytes);await rm(f.path);await symlink(foreign,f.path)
 await assert.rejects(f.store.purgeWithAdmission(f.id,f.command,lease),/purge record|identity/);assert.deepEqual(await readFile(foreign),f.bytes)
 await rm(f.path);await writeFile(f.path,f.bytes);const kept=join(f.root,'kept-directory');await rename(f.directory,kept);await symlink(kept,f.directory,'dir')
 await assert.rejects(f.store.purgeWithAdmission(f.id,f.command,lease),/purge record/);assert.deepEqual(await readFile(join(kept,'session.v4.jsonl')),f.bytes)
})
test('接受后文件被改写不删除新字节，失败回执不能冒充已完成',async t=>{
 const f=await fixture(t),target=f.store as any,original=target.publishPurgeFile
 target.publishPurgeFile=async(directory:string,name:string,...args:any[])=>{const result=await original.call(target,directory,name,...args);if(name==='session.purge.json')await writeFile(f.path,Buffer.concat([f.bytes,Buffer.from('changed')]));return result}
 await assert.rejects(f.store.purgeWithAdmission(f.id,f.command,lease),/purge record/);assert.ok((await readFile(f.path)).includes(Buffer.from('changed')));await assert.rejects(readFile(join(f.directory,'session.purge.completed.json')),{code:'ENOENT'})
 assert.equal(await f.store.stat(f.id),undefined)
})
test('服务卸载取消尚未接受的清除并等待释放锁，不接纳迟到许可',async t=>{
 const f=await fixture(t),entered=deferred<void>(),pending=deferred<unknown>()
 const operation=f.store.purgeWithAdmission(f.id,f.command,()=>{entered.resolve();return pending.promise});const rejection=assert.rejects(operation,/disposed/)
 await entered.promise;await f.ctx.fiber.dispose();await rejection;pending.resolve(lease());await new Promise<void>(resolve=>setImmediate(resolve))
 assert.deepEqual(await readFile(f.path),f.bytes);const retry=await f.mount(),writer=await retry.store.open(f.id,'write');await writer.close()
})
test('缺少后端支持明确拒绝；当前格式有撕裂尾部时也不修复或删除',async t=>{
 const f=await fixture(t),unsupported=Object.create(f.seam.namespace.SessionPersistence.prototype) as PurgeStore
 await assert.rejects(unsupported.purgeWithAdmission(f.id,f.command,()=>{throw Error('不可调用')}),{name:'SessionPurgeUnsupportedError'})
 const torn=Buffer.concat([f.bytes,Buffer.from('{"type":')]);await writeFile(f.path,torn);let called=false
 await assert.rejects(f.store.purgeWithAdmission(f.id,f.command,()=>{called=true;return lease()}),/purge record/);assert.equal(called,false);assert.deepEqual(await readFile(f.path),torn)
})
test('内核锁阻止跨进程同时清除，进程在持久接受后被强杀仍可沿原请求完成', {timeout:15000},async t=>{
 const f=await fixture(t),contextUrl=pathToFileURL(createRequire(import.meta.url).resolve('@deepseek-ai/cordis')).href,backendUrl=pathToFileURL(join(f.backend.root,'lib/index.js')).href
 const code=`import {Context} from ${JSON.stringify(contextUrl)};import * as backend from ${JSON.stringify(backendUrl)};
 const ctx=new Context();await ctx.plugin(backend,{root:${JSON.stringify(f.root)},compression:'none'});const store=ctx.sessionPersistence,original=store.publishPurgeFile,keepAlive=setInterval(()=>{},1000);
 store.publishPurgeFile=async(...args)=>{const result=await original.apply(store,args);if(args[1]==='session.purge.json'){process.stdout.write('accepted\\n');await new Promise(()=>{})}return result};
 await store.purgeWithAdmission(${JSON.stringify(f.id)},${JSON.stringify(f.command)},()=>Object.freeze({assertCurrent(){return undefined}}));clearInterval(keepAlive);await ctx.fiber.dispose();`
 const child=spawn(process.execPath,['--input-type=module','-e',code],{stdio:['ignore','pipe','pipe']});let stderr='';child.stderr.on('data',chunk=>{stderr+=chunk.toString()})
 t.after(()=>{if(child.exitCode===null&&child.signalCode===null)child.kill('SIGKILL')})
 await new Promise<void>((resolve,reject)=>{let output='';const finish=()=>reject(Error('child exited before durable intent: '+stderr));child.once('exit',finish);child.once('error',reject);child.stdout.on('data',chunk=>{output+=chunk.toString();if(output.includes('accepted\n')){child.off('exit',finish);resolve()}})})
 assert.equal(await f.store.stat(f.id),undefined);await assert.rejects(f.store.purgeWithAdmission(f.id,f.command,lease),/owned|owner|ownership/)
 await assert.rejects(f.store.inspectPurgeSnapshot(f.id),/owned|owner|ownership/)
 const exited=once(child,'exit');child.kill('SIGKILL');await exited
 const receipt=await f.store.purgeWithAdmission(f.id,f.command,()=>{throw Error('不重新执行已接受授权')});assert.equal(receipt.requestId,f.command.requestId);await assert.rejects(readFile(f.path),{code:'ENOENT'})
})
for(const compression of ['none','zstd'] as const)test('固定清单读取真实 '+compression+' 文件，冻结正文和字节摘要且不修改日志',async t=>{
 const f=await fixture(t,compression),before=await lstat(f.path),names=(await readdir(f.directory)).sort(),target=f.store as any
 target.flush=()=>assert.fail('固定清单不能 flush');target.publishPurgeFile=()=>assert.fail('固定清单不能写意图');target.writeSyncedTempFile=()=>assert.fail('固定清单不能暂存文件')
 const snapshot=await f.store.inspectPurgeSnapshot(f.id)
 assert.equal(snapshot.sessionId,f.id);assert.deepEqual(snapshot.events,f.events);assert.equal(snapshot.snapshotHash,f.command.snapshotHash)
 assert.deepEqual(snapshot.files,[{name:'session.v4.jsonl'+(compression==='zstd'?'.zstd':''),bytes:f.bytes.length,sha256:hash(f.bytes)}])
 assert.equal(snapshot.manifestHash,hash(JSON.stringify(canonical({sessionId:f.id,snapshotHash:snapshot.snapshotHash,files:snapshot.files}))))
 // 真正 SDK 返回的文件事实可以进入后端清单；数据库及共享附件尚未扫描，明确保留阻塞项。
 const body=readTeamPurgeManifestBody({schema:'teloa.team-purge-manifest/v1',ownerId:'native-snapshot-owner',requestId:f.command.requestId,scope:'snapshot_team',archiveRequestId:randomUUID(),impactHash:'0'.repeat(64),
  database:{evidenceHash:'0'.repeat(64),blockedBy:['not-scanned'],rows:[]},
  native:{evidenceHash:'0'.repeat(64),blockedBy:[],sessions:[{sessionId:f.id,action:'purge',referenceHash:'0'.repeat(64),snapshot:{snapshotHash:snapshot.snapshotHash,manifestHash:snapshot.manifestHash,files:snapshot.files}}]},
  files:{evidenceHash:'0'.repeat(64),blockedBy:['not-scanned'],items:[]}})
 assert.deepEqual(body.native.sessions[0]!.snapshot?.files,snapshot.files)
 assert.deepEqual(body.files.blockedBy,['not-scanned'])
 assert.ok(Object.isFrozen(snapshot)&&Object.isFrozen(snapshot.header)&&Object.isFrozen(snapshot.events)&&Object.isFrozen(snapshot.events[0]!.data)&&Object.isFrozen(snapshot.files)&&Object.isFrozen(snapshot.files[0]))
 assert.throws(()=>{snapshot.files[0]!.sha256='changed'},TypeError)
 assert.deepEqual(await f.store.inspectPurgeSnapshot(f.id),snapshot);assert.deepEqual((await readdir(f.directory)).sort(),names)
 const after=await lstat(f.path);assert.equal(after.ino,before.ino);assert.equal(after.mtimeMs,before.mtimeMs);assert.deepEqual(await readFile(f.path),f.bytes)
 const writer=await f.store.open(f.id,'write');await writer.close()
})
test('正文相同但物理编码改变后拒绝旧清单，重新核对后才能清除',async t=>{
 const f=await fixture(t),reencoded=Buffer.from(f.bytes.toString('utf8').split('\n').map(row=>row?' '+row:row).join('\n'))
 await writeFile(f.path,reencoded)
 const current=await f.store.inspectPurgeSnapshot(f.id)
 assert.equal(current.snapshotHash,f.command.snapshotHash);assert.notEqual(current.manifestHash,f.command.manifestHash);assert.deepEqual(current.events,f.events)
 await assert.rejects(f.store.purgeWithAdmission(f.id,f.command,()=>assert.fail('变更后的文件不能沿旧清单授权')),/purge record/)
 assert.deepEqual(await readFile(f.path),reencoded);assert.deepEqual((await readdir(f.directory)).sort(),['session.lock','session.v4.jsonl'])
 const receipt=await f.store.purgeWithAdmission(f.id,{...f.command,manifestHash:current.manifestHash},candidate=>{assert.deepEqual(candidate.files,current.files);assert.ok(Object.isFrozen(candidate.files)&&Object.isFrozen(candidate.files[0]));return lease()})
 assert.equal(receipt.manifestHash,current.manifestHash);assert.equal(receipt.files[0]!.sha256,hash(reencoded))
})
test('固定清单不会保留写锁或授权未来内容，正常追加后必须重新核对',async t=>{
 const f=await fixture(t),writer=await f.store.open(f.id,'write')
 await writer.append([{type:'session/title',seq:SessionSeq(1),time:2,data:{title:'appended after inspection',messageSeqs:[],source:{kind:'user'}}}]);await writer.flush();await writer.close()
 const current=await f.store.inspectPurgeSnapshot(f.id)
 assert.notEqual(current.snapshotHash,f.command.snapshotHash);assert.notEqual(current.manifestHash,f.command.manifestHash)
 await assert.rejects(f.store.purgeWithAdmission(f.id,f.command,()=>assert.fail('旧快照无授权效力')),/purge record/)
 assert.ok((await readFile(f.path)).includes(Buffer.from('appended after inspection')))
})
test('缺少、伪造或重试时替换物理清单摘要均不能接受清除',async t=>{
 const f=await fixture(t),{manifestHash,...logicalOnly}=f.command
 for(const command of [logicalOnly,{...f.command,manifestHash:'bad'},{...f.command,manifestHash:'f'.repeat(64)}])await assert.rejects(f.store.purgeWithAdmission(f.id,command as Command,()=>assert.fail('无有效清单不得授权')),/purge record/)
 assert.deepEqual(await readFile(f.path),f.bytes)
 const receipt=await f.store.purgeWithAdmission(f.id,f.command,lease)
 await assert.rejects(f.store.purgeWithAdmission(f.id,{...f.command,manifestHash:'f'.repeat(64)},lease),/purge record/)
 await assert.rejects(f.store.inspectPurgeSnapshot(f.id),/purge record/)
 assert.deepEqual(await f.store.purgeWithAdmission(f.id,f.command,lease),receipt)
})
test('清单与清除共用原生写入者和内核锁，两个存储实例不能越过在用会话',async t=>{
 const f=await fixture(t),other=await f.mount(),writer=await f.store.open(f.id,'write')
 try{await assert.rejects(f.store.inspectPurgeSnapshot(f.id),/owned|owner|ownership/);await assert.rejects(other.store.inspectPurgeSnapshot(f.id),/owned|owner|ownership/)}finally{await writer.close()}
 assert.deepEqual(await other.store.inspectPurgeSnapshot(f.id),await f.store.inspectPurgeSnapshot(f.id))
})
for(const action of ['cancel','dispose'] as const)test('清单读取中 '+action+' 会等待正在读取的文件结束后释放内核锁',async t=>{
 const f=await fixture(t),other=await f.mount(),target=f.store as any,original=target.decodeStoredLog,entered=deferred<void>(),proceed=deferred<void>(),caller=new AbortController()
 target.decodeStoredLog=async(...args:any[])=>{entered.resolve();await proceed.promise;return original.apply(target,args)}
 const operation=f.store.inspectPurgeSnapshot(f.id,{signal:caller.signal}),rejection=assert.rejects(operation,action==='cancel'?/snapshot cancelled/:/disposed/)
 await entered.promise
 let stopped=false;const stopping=action==='dispose'?f.ctx.fiber.dispose().then(()=>{stopped=true}):Promise.resolve()
 if(action==='cancel')caller.abort(Error('snapshot cancelled'))
 await new Promise<void>(resolve=>setImmediate(resolve));assert.equal(stopped,false)
 await assert.rejects(other.store.open(f.id,'write'),/owned|owner|ownership/)
 proceed.resolve();await rejection;await stopping
 const writer=await other.store.open(f.id,'write');await writer.close();assert.deepEqual(await readFile(f.path),f.bytes)
 assert.deepEqual((await readdir(f.directory)).sort(),['session.lock','session.v4.jsonl'])
})
test('清单失败不修复撕裂尾部、不清理未知文件，也不跟随受管文件软链',async t=>{
 const f=await fixture(t),extra=join(f.directory,'attachment.bin')
 await writeFile(extra,'unowned attachment');await assert.rejects(f.store.inspectPurgeSnapshot(f.id),/purge record/);assert.equal(await readFile(extra,'utf8'),'unowned attachment');await rm(extra)
 const torn=Buffer.concat([f.bytes,Buffer.from('{"type":')]);await writeFile(f.path,torn);await assert.rejects(f.store.inspectPurgeSnapshot(f.id),/purge record/);assert.deepEqual(await readFile(f.path),torn)
 const foreign=join(f.root,'unowned-native-log');await writeFile(foreign,f.bytes);await rm(f.path);await symlink(foreign,f.path)
 await assert.rejects(f.store.inspectPurgeSnapshot(f.id),/purge record|identity/);assert.deepEqual(await readFile(foreign),f.bytes)
 await rm(f.path);await writeFile(f.path,f.bytes);const writer=await f.store.open(f.id,'write');await writer.close()
})
test('核对后文件发生替换时不交付清单，授权期间新增文件也不接受清除',async t=>{
 const f=await fixture(t),target=f.store as any,original=target.preparePurgeSnapshot
 const extra=join(f.directory,'new-attachment.bin')
 target.preparePurgeSnapshot=async(...args:any[])=>{const prepared=await original.apply(target,args);await writeFile(extra,'shared');return prepared}
 await assert.rejects(f.store.inspectPurgeSnapshot(f.id),/purge record/);await rm(extra)
 target.preparePurgeSnapshot=async(...args:any[])=>{const prepared=await original.apply(target,args);const backup=f.path+'.original';await rename(f.path,backup);await writeFile(f.path,f.bytes);await rm(backup);return prepared}
 await assert.rejects(f.store.inspectPurgeSnapshot(f.id),/purge record/);target.preparePurgeSnapshot=original
 await assert.rejects(f.store.purgeWithAdmission(f.id,f.command,async()=>{await writeFile(extra,'shared');return lease()}),/purge record/)
 assert.deepEqual(await readFile(f.path),f.bytes);assert.equal(await readFile(extra,'utf8'),'shared');await assert.rejects(readFile(join(f.directory,'session.purge.json')),{code:'ENOENT'})
})
for(const method of ['inspect','purge'] as const)test(method+' 持锁期间父目录被替换，即使日志与锁仍是原 inode 也拒绝继续',async t=>{
 const f=await fixture(t),target=f.store as any,original=target.acquireLease,backup=f.directory+'-before-replacement',logInode=(await lstat(f.path)).ino
 target.acquireLease=async(...args:any[])=>{
  const owned=await original.apply(target,args)
  await rename(f.directory,backup);await mkdir(f.directory)
  for(const name of await readdir(backup))await rename(join(backup,name),join(f.directory,name))
  return owned
 }
 await assert.rejects(method==='inspect'?f.store.inspectPurgeSnapshot(f.id):f.store.purgeWithAdmission(f.id,f.command,()=>assert.fail('目录已变化')),/purge record/)
 assert.equal((await lstat(f.path)).ino,logInode);assert.deepEqual(await readFile(f.path),f.bytes);assert.deepEqual((await readdir(f.directory)).sort(),['session.lock','session.v4.jsonl'])
 target.acquireLease=original
 const writer=await f.store.open(f.id,'write');await writer.close()
})
test('确认完成后暂存意图期间目录更换也不发布清除许可',async t=>{
 const f=await fixture(t),target=f.store as any,original=target.writeSyncedTempFile,backup=f.directory+'-before-publication'
 target.writeSyncedTempFile=async(...args:any[])=>{
  const temporary=await original.apply(target,args)
  await rename(f.directory,backup);await mkdir(f.directory)
  for(const name of await readdir(backup))await rename(join(backup,name),join(f.directory,name))
  return temporary
 }
 await assert.rejects(f.store.purgeWithAdmission(f.id,f.command,lease),/purge record/)
 assert.deepEqual(await readFile(f.path),f.bytes);assert.deepEqual((await readdir(f.directory)).sort(),['session.lock','session.v4.jsonl'])
})
test('清单在未实现后端、已取消或不存在的会话上明确失败，不创建会话',async t=>{
 const f=await fixture(t),unsupported=Object.create(f.seam.namespace.SessionPersistence.prototype) as PurgeStore
 await assert.rejects(unsupported.inspectPurgeSnapshot(f.id),{name:'SessionPurgeUnsupportedError'})
 const abort=new AbortController();abort.abort(Error('already cancelled'))
 await assert.rejects(f.store.inspectPurgeSnapshot(f.id,{signal:abort.signal}),/already cancelled/)
 await assert.rejects(f.store.inspectPurgeSnapshot(SessionId('never-created')),/not found/)
 assert.deepEqual((await f.store.list()).map(row=>row.header.id),[f.id]);assert.deepEqual(await readFile(f.path),f.bytes)
})
test('持久意图文件摘要被改写后拒绝恢复，不能扩大固定删除集合',async t=>{
 const f=await fixture(t),target=f.store as any,original=target.publishPurgeFile
 target.publishPurgeFile=async(...args:any[])=>{const value=await original.apply(target,args);if(args[1]==='session.purge.json')throw Error('accepted crash');return value}
 await assert.rejects(f.store.purgeWithAdmission(f.id,f.command,lease),/accepted crash/)
 const path=join(f.directory,'session.purge.json'),record=JSON.parse(await readFile(path,'utf8'));record.files[0].sha256='e'.repeat(64);await writeFile(path,JSON.stringify(record)+'\n')
 await f.ctx.fiber.dispose();const restarted=await f.mount()
 await assert.rejects(restarted.store.purgeWithAdmission(f.id,f.command,lease),/purge record/);assert.deepEqual(await readFile(f.path),f.bytes)
 await assert.rejects(readFile(join(f.directory,'session.purge.completed.json')),{code:'ENOENT'})
})
test('公开清除契约允许异步核验但要求同步许可，候选与回执保持只读',async t=>{
 const f=await fixture(t),path=join(f.seam.root,'purge-type-contract.ts')
 await writeFile(path,`import type {SessionPersistence,SessionPurgeAdmission,SessionPurgeRequest,SessionPurgeReceipt,SessionPurgeSnapshot} from './lib/types/index.js'
declare const store:SessionPersistence
declare const id:Parameters<SessionPersistence['purgeWithAdmission']>[0]
const request:SessionPurgeRequest={requestId:'id',snapshotHash:'hash',manifestHash:'hash'}
const policy:SessionPurgeAdmission=async input=>{
 input.signal.throwIfAborted()
 // @ts-expect-error immutable snapshot
 input.header.id=id
 // @ts-expect-error immutable events
 input.events.push(input.events[0]!)
 // @ts-expect-error immutable physical manifest
 input.files[0]!.sha256='changed'
 return Object.freeze({assertCurrent(){return undefined}})
}
const operation:Promise<SessionPurgeReceipt>=store.purgeWithAdmission(id,request,policy)
const snapshot:Promise<SessionPurgeSnapshot>=store.inspectPurgeSnapshot(id)
snapshot.then(value=>{
 // @ts-expect-error immutable body
 value.header.id=id
 // @ts-expect-error immutable physical manifest
 value.files.push(value.files[0]!)
 // @ts-expect-error immutable manifest digest
 value.manifestHash='changed'
})
// @ts-expect-error logical hash alone cannot identify a fixed file manifest
store.purgeWithAdmission(id,{requestId:'id',snapshotHash:'hash'},policy)
operation.then(receipt=>{
 // @ts-expect-error immutable receipt
 receipt.files[0]!.sha256='changed'
})
// @ts-expect-error asynchronous assertions cannot grant permission
store.purgeWithAdmission(id,request,()=>Object.freeze({async assertCurrent(){}}))
`)
 const program=ts.createProgram([path],{noEmit:true,strict:true,skipLibCheck:true,module:ts.ModuleKind.ESNext,moduleResolution:ts.ModuleResolutionKind.Bundler,target:ts.ScriptTarget.ES2022,typeRoots:[fileURLToPath(new URL('../../../node_modules/@types',import.meta.url))]})
 assert.deepEqual(ts.getPreEmitDiagnostics(program).map(d=>ts.flattenDiagnosticMessageText(d.messageText,'\n')),[])
})
