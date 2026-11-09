import test from 'node:test'
import assert from 'node:assert/strict'
import {createHash} from 'node:crypto'
import type {ArtifactFile,SavedArtifactVersion,SavedArtifactMessage} from '@teloa/contract'
import {createArtifactApi} from '../src/client/artifact-api.ts'
import {changeArtifact,artifactFileKey} from '../src/client/artifact-preview.ts'
import {artifactMessageKey} from '../src/client/artifact-native.ts'
import {createGroupAttachmentApi} from '../src/client/group-attachment-api.ts'
import {projectRegisteredArtifactVersions} from '../src/client/conversation-overview-artifacts.ts'

const artifactId='12345678-1234-4234-8234-123456789012',at='2026-11-09T00:00:00Z'
const hash=(value:string|Buffer)=>createHash('sha256').update(value).digest('hex')
function fixture(kind:'session'|'task'='session'){
 const file=(bytes:Buffer,path:string):ArtifactFile=>({schema:'teloa.file-snapshot/v1',sessionId:'original',id:hash(path),path,sha256:hash(bytes),bytes:bytes.length,capturedAt:at,contentBase64:bytes.toString('base64')})
 const text=file(Buffer.from('固定报告'),'report.txt'),image=file(Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a1N8AAAAASUVORK5CYII=','base64'),'message-images/evidence.png')
 const textId=hash(JSON.stringify(text)),imageId=hash(JSON.stringify(image)),files=new Map([[textId,text],[imageId,image]])
 const message:SavedArtifactMessage={sessionId:'original',messageId:'message',seq:1,role:'assistant',at,text:'固定消息',images:[{blockIndex:0,attachment:{attachmentId:'gone',mediaType:'image/png',bytes:image.bytes,width:1,height:1}}],interrupted:false,omittedBlocks:0},messageId=hash(JSON.stringify(message))
 const source={kind,id:kind==='session'?'copy-session':artifactId,scope:'SOC',version:'copy-v1',title:'后续工作'}
 const row:SavedArtifactVersion={artifactId,ownerId:'self',number:1,source,content:{title:'普通复制',sections:[{id:'body',title:'说明',text:'保留发布来源'}],snapshotIds:[textId],messageSnapshotIds:[messageId],messageImages:[{messageSnapshotId:messageId,blockIndex:0,snapshotId:imageId}],note:'保存'},createdAt:at,inheritedSnapshots:{files:[textId,imageId],messages:[messageId]}}
 return {row,files,message,text,image}
}

test('会话与任务读回跨会话的固定副本后可修改正文，保留文件和消息且不重取原件',async()=>{
 for(const kind of ['session','task']as const){
  const f=fixture(kind),rows=[f.row],calls:string[]=[]
  const api=createArtifactApi(async(method,payload:any)=>{
   calls.push(method)
   if(method==='artifacts/versions')return rows
   if(method==='artifacts/feedback/list')return []
   if(method==='artifacts/snapshot'){assert.ok(f.files.has(payload.snapshotId));return f.files.get(payload.snapshotId)}
   if(method==='artifacts/message/snapshot'){assert.equal(payload.snapshotId,f.row.content.messageSnapshotIds![0]);return f.message}
   if(method==='artifacts/source'||method==='artifacts/task/source')return f.row.source
   if(method==='artifacts/task/sessions')return ['copy-session']
   if(method==='artifacts/revise'){
    assert.equal('inheritedSnapshots'in payload,false);assert.equal('inheritedSnapshots'in payload.content,false)
    assert.deepEqual(payload.content.snapshotIds,f.row.content.snapshotIds);assert.deepEqual(payload.content.messageImages,f.row.content.messageImages)
    const next={...f.row,number:2,content:payload.content};rows.push(next);return next
   }
   throw Error('原件不可读取：'+method)
  })
  const loaded=await api.get(artifactId),base=loaded.versions[0]!,revised=changeArtifact(loaded,{type:'revise',expectedVersion:1,sectionId:'body',text:'补充结论',note:'正文修订',now:at},base.source)
  assert.deepEqual(base.inherited,{files:[artifactFileKey(f.text),artifactFileKey(f.image)],messages:[artifactMessageKey(f.message)]})
  assert.notEqual(revised.versions[1]!.inherited,base.inherited)
  if(kind==='session'){
   const local={...f.text,sessionId:'copy-session',id:hash('local'),path:'local.txt'}
   assert.deepEqual(changeArtifact(loaded,{type:'files',expectedVersion:1,files:[f.text,local],note:'追加本次文件',now:at},base.source).versions[1]!.files,[f.text,local])
   assert.throws(()=>changeArtifact(loaded,{type:'files',expectedVersion:1,files:[{...f.text,path:'other.txt'}],note:'不能替换为其他原文件',now:at},base.source),/来源会话/)
  }
  const saved=await api.save(revised,false)
  assert.deepEqual(saved.versions[1]!.files,[f.text]);assert.deepEqual(saved.versions[1]!.messageFiles?.map(row=>row.file),[f.image]);assert.deepEqual(saved.versions[1]!.messages,[f.message])
  assert.equal(calls.filter(method=>method==='artifacts/snapshot').length,2)
 }
})

test('复制读回缺少固定来源证明或夹带无关引用时拒绝，不能仅凭同一文件或消息身份放行',async()=>{
 const f=fixture()
 for(const inheritedSnapshots of [undefined,{files:[],messages:f.row.inheritedSnapshots!.messages},{files:[f.row.content.snapshotIds[0]!],messages:f.row.inheritedSnapshots!.messages},{files:f.row.inheritedSnapshots!.files,messages:[]},{files:[...f.row.inheritedSnapshots!.files,'f'.repeat(64)],messages:f.row.inheritedSnapshots!.messages},{files:f.row.inheritedSnapshots!.files,messages:[...f.row.inheritedSnapshots!.messages,...f.row.inheritedSnapshots!.messages]}]){
  const row={...f.row,inheritedSnapshots},api=createArtifactApi(async(method,payload:any)=>{
   if(method==='artifacts/versions')return [row]
   if(method==='artifacts/snapshot')return f.files.get(payload.snapshotId)
   if(method==='artifacts/message/snapshot')return f.message
   if(method==='artifacts/feedback/list')return []
   throw Error(method)
  })
  await assert.rejects(api.get(artifactId))
 }
})

test('群读取普通复制的固定文件与消息后，概况投影保留原字节和后续工作身份',async()=>{
 const f=fixture(),api=createGroupAttachmentApi(async(method,payload:any)=>{
  if(method==='artifacts/versions')return [f.row]
  if(method==='artifacts/snapshot')return f.files.get(payload.snapshotId)
  if(method==='artifacts/message/snapshot')return f.message
  throw Error('不能访问原会话：'+method)
 })
 const saved=await api.readArtifactVersion({kind:'artifact',id:artifactId,version:1},new AbortController().signal),projection=projectRegisteredArtifactVersions({kind:'session',id:'copy-session'},[saved],key=>key)
 const files=[...projection.references.values()].filter(ref=>ref.kind==='file')
 assert.equal(files.length,2);assert.deepEqual(files.map(ref=>ref.source),[{kind:'session',id:'copy-session'},{kind:'session',id:'copy-session'}])
 assert.deepEqual(files.map(ref=>Buffer.from(ref.bytes)),[Buffer.from(f.text.contentBase64,'base64'),Buffer.from(f.image.contentBase64,'base64')])
 const missing=structuredClone(saved);delete missing.versions[0]!.inherited
 assert.throws(()=>projectRegisteredArtifactVersions({kind:'session',id:'copy-session'},[missing],key=>key),{code:'teloa/forbidden'})
})
