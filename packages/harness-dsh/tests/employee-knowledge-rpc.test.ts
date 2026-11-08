import test from 'node:test'
import assert from 'node:assert/strict'
import {readFile} from 'node:fs/promises'
import {employeeKnowledgeInput} from '../src/employee-knowledge.ts'
const roleId='11111111-1111-4111-8111-111111111111'

test('员工知识正式RPC同时进入宿主入口白名单与分发链',async()=>{
 const source=await readFile(new URL('../src/index.ts',import.meta.url),'utf8')
 const allowlist=source.split('\n').find(row=>row.startsWith('const endpointSet=new Set('))
 assert.ok(allowlist?.includes('...employeeKnowledgeEndpoints'))
 assert.match(source,/if\(\(employeeKnowledgeEndpoints as readonly string\[\]\)\.includes\(endpoint\)\)return employeeKnowledgeHandler\(endpoint,payload\)/)
 assert.match(source,/if\(!endpointSet\.has\(endpoint\)\)/)
})

test('员工知识RPC默认列表保持兼容，导出严格列表只接受requireReady字面true',()=>{
 assert.deepEqual(employeeKnowledgeInput('list',{roleId}),{roleId})
 assert.deepEqual(employeeKnowledgeInput('list',{roleId,requireReady:true}),{roleId,requireReady:true})
 for(const requireReady of [false,null,undefined,0,1,'true',{},[]])assert.throws(()=>employeeKnowledgeInput('list',{roleId,requireReady}),{code:'teloa/invalid-input'})
 assert.throws(()=>employeeKnowledgeInput('read',{roleId,resourceId:roleId,requireReady:true}),{code:'teloa/invalid-input'})
 assert.throws(()=>employeeKnowledgeInput('list',{roleId,ownerId:'other'}),{code:'teloa/invalid-input'})
})

test('知识写入携带成对的采用代次和编辑链版本，不允许缺项或无效版本',()=>{
 for(const operation of ['revise','restore']){
  const base={roleId,resourceId:roleId,requestId:roleId,expectedBodyVersion:2,expectedContentHash:'a'.repeat(64),...(operation==='revise'?{markdown:'# 新正文'}:{restoreVersion:1})},valid={...base,expectedSelectionRevision:4,expectedEditVersion:7}
  assert.deepEqual(employeeKnowledgeInput(operation,valid),valid)
  for(const fields of [{expectedSelectionRevision:4},{expectedEditVersion:7},{expectedSelectionRevision:0,expectedEditVersion:7},{expectedSelectionRevision:4,expectedEditVersion:1.5}])assert.throws(()=>employeeKnowledgeInput(operation,{...base,...fields}),{code:'teloa/invalid-input'})
 }
})

test('历史分页、定版读取与恢复接受批次身份；当前读取不接受归档旁路',()=>{
 const target={roleId,resourceId:roleId},archiveId='22222222-2222-4222-8222-222222222222'
 assert.deepEqual(employeeKnowledgeInput('history',{...target,limit:20,cursor:archiveId+':2'}),{...target,limit:20,cursor:archiveId+':2'})
 assert.deepEqual(employeeKnowledgeInput('readArchive',{...target,archiveId,version:3}),{...target,archiveId,version:3})
 assert.equal(employeeKnowledgeInput('restore',{...target,requestId:roleId,expectedBodyVersion:1,expectedContentHash:'a'.repeat(64),archiveId,restoreVersion:3}).archiveId,archiveId)
 for(const input of [{...target,limit:51},{...target,cursor:'bad'},{...target,ownerId:'other'}])assert.throws(()=>employeeKnowledgeInput('history',input),{code:'teloa/invalid-input'})
 assert.throws(()=>employeeKnowledgeInput('readArchive',{...target,version:3}),{code:'teloa/invalid-input'})
 assert.throws(()=>employeeKnowledgeInput('read',{...target,archiveId,version:3}),{code:'teloa/invalid-input'})
})

test('包原版本读取与恢复显式携带历史种类，不能以未知种类或缺失批次混入当前版本',()=>{
 const target={roleId,resourceId:roleId},archiveId='22222222-2222-4222-8222-222222222222',archiveKind='package-baseline'
 const read={...target,archiveId,archiveKind,version:1}
 assert.deepEqual(employeeKnowledgeInput('readArchive',read),read)
 assert.deepEqual(employeeKnowledgeInput('history',{...target,cursor:archiveKind+':'+archiveId+':1'}),{...target,cursor:archiveKind+':'+archiveId+':1'})
 const restore={...target,requestId:roleId,expectedBodyVersion:1,expectedContentHash:'a'.repeat(64),archiveId,archiveKind,restoreVersion:1}
 assert.deepEqual(employeeKnowledgeInput('restore',restore),restore)
 assert.throws(()=>employeeKnowledgeInput('readArchive',{...read,archiveKind:'unknown'}),{code:'teloa/invalid-input'})
 const {archiveId:_id,...withoutArchive}=restore
 assert.throws(()=>employeeKnowledgeInput('restore',withoutArchive),{code:'teloa/invalid-input'})
 assert.throws(()=>employeeKnowledgeInput('read',{...target,archiveKind,version:1}),{code:'teloa/invalid-input'})
})
