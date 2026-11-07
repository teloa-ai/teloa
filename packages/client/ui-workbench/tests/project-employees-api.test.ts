import test from 'node:test'
import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {createProjectEmployeeApi} from '../src/client/project-employees-api.ts'
import type {ProjectEmployeeMutation} from '@teloa/contract'

const projectId=randomUUID(),roleId=randomUUID(),member={roleId,state:'active' as const,version:1,changedAt:'2026-11-07T00:00:00.000Z',name:'项目员工',roleState:'active' as const}
test('成员保存响应丢失后跨页面重建只重试原请求；确定拒绝后才允许修正',async()=>{
 let saved:string|null=null,request:ProjectEmployeeMutation|undefined
 const journal={read:()=>saved,write:(value:string)=>{saved=value},clear:()=>{saved=null}}
 const first=createProjectEmployeeApi(async(_endpoint,input)=>{request=input as ProjectEmployeeMutation;throw Error('network lost')},journal)
 await assert.rejects(first.change(projectId,0,[{roleId,state:'active'}]));assert.ok(saved)
 const restored=createProjectEmployeeApi(async(endpoint,input)=>{assert.equal(endpoint,'project-employees/change');assert.deepEqual(input,request);return {requestId:request!.requestId,projectId,revision:1,changed:[member]}},journal)
 assert.throws(()=>restored.change(projectId,0,[{roleId,state:'removed'}]),{code:'teloa/conflict'})
 await restored.retry();assert.equal(saved,null);assert.equal(restored.pending(),undefined)
 const stale=createProjectEmployeeApi(async()=>{throw Object.assign(Error('stale'),{code:'teloa/version-conflict',rejected:true})},journal)
 await assert.rejects(stale.change(projectId,0,[{roleId,state:'removed'}]));assert.equal(stale.pending(),undefined);assert.equal(saved,null)
})
test('成员目录与回执拒绝身份混淆、反向游标、重复行及写入内容漂移',async()=>{
 const valid={projectId,revision:1,rows:[member],nextCursor:null}
 for(const value of [{...valid,projectId:randomUUID()},{...valid,rows:[member,member]},{...valid,nextCursor:randomUUID()},{...valid,rows:[],nextCursor:roleId}])await assert.rejects(createProjectEmployeeApi(async()=>value).list(projectId))
 await assert.rejects(createProjectEmployeeApi(async()=>valid).list(projectId,roleId))
 for(const changed of [[{...member,state:'removed'}],[{...member,roleId:randomUUID()}],[]]){
  const api=createProjectEmployeeApi(async(_endpoint,input)=>({requestId:(input as ProjectEmployeeMutation).requestId,projectId,revision:1,changed}))
  await assert.rejects(api.change(projectId,0,[{roleId,state:'active'}]));assert.ok(api.pending(),'未知写入结果必须保留原请求供核对')
 }
})
