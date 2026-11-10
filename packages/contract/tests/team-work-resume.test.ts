import test from 'node:test'
import assert from 'node:assert/strict'
import {readTeamWorkResumeConfirm,readTeamWorkResumePreview,readTeamWorkResumeReceipt} from '../src/index.ts'
import {resumeFixture,resumeId} from './fixtures/team-work-resume.ts'
test('恢复接单只接受精确业务请求，预览保留暂停状态，成功回执必须无阻塞且属于原预览',()=>{
 const f=resumeFixture();assert.deepEqual(readTeamWorkResumePreview(f.preview),f.preview);assert.deepEqual(readTeamWorkResumeReceipt(f.receipt()),f.receipt())
 for(const command of [{...f.request,scope:'general'},{...f.request,authorized:true},{...f.request,requestId:'not-a-request'}])assert.throws(()=>readTeamWorkResumeConfirm(command),{code:'teloa/invalid-input'})
 for(const preview of [{...f.preview,employees:[...f.preview.employees,...f.preview.employees]},{...f.preview,blockers:[{kind:'employee',id:resumeId(90),title:'不属于该团队',message:'缺少权限'}]},{...f.preview,blockers:[{kind:'team',id:'other',title:'其他业务',message:'错误'}]}])assert.throws(()=>readTeamWorkResumePreview(preview),{code:'teloa/invalid-input'})
 for(const receipt of [resumeFixture('SOC',1).receipt(),{...f.receipt(),preview:{...f.preview,loadIds:[]}},{...f.receipt(),request:{...f.request,scope:'AppSec'}},{...f.receipt(),request:{...f.request,previewHash:'c'.repeat(64)}},{...f.receipt(),resumedAt:'2029-01-01T00:00:00.000Z'}])assert.throws(()=>readTeamWorkResumeReceipt(receipt),{code:'teloa/invalid-input'})
})
