import test from 'node:test'
import assert from 'node:assert/strict'
import {WorkError} from '@teloa/contract'
import type {WorkAccessLease} from '@teloa/backend'
import {createTeamConfigurationRestoreHandler} from '../src/team-configuration-restore.ts'
import {createTeamConfigurationRestoreApi} from '../../client/ui-workbench/src/client/team-configuration-restore-api.ts'
import {restoreFixture,restoreBusinessFixture,restoreId} from '../../contract/tests/fixtures/team-configuration-restore.ts'
import {restorePackagesFixture} from '../../contract/tests/fixtures/team-configuration-packages.ts'
test('本人宿主完整保留跨布局应用恢复的历史版本、员工就绪与最终回执',async()=>{
 const f=restorePackagesFixture(1,true,3),seal={assertCurrent(){}},handler=createTeamConfigurationRestoreHandler(f.ownerId,async()=>['SOC'],async()=>({preview:async()=>f.preview,confirm:async()=>f.receipt(f.request)}))
 assert.deepEqual(await handler('team-configuration/restore/preview',{scope:'SOC',version:1},seal),f.preview)
 assert.deepEqual(await handler('team-configuration/restore/confirm',f.request,seal),f.receipt(f.request))
 const invalid=structuredClone(f.preview);invalid.packageLayout!.applicationVersions!.after[0]!.employees[0]!.ready=true
 const rejected=createTeamConfigurationRestoreHandler(f.ownerId,async()=>['SOC'],async()=>({preview:async()=>invalid,confirm:async()=>f.receipt(f.request)}))
 await assert.rejects(rejected('team-configuration/restore/preview',{scope:'SOC',version:1},seal))
})
test('恢复本人入口在服务前和返回前核对连接及业务，模型不能夹带许可字段',async()=>{
 const f=restoreFixture();let gets=0,reads=0,valid=true;const seal={assertCurrent(){if(!valid)throw new WorkError('teloa/forbidden','连接变化')}}
 const handler=createTeamConfigurationRestoreHandler(f.ownerId,async()=>['SOC'],async()=>{gets++;return {preview:async()=>{reads++;return f.preview},confirm:async()=>f.receipt(f.request)}})
 await assert.rejects(handler('team-configuration/restore/preview',{scope:'SOC',version:1},undefined as unknown as WorkAccessLease),{code:'teloa/forbidden'});assert.equal(gets,0)
 await assert.rejects(handler('team-configuration/restore/preview',{scope:'AppSec',version:1},seal),{code:'teloa/forbidden'});assert.equal(gets,0)
 await assert.rejects(handler('team-configuration/restore/confirm',{...f.request,authorized:true},seal),{code:'teloa/invalid-input'})
 valid=false;await assert.rejects(handler('team-configuration/restore/preview',{scope:'SOC',version:1},seal),{code:'teloa/forbidden'});assert.equal(reads,0)
 valid=true;assert.deepEqual(await handler('team-configuration/restore/preview',{scope:'SOC',version:1},seal),f.preview)
})
test('宿主提交后连接变化也可能返回拒绝，客户端仍保留原请求并以原回执恢复',async()=>{
 const f=restoreFixture();let valid=true,stored=false,raw:string|null=null
 const seal={assertCurrent(){if(!valid)throw new WorkError('teloa/forbidden','连接变化')}}
 const handler=createTeamConfigurationRestoreHandler(f.ownerId,async()=>['SOC'],async()=>({preview:async()=>f.preview,confirm:async(_a,request)=>{assert.deepEqual(request,f.request);if(!stored){stored=true;valid=false}return f.receipt(f.request)}}))
 const storage={read:()=>raw,write:(v:string)=>{raw=v},clear:()=>{raw=null}},call=(e:string,p:unknown)=>handler(e,p,seal),api=createTeamConfigurationRestoreApi(call,f.ownerId,storage,()=>restoreId(10))
 await assert.rejects(api.confirm(f.preview),{code:'teloa/forbidden'});assert.equal(stored,true);assert.ok(raw)
 valid=true;const rebuilt=createTeamConfigurationRestoreApi(call,f.ownerId,storage);assert.deepEqual(await rebuilt.recover('SOC',1),f.receipt(f.request));assert.equal(raw,null)
})
test('宿主拒绝伪造预览及恢复回执，不把部分结果作为整次恢复成功',async()=>{
 const f=restoreFixture(),handler=createTeamConfigurationRestoreHandler(f.ownerId,async()=>['SOC'],async()=>({preview:async()=>({...f.preview,previewHash:'0'.repeat(64)}),confirm:async()=>({...f.receipt(f.request),result:f.current})}))
 await assert.rejects(handler('team-configuration/restore/preview',{scope:'SOC',version:1},{assertCurrent(){}}),{code:'teloa/invalid-host-response'})
 await assert.rejects(handler('team-configuration/restore/confirm',f.request,{assertCurrent(){}}),{code:'teloa/invalid-host-response'})
})
test('宿主完整传递业务兼容报告并核验其摘要，不能丢弃数据修订或篡改业务目标版本',async()=>{
 const f=restoreBusinessFixture();let value=f.preview;const handler=createTeamConfigurationRestoreHandler(f.ownerId,async()=>['SOC'],async()=>({preview:async()=>value,confirm:async()=>f.receipt(f.request)})),seal={assertCurrent(){}}
 assert.deepEqual(await handler('team-configuration/restore/preview',{scope:'SOC',version:1},seal),f.preview);assert.deepEqual(await handler('team-configuration/restore/confirm',f.request,seal),f.receipt(f.request))
 value={...f.preview,businessConfiguration:{...f.preview.businessConfiguration!,dataRevision:'9'}};await assert.rejects(handler('team-configuration/restore/preview',{scope:'SOC',version:1},seal),{code:'teloa/invalid-host-response'})
 value={...f.preview,businessConfiguration:{...f.preview.businessConfiguration!,targetVersion:4}};await assert.rejects(handler('team-configuration/restore/preview',{scope:'SOC',version:1},seal),{code:'teloa/invalid-host-response'})
})
test('宿主传递跨升级包映射并校验摘要，来源映射或阻塞不能被悄悄移除',async()=>{
 const f=restorePackagesFixture();let value=f.preview;const handler=createTeamConfigurationRestoreHandler(f.ownerId,async()=>['SOC'],async()=>({preview:async()=>value,confirm:async()=>assert.fail('未接通的整包恢复不能提交')})),seal={assertCurrent(){}}
 assert.deepEqual(await handler('team-configuration/restore/preview',{scope:'SOC',version:1},seal),f.preview)
 value={...f.preview,packageLayout:{...f.preview.packageLayout!,stateHash:'0'.repeat(64)}};await assert.rejects(handler('team-configuration/restore/preview',{scope:'SOC',version:1},seal),{code:'teloa/invalid-host-response'})
 value={...f.preview,blockers:[]};await assert.rejects(handler('team-configuration/restore/preview',{scope:'SOC',version:1},seal),{code:'teloa/invalid-host-response'})
})
test('宿主验证跨升级成功回执的基线修订和实际结果',async()=>{
 const f=restorePackagesFixture(2,true);let receipt=f.receipt(f.request);const handler=createTeamConfigurationRestoreHandler(f.ownerId,async()=>['SOC'],async()=>({preview:async()=>f.preview,confirm:async()=>receipt})),seal={assertCurrent(){}}
 assert.deepEqual(await handler('team-configuration/restore/confirm',f.request,seal),receipt)
 receipt=structuredClone(receipt);receipt.packageLayout!.base.createdAt='2026-11-09T00:00:00.000Z';await assert.rejects(handler('team-configuration/restore/confirm',f.request,seal),{code:'teloa/invalid-host-response'})
})

test('本人宿主完整传递跨布局技能恢复，拒绝篡改安装就绪状态',async()=>{
 const f=restorePackagesFixture(1,true,0,3),seal={assertCurrent(){}},handler=createTeamConfigurationRestoreHandler(f.ownerId,async()=>['SOC'],async()=>({preview:async()=>f.preview,confirm:async()=>f.receipt(f.request)}))
 assert.deepEqual(await handler('team-configuration/restore/preview',{scope:'SOC',version:1},seal),f.preview);assert.deepEqual(await handler('team-configuration/restore/confirm',f.request,seal),f.receipt(f.request))
 const invalid=structuredClone(f.preview);invalid.packageLayout!.skillVersions!.after[0]!.ready=true
 const rejected=createTeamConfigurationRestoreHandler(f.ownerId,async()=>['SOC'],async()=>({preview:async()=>invalid,confirm:async()=>f.receipt(f.request)}));await assert.rejects(rejected('team-configuration/restore/preview',{scope:'SOC',version:1},seal))
})

test('本人宿主传递跨布局知识版本与撤回状态，不能篡改资料身份或可用性',async()=>{
 const f=restorePackagesFixture(1,true,0,0,3),seal={assertCurrent(){}},handler=createTeamConfigurationRestoreHandler(f.ownerId,async()=>['SOC'],async()=>({preview:async()=>f.preview,confirm:async()=>f.receipt(f.request)}))
 assert.deepEqual(await handler('team-configuration/restore/preview',{scope:'SOC',version:1},seal),f.preview);assert.deepEqual(await handler('team-configuration/restore/confirm',f.request,seal),f.receipt(f.request))
 const invalid=structuredClone(f.preview);invalid.packageLayout!.knowledgeVersions!.after[0]!.available=true
 const rejected=createTeamConfigurationRestoreHandler(f.ownerId,async()=>['SOC'],async()=>({preview:async()=>invalid,confirm:async()=>f.receipt(f.request)}));await assert.rejects(rejected('team-configuration/restore/preview',{scope:'SOC',version:1},seal))
})
