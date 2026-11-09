import {readArtifactPublicationDirectoryInput,readArtifactPublicationDirectoryPage,type ArtifactPublicationDirectoryInput} from '@teloa/contract'
import {artifactInput,isArtifactFile,readArtifactMessageImageSnapshots,readArtifactPublication,readArtifactPublicationInput,readArtifactPublicationTarget,readArtifactPublicationSourceReference,isArtifactPublicationRecordSource,artifactPublicationSourceKey,businessObjectReference,readBusinessRecordSnapshot,WorkError,type ArtifactPublicationRecordSource,type BusinessObjectReference,type BusinessObjectSnapshot,type ArtifactFile,type ArtifactPublicationInput,type ArtifactPublicationTarget,type SavedArtifactVersion} from '@teloa/contract'
import {read,type ArtifactSaveJournal} from './artifact-api.ts'
import {recoveryStorageError} from './recovery-error.ts'
import {createArtifactPublicationRuleApi} from './artifact-publication-rule-api.ts'

export type ArtifactPublicationPreview={source:{artifactId:string;version:number};contentHash:string;artifact:SavedArtifactVersion;messageImages?:ArtifactPublicationInput['messageImages'];imageFiles?:{snapshotId:string;file:ArtifactFile}[]}
export type RecordPublicationPreview={source:ArtifactPublicationRecordSource;ownerId:string;contentHash:string;record:BusinessObjectSnapshot}
type Pending={input:ArtifactPublicationInput;ownerId:string;title:string}
type Call=(method:string,payload:unknown)=>Promise<unknown>
const schema='teloa.artifact-publication/v1'
const same=(a:unknown,b:unknown)=>JSON.stringify(a)===JSON.stringify(b)
const rejected=(error:unknown)=>!!error&&typeof error==='object'&&'rejected'in error&&error.rejected===true&&'code'in error&&['teloa/invalid-input','teloa/forbidden','teloa/conflict','teloa/version-conflict','teloa/source-unavailable','teloa/dependency-unavailable'].includes(String(error.code))
function readPending(value:unknown):Pending{
 const row=artifactInput(value,['input','ownerId','title'])
 if(typeof row.ownerId!=='string'||!row.ownerId.trim()||row.ownerId!==row.ownerId.trim()||row.ownerId.length>128||typeof row.title!=='string'||!row.title.trim()||row.title.length>200)throw recoveryStorageError()
 return {input:readArtifactPublicationInput(row.input),ownerId:row.ownerId,title:row.title}
}
function readPreview(value:unknown):ArtifactPublicationPreview{
 const row=artifactInput(value,['source','contentHash','artifact','messageImages','imageFiles']),source=artifactInput(row.source,['artifactId','version']),artifact=read(row.artifact)
 if(source.artifactId!==artifact.artifactId||source.version!==artifact.number||typeof row.contentHash!=='string'||!/^[a-f0-9]{64}$/.test(row.contentHash))throw new WorkError('teloa/conflict','发布预览与固定成果版本不一致。')
 const images=row.messageImages===undefined?[]:readArtifactMessageImageSnapshots(row.messageImages)
 if(images.some(image=>!artifact.content.messageSnapshotIds?.includes(image.messageSnapshotId)))throw new WorkError('teloa/conflict','发布图片不属于所选原消息。')
 let imageFiles:ArtifactPublicationPreview['imageFiles']
 if(row.imageFiles!==undefined){if(!Array.isArray(row.imageFiles)||row.imageFiles.length>400)throw new WorkError('teloa/conflict','发布图片目录不正确。');imageFiles=row.imageFiles.map(value=>{const item=artifactInput(value,['snapshotId','file']);if(typeof item.snapshotId!=='string'||!images.some(image=>image.snapshotId===item.snapshotId)||!isArtifactFile(item.file))throw new WorkError('teloa/conflict','发布图片与已核对内容不一致。');return {snapshotId:item.snapshotId,file:item.file}});if(new Set(imageFiles.map(row=>row.snapshotId)).size!==imageFiles.length||images.some(image=>!imageFiles?.some(file=>file.snapshotId===image.snapshotId)))throw new WorkError('teloa/conflict','发布图片不完整。')}
 return {source:{artifactId:artifact.artifactId,version:artifact.number},contentHash:row.contentHash,artifact,...(images.length?{messageImages:images}:{}),...(imageFiles?{imageFiles}:{})}
}
function readRecordPreview(value:unknown):RecordPublicationPreview{
 const row=artifactInput(value,['source','ownerId','contentHash','record']),source=readArtifactPublicationSourceReference(row.source),record=readBusinessRecordSnapshot(row.record)
 const reference=businessObjectReference({scope:record.scope,type:record.type,id:record.id,version:record.version,snapshotHash:record.snapshotHash})
 if(!isArtifactPublicationRecordSource(source)||!same(source.record,reference)||typeof row.ownerId!=='string'||!row.ownerId.trim()||row.ownerId!==row.ownerId.trim()||row.ownerId.length>128||typeof row.contentHash!=='string'||!/^[a-f0-9]{64}$/.test(row.contentHash))throw new WorkError('teloa/conflict','发布预览与固定业务记录不一致。')
 return {source,ownerId:row.ownerId,contentHash:row.contentHash,record}
}

/** 只有本人确认才发送；恢复直接重放持久化的版本、摘要和目标，不再次预览当前成果。 */
export function createArtifactPublicationApi(call:Call,journal?:ArtifactSaveJournal,ruleJournal?:ArtifactSaveJournal){
 let memory=new Map<string,Pending>(),failure:ReturnType<typeof recoveryStorageError>|undefined,corruptRaw:string|null|undefined
 const busy=new Set<string>()
 const stored=()=>{
  if(!journal)return new Map(memory)
  let raw:string|null|undefined
  try{
   raw=journal.read();const rows=new Map<string,Pending>()
   if(raw){if(raw.length>2000000)throw Error();const data=artifactInput(JSON.parse(raw),['schema','requests']);if(data.schema!==schema||!Array.isArray(data.requests)||data.requests.length>100)throw Error()
    const requests=new Set<string>()
    for(const value of data.requests){const row=readPending(value),id=artifactPublicationSourceKey(row.input.source);if(rows.has(id)||requests.has(row.input.requestId))throw Error();rows.set(id,row);requests.add(row.input.requestId)}
   }
   failure=undefined;corruptRaw=undefined;return rows
  }catch{corruptRaw=raw;failure=recoveryStorageError();throw failure}
 }
 const write=(rows:Map<string,Pending>)=>{if(journal){if(!rows.size&&journal.clear)journal.clear();else{const value=JSON.stringify({schema,requests:[...rows.values()]});if(value.length>2000000)throw recoveryStorageError();journal.write(value)}}memory=rows}
 const exclusive=<T>(update:()=>T):Promise<T>=>journal?.exclusive?journal.exclusive(update):Promise.resolve().then(update)
 const finish=(request:Pending)=>exclusive(()=>{const rows=stored(),id=artifactPublicationSourceKey(request.input.source);if(same(rows.get(id),request)){rows.delete(id);write(rows)}})
 const send=async(request:Pending)=>{
  try{
   const result=readArtifactPublication(await call('artifacts/publication/publish',request.input))
   const {artifactId,ownerId,publishedAt,...input}=result
   if(ownerId!==request.ownerId||!isArtifactPublicationRecordSource(input.source)&&artifactId===input.source.artifactId||!same(input,request.input))throw new WorkError('teloa/conflict','发布回执与原请求不一致，请核对原发布请求。')
   await finish(request);return result
  }catch(error){if(rejected(error))await finish(request);throw error}
 }
 const pendingItems=()=>{try{return [...stored().values()].map(row=>structuredClone(row))}catch{return []}}
 pendingItems()
 return {
  rules:createArtifactPublicationRuleApi(call,ruleJournal),
  pendingItems,
  async directory(input:Partial<ArtifactPublicationDirectoryInput>={}){const request=readArtifactPublicationDirectoryInput(input);return readArtifactPublicationDirectoryPage(await call('artifacts/publication/directory',request),request)},
  pending:(artifactId:string)=>pendingItems().find(row=>artifactPublicationSourceKey(row.input.source)===artifactId),
  recoveryError:()=>failure,
  /** 本人明确清理损坏的本机日志；不能清掉另一标签刚修复的有效请求，也不向服务端撤回或重发。 */
  async discardCorrupt(){
   if(busy.size)throw new WorkError('teloa/conflict','发布请求正在核对，请等待完成。')
   await exclusive(()=>{if(!journal||!failure||corruptRaw===undefined||journal.read()!==corruptRaw){stored();throw new WorkError('teloa/conflict','发布恢复记录已变化，请重新核对。')}write(new Map());failure=undefined;corruptRaw=undefined})
  },
  async preview(artifactId:string,version:number){const value=readPreview(await call('artifacts/publication/preview',{artifactId,version}));if(value.source.artifactId!==artifactId||value.source.version!==version)throw new WorkError('teloa/conflict','发布预览与所选版本不一致。');if(!value.messageImages?.length)return value;const imageFiles=[];for(const snapshotId of new Set(value.messageImages.map(image=>image.snapshotId)))imageFiles.push({snapshotId,file:await call('artifacts/snapshot',{snapshotId})});return readPreview({...value,imageFiles})},
  async list(artifactId:string){const value=await call('artifacts/publication/list',{artifactId});if(!Array.isArray(value)||value.length>500)throw new WorkError('teloa/conflict','发布目录格式不正确。');const rows=value.map(readArtifactPublication);if(rows.some(row=>artifactPublicationSourceKey(row.source)!==artifactId&&row.artifactId!==artifactId)||new Set(rows.map(row=>row.artifactId)).size!==rows.length||new Set(rows.map(row=>row.requestId)).size!==rows.length)throw new WorkError('teloa/conflict','发布目录与成果不一致。');return rows},
  async previewRecord(reference:BusinessObjectReference){const ref=businessObjectReference(reference),preview=readRecordPreview(await call('artifacts/publication/record-preview',{reference:ref}));if(!same(ref,preview.source.record))throw new WorkError('teloa/conflict','发布预览与所选记录版本不一致。');return preview},
  async listRecord(reference:BusinessObjectReference){const ref=businessObjectReference(reference),value=await call('artifacts/publication/list',{record:ref});if(!Array.isArray(value)||value.length>500)throw new WorkError('teloa/conflict','发布目录格式不正确。');const rows=value.map(readArtifactPublication),key=artifactPublicationSourceKey({kind:'business-record',record:ref});if(rows.some(row=>artifactPublicationSourceKey(row.source)!==key)||new Set(rows.map(row=>row.artifactId)).size!==rows.length||new Set(rows.map(row=>row.requestId)).size!==rows.length)throw new WorkError('teloa/conflict','发布目录与业务记录不一致。');return rows},
  async publishRecord(preview:RecordPublicationPreview,target:ArtifactPublicationTarget){
   if(!journal?.exclusive)throw new WorkError('teloa/dependency-unavailable','记录发布尚未接入持久恢复，请保留原记录。')
   const fixed=readRecordPreview(preview),id=artifactPublicationSourceKey(fixed.source)
   if(busy.has(id))throw new WorkError('teloa/conflict','发布请求正在核对，请等待完成。')
   const request=readPending({input:{requestId:crypto.randomUUID(),source:fixed.source,contentHash:fixed.contentHash,target:readArtifactPublicationTarget(target)},ownerId:fixed.ownerId,title:fixed.record.title.slice(0,200)})
   busy.add(id)
   try{await exclusive(()=>{const rows=stored();if(rows.has(id))throw new WorkError('teloa/conflict','请先核对原发布请求，再开始新的发布。');if(rows.size>=100)throw recoveryStorageError();rows.set(id,request);write(rows)});return await send(request)}finally{busy.delete(id)}
  },
  async publish(preview:ArtifactPublicationPreview,target:ArtifactPublicationTarget){
   if(!journal)throw new WorkError('teloa/dependency-unavailable','发布恢复记录尚未就绪，请保留原成果。')
   const fixed=readPreview(preview),id=fixed.source.artifactId
   if(busy.has(id))throw new WorkError('teloa/conflict','发布请求正在核对，请等待完成。')
   const request=readPending({input:{requestId:crypto.randomUUID(),source:fixed.source,contentHash:fixed.contentHash,target:readArtifactPublicationTarget(target),...(fixed.messageImages?.length?{messageImages:fixed.messageImages}:{})},ownerId:fixed.artifact.ownerId,title:fixed.artifact.content.title})
   busy.add(id)
   try{
    await exclusive(()=>{const rows=stored();if(rows.has(id))throw new WorkError('teloa/conflict','请先核对原发布请求，再开始新的发布。');if(rows.size>=100)throw recoveryStorageError();rows.set(id,request);write(rows)})
    return await send(request)
   }finally{busy.delete(id)}
  },
  async recover(artifactId:string){
   if(busy.has(artifactId))throw new WorkError('teloa/conflict','发布请求正在核对，请等待完成。')
   busy.add(artifactId)
   try{const request=await exclusive(()=>{const row=stored().get(artifactId);if(!row)throw new WorkError('teloa/conflict','没有待核对的发布请求。');return row});return await send(request)}finally{busy.delete(artifactId)}
  },
 }
}
export type ArtifactPublicationApi=ReturnType<typeof createArtifactPublicationApi>
