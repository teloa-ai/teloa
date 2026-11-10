import test from 'node:test'
import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {skillProgramDigest,type SkillProgramPermissionChange,type SkillProgramView} from '@teloa/contract'
import {createSkillProgramPermissionHandler} from '../src/skill-program-permissions.ts'
const owner=randomUUID(),source={skill:'logs',installationId:randomUUID(),bundleHash:'a'.repeat(64)},definition={source,digest:skillProgramDigest(source),manifest:{format:'teloa.skill-program/v1' as const,runtime:'node' as const,scripts:[{id:'main',entry:'scripts/main.mjs',applications:[]}]}}
const view:SkillProgramView={installationId:source.installationId,availability:'enabled',availabilityVersion:1,definition,permission:null},request={requestId:randomUUID(),installationId:source.installationId,expectedVersion:0,digest:definition.digest,action:'grant' as const},permission={installationId:source.installationId,digest:definition.digest,version:1,state:'granted' as const},response:SkillProgramPermissionChange={receipt:{requestId:request.requestId,permission,createdAt:'2026-11-10T08:00:00.000Z'},current:permission}
test('宿主许可入口固定本人，拒绝身份字段并在提交前复核取消',async()=>{
 const stop=new AbortController();let calls=0
 const handler=createSkillProgramPermissionHandler(owner,async()=>({get:async actor=>{assert.equal(actor,owner);return view},change:async(actor,input,current)=>{assert.equal(actor,owner);assert.deepEqual(input,request);calls++;await current?.();return response}}))
 assert.deepEqual(await handler('skill-programs/get',{installationId:source.installationId}),view)
 await assert.rejects(handler('skill-programs/change',{...request,ownerId:'forged'}),{code:'teloa/invalid-input'});assert.equal(calls,0)
 assert.deepEqual(await handler('skill-programs/change',request),response)
 stop.abort();await assert.rejects(handler('skill-programs/change',request,stop.signal));assert.equal(calls,1)
})
test('宿主核对原请求身份、目标安装和历史动作，拒绝错配回包',async()=>{
 const wrong=createSkillProgramPermissionHandler(owner,async()=>({get:async()=>({...view,installationId:randomUUID()}),change:async()=>({...response,receipt:{...response.receipt,requestId:randomUUID()}})}))
 await assert.rejects(wrong('skill-programs/get',{installationId:source.installationId}),{code:'teloa/invalid-host-response'})
 await assert.rejects(wrong('skill-programs/change',request),{code:'teloa/invalid-host-response'})
 await assert.rejects(wrong('skill-programs/execute',{}),{code:'teloa/not-found'})
})
