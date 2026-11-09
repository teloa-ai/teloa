import test from 'node:test'
import assert from 'node:assert/strict'
import {artifactPublicationSourceKey,type BusinessObjectSnapshot} from '@teloa/contract'
import {createArtifactPublicationApi,type RecordPublicationPreview} from '../src/client/artifact-publication-api.ts'
import {createArtifactPublicationJournal} from '../src/client/artifact-save-journal.ts'

const at='2026-11-09T00:00:00.000Z',copyId='22222222-2222-4222-8222-222222222222',requestId='33333333-3333-4333-8333-333333333333'
const reference={scope:'SOC',type:'ticket',id:'ticket-one',version:2,snapshotHash:'a'.repeat(64)}
const record:BusinessObjectSnapshot={...reference,title:'核对记录',summary:'不应进入恢复日志的正文',source:'本地记录',observedAt:at,receivedAt:at,quality:'complete',fields:[{label:'数量',value:12},{label:'完成',value:false}]}
const preview:RecordPublicationPreview={ownerId:'owner',source:{kind:'business-record',record:reference},record,contentHash:'b'.repeat(64)},target={kind:'team' as const,scope:'SOC'},key=artifactPublicationSourceKey(preview.source)
const receipt=(input:unknown)=>({...input as object,artifactId:copyId,ownerId:'owner',publishedAt:at})
function storage(){
 const values=new Map<string,string>(),web={getItem:(key:string)=>values.get(key)??null,setItem:(key:string,value:string)=>{values.set(key,value)},removeItem:(key:string)=>{values.delete(key)}}
 let tail:Promise<unknown>=Promise.resolve()
 const locks={request:(_name:string,callback:()=>unknown)=>{const current=tail.then(callback);tail=current.catch(()=>{});return current}} as Pick<LockManager,'request'>
 return {values,web,journal:createArtifactPublicationJournal(web,locks)}
}
test('记录预览精确绑定范围、身份、版本和快照；不能混入客户端正文或授权声明',async()=>{
 const api=createArtifactPublicationApi(async(method,input)=>{assert.equal(method,'artifacts/publication/record-preview');assert.deepEqual(input,{reference});return preview})
 assert.deepEqual(await api.previewRecord(reference),preview)
 for(const value of [{...preview,authorized:true},{...preview,source:{...preview.source,artifactId:copyId}},{...preview,record:{...record,version:3}},{...preview,record:{...record,id:'another'}},{...preview,ownerId:''},{...preview,contentHash:'bad'},{...preview,source:{kind:'business-record',record:{...reference,snapshotHash:'c'.repeat(64)}}}])await assert.rejects(createArtifactPublicationApi(async()=>value).previewRecord(reference))
})
test('记录发布丢回包后刷新仍重放原版本、目标和请求；正文不进入持久日志',async()=>{
 const saved=storage(),sent:unknown[]=[]
 const call=async(method:string,input:unknown)=>{assert.equal(method,'artifacts/publication/publish');sent.push(structuredClone(input));assert.ok(saved.values.size);if(sent.length===1)throw Error('回包丢失');return receipt(input)}
 await assert.rejects(createArtifactPublicationApi(call,saved.journal).publishRecord(preview,target),/回包丢失/)
 const raw=[...saved.values.values()].join('');assert.equal(raw.includes(record.summary),false);assert.equal(raw.includes('fields'),false)
 const rebuilt=createArtifactPublicationApi(call,saved.journal),next={...preview,record:{...record,version:3},source:{...preview.source,record:{...reference,version:3}}}
 assert.deepEqual(rebuilt.pending(key)?.input.source,preview.source)
 await assert.rejects(rebuilt.publishRecord(next,{kind:'team',scope:'general'}));assert.equal(sent.length,1)
 await rebuilt.recover(key);assert.deepEqual(sent[1],sent[0]);assert.equal(saved.values.size,0)
})
test('不同标签页争用同一记录只产生一个新请求，缺少共享锁或持久化失败均不发送',async()=>{
 const saved=storage();let sends=0
 const call=async(_method:string,input:unknown)=>{sends++;throw Error('未知回包')}
 const tabs=[createArtifactPublicationApi(call,saved.journal),createArtifactPublicationApi(call,saved.journal)]
 const results=await Promise.allSettled(tabs.map(tab=>tab.publishRecord(preview,target)));assert.ok(results.every(row=>row.status==='rejected'));assert.equal(sends,1)
 await assert.rejects(createArtifactPublicationApi(call).publishRecord(preview,target),{code:'teloa/dependency-unavailable'})
 await assert.rejects(createArtifactPublicationApi(call,createArtifactPublicationJournal(saved.web,undefined)).publishRecord(preview,target),{code:'teloa/dependency-unavailable'})
 await assert.rejects(createArtifactPublicationApi(call,{read:()=>null,write:()=>{throw Error('持久化失败')},exclusive:async update=>update()}).publishRecord(preview,target),/持久化失败/)
 assert.equal(sends,1)
})
test('记录目录包含同一记录各版本，拒绝无关记录、成果来源及重复回执；错误回执保留原请求',async()=>{
 const input={requestId,source:preview.source,contentHash:preview.contentHash,target},row=receipt(input)
 assert.deepEqual(await createArtifactPublicationApi(async(method,payload)=>{assert.equal(method,'artifacts/publication/list');assert.deepEqual(payload,{record:{...reference,version:3}});return [row]}).listRecord({...reference,version:3}),[row])
 for(const rows of [[row,row],[{...row,source:{artifactId:copyId,version:2}}],[{...row,source:{kind:'business-record',record:{...reference,id:'another'}}}]])await assert.rejects(createArtifactPublicationApi(async()=>rows).listRecord(reference))
 for(const change of [{ownerId:'other'},{source:{artifactId:copyId,version:2}},{source:{kind:'business-record',record:{...reference,version:3}}},{contentHash:'c'.repeat(64)}]){
  const saved=storage(),api=createArtifactPublicationApi(async(_method,input)=>({...receipt(input),...change}),saved.journal)
  await assert.rejects(api.publishRecord(preview,target));assert.ok(api.pending(key))
 }
 const saved=storage(),api=createArtifactPublicationApi(async()=>{throw Object.assign(Error('来源撤回'),{code:'teloa/source-unavailable',rejected:true})},saved.journal)
 await assert.rejects(api.publishRecord(preview,target));assert.equal(saved.values.size,0)
})
