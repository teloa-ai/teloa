import assert from 'node:assert/strict'
import test from 'node:test'
import {createHash} from 'node:crypto'
import {createEmployeeKnowledgeApi} from '../src/client/employee-knowledge-api.ts'
const roleId='10000000-0000-4000-8000-000000000001',resourceId='20000000-0000-4000-8000-000000000001',requestId='30000000-0000-4000-8000-000000000001',at='2026-10-29T00:00:00.000Z',markdown='# 员工资料',contentHash=createHash('sha256').update(markdown).digest('hex')
const resource={id:resourceId,ownerId:'self',title:'资料',sourceId:'industry_source',sourceVersion:contentHash,scopeIds:['general'],version:1,status:'active' as const,createdAt:at,updatedAt:at}
const document={roleId,resourceId,documentId:'industry_source',knowledgeId:null,title:'资料',bodyVersion:1,contentHash,bytes:Buffer.byteLength(markdown),resource,origin:{resourceId,sourceId:resource.sourceId,sourceVersion:contentHash},editing:'fork-on-write' as const,indexState:'not-enrolled' as const,markdown}
test('员工知识目录可显式要求导入完成，普通读取不携带该参数',async()=>{
 const calls:unknown[]=[],api=createEmployeeKnowledgeApi(async(endpoint,input)=>{calls.push([endpoint,input]);return [document]})
 await api.list(roleId);await api.list(roleId,{requireReady:true})
 assert.deepEqual(calls,[['employee-knowledge/list',{roleId}],['employee-knowledge/list',{roleId,requireReady:true}]])
})
test('员工知识读取绑定角色与原资料，校验正文摘要并拒绝跨员工回包',async()=>{
 const calls:unknown[]=[],api=createEmployeeKnowledgeApi(async(endpoint,input)=>{calls.push([endpoint,input]);return document})
 assert.deepEqual(await api.read({roleId,resourceId}),document);assert.deepEqual(calls,[['employee-knowledge/read',{roleId,resourceId}]])
 for(const value of [{...document,roleId:requestId},{...document,resourceId:requestId,origin:{...document.origin,resourceId:requestId}},{...document,markdown:'错误正文'},{...document,contentHash:'a'.repeat(64),resource:{...resource,sourceVersion:'a'.repeat(64)}}])await assert.rejects(createEmployeeKnowledgeApi(async()=>value).read({roleId,resourceId}))
})
test('员工知识保存与核对原请求，验证CAS递增、操作与目标',async()=>{
 const next={...document,bodyVersion:2,knowledgeId:requestId,resource:{...resource,sourceId:'knowledge_'+requestId},editing:'employee-copy' as const},receipt={requestId,operation:'revise' as const,forked:true,document:next},input={requestId,roleId,resourceId,expectedBodyVersion:1,expectedContentHash:contentHash,markdown},calls:unknown[]=[]
 const api=createEmployeeKnowledgeApi(async(endpoint,payload)=>{calls.push([endpoint,payload]);return receipt})
 assert.deepEqual(await api.revise(input),receipt);assert.deepEqual(await api.status(requestId,{roleId,resourceId}),receipt)
 assert.deepEqual(calls,[['employee-knowledge/revise',input],['employee-knowledge/status',{requestId}]])
 for(const value of [{...receipt,requestId:roleId},{...receipt,operation:'restore'},{...receipt,document:{...next,bodyVersion:3}},{...receipt,document:{...next,roleId:requestId}}])await assert.rejects(createEmployeeKnowledgeApi(async()=>value).revise(input))
 assert.equal(await createEmployeeKnowledgeApi(async()=>null).status(requestId,{roleId,resourceId}),null)
})
test('旧采用继续编辑按工作链版本核对结果，不能接受缺失或过期的采用代次',async()=>{
 const input={requestId,roleId,resourceId,expectedBodyVersion:2,expectedContentHash:contentHash,expectedSelectionRevision:5,expectedEditVersion:7,markdown},next={...document,bodyVersion:8,knowledgeId:requestId,resource:{...resource,sourceId:'knowledge_'+requestId},editing:'employee-copy' as const,selectionRevision:6,editVersion:8},receipt={requestId,operation:'revise' as const,forked:false,document:next}
 assert.deepEqual(await createEmployeeKnowledgeApi(async()=>receipt).revise(input),receipt)
 for(const fields of [{bodyVersion:3},{selectionRevision:5},{editVersion:7},{selectionRevision:undefined,editVersion:undefined}])await assert.rejects(createEmployeeKnowledgeApi(async()=>({...receipt,document:{...next,...fields}})).revise(input))
 const restored={...receipt,operation:'restore' as const},restore={...input,restoreVersion:9}
 assert.deepEqual(await createEmployeeKnowledgeApi(async()=>restored).restore(restore),restored)
 await assert.rejects(createEmployeeKnowledgeApi(async()=>({...restored,document:{...next,selectionRevision:5}})).restore(restore))
})
test('员工草稿按本人、员工和资料隔离，卸载重开保留原CAS与未知请求',()=>{
 const values=new Map<string,string>(),storage={getItem:(key:string)=>values.get(key)??null,setItem:(key:string,value:string)=>{values.set(key,value)},removeItem:(key:string)=>{values.delete(key)}}
 const api=createEmployeeKnowledgeApi(async()=>null,storage),journal=api.draft('self',{roleId,resourceId}),draft={ownerId:'self',roleId,resourceId,base:document,markdown:'修改稿',requestId,pending:{kind:'revise' as const,input:{requestId,roleId,resourceId,expectedBodyVersion:1,expectedContentHash:contentHash,markdown:'修改稿'}}}
 journal.write(draft);assert.equal(api.draft('other',{roleId,resourceId}).read(),undefined);assert.equal(api.draft('self',{roleId:requestId,resourceId}).read(),undefined)
 const recovered=createEmployeeKnowledgeApi(async()=>null,storage).draft('self',{roleId,resourceId});assert.deepEqual(recovered.read(),draft)
 recovered.clear(roleId);assert.ok(recovered.read());recovered.clear(requestId);assert.equal(recovered.read(),undefined)
})

test('导入前历史验证批次、目标与摘要，恢复命令跨刷新保留独立批次和原CAS',async()=>{
 const archive={archiveId:requestId,archivedAt:at,document:{...document,knowledgeId:requestId,bodyVersion:3,editing:'employee-copy' as const,resource:{...resource,sourceId:'knowledge_'+requestId}}},target={roleId,resourceId},version={archiveId:requestId,archivedAt:at,version:3,contentHash,bytes:document.bytes,resourceId,createdAt:at},page={...target,versions:[version],nextCursor:null},calls:unknown[]=[]
 const api=createEmployeeKnowledgeApi(async(endpoint,input)=>{calls.push([endpoint,input]);return endpoint.endsWith('/history')?page:archive})
 assert.deepEqual(await api.history(target),page);assert.deepEqual(await api.readArchive({...target,archiveId:requestId,version:3}),archive)
 for(const value of [{...archive,archiveId:roleId},{...archive,document:{...archive.document,roleId:requestId}},{...archive,document:{...archive.document,markdown:'# 换正文'}}])await assert.rejects(createEmployeeKnowledgeApi(async()=>value).readArchive({...target,archiveId:requestId,version:3}))
 await assert.rejects(createEmployeeKnowledgeApi(async()=>({...page,roleId:requestId})).history(target))
 const values=new Map<string,string>(),storage={getItem:(key:string)=>values.get(key)??null,setItem:(key:string,value:string)=>{values.set(key,value)},removeItem:(key:string)=>{values.delete(key)}}
 const input={...target,requestId,archiveId:requestId,restoreVersion:3,expectedBodyVersion:1,expectedContentHash:contentHash},draft={ownerId:'self',...target,base:document,markdown,requestId,pending:{kind:'restore' as const,input}}
 createEmployeeKnowledgeApi(async()=>null,storage).draft('self',target).write(draft)
 assert.deepEqual(createEmployeeKnowledgeApi(async()=>null,storage).draft('self',target).read(),draft)
 const entry=[...values.entries()][0]!;values.set(entry[0],entry[1].replace('"archiveId":"'+requestId+'"','"archiveId":"bad"'))
 assert.throws(()=>createEmployeeKnowledgeApi(async()=>null,storage).draft('self',target).read())
})

test('包原版本拒绝回包类型替换；相同v1的跨批次恢复命令在刷新后保留',async()=>{
 const target={roleId,resourceId},archive={archiveKind:'package-baseline' as const,archiveId:resourceId,archivedAt:at,document},read={...target,archiveKind:'package-baseline' as const,archiveId:resourceId,version:1}
 assert.deepEqual(await createEmployeeKnowledgeApi(async()=>archive).readArchive(read),archive)
 await assert.rejects(createEmployeeKnowledgeApi(async()=>archive).readArchive({...read,archiveKind:'employee-copy'}))
 await assert.rejects(createEmployeeKnowledgeApi(async()=>({...archive,archiveKind:'employee-copy',document:{...document,knowledgeId:resourceId,editing:'employee-copy'}})).readArchive(read))
 const values=new Map<string,string>(),storage={getItem:(key:string)=>values.get(key)??null,setItem:(key:string,value:string)=>{values.set(key,value)},removeItem:(key:string)=>{values.delete(key)}}
 const input={...target,requestId,archiveKind:'package-baseline' as const,archiveId:resourceId,restoreVersion:1,expectedBodyVersion:1,expectedContentHash:contentHash},draft={ownerId:'self',...target,base:document,markdown,requestId,pending:{kind:'restore' as const,input}}
 createEmployeeKnowledgeApi(async()=>null,storage).draft('self',target).write(draft)
 assert.deepEqual(createEmployeeKnowledgeApi(async()=>null,storage).draft('self',target).read(),draft)
 const entry=[...values.entries()][0]!;values.set(entry[0],entry[1].replace('package-baseline','unknown'))
 assert.throws(()=>createEmployeeKnowledgeApi(async()=>null,storage).draft('self',target).read())
})
