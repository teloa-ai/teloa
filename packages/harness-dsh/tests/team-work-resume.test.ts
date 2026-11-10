import test from 'node:test'
import assert from 'node:assert/strict'
import {WorkError} from '@teloa/contract'
import type {WorkAccessLease} from '@teloa/backend'
import {createTeamWorkResumeHandler} from '../src/team-work-resume.ts'
import {resumeFixture} from '../../contract/tests/fixtures/team-work-resume.ts'
test('恢复接单本人入口在服务调用与返回前核对当前页面，禁止夹带许可字段和跨业务操作',async()=>{
 const f=resumeFixture();let calls=0,valid=true;const seal={assertCurrent(){if(!valid)throw new WorkError('teloa/forbidden','页面已断开')}}
 const handler=createTeamWorkResumeHandler('owner',async()=>['SOC'],async()=>{calls++;return {preview:async()=>f.preview,confirm:async()=>{valid=false;return f.receipt()}}})
 await assert.rejects(handler('team-work/resume/preview',{scope:'SOC'},undefined as unknown as WorkAccessLease),{code:'teloa/forbidden'})
 await assert.rejects(handler('team-work/resume/preview',{scope:'AppSec'},seal),{code:'teloa/forbidden'})
 await assert.rejects(handler('team-work/resume/confirm',{...f.request,authorized:true},seal),{code:'teloa/invalid-input'});assert.equal(calls,0)
 assert.deepEqual(await handler('team-work/resume/preview',{scope:'SOC'},seal),f.preview)
 await assert.rejects(handler('team-work/resume/confirm',f.request,seal),{code:'teloa/forbidden'});assert.equal(calls,2)
})
test('本人入口拒绝错误业务、摘要被改写的预览和不属于原请求的回执',async()=>{
 const f=resumeFixture(),seal={assertCurrent(){}}
 for(const preview of [{...f.preview,previewHash:'0'.repeat(64)},{...f.preview,ownerId:'someone-else'},{...f.preview,scope:'AppSec'}]){
  const handler=createTeamWorkResumeHandler('owner',async()=>['SOC'],async()=>({preview:async()=>preview,confirm:async()=>f.receipt()}))
  await assert.rejects(handler('team-work/resume/preview',{scope:'SOC'},seal),{code:'teloa/invalid-host-response'})
 }
 const handler=createTeamWorkResumeHandler('owner',async()=>['SOC'],async()=>({preview:async()=>f.preview,confirm:async()=>({...f.receipt(),receiptHash:'0'.repeat(64)})}))
 await assert.rejects(handler('team-work/resume/confirm',f.request,seal),{code:'teloa/invalid-host-response'})
})
