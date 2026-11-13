import test from 'node:test'
import assert from 'node:assert/strict'
import {readFile,readdir} from 'node:fs/promises'
import {join} from 'node:path'
import {Session,SessionId,type SessionHeader} from '@deepseek-ai/dsh-session'
import {SessionPersistenceRevision,type SessionPersistenceSnapshot} from '@deepseek-ai/dsh-session-persistence'
import {FileConversationRepository,type TeamPurgeSessionReference} from '@teloa/backend'
import {randomUUID} from 'node:crypto'
import {inspectTeamPurgeNativeInventory,inspectTeamPurgeNativeSelection,readTeamPurgeRetainedSessions} from '../src/team-purge-native-inventory.ts'
import {nativeInventoryStore} from './fixtures/native-inventory-store.ts'
const signal=()=>new AbortController().signal
const reference=(sessionId:string,scopes=['SOC'],unresolved=false):TeamPurgeSessionReference=>({sessionId,scopes,unresolved,referenceHash:'a'.repeat(64)})
const snapshot=(id:string,meta:Partial<SessionHeader>={}):SessionPersistenceSnapshot=>({header:{...Session.create(SessionId(id)).header,...meta},revision:SessionPersistenceRevision('fixed-'+id),formatStatus:'current',sizeBytes:100})
test('批量读取真实原生目录，保留跨范围子会话的父链，独立分支不混为待清除子会话',async t=>{
 const f=await nativeInventoryStore(t),root=await f.seed('root'),child=await f.seed('child',{origin:'subagent',parentSession:root.id,delegationDepth:1})
 await f.seed('nested',{origin:'subagent',parentSession:child.id,delegationDepth:2});await f.seed('fork',{parentSession:root.id});await f.seed('unrelated')
 const files=(await readdir(f.root,{recursive:true})).filter(path=>path.endsWith('.jsonl')),before=await Promise.all(files.map(path=>readFile(join(f.root,path))))
 let calls=0;const result=await inspectTeamPurgeNativeInventory({scope:'SOC',references:[reference('root'),reference('nested',['general']),reference('missing')]},{list:async s=>{calls++;return f.store.list({signal:s})},retained:async()=>[],attached:()=>[root]},signal())
 assert.equal(result.state,'observed');if(result.state!=='observed')return
 assert.equal(result.direct,2);assert.equal(result.descendants,2);assert.equal(result.shared,3);assert.equal(result.unresolved,0);assert.equal(result.attached,1);assert.equal(result.stored,2);assert.equal(result.missing,1);assert.equal(result.independentForks,1);assert.equal(result.unknownBytes,1);assert.ok(result.bytes>0);assert.equal(calls,1)
 assert.ok(!JSON.stringify(result).includes(f.root)&&!JSON.stringify(result).includes('不可泄漏'));assert.deepEqual(await Promise.all(files.map(path=>readFile(join(f.root,path)))),before)
 assert.equal((await f.store.list()).length,5)
})
test('未登记子会话继承已知父链，缺失父链、循环和不明平台关系不冒充独占',async()=>{
 const root=snapshot('root'),child=snapshot('child',{origin:'subagent',parentSession:root.header.id}),orphan=snapshot('orphan',{origin:'subagent',parentSession:SessionId('absent')}),a=snapshot('a',{origin:'subagent',parentSession:SessionId('b')}),b=snapshot('b',{origin:'subagent',parentSession:SessionId('a')})
 const result=await inspectTeamPurgeNativeInventory({scope:'SOC',references:[reference('root'),reference('orphan'),reference('a'),reference('unknown',['SOC'],true)]},{list:async()=>[root,child,orphan,a,b],retained:async()=>[],attached:()=>[]},signal())
 assert.equal(result.state,'observed');if(result.state!=='observed')return
 assert.equal(result.direct,4);assert.equal(result.descendants,2);assert.equal(result.unresolved,4);assert.equal(result.shared,0);assert.equal(result.stored,5);assert.equal(result.missing,1)
})
test('目录失败、身份矛盾及超限不返回部分成功，取消继续传播',async()=>{
 const input={scope:'SOC',references:[reference('root')]},root=snapshot('root')
 for(const list of [async()=>{throw Error('private file path')},async()=>[root,root]])assert.deepEqual(await inspectTeamPurgeNativeInventory(input,{list,retained:async()=>[],attached:()=>[]},signal()),{state:'unavailable',reason:'read-failed'})
 assert.deepEqual(await inspectTeamPurgeNativeInventory(input,{list:async()=>[root],retained:async()=>[],attached:()=>[{header:{...root.header,createdAt:root.header.createdAt+1}}]},signal()),{state:'unavailable',reason:'read-failed'})
 assert.deepEqual(await inspectTeamPurgeNativeInventory(input,{list:async()=>Array(10001).fill(root),retained:async()=>[],attached:()=>[]},signal()),{state:'unavailable',reason:'limit'})
 const abort=new AbortController();await assert.rejects(inspectTeamPurgeNativeInventory(input,{list:async()=>{abort.abort(Error('cancelled'));return []},retained:async()=>[],attached:()=>[]},abort.signal),/cancelled/)
})
test('原生修订与跨范围引用分别改变观察摘要，关联之外的会话不改变影响',async()=>{
 const root=snapshot('root'),references=[reference('root')],inspect=(rows:SessionPersistenceSnapshot[],refs=references)=>inspectTeamPurgeNativeInventory({scope:'SOC',references:refs},{list:async()=>rows,retained:async()=>[],attached:()=>[]},signal())
 const before=await inspect([root]),changed=await inspect([{...root,revision:SessionPersistenceRevision('updated')}]),shared=await inspect([root],[reference('root',['SOC','general'])])
 assert.equal(before.state,'observed');if(before.state!=='observed'||changed.state!=='observed'||shared.state!=='observed')return
 assert.notEqual(changed.evidenceHash,before.evidenceHash);assert.notEqual(shared.evidenceHash,before.evidenceHash);assert.equal(shared.shared,1);assert.deepEqual(await inspect([root,snapshot('unrelated')]),before)
})
test('共享后代保护父链的结果不受输入顺序影响；引用变化与关闭写入的变化分别核验',async()=>{
 const root=snapshot('root'),middle=snapshot('middle',{origin:'subagent',parentSession:root.header.id}),a=snapshot('a',{origin:'subagent',parentSession:middle.header.id}),b=snapshot('b',{origin:'subagent',parentSession:middle.header.id})
 const rows=[root,middle,a,b],references=[reference('root'),reference('a',['general']),reference('b',['SOC'],true)]
 const inspect=(stored=rows,refs=references)=>inspectTeamPurgeNativeSelection({scope:'SOC',references:refs},{list:async()=>stored,retained:async()=>[],attached:()=>[]},signal())
 const before=await inspect();assert.equal(before.state,'observed');if(before.state!=='observed')return
 assert.deepEqual(await inspect([...rows].reverse(),[...references].reverse()),before)
 assert.deepEqual(before.targets.map(row=>[row.sessionId,row.ownership]),[['a','shared'],['b','unresolved'],['middle','shared'],['root','shared']])
 const revised=await inspect(rows.map(row=>({...row,revision:SessionPersistenceRevision('closed-'+row.header.id)})))
 assert.equal(revised.state,'observed');if(revised.state!=='observed')return
 assert.equal(revised.ownershipHash,before.ownershipHash);assert.notEqual(revised.inventory.evidenceHash,before.inventory.evidenceHash)
 const changed=await inspect(rows,references.map(row=>row.sessionId==='a'?{...row,referenceHash:'b'.repeat(64)}:row))
 assert.equal(changed.state,'observed');if(changed.state!=='observed')return
 assert.notEqual(changed.ownershipHash,before.ownershipHash)
 for(const id of ['root','middle','a'])assert.notEqual(changed.targets.find(row=>row.sessionId===id)?.referenceHash,before.targets.find(row=>row.sessionId===id)?.referenceHash)
})
test('真实公共预约中的独立助手不能被业务来源关系认领，其子会话及他人预约保留',async t=>{
 const f=await nativeInventoryStore(t),repository=new FileConversationRepository(join(f.root,'conversations.json')),row=(ownerId:string,sessionId:string)=>({id:sessionId,ownerId,title:'普通会话',scopeIds:['general'] as ['general'],version:1 as const,status:'ready' as const,sessionId,requestedSessionId:sessionId,requestId:randomUUID(),createdAt:'2030-01-01T00:00:00.000Z'})
 await repository.write([{...row('owner','assistant'),purpose:'assistant',title:'Teloa 小松鼠助手'},row('owner','ordinary'),row('another-owner','foreign')])
 const before=await readFile(repository.path),retained=()=>readTeamPurgeRetainedSessions('owner',repository);assert.deepEqual(await retained(),['assistant','ordinary','foreign'])
 const root=snapshot('assistant'),child=snapshot('child',{origin:'subagent',parentSession:root.header.id}),input={scope:'SOC',references:[reference('assistant')]}
 const result=await inspectTeamPurgeNativeInventory(input,{list:async()=>[root,child],attached:()=>[],retained},signal())
 assert.equal(result.state,'observed');if(result.state==='observed'){assert.equal(result.direct,1);assert.equal(result.descendants,1);assert.equal(result.shared,2)}
 assert.deepEqual(await readFile(repository.path),before)
 let scans=0;assert.deepEqual(await inspectTeamPurgeNativeInventory(input,{list:async()=>{scans++;return [root]},attached:()=>[],retained:async()=>{throw Error('reservation unavailable')}},signal()),{state:'unavailable',reason:'read-failed'});assert.equal(scans,0)
})
