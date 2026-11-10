import test from 'node:test'
import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {skillProgramDigest} from '@teloa/contract'
import {createSkillProgramPermissionApi} from '../src/client/skill-program-permission-api.ts'
const owner=randomUUID(),source={skill:'logs',installationId:randomUUID(),bundleHash:'a'.repeat(64)},definition={source,digest:skillProgramDigest(source),manifest:{format:'teloa.skill-program/v1',runtime:'node',scripts:[{id:'main',entry:'scripts/main.mjs',applications:[]}]}}
const request={requestId:randomUUID(),installationId:source.installationId,expectedVersion:0,digest:definition.digest,action:'grant' as const},permission={installationId:source.installationId,digest:definition.digest,version:1,state:'granted'},response={receipt:{requestId:request.requestId,permission,createdAt:'2026-11-10T08:00:00.000Z'},current:permission}
const journal=()=>{let raw:string|null=null;return {read:()=>raw,write:(value:string)=>{raw=value},clear:()=>{raw=null}}}
test('浏览器回包丢失后重建 API 只恢复原许可请求，不顺带启动脚本',async()=>{
 const saved=journal(),calls:{endpoint:string;input:unknown}[]=[]
 const one=createSkillProgramPermissionApi(async(endpoint,input)=>{calls.push({endpoint,input});throw Error('lost reply')},owner,saved)
 await assert.rejects(one.change(request));assert.ok(one.pending())
 const two=createSkillProgramPermissionApi(async(endpoint,input)=>{calls.push({endpoint,input});return {...response,current:{...permission,state:'revoked',version:2}}},owner,saved)
 const recovered=await two.recover(source.installationId);assert.equal(recovered.current!.state,'revoked');assert.equal(recovered.receipt.permission.state,'granted');assert.deepEqual(calls[0],calls[1]);assert.equal(calls.length,2);assert.equal(saved.read(),null)
})
test('待恢复请求固定本人及安装，不能通过更换动作或安装重新授权',async()=>{
 const saved=journal();let count=0
 const api=createSkillProgramPermissionApi(async()=>{count++;throw Error('lost')},owner,saved)
 await assert.rejects(api.change(request));await assert.rejects(api.change({...request,action:'revoke'}));await assert.rejects(api.recover(randomUUID()));assert.equal(count,1)
 const other=createSkillProgramPermissionApi(async()=>{count++;return response},randomUUID(),saved);assert.ok(other.recoveryMessage());await assert.rejects(other.change(request));assert.equal(count,1)
})
test('回包身份或动作不符保留原请求，服务端明确拒绝才清除',async()=>{
 const bad=createSkillProgramPermissionApi(async()=>({...response,receipt:{...response.receipt,permission:{...permission,state:'revoked'}}}),owner)
 await assert.rejects(bad.change(request));assert.ok(bad.pending())
 for(const code of ['teloa/version-conflict','teloa/conflict','teloa/dependency-unavailable']){const api=createSkillProgramPermissionApi(async()=>{throw Object.assign(Error('rejected'),{code,rejected:true})},owner);await assert.rejects(api.change(request));assert.equal(api.pending(),undefined)}
 const unknown=createSkillProgramPermissionApi(async()=>{throw Object.assign(Error('unavailable'),{code:'teloa/storage-unavailable',rejected:true})},owner);await assert.rejects(unknown.change(request));assert.ok(unknown.pending())
})
test('浏览器存储失败不发送，损坏记录保留且不影响只读状态查询',async()=>{
 let calls=0;const failed=createSkillProgramPermissionApi(async()=>{calls++;return response},owner,{read:()=>null,write:()=>{throw Error('unwritable')},clear:()=>{}})
 await assert.rejects(failed.change(request));assert.equal(calls,0)
 const view={installationId:source.installationId,availability:'enabled',availabilityVersion:1,definition,permission}
 const broken=createSkillProgramPermissionApi(async()=>view,owner,{read:()=>'{',write:()=>{},clear:()=>{}});assert.ok(broken.recoveryMessage());await assert.rejects(broken.change(request));assert.deepEqual(await broken.get(source.installationId),view)
})
