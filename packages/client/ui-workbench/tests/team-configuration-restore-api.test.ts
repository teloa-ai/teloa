import test from 'node:test'
import assert from 'node:assert/strict'
import {createTeamConfigurationRestoreApi} from '../src/client/team-configuration-restore-api.ts'
import {restoreFixture,restoreBusinessFixture,restoreId} from '../../../contract/tests/fixtures/team-configuration-restore.ts'
import type {TeamConfigurationRestoreConfirm} from '@teloa/contract'
import {restorePackagesFixture} from '../../../contract/tests/fixtures/team-configuration-packages.ts'
function journal(){let raw:string|null=null;return {read:()=>raw,write:(v:string)=>{raw=v},clear:()=>{raw=null}}}
test('恢复原请求先持久保存，断线及提交后拒绝都保留；重建后只核对原请求',async()=>{
 for(const rejection of [Error('断线'),Object.assign(Error('连接已撤销'),{code:'teloa/forbidden',rejected:true})]){
  const f=restoreFixture(),storage=journal();let calls=0,original:TeamConfigurationRestoreConfirm|undefined
  const call=async(_e:string,p:unknown)=>{calls++;assert.ok(storage.read());original??=structuredClone(p as TeamConfigurationRestoreConfirm);assert.deepEqual(p,original);if(calls===1)throw rejection;return f.receipt(original)}
  const api=createTeamConfigurationRestoreApi(call,f.ownerId,storage,()=>restoreId(10));await assert.rejects(api.confirm(f.preview));assert.deepEqual(api.pending(),f.request)
  const rebuilt=createTeamConfigurationRestoreApi(call,f.ownerId,storage);await assert.rejects(rebuilt.recover('AppSec',1));assert.equal(calls,1)
  assert.deepEqual(await rebuilt.recover('SOC',1),f.receipt(f.request));assert.equal(storage.read(),null);assert.equal(rebuilt.pending(),undefined)
 }
})
test('不可写的本地记录不发请求；不可清除的成功请求可以重试；坏记录和跨本人记录不能执行',async()=>{
 const f=restoreFixture(),storage=journal();let calls=0,clear=false
 const call=async(_e:string,p:unknown)=>{calls++;return f.receipt(p as TeamConfigurationRestoreConfirm)}
 const unwritable=createTeamConfigurationRestoreApi(call,f.ownerId,{...storage,write(){throw Error('write')}});await assert.rejects(unwritable.confirm(f.preview),/write/);assert.equal(calls,0)
 const uncleared=createTeamConfigurationRestoreApi(call,f.ownerId,{...storage,clear(){if(!clear)throw Error('clear');storage.clear()}},()=>restoreId(10))
 await assert.rejects(uncleared.confirm(f.preview),/clear/);assert.ok(uncleared.pending());clear=true;await uncleared.recover('SOC',1);assert.equal(calls,2)
 for(const raw of ['{',JSON.stringify({schema:'teloa.team-configuration-restore/v1',ownerId:'other',request:f.request})]){storage.write(raw);const api=createTeamConfigurationRestoreApi(call,f.ownerId,storage);assert.ok(api.recoveryMessage());await assert.rejects(api.recover('SOC',1));assert.throws(()=>api.confirm(f.preview));api.discard();assert.equal(api.recoveryMessage(),undefined)}
 assert.equal(calls,2)
})
test('坏摘要、错范围或部分恢复不能清除原请求；在途确认禁止重复发送及本地丢弃',async()=>{
 const f=restoreFixture(),receipt=f.receipt(f.request)
 for(const raw of [{...receipt,receiptHash:'0'.repeat(64)},{...receipt,ownerId:'other'},{...receipt,result:{...receipt.result,snapshot:f.current.snapshot}}]){const storage=journal(),api=createTeamConfigurationRestoreApi(async()=>raw,f.ownerId,storage,()=>restoreId(10));await assert.rejects(api.confirm(f.preview),{code:'teloa/invalid-host-response'});assert.ok(storage.read());assert.ok(api.pending())}
 let resolve!:(v:unknown)=>void,calls=0;const api=createTeamConfigurationRestoreApi(async()=>{calls++;return new Promise(r=>{resolve=r})},f.ownerId,journal(),()=>restoreId(10)),sending=api.confirm(f.preview)
 assert.throws(()=>api.confirm(f.preview));assert.throws(()=>api.discard());await assert.rejects(api.recover('SOC',1));assert.equal(calls,1);resolve(receipt);await sending
 for(const raw of [{...f.preview,previewHash:'0'.repeat(64)},restoreFixture('AppSec').preview,{...f.preview,comparison:{...f.comparison,differences:[]}}])await assert.rejects(createTeamConfigurationRestoreApi(async()=>raw,f.ownerId,journal()).preview('SOC',1),{code:'teloa/invalid-host-response'})
})
test('业务配置准备报告参与摘要校验，数据不兼容不得发送确认，成功回执允许递增配置修订',async()=>{
 const f=restoreBusinessFixture(),api=createTeamConfigurationRestoreApi(async endpoint=>endpoint.endsWith('/preview')?f.preview:f.receipt(f.request),f.ownerId,journal(),()=>restoreId(10))
 assert.deepEqual(await api.preview('SOC',1),f.preview);assert.deepEqual(await api.confirm(f.preview),f.receipt(f.request))
 const changed={...f.preview,businessConfiguration:{...f.preview.businessConfiguration!,dataRevision:'5'}}
 await assert.rejects(createTeamConfigurationRestoreApi(async()=>changed,f.ownerId,journal()).preview('SOC',1),{code:'teloa/invalid-host-response'})
 const blocked=restoreBusinessFixture('SOC',true);let calls=0;const refused=createTeamConfigurationRestoreApi(async()=>{calls++;return null},f.ownerId,journal());assert.throws(()=>refused.confirm(blocked.preview),{code:'teloa/conflict'});assert.equal(calls,0)
})
test('包布局预览保留来源映射与阻塞，不能发送确认或接受被修改的恢复身份',async()=>{
 const f=restorePackagesFixture(),storage=journal();let value=f.preview,calls=0;const api=createTeamConfigurationRestoreApi(async()=>{calls++;return value},f.ownerId,storage)
 assert.deepEqual(await api.preview('SOC',1),f.preview);assert.throws(()=>api.confirm(f.preview),{code:'teloa/conflict'});assert.equal(calls,1);assert.equal(storage.read(),null)
 value=structuredClone(f.preview);value.packageLayout!.restored[0]!.loadId=restoreId(9999);await assert.rejects(api.preview('SOC',1),{code:'teloa/invalid-host-response'})
})
test('跨升级恢复回执验证实际新映射及完整基线，丢回包后仍核对原请求',async()=>{
 const f=restorePackagesFixture(2,true),storage=journal();let lose=true,calls=0
 const call=async()=>{calls++;if(lose){lose=false;throw Error('lost')}return f.receipt(f.request)},api=createTeamConfigurationRestoreApi(call,f.ownerId,storage,()=>f.request.requestId)
 await assert.rejects(api.confirm(f.preview),/lost/);assert.ok(storage.read());const restored=await createTeamConfigurationRestoreApi(call,f.ownerId,storage).recover('SOC',1);assert.deepEqual(restored,f.receipt(f.request));assert.equal(calls,2);assert.equal(storage.read(),null)
 const changed=f.receipt(f.request);changed.packageLayout!.base.createdAt='2026-11-09T00:00:00.000Z';const rejected=createTeamConfigurationRestoreApi(async()=>changed,f.ownerId,storage,()=>f.request.requestId);await assert.rejects(rejected.confirm(f.preview),{code:'teloa/invalid-host-response'});assert.ok(storage.read())
})
test('跨布局应用恢复在正式接口传递完整版本与待配置状态，篡改历史版本会被拒绝',async()=>{
 const f=restorePackagesFixture(1,true,3),storage=journal();let result:unknown=f.preview
 const api=createTeamConfigurationRestoreApi(async()=>result,f.ownerId,storage,()=>f.request.requestId)
 assert.deepEqual(await api.preview('SOC',1),f.preview)
 result=structuredClone(f.preview);(result as typeof f.preview).packageLayout!.applicationVersions!.after[0]!.employees[0]!.ready=true
 await assert.rejects(api.preview('SOC',1),{code:'teloa/invalid-host-response'})
 result=f.receipt(f.request);assert.deepEqual(await api.confirm(f.preview),result)
 result=f.receipt(f.request);(result as ReturnType<typeof f.receipt>).packageLayout!.plan.applicationVersions!.after[0]!.resource.definition.version='8.0.0'
 await assert.rejects(api.confirm(f.preview),{code:'teloa/invalid-host-response'});assert.ok(storage.read())
})

test('跨布局技能恢复接口固定实际安装和未就绪状态，丢回包后继续核对原请求',async()=>{
 const f=restorePackagesFixture(1,true,0,3),storage=journal();let result:unknown=f.preview,lose=false
 const api=createTeamConfigurationRestoreApi(async()=>{if(lose){lose=false;throw Error('lost response')}return result},f.ownerId,storage,()=>f.request.requestId)
 assert.deepEqual(await api.preview('SOC',1),f.preview);result=structuredClone(f.preview);(result as typeof f.preview).packageLayout!.skillVersions!.after[0]!.ready=true;await assert.rejects(api.preview('SOC',1),{code:'teloa/invalid-host-response'})
 lose=true;await assert.rejects(api.confirm(f.preview),/lost response/);assert.ok(storage.read());result=f.receipt(f.request);assert.deepEqual(await api.recover('SOC',1),result);assert.equal(storage.read(),null)
 result=structuredClone(f.receipt(f.request));(result as ReturnType<typeof f.receipt>).packageLayout!.plan.skillVersions!.after[0]!.version.bundleHash='f'.repeat(64);await assert.rejects(api.confirm(f.preview),{code:'teloa/invalid-host-response'});assert.ok(storage.read())
})

test('跨布局资料恢复保留撤回状态和实际版本，响应丢失后只恢复原请求',async()=>{
 const f=restorePackagesFixture(1,true,0,0,3),storage=journal();let result:unknown=f.preview,lose=false
 const api=createTeamConfigurationRestoreApi(async()=>{if(lose){lose=false;throw Error('lost response')}return result},f.ownerId,storage,()=>f.request.requestId)
 assert.deepEqual(await api.preview('SOC',1),f.preview);result=structuredClone(f.preview);(result as typeof f.preview).packageLayout!.knowledgeVersions!.after[0]!.available=true;await assert.rejects(api.preview('SOC',1),{code:'teloa/invalid-host-response'})
 lose=true;await assert.rejects(api.confirm(f.preview),/lost response/);result=f.receipt(f.request);assert.deepEqual(await api.recover('SOC',1),result);assert.equal(storage.read(),null)
 result=structuredClone(f.receipt(f.request));(result as ReturnType<typeof f.receipt>).packageLayout!.plan.knowledgeVersions!.after[0]!.resourceId=restoreId(999);await assert.rejects(api.confirm(f.preview),{code:'teloa/invalid-host-response'});assert.ok(storage.read())
})

test('团队恢复静默写入和清除失败保留原请求，不误报已清除也不重新保存配置',async()=>{
 const f=restoreFixture(),storage=journal();let writable=false,clearable=false,calls=0
 const api=createTeamConfigurationRestoreApi(async()=>{calls++;return f.receipt(f.request)},f.ownerId,{...storage,write:value=>{if(writable)storage.write(value)},clear:()=>{if(clearable)storage.clear()}},()=>f.request.requestId)
 await assert.rejects(api.confirm(f.preview),{code:'teloa/recovery-write-failed'});assert.equal(calls,0);assert.ok(api.pending())
 writable=true;await assert.rejects(api.recover(f.request.scope,f.request.version),{code:'teloa/recovery-clear-failed'});assert.equal(calls,1);assert.ok(api.pending());assert.ok(storage.read())
 assert.throws(()=>api.discard(),{code:'teloa/recovery-clear-failed'});assert.ok(api.pending())
 clearable=true;api.discard();assert.equal(storage.read(),null);assert.equal(api.pending(),undefined);assert.equal(calls,1)
})
test('另一页面改写团队恢复记录后，旧请求不得覆盖或清除它',async()=>{
 const f=restoreFixture(),storage=journal();let resolve!:(value:unknown)=>void,calls=0
 const api=createTeamConfigurationRestoreApi(async()=>{calls++;return new Promise(r=>{resolve=r})},f.ownerId,storage,()=>f.request.requestId)
 const sending=api.confirm(f.preview),replacement=JSON.stringify({schema:'teloa.team-configuration-restore/v1',ownerId:f.ownerId,request:{...f.request,requestId:restoreId(99)}})
 storage.write(replacement);resolve(f.receipt(f.request));await assert.rejects(sending,{code:'teloa/conflict'});assert.equal(storage.read(),replacement)
 await assert.rejects(api.recover(f.request.scope,f.request.version),{code:'teloa/conflict'});assert.throws(()=>api.discard(),{code:'teloa/conflict'});assert.equal(storage.read(),replacement);assert.equal(calls,1)
 storage.clear();api.discard();assert.equal(api.pending(),undefined);assert.equal(calls,1)
})
