import test from 'node:test'
import assert from 'node:assert/strict'
import {createArtifactPublicationApi,type ArtifactPublicationPreview} from '../src/client/artifact-publication-api.ts'
import {createArtifactPublicationJournal} from '../src/client/artifact-save-journal.ts'
import type {ArtifactFile} from '@teloa/contract'

const id='11111111-1111-4111-8111-111111111111',copyId='22222222-2222-4222-8222-222222222222',projectId='33333333-3333-4333-8333-333333333333',at='2026-11-09T00:00:00.000Z'
const preview:ArtifactPublicationPreview={source:{artifactId:id,version:2},contentHash:'a'.repeat(64),artifact:{artifactId:id,ownerId:'owner',number:2,source:{kind:'session',id:'original-session',scope:'SOC',version:'source-v1',title:'原会话'},content:{title:'固定报告',sections:[{id:'body',title:'结论',text:'不能变成下一版内容'}],snapshotIds:[],note:'待发布'},createdAt:at}}
const target={kind:'project' as const,scope:'SOC',projectId}
const journal=()=>{let data:string|null=null;return {read:()=>data,write:(value:string)=>{data=value},clear:()=>{data=null}}}
const receipt=(input:unknown)=>({...input as object,artifactId:copyId,ownerId:'owner',publishedAt:at})

test('图片预览读取固化文件；回包丢失只保存清单并恢复同一份字节摘要',async()=>{
 const messageSnapshotId='b'.repeat(64),snapshotId='c'.repeat(64),image:ArtifactFile={schema:'teloa.file-snapshot/v1',sessionId:'original-session',id:'d'.repeat(64),path:'image.png',sha256:'e'.repeat(64),bytes:3,capturedAt:at,contentBase64:'YWJj'},messageImages=[{messageSnapshotId,blockIndex:0,snapshotId}]
 const wire={...preview,artifact:{...preview.artifact,content:{...preview.artifact.content,messageSnapshotIds:[messageSnapshotId]}},messageImages},storage=journal(),calls:{method:string;input:unknown}[]=[]
 let lost=true
 const call=async(method:string,input:unknown)=>{calls.push({method,input:structuredClone(input)});if(method==='artifacts/publication/preview')return wire;if(method==='artifacts/snapshot')return image;assert.equal(method,'artifacts/publication/publish');if(lost){lost=false;throw Error('回包丢失')}return receipt(input)}
 const api=createArtifactPublicationApi(call,storage),fixed=await api.preview(id,2)
 assert.deepEqual(fixed.imageFiles,[{snapshotId,file:image}]);await assert.rejects(api.publish(fixed,target),/回包丢失/)
 assert.ok(storage.read()?.includes(snapshotId));assert.equal(storage.read()?.includes('contentBase64'),false);assert.equal(storage.read()?.includes(image.contentBase64),false)
 await createArtifactPublicationApi(call,storage).recover(id)
 const requests=calls.filter(row=>row.method==='artifacts/publication/publish');assert.deepEqual(requests[0],requests[1]);assert.equal(calls.filter(row=>row.method==='artifacts/snapshot').length,1)
 const broken=createArtifactPublicationApi(async method=>method==='artifacts/publication/preview'?wire:{...image,contentBase64:null},journal())
 await assert.rejects(broken.preview(id,2));assert.equal(storage.read(),null)
})

test('预览只读固定版本，拒绝错成果、错版本和多余授权字段',async()=>{
 const api=createArtifactPublicationApi(async(method,input)=>{assert.equal(method,'artifacts/publication/preview');assert.deepEqual(input,{artifactId:id,version:2});return preview})
 assert.deepEqual(await api.preview(id,2),preview)
 for(const value of [{...preview,source:{artifactId:copyId,version:2}},{...preview,artifact:{...preview.artifact,number:3}},{...preview,authorized:true}])await assert.rejects(createArtifactPublicationApi(async()=>value).preview(id,2))
})

test('明确发布先持久化再发送，成功回执精确绑定本人、原版本、内容及目标',async()=>{
 const storage=journal(),sent:unknown[]=[]
 const api=createArtifactPublicationApi(async(method,input)=>{assert.equal(method,'artifacts/publication/publish');assert.ok(storage.read());sent.push(input);return receipt(input)},storage)
 const result=await api.publish(preview,target)
 assert.equal(sent.length,1);assert.deepEqual(result.source,preview.source);assert.deepEqual(result.target,target);assert.equal(result.contentHash,preview.contentHash);assert.equal(storage.read(),null)
})

test('回包丢失后重建API，不重新预览、不换目标、不换版本并恢复原nonce',async()=>{
 const storage=journal(),sent:any[]=[]
 const call=async(method:string,input:unknown)=>{assert.equal(method,'artifacts/publication/publish');sent.push(structuredClone(input));if(sent.length===1)throw Error('回包丢失');return receipt(input)}
 await assert.rejects(createArtifactPublicationApi(call,storage).publish(preview,target),/回包丢失/)
 const api=createArtifactPublicationApi(call,storage)
 assert.deepEqual(api.pending(id)?.input.source,preview.source)
 await assert.rejects(api.publish({...preview,source:{artifactId:id,version:3},artifact:{...preview.artifact,number:3}},{kind:'team',scope:'general'}))
 assert.equal(sent.length,1);await api.recover(id);assert.deepEqual(sent[0],sent[1]);assert.equal(storage.read(),null)
})

test('日志不可写或损坏时不发送，也不覆盖恢复原文',async()=>{
 let sends=0;const call=async(_:string,input:unknown)=>{sends++;return receipt(input)}
 await assert.rejects(createArtifactPublicationApi(call).publish(preview,target),{code:'teloa/dependency-unavailable'})
 await assert.rejects(createArtifactPublicationApi(call,{read:()=>null,write:()=>{throw Error('不可写')}}).publish(preview,target),/不可写/)
 const storage=journal();storage.write('{broken');const api=createArtifactPublicationApi(call,storage)
 assert.equal(api.recoveryError()?.code,'teloa/storage-corrupt');await assert.rejects(api.publish(preview,target));await assert.rejects(api.recover(id));assert.equal(storage.read(),'{broken');assert.equal(sends,0)
})

test('回执内容、发布身份或owner不一致保留原请求；明确服务端拒绝才清除',async()=>{
 for(const change of [{ownerId:'other'},{artifactId:id},{target:{kind:'team',scope:'general'}},{contentHash:'b'.repeat(64)}]){
  const storage=journal(),api=createArtifactPublicationApi(async(_,input)=>({...receipt(input),...change}),storage)
  await assert.rejects(api.publish(preview,target));assert.ok(api.pending(id))
 }
 const storage=journal(),api=createArtifactPublicationApi(async()=>{throw Object.assign(Error('项目归档'),{rejected:true,code:'teloa/conflict'})},storage)
 await assert.rejects(api.publish(preview,target));assert.equal(storage.read(),null)
})

test('跨标签页同一成果不能另发nonce；迟到回执不清除后来的请求',async()=>{
 const storage=journal();let sent:any,started!:()=>void,release!:(value:unknown)=>void
 const began=new Promise<void>(resolve=>started=resolve)
 const first=createArtifactPublicationApi(async(_,input)=>{sent=structuredClone(input);started();return new Promise(resolve=>release=resolve)},storage)
 const old=first.publish(preview,target);await began
 const second=createArtifactPublicationApi(async(_,input)=>{assert.deepEqual(input,sent);return receipt(input)},storage)
 await assert.rejects(second.publish(preview,target));await second.recover(id)
 const next=createArtifactPublicationApi(async()=>{throw Error('新回包丢失')},storage)
 await assert.rejects(next.publish(preview,{kind:'team',scope:'SOC'}));const saved=storage.read()
 release(receipt(sent));await old;assert.equal(storage.read(),saved);assert.notEqual(next.pending(id)?.input.requestId,sent.requestId)
})

test('不同成果共享日志只结束本请求；列表拒绝无关身份和重复回执',async()=>{
 const storage=journal(),otherPreview={...preview,source:{artifactId:projectId,version:2},artifact:{...preview.artifact,artifactId:projectId}}
 for(const value of [preview,otherPreview])await assert.rejects(createArtifactPublicationApi(async()=>{throw Error('未知')},storage).publish(value,target))
 const api=createArtifactPublicationApi(async(_,input)=>receipt(input),storage);await api.recover(id);assert.equal(api.pendingItems().length,1);assert.deepEqual(api.pendingItems()[0]!.input.source,otherPreview.source)
 const row=receipt({...preview.source,requestId:projectId,source:preview.source,contentHash:preview.contentHash,target})
 // 使用服务端严格形状，不允许原请求多出“授权”或未请求的来源。
 const {artifactId:ignored,version:ignoredVersion,...valid}=row as any
 const good={...valid,artifactId:copyId}
 assert.equal((await createArtifactPublicationApi(async()=>[good]).list(id)).length,1)
 await assert.rejects(createArtifactPublicationApi(async()=>[good,good]).list(id))
 await assert.rejects(createArtifactPublicationApi(async()=>[good]).list(projectId))
})

test('真实发布日志以共享锁提交，缺少浏览器锁拒绝写入',async()=>{
 const storage=new Map<string,string>(),web={getItem:(key:string)=>storage.get(key)??null,setItem:(key:string,value:string)=>{storage.set(key,value)},removeItem:(key:string)=>{storage.delete(key)}}
 let writes=0;const call=async(_:string,input:unknown)=>{writes++;return receipt(input)}
 await assert.rejects(createArtifactPublicationApi(call,createArtifactPublicationJournal(web,undefined)).publish(preview,target));assert.equal(writes,0)
 const names:string[]=[],locks={request:async(name:string,callback:()=>unknown)=>{names.push(name);return callback()}} as Pick<LockManager,'request'>
 await createArtifactPublicationApi(call,createArtifactPublicationJournal(web,locks)).publish(preview,target)
 assert.deepEqual(names,['teloa.artifact-publication/v1','teloa.artifact-publication/v1']);assert.equal(storage.size,0)
})

test('只明确清理损坏的本机日志，不触发网络；另一标签的新有效请求不能被清掉',async()=>{
 const storage=journal();storage.write('{broken');let calls=0
 const api=createArtifactPublicationApi(async()=>{calls++;throw Error('不可调用')},storage)
 assert.ok(api.recoveryError());await api.discardCorrupt();assert.equal(storage.read(),null);assert.equal(calls,0)
 storage.write('{broken-again');api.pendingItems();assert.ok(api.recoveryError())
 const otherStorage=journal();await assert.rejects(createArtifactPublicationApi(async()=>{throw Error('回包未知')},otherStorage).publish(preview,target))
 const original=otherStorage.read()!;storage.write(original)
 await assert.rejects(api.discardCorrupt());assert.equal(storage.read(),original);assert.ok(api.pending(id));assert.equal(calls,0)
})
