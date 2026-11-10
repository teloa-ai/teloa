import test from 'node:test'
import assert from 'node:assert/strict'
import {createTeamWorkResumeApi} from '../src/client/team-work-resume-api.ts'
import {resumeFixture,resumeId} from '../../../contract/tests/fixtures/team-work-resume.ts'
function storage(){let value:string|null=null;return {read:()=>value,write:(s:string)=>{value=s},clear:()=>{value=null}}}
test('请求先可靠保存再发送，丢失响应后重建仍沿用同一请求；只有验证过的回执可以清除记录',async()=>{
 const f=resumeFixture(),journal=storage(),commands:unknown[]=[];let lost=true
 const call=async(_e:string,p:unknown)=>{assert.ok(journal.read());commands.push(p);if(lost){lost=false;throw Error('reply lost')}return f.receipt()}
 const api=createTeamWorkResumeApi(call,'owner',journal,()=>resumeId(10));await assert.rejects(api.confirm(f.preview),/reply lost/);assert.deepEqual(api.pending(),f.request)
 const retry=createTeamWorkResumeApi(call,'owner',journal);await assert.rejects(retry.recover('AppSec'),{code:'teloa/conflict'});assert.equal(commands.length,1)
 assert.deepEqual(await retry.recover('SOC'),f.receipt());assert.deepEqual(commands,[f.request,f.request]);assert.equal(journal.read(),null)
})
test('存储失败、另一页面改写或身份不匹配时不发送；篡改回执保留原请求',async()=>{
 const f=resumeFixture();let sent=0;const call=async()=>{sent++;return {...f.receipt(),receiptHash:'0'.repeat(64)}}
 const broken={read:()=>null,write:()=>{},clear:()=>{}};await assert.rejects(createTeamWorkResumeApi(call,'owner',broken,()=>resumeId(10)).confirm(f.preview),{code:'teloa/recovery-write-failed'});assert.equal(sent,0)
 const journal=storage(),first=createTeamWorkResumeApi(call,'owner',journal,()=>resumeId(10)),second=createTeamWorkResumeApi(call,'owner',journal,()=>resumeId(11))
 await assert.rejects(first.confirm(f.preview),{code:'teloa/invalid-host-response'});assert.equal(sent,1);assert.ok(journal.read())
 await assert.rejects(second.confirm(f.preview),{code:'teloa/conflict'});assert.equal(sent,1)
 const foreign=createTeamWorkResumeApi(call,'other',journal);assert.ok(foreign.recoveryMessage());await assert.rejects(foreign.recover('SOC'));assert.equal(sent,1)
})
test('预览不写恢复记录，拒绝摘要损坏与阻塞预览，不能直接开启接单',async()=>{
 const f=resumeFixture(),journal=storage();let response=f.preview
 const api=createTeamWorkResumeApi(async()=>response,'owner',journal)
 assert.deepEqual(await api.preview('SOC'),f.preview);assert.equal(journal.read(),null)
 response={...f.preview,evidenceHash:'c'.repeat(64)};await assert.rejects(api.preview('SOC'),{code:'teloa/invalid-host-response'})
 assert.throws(()=>api.confirm(resumeFixture('SOC',2).preview),{code:'teloa/conflict'});assert.equal(journal.read(),null)
})
