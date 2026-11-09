import {createHash} from 'node:crypto'
import {artifactContent,businessObjectReference,readBusinessRecordSnapshot,WorkError,type ArtifactFile,type ArtifactPublication,type BusinessObjectSnapshot,type SavedArtifactVersion} from '@teloa/contract'
import {businessObjectSnapshotHash,readBusinessObjectSnapshot} from './business-data.ts'
import {artifactSnapshotIdentity} from './artifact-snapshots.ts'

/** 只固化当前记录自己的字段，不展开引用、不读取关联记录或当前类型定义。 */
export function readRecordPublicationSnapshot(value:unknown):BusinessObjectSnapshot{
 const record=readBusinessRecordSnapshot(value),{snapshotHash,...input}=record,stored=readBusinessObjectSnapshot(input,record.scope)
 if(businessObjectSnapshotHash(stored)!==snapshotHash)throw new WorkError('teloa/storage-corrupt','业务记录固定版本与摘要不一致。')
 return {...stored,snapshotHash}
}
export function recordPublicationFile(value:BusinessObjectSnapshot):ArtifactFile{
 const record=readRecordPublicationSnapshot(value),bytes=Buffer.from(JSON.stringify({schema:'teloa.business-record-publication/v1',record},null,2)+'\n'),hash=createHash('sha256').update(bytes).digest('hex')
 return {schema:'teloa.file-snapshot/v1',sessionId:'record-'+record.snapshotHash,id:hash,path:'record.json',sha256:hash,bytes:bytes.length,capturedAt:record.receivedAt,contentBase64:bytes.toString('base64')}
}
export const recordPublicationHash=(record:BusinessObjectSnapshot)=>recordPublicationFile(record).sha256
export function recordPublicationContent(value:BusinessObjectSnapshot){
 const record=readRecordPublicationSnapshot(value),file=recordPublicationFile(record),sections=[{id:'record',title:record.title.slice(0,200),text:JSON.stringify(businessObjectReference({scope:record.scope,type:record.type,id:record.id,version:record.version,snapshotHash:record.snapshotHash}),null,2)+'\n\n'+record.title+(record.summary?'\n\n'+record.summary:'')}]
 let chunk:string[]=[],size=sections[0]!.text.length,shown=0
 const flush=()=>{if(chunk.length){sections.push({id:'fields-'+sections.length,title:'记录字段',text:'```json\n[\n'+chunk.join(',\n')+'\n]\n```'});chunk=[]}}
 for(const field of record.fields){const text=JSON.stringify(field);if(size+text.length+40>60000)break;if(chunk.join(',\n').length+text.length>14000)flush();chunk.push(text);size+=text.length+40;shown++}
 flush()
 if(shown<record.fields.length)sections.push({id:'complete-file',title:'完整记录',text:'正文展示前 '+shown+' 个字段；record.json 保留此版本全部 '+record.fields.length+' 个字段及原始类型。'})
 return artifactContent({title:record.title.slice(0,200),sections,snapshotIds:[artifactSnapshotIdentity(file)],note:'此副本固定发布时的业务记录版本；完整内容保存在 record.json。关联字段保留原值，关联记录未随本次发布。'})
}
export function recordPublishedVersion(record:BusinessObjectSnapshot,publication:ArtifactPublication):SavedArtifactVersion{
 const content=recordPublicationContent(record)
 return {artifactId:publication.artifactId,ownerId:publication.ownerId,number:1,source:{kind:'publication',id:publication.artifactId,scope:publication.target.scope,version:publication.contentHash,title:content.title},content,createdAt:publication.publishedAt}
}
