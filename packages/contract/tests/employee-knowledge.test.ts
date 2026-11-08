import test from 'node:test'
import assert from 'node:assert/strict'
import {isEmployeeKnowledgeContent,isEmployeeKnowledgeDocument,isEmployeeKnowledgeRevision,isEmployeeKnowledgeVersion,isEmployeeKnowledgeArchiveContent,isEmployeeKnowledgeHistory,isEmployeeKnowledgeHistoryCursor} from '../src/employee-knowledge.ts'

const roleId='a0000000-0000-4000-8000-000000000001',resourceId='a0000000-0000-4000-8000-000000000002',knowledgeId='a0000000-0000-4000-8000-000000000003',headId='a0000000-0000-4000-8000-000000000004',requestId='a0000000-0000-4000-8000-000000000005'
const contentHash='a'.repeat(64),stamp='2026-10-29T00:00:00.000Z',markdown='中文正文'
const resource={id:headId,ownerId:'local:owner',version:1,status:'active',title:'退款规则',sourceId:'knowledge_'+knowledgeId,sourceVersion:contentHash,scopeIds:['general'],createdAt:stamp,updatedAt:stamp}
const document={roleId,resourceId,documentId:'industry_source',knowledgeId,title:resource.title,bodyVersion:2,contentHash,bytes:new TextEncoder().encode(markdown).byteLength,resource,origin:{resourceId,sourceId:'industry_source',sourceVersion:'b'.repeat(64)},editing:'employee-copy',indexState:'pending'}

test('员工知识合同绑定原授权身份、独立来源和真实正文字节数',()=>{
 assert.equal(isEmployeeKnowledgeDocument(document),true)
 assert.equal(isEmployeeKnowledgeContent({...document,markdown}),true)
 assert.equal(isEmployeeKnowledgeContent({...document,markdown,ownerId:'forged'}),false)
 assert.equal(isEmployeeKnowledgeContent({...document,markdown,bytes:markdown.length}),false)
 assert.equal(isEmployeeKnowledgeDocument({...document,resource:{...resource,sourceId:'knowledge_'+resourceId}}),false)
 assert.equal(isEmployeeKnowledgeDocument({...document,origin:{...document.origin,resourceId:headId}}),false)
 assert.equal(isEmployeeKnowledgeDocument({...document,resource:{...resource,sourceVersion:'c'.repeat(64)}}),false)
 assert.equal(isEmployeeKnowledgeDocument({...document,title:'其他资料'}),false)
})

test('采用代次和编辑链版本成对校验；归档正文版本可高于当前工作链',()=>{
 for(const editVersion of [1,3])assert.equal(isEmployeeKnowledgeContent({...document,markdown,selectionRevision:2,editVersion}),true)
 for(const fields of [{selectionRevision:2},{editVersion:3},{selectionRevision:0,editVersion:3},{selectionRevision:2,editVersion:-1},{selectionRevision:1.5,editVersion:3},{selectionRevision:2,editVersion:'3'}])assert.equal(isEmployeeKnowledgeContent({...document,markdown,...fields}),false)
})

test('新导入基线可沿原身份映射新资料，并以v1和fork-on-write回读',()=>{
 const imported={...document,knowledgeId:null,bodyVersion:1,editing:'fork-on-write',resource:{...resource,sourceId:'industry_candidate'},origin:{...document.origin,sourceId:'industry_candidate'}}
 assert.equal(isEmployeeKnowledgeContent({...imported,markdown}),true)
 assert.equal(isEmployeeKnowledgeDocument({...imported,knowledgeId}),false)
})

test('员工副本仅v1可复用来源和摘要均匹配的原资源，后续版本仍须指向受管副本',()=>{
 const baseline={...document,bodyVersion:1,contentHash:document.origin.sourceVersion,resource:{...resource,id:resourceId,sourceId:document.origin.sourceId,sourceVersion:document.origin.sourceVersion}}
 assert.equal(isEmployeeKnowledgeContent({...baseline,markdown}),true)
 assert.equal(isEmployeeKnowledgeDocument({...baseline,bodyVersion:2}),false)
 assert.equal(isEmployeeKnowledgeDocument({...baseline,resource:{...baseline.resource,sourceId:'other_source'}}),false)
 assert.equal(isEmployeeKnowledgeDocument({...baseline,origin:{...baseline.origin,sourceVersion:'c'.repeat(64)}}),false)
 assert.equal(isEmployeeKnowledgeDocument({...baseline,knowledgeId:null}),false)
})

test('回执与历史摘要严格校验未知字段、操作、正文版本和索引状态',()=>{
 const result={requestId,operation:'revise',forked:true,document:{...document,markdown}}
 assert.equal(isEmployeeKnowledgeRevision(result),true)
 assert.equal(isEmployeeKnowledgeRevision({...result,operation:'delete'}),false)
 assert.equal(isEmployeeKnowledgeRevision({...result,document:{...result.document,indexState:'saved'}}),false)
 const version={version:2,contentHash,bytes:document.bytes,createdAt:stamp,resourceId:headId}
 assert.equal(isEmployeeKnowledgeVersion(version),true)
 assert.equal(isEmployeeKnowledgeVersion({...version,markdown}),false)
 assert.equal(isEmployeeKnowledgeVersion({...version,version:0}),false)
})

test('归档版本以批次与版本号共同标识，分页不能泄露正文或返回未指向尾行的游标',()=>{
 const version={archiveId:knowledgeId,archivedAt:stamp,version:2,contentHash,bytes:document.bytes,createdAt:stamp,resourceId:headId},page={roleId,resourceId,versions:[version],nextCursor:knowledgeId+':2'}
 assert.equal(isEmployeeKnowledgeHistory(page),true)
 assert.equal(isEmployeeKnowledgeHistory({...page,versions:[version,{...version,archiveId:requestId}],nextCursor:requestId+':2'}),true)
 for(const value of [{...page,versions:[version,version]},{...page,nextCursor:knowledgeId+':1'},{...page,versions:[{...version,markdown}]},{...page,versions:[{...version,archivedAt:'bad'}]}])assert.equal(isEmployeeKnowledgeHistory(value),false)
 for(const cursor of ['',knowledgeId+':0',knowledgeId+':01',knowledgeId+':2:3',knowledgeId+':9007199254740993'])assert.equal(isEmployeeKnowledgeHistoryCursor(cursor),false)
 const body={archiveId:knowledgeId,archivedAt:stamp,document:{...document,markdown}}
 assert.equal(isEmployeeKnowledgeArchiveContent(body),true)
 assert.equal(isEmployeeKnowledgeArchiveContent({...body,archiveId:requestId}),false)
 assert.equal(isEmployeeKnowledgeArchiveContent({...body,ownerId:'forged'}),false)
})

test('包原版本与员工副本使用不同历史身份；包原正文必须与固定资源及v1一致',()=>{
 const copy={archiveKind:'employee-copy',archiveId:knowledgeId,archivedAt:stamp,version:1,contentHash,bytes:document.bytes,createdAt:stamp,resourceId:headId}
 const baseline={...copy,archiveKind:'package-baseline',resourceId:knowledgeId}
 const page={roleId,resourceId,versions:[copy,baseline],nextCursor:'package-baseline:'+knowledgeId+':1'}
 assert.equal(isEmployeeKnowledgeHistory(page),true)
 assert.equal(isEmployeeKnowledgeHistory({...page,nextCursor:'employee-copy:'+knowledgeId+':1'}),false)
 for(const change of [{archiveKind:'unknown'},{version:2},{resourceId:headId}])assert.equal(isEmployeeKnowledgeHistory({...page,versions:[{...baseline,...change}],nextCursor:null}),false)
 const body={archiveKind:'package-baseline',archiveId:headId,archivedAt:stamp,document:{...document,knowledgeId:null,bodyVersion:1,editing:'fork-on-write',resource:{...resource,sourceId:'industry_old'},origin:{...document.origin,sourceId:'industry_old',sourceVersion:contentHash},markdown}}
 assert.equal(isEmployeeKnowledgeArchiveContent(body),true)
 assert.equal(isEmployeeKnowledgeArchiveContent({...body,archiveKind:'employee-copy'}),false)
 assert.equal(isEmployeeKnowledgeArchiveContent({...body,archiveId:knowledgeId}),false)
 assert.equal(isEmployeeKnowledgeArchiveContent({...body,document:{...body.document,knowledgeId}}),false)
})
