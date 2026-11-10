import test from 'node:test'
import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {skillProgramDigest} from '../src/skill-program.ts'
import {readSkillProgramDefinition,readSkillProgramView,readSkillProgramPermissionRequest,readSkillProgramPermissionResponse,readSkillProgramSummary,skillProgramSummary} from '../src/skill-program-permission.ts'

const source={skill:'logs',installationId:randomUUID(),bundleHash:'a'.repeat(64)},definition={source,digest:skillProgramDigest(source),manifest:{format:'teloa.skill-program/v1',runtime:'node',scripts:[{id:'main',entry:'scripts/main.mjs',applications:[]}]}}
const request={requestId:randomUUID(),installationId:source.installationId,expectedVersion:0,digest:definition.digest,action:'grant' as const}
const permission={installationId:source.installationId,digest:definition.digest,version:1,state:'granted'},response={receipt:{requestId:request.requestId,permission,createdAt:'2026-11-10T08:00:00.000Z'},current:permission}
test('准备摘要只带固定身份、许可和程序数量；无程序不产生摘要',()=>{
 const view=readSkillProgramView({installationId:source.installationId,availability:'enabled',availabilityVersion:1,definition,permission}),summary=skillProgramSummary(view)!
 assert.deepEqual(summary,{source,digest:definition.digest,availability:'enabled',availabilityVersion:1,permission,scripts:1})
 assert.deepEqual(readSkillProgramSummary(summary),summary)
 assert.equal(skillProgramSummary({...view,definition:null,permission:null}),undefined)
 for(const change of [{scripts:0},{scripts:33},{scripts:1.5},{availability:'unknown'},{availabilityVersion:0},{digest:'b'.repeat(64)},{permission:{...permission,installationId:randomUUID()}},{manifest:definition.manifest}])assert.throws(()=>readSkillProgramSummary({...summary,...change}))
})
test('定义摘要绑定完整安装身份，许可请求不能自报员工、密钥或程序代码',()=>{
 assert.deepEqual(readSkillProgramDefinition(definition),definition);assert.deepEqual(readSkillProgramPermissionRequest(request),request)
 assert.throws(()=>readSkillProgramDefinition({...definition,source:{...source,installationId:randomUUID()}}))
 for(const key of ['ownerId','employeeId','token','command','manifest','state'])assert.throws(()=>readSkillProgramPermissionRequest({...request,[key]:'injected'}))
})
test('许可状态、声明及安装必须一致，原回执与后来当前状态分别返回',()=>{
 const view={installationId:source.installationId,availability:'enabled',availabilityVersion:1,definition,permission};assert.deepEqual(readSkillProgramView(view),view)
 assert.throws(()=>readSkillProgramView({...view,definition:null}));assert.throws(()=>readSkillProgramView({...view,permission:{...permission,digest:'b'.repeat(64)}}))
 const later={...response,current:{...permission,state:'revoked',version:2}};assert.deepEqual(readSkillProgramPermissionResponse(later,request),later)
 assert.deepEqual(readSkillProgramPermissionResponse({...response,current:null},request).current,null)
 for(const bad of [{...response,receipt:{...response.receipt,requestId:randomUUID()}},{...response,current:{...permission,state:'revoked'}},{...response,receipt:{...response.receipt,permission:{...permission,version:3}}}])assert.throws(()=>readSkillProgramPermissionResponse(bad,request))
})
