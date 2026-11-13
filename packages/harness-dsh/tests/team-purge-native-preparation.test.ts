import test from 'node:test'
import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {readFile,readdir} from 'node:fs/promises'
import {join} from 'node:path'
import {SessionId,SessionSeq} from '@deepseek-ai/dsh-session'
import {createUserMessage} from '@deepseek-ai/dsh-llm'
import {LocalAttachmentStore} from '@deepseek-ai/dsh-attachment-local'
import type {SessionPersistence} from '@deepseek-ai/dsh-session-persistence'
import {readTeamPurgeManifestBody,type TeamPurgeSessionReference} from '@teloa/backend'
import {WorkError} from '@teloa/contract'
import {createTeamPurgeNativeOperations,prepareTeamPurgeNativeManifest,type TeamPurgeNativePreparationPorts,type TeamPurgeNativeRead} from '../src/team-purge-native-preparation.ts'
import {inspectTeamPurgeNativeInventory,teamPurgeNativeEvidenceHash} from '../src/team-purge-native-inventory.ts'
import {nativeInventoryStore} from './fixtures/native-inventory-store.ts'
import {deferred} from './fixtures/native-subagent-admission.ts'
const signal=()=>new AbortController().signal
const ref=(sessionId:string,scopes=['SOC']):TeamPurgeSessionReference=>({sessionId,scopes,unresolved:false,referenceHash:'a'.repeat(64)})
const lease=()=>Object.freeze({assertCurrent(){return undefined}})
async function fixture(t:any,compression:'none'|'zstd'='none'){
 const f=await nativeInventoryStore(t,compression),context={ownerId:'preparation-owner',scope:'SOC',archiveRequestId:randomUUID()},references:TeamPurgeSessionReference[]=[],read:string[]=[],batches:string[][]=[]
 const store=f.store as SessionPersistence&{inspectPurgeSnapshot:(id:SessionId,options:{signal:AbortSignal})=>Promise<TeamPurgeNativeRead>}
 const ports:TeamPurgeNativePreparationPorts={source:async()=>({...context,references}),list:s=>store.list({signal:s}),attached:()=>[],retained:async()=>[],inspect:async(id,s)=>{read.push(id);return store.inspectPurgeSnapshot(SessionId(id),{signal:s})},
  // 本文件以冷存储测试归属和清单；真实 AgentLoop 关闭链在 native-session-quiescence.test.ts 验收。
  quiesce:async(ids,seal,operation,s)=>{batches.push([...ids]);seal.assertCurrent();return operation(Object.freeze({sessionIds:ids,signal:s,assertCurrent:seal.assertCurrent}))}}
 return {...f,store,context,references,ports,read,batches,prepare:(overrides:Partial<TeamPurgeNativePreparationPorts>={},seal=lease(),s=signal())=>prepareTeamPurgeNativeManifest(context,{...ports,...overrides},seal,s)}
}
for(const compression of ['none','zstd'] as const)test('真实 '+compression+' 独占会话和子会话生成固定清单，共享父链与独立分支不读正文',async t=>{
 const f=await fixture(t,compression),root=await f.seed('root'),shared=await f.seed('shared'),own=await f.seed('owned')
 await f.seed('child',{origin:'subagent',parentSession:root.id,delegationDepth:1})
 await f.seed('shared-child',{origin:'subagent',parentSession:shared.id,delegationDepth:1})
 await f.seed('fork',{parentSession:own.id});await f.seed('unrelated')
 f.references.push(ref(root.id),ref(shared.id),ref(own.id),ref('shared-child',['general']))
 const names=(await readdir(f.root,{recursive:true})).filter(path=>path.endsWith(compression==='zstd'?'.zstd':'.jsonl')),before=await Promise.all(names.map(path=>readFile(join(f.root,path))))
 const result=await f.prepare();assert.deepEqual(result.blockedBy,[])
 assert.deepEqual(result.sessions.map(row=>[row.sessionId,row.action]),[['child','purge'],['owned','purge'],['root','purge'],['shared','retain'],['shared-child','retain']])
 assert.deepEqual(f.read,['child','owned','root']);assert.deepEqual(f.batches,[['child','owned','root']])
 assert.equal(result.sessions.find(row=>row.sessionId==='shared')?.snapshot,null)
 assert.ok(result.sessions.filter(row=>row.action==='purge').every(row=>row.snapshot.files[0]!.name==='session.v4.jsonl'+(compression==='zstd'?'.zstd':'')))
 assert.ok(Object.isFrozen(result)&&Object.isFrozen(result.sessions)&&Object.isFrozen(result.sessions[0]!.snapshot?.files))
 assert.ok(!JSON.stringify(result).includes('不可泄漏')&&!JSON.stringify(result).includes(f.root));assert.deepEqual(await Promise.all(names.map(path=>readFile(join(f.root,path)))),before)
})
test('清除包含附件的团队会话，独立会话仍能读取附件原件',async t=>{
 const f=await fixture(t),owned=await f.seed('owned'),retained=await f.seed('retained'),operationSignal=signal(),seal=lease()
 await f.ctx.plugin(LocalAttachmentStore,{dshHome:join(f.root,'attachment-home')})
 const data=Buffer.from('与独立会话共用的附件'),attachment=await f.ctx.attachments.saveFile({data,name:'shared.txt'})
 for(const session of [owned,retained]){
  const writer=await f.store.open(session.id,'write')
  try{
   await writer.append([{type:'user/message',seq:SessionSeq(1),time:2,data:createUserMessage({source:{kind:'user'},content:[{type:'file',attachment}]}),surfaceOp:'append'}])
   await writer.flush()
  }finally{await writer.close()}
 }
 assert.equal((await f.store.inspectPurgeSnapshot(owned.id,{signal:operationSignal})).events.length,2)
 f.references.push(ref(owned.id),ref(retained.id,['general','SOC']))
 const operations=createTeamPurgeNativeOperations(f.ports,f.store,f.ports.quiesce!)
 const inventory=await inspectTeamPurgeNativeInventory({scope:f.context.scope,references:f.references},f.ports,operationSignal)
 assert.equal(inventory.state,'observed')
 const native=await operations.prepare(f.context,f.ports.source,seal,operationSignal,inventory.evidenceHash)
 assert.deepEqual(native.blockedBy,[])
 assert.deepEqual(native.sessions.map(row=>[row.sessionId,row.action]),[['owned','purge'],['retained','retain']])
 const empty={evidenceHash:'b'.repeat(64),blockedBy:[]}
 const body=readTeamPurgeManifestBody({schema:'teloa.team-purge-manifest/v1',...f.context,requestId:randomUUID(),impactHash:'c'.repeat(64),native,
  database:{...empty,rows:[]},files:{...empty,items:[]}})
 const manifest={body,manifestHash:teamPurgeNativeEvidenceHash(body),preparedAt:'2030-01-01T00:00:00.000Z',recordHash:'d'.repeat(64)}
 const purge=()=>operations.purge(manifest,async()=>f.references,seal,operationSignal)
 await purge();await purge()
 assert.equal(await f.store.stat(owned.id),undefined)
 const stored=await f.store.inspectPurgeSnapshot(retained.id,{signal:operationSignal})
 const message=stored.events.find(event=>event.type==='user/message')
 assert.deepEqual(message?.data.content,[{type:'file',attachment}])
 const chunks=[]
 for await(const chunk of f.ctx.attachments.readFileStream(attachment))chunks.push(chunk)
 assert.deepEqual(Buffer.concat(chunks),data)
})
test('个人助手、他人预约及全部共享会话无需关闭和正文检查端口，空集合也是完整原生部分',async t=>{
 const f=await fixture(t),root=await f.seed('assistant');await f.seed('child',{origin:'subagent',parentSession:root.id});f.references.push(ref(root.id))
 const result=await f.prepare({retained:async()=>[root.id],quiesce:undefined,inspect:undefined});assert.deepEqual(result.blockedBy,[]);assert.ok(result.sessions.every(row=>row.action==='retain'));assert.deepEqual(f.read,[])
 f.references.splice(0);const empty=await f.prepare({quiesce:undefined,inspect:undefined});assert.deepEqual(empty.blockedBy,[]);assert.deepEqual(empty.sessions,[])
})
test('缺父链、缺内容或重复平台身份不能关闭、读取或标为完整清单',async t=>{
 const f=await fixture(t);await f.seed('orphan',{origin:'subagent',parentSession:SessionId('absent')});f.references.push(ref('orphan'))
 assert.deepEqual((await f.prepare()).blockedBy,['unknown-reference']);assert.deepEqual(f.batches,[])
 f.references.splice(0,1,ref('missing'));assert.deepEqual((await f.prepare()).blockedBy,['missing-content'])
 await f.seed('known');f.references.splice(0,1,ref('known',['general']),ref('known'));assert.deepEqual((await f.prepare()).blockedBy,['not-scanned'])
 assert.deepEqual(f.read,[]);assert.deepEqual(f.batches,[])
})
test('归属核对不接受跨本人、跨团队或另一归档的事实',async t=>{
 const f=await fixture(t);await f.seed('owned');f.references.push(ref('owned'))
 for(const change of [{ownerId:'other'}, {scope:'general'}, {archiveRequestId:randomUUID()}])await assert.rejects(f.prepare({source:async()=>({...f.context,...change,references:f.references})}),{code:'teloa/invalid-host-response'})
 await assert.rejects(f.prepare({source:async()=>{throw new WorkError('teloa/version-conflict','团队已恢复')}}),{code:'teloa/version-conflict'})
 assert.deepEqual(f.batches,[]);assert.deepEqual(f.read,[])
})
test('没有同步当前许可、预先取消或准备中撤权均拒绝，迟到许可不成为正文访问权限',async t=>{
 const f=await fixture(t);await f.seed('owned');f.references.push(ref('owned'))
 for(const seal of [undefined,{assertCurrent(){return Promise.reject(Error('async'))}},{assertCurrent(){throw new WorkError('teloa/forbidden','revoked')}}])await assert.rejects(prepareTeamPurgeNativeManifest(f.context,f.ports,seal as never,signal()),{code:'teloa/forbidden'})
 const abort=new AbortController();abort.abort(Error('cancelled'));await assert.rejects(f.prepare({},lease(),abort.signal),/cancelled/)
 let valid=true;const seal=Object.freeze({assertCurrent(){if(!valid)throw new WorkError('teloa/forbidden','revoked');return undefined}})
 await assert.rejects(f.prepare({source:async()=>{valid=false;return {...f.context,references:f.references}}},seal),{code:'teloa/forbidden'})
 assert.deepEqual(f.read,[]);assert.deepEqual(f.batches,[])
})
test('开始限制后出现新子会话或共享关系时停止本次准备，不把新身份加入原关闭批次',async t=>{
 const f=await fixture(t),root=await f.seed('owned');f.references.push(ref(root.id))
 const result=await f.prepare({quiesce:async(ids,seal,operation,s)=>{await f.seed('late-child',{origin:'subagent',parentSession:root.id});return f.ports.quiesce!(ids,seal,operation,s)}})
 assert.deepEqual(result.blockedBy,['source-changed']);assert.deepEqual(f.batches,[['owned']]);assert.deepEqual(f.read,[])
 assert.ok(result.sessions.every(row=>row.action==='retain'));assert.deepEqual(result.sessions.map(row=>row.sessionId),['late-child','owned'])
})
test('正文读取期间关系变成共享或文件追加，都不能保留旧的可清除结果',async t=>{
 const f=await fixture(t);await f.seed('owned');f.references.push(ref('owned'))
 const result=await f.prepare({inspect:async(id,s)=>{const value=await f.ports.inspect!(id,s);f.references[0]=ref('owned',['SOC','general']);return value}})
 assert.deepEqual(result.blockedBy,['source-changed']);assert.equal(result.sessions[0]?.action,'retain')
 f.references[0]=ref('owned')
 const updated=await f.prepare({inspect:async(id,s)=>{const value=await f.ports.inspect!(id,s),writer=await f.store.open(SessionId(id),'write');try{await writer.append([{type:'session/title',seq:SessionSeq(1),time:2,data:{title:'after fixed snapshot',messageSeqs:[],source:{kind:'user'}}}]);await writer.flush()}finally{await writer.close()}return value}})
 assert.deepEqual(updated.blockedBy,['source-changed']);assert.equal(updated.sessions[0]?.action,'retain')
 assert.deepEqual((await f.prepare()).blockedBy,[])
})
test('读取失败或实际写入者仍在时保存阻塞事实，不冒充已清除且共享会话不受影响',async t=>{
 const f=await fixture(t);await f.seed('owned');f.references.push(ref('owned'))
 const writer=await f.store.open(SessionId('owned'),'write')
 try{assert.deepEqual((await f.prepare()).blockedBy,['active-writer'])}finally{await writer.close()}
 for(const change of [(value:TeamPurgeNativeRead)=>({...value,sessionId:'foreign'}),(value:TeamPurgeNativeRead)=>({...value,snapshotHash:'0'.repeat(64)}),(value:TeamPurgeNativeRead)=>({...value,manifestHash:'0'.repeat(64)})]){
  const result=await f.prepare({inspect:async(id,s)=>change(await f.ports.inspect!(id,s))});assert.deepEqual(result.blockedBy,['not-scanned']);assert.equal(result.sessions[0]?.snapshot,null)
 }
 assert.equal((await f.store.list()).length,1)
})
test('关闭端口缺失、仍挂载会话或返回另一批次时不会读取正文',async t=>{
 const f=await fixture(t),root=await f.seed('owned');f.references.push(ref(root.id))
 assert.deepEqual((await f.prepare({quiesce:undefined})).blockedBy,['unsupported-store'])
 assert.deepEqual((await f.prepare({attached:()=>[root]})).blockedBy,['active-writer'])
 await assert.rejects(f.prepare({quiesce:async(_ids,seal,operation,s)=>operation({sessionIds:['different'],signal:s,assertCurrent:seal.assertCurrent})}),{code:'teloa/invalid-host-response'})
 assert.deepEqual(f.read,[])
})
test('核对期间取消会等到已经开始的快照读取结束，随后不再读取其他会话',async t=>{
 const f=await fixture(t);await f.seed('a');await f.seed('b');f.references.push(ref('a'),ref('b'))
 const entered=deferred<void>(),continueRead=deferred<void>(),abort=new AbortController()
 const result=f.prepare({inspect:async(id,s)=>{entered.resolve();await continueRead.promise;return f.ports.inspect!(id,s)}},lease(),abort.signal),rejection=assert.rejects(result,/cancelled/)
 await entered.promise;abort.abort(Error('cancelled'));continueRead.resolve();await rejection
 assert.deepEqual(f.read,['a']);assert.equal((await f.store.list()).length,2)
})
test('数据库引用超限或目录失败保留未核对状态，未选中的普通会话变化不使团队清单失效',async t=>{
 const f=await fixture(t);await f.seed('owned');f.references.push(ref('owned'))
 assert.deepEqual((await f.prepare({source:async()=>({...f.context,references:null})})).blockedBy,['limit'])
 assert.deepEqual((await f.prepare({list:async()=>{throw Error('/private/storage/failure')}})).blockedBy,['not-scanned'])
 assert.deepEqual((await f.prepare({inspect:async(id,s)=>{const value=await f.ports.inspect!(id,s);await f.seed('unrelated');return value}})).blockedBy,[])
})
