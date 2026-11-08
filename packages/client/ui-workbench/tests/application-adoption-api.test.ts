import test from 'node:test'
import assert from 'node:assert/strict'
import {createApplicationAdoptionApi} from '../src/client/application-adoption-api.ts'
import {applicationAdoptionFixture} from '../../../contract/tests/fixtures/application-adoptions.ts'
const journal=()=>{let raw:string|null=null;return {read:()=>raw,write:(value:string)=>{raw=value},clear:()=>{raw=null}}}
test('应用采用提交回包丢失，重建页面沿原请求恢复；后续读取不伪造当前版本',async()=>{
 const f=applicationAdoptionFixture(),storage=journal(),commands:unknown[]=[];let lost=true
 const call=async(endpoint:string,payload:unknown)=>{if(endpoint.endsWith('/preview'))return f.preview;if(endpoint.endsWith('/directory'))return f.latest;if(endpoint.endsWith('/history'))return {items:[f.receipt],nextBefore:null};commands.push(payload);if(lost){lost=false;throw Error('response lost')}return f.receipt}
 const api=createApplicationAdoptionApi(call,f.owner,storage,()=>f.command.requestId),preview=await api.preview(f.loadId,f.source)
 await assert.rejects(api.change(f.loadId,preview),/response lost/);assert.ok(api.pending());assert.ok(storage.read())
 const rebuilt=createApplicationAdoptionApi(call,f.owner,storage);assert.deepEqual(await rebuilt.recover(),f.receipt);assert.deepEqual(commands,[f.command,f.command]);assert.equal(storage.read(),null)
 assert.deepEqual(await rebuilt.directory(f.loadId),f.latest);assert.deepEqual(await rebuilt.history(f.loadId),{items:[f.receipt],nextBefore:null})
})
test('应用采用保存失败不发送；原请求响应身份或摘要错误时保留重试记录',async()=>{
 const f=applicationAdoptionFixture();let sent=0
 const storage=journal(),broken={...storage,write:()=>{}},api=createApplicationAdoptionApi(async()=>{sent++;return f.receipt},f.owner,broken,()=>f.command.requestId)
 await assert.rejects(api.change(f.loadId,f.preview),{code:'teloa/recovery-write-failed'});assert.equal(sent,0)
 const next=createApplicationAdoptionApi(async()=>({...f.receipt,requestId:'00000000-0000-4000-8000-000000000003'}),f.owner,storage,()=>f.command.requestId)
 await assert.rejects(next.change(f.loadId,f.preview),{code:'teloa/invalid-host-response'});assert.ok(next.pending());assert.ok(storage.read());next.discard();assert.equal(storage.read(),null)
 const forged=createApplicationAdoptionApi(async()=>({...f.preview,impactDigest:'0'.repeat(64)}),f.owner,journal())
 await assert.rejects(forged.preview(f.loadId,f.source),{code:'teloa/invalid-host-response'})
})
test('另一本人和损坏的本地请求不能重放；预览不能越过页面选择的团队',async()=>{
 const f=applicationAdoptionFixture(),storage=journal();storage.write(JSON.stringify({schema:'teloa.application-adoption/v1',ownerId:'other',loadId:f.loadId,command:f.command}));let calls=0
 const api=createApplicationAdoptionApi(async()=>{calls++;return f.preview},f.owner,storage);assert.ok(api.recoveryMessage());await assert.rejects(api.recover());assert.equal(calls,0)
 api.discard();await assert.rejects(api.preview('00000000-0000-4000-8000-000000000099',f.source),{code:'teloa/invalid-host-response'})
})
