import {isDeepStrictEqual} from 'node:util'
import type {Pool,PoolClient} from 'pg'
import {artifactInput,artifactContent,artifactContentSnapshotIds,artifactFileTotalBytes,readArtifactMessageImageSnapshots,projectRuntimeUuid,projectRuntimeVersion,readArtifactPublicationInput,isArtifactPublicationRecordSource,businessObjectReference,WorkError,type BusinessObjectReference,type BusinessObjectSnapshot,type SavedArtifactVersion,type ArtifactFile,type SavedArtifactMessage,type ArtifactPublication,type ArtifactPublicationTarget} from '@teloa/contract'
import {ArtifactService} from './artifacts.ts'
import {ArtifactMessageStore} from './artifact-messages.ts'
import {ArtifactSnapshotStore} from './artifact-snapshots.ts'
import {prepareArtifactMessageImages,validateArtifactMessageImages,type ArtifactImageReader} from './artifact-message-images.ts'
import {assertArtifactAvailable} from './artifact-availability.ts'
import {readArtifactProvenance,readDerivedSourceProvenance,type ArtifactProvenance} from './artifact-provenance.ts'
import {BusinessScopeService} from './business-scopes.ts'
import {assertProjectNewWork} from './project-work-admission.ts'
import {artifactPublicationHash,artifactPublishedVersion,readArtifactPublicationRow,readArtifactPublicationSource} from './artifact-publication-storage.ts'
import {readRecordPublicationSnapshot,recordPublicationHash,recordPublicationFile,recordPublishedVersion} from './record-publication-snapshot.ts'
import {readPublicationDirectory} from './artifact-publication-directory.ts'
import {assertTeamHistoryChange} from './team-work-lifecycle.ts'

export type ArtifactPublicationRecordReader=(db:PoolClient,owner:string,reference:BusinessObjectReference)=>Promise<{snapshot:BusinessObjectSnapshot;provenance:ArtifactProvenance}>

function ownerInput(owner:string){if(typeof owner!=='string'||!owner.trim()||owner!==owner.trim()||owner.length>128)throw new WorkError('teloa/forbidden','需要有效的本人身份。')}
export async function assertArtifactPublicationTarget(db:PoolClient,owner:string,target:ArtifactPublicationTarget){
 if(!await BusinessScopeService.registered(db,owner,target.scope))throw new WorkError('teloa/forbidden','发布目标不属于本人的业务范围。')
 if(target.kind==='project'){
  await assertProjectNewWork(db,owner,[target.projectId])
  const row=(await db.query('select definition from teloa_projects where owner_id=$1 and id=$2 for share',[owner,target.projectId])).rows[0]
  if(!row||row.definition.scope!==target.scope)throw new WorkError('teloa/forbidden','发布目标项目或业务范围不正确。')
  if(row.definition.state==='archived')throw new WorkError('teloa/conflict','请先恢复目标项目，再发布新的内容。',{reason:'project-archived',projectId:target.projectId})
 }
}
/** 宿主本人的显式命令。模型不能经普通成果保存或正文声明获得发布能力。 */
export class ArtifactPublicationService{
 readonly pool:Pool;readonly identity:{id:()=>string;now:()=>string};readonly readImage:ArtifactImageReader|undefined;readonly readRecord:ArtifactPublicationRecordReader|undefined
 constructor(pool:Pool,identity:{id:()=>string;now:()=>string},readImage?:ArtifactImageReader,readRecord?:ArtifactPublicationRecordReader){this.pool=pool;this.identity=identity;this.readImage=readImage;this.readRecord=readRecord}
 private artifacts(){return new ArtifactService(this.pool,this.identity,async()=>{throw new WorkError('teloa/forbidden','发布服务不修改原成果。')})}
 async directory(owner:string,input:unknown){return readPublicationDirectory(this.pool,owner,input)}
 async preview(owner:string,input:unknown,signal?:AbortSignal){
  ownerInput(owner);const r=artifactInput(input,['artifactId','version']),artifactId=projectRuntimeUuid(r.artifactId),version=projectRuntimeVersion(r.version,1),db=await this.pool.connect()
  try{await db.query('begin');await assertArtifactAvailable(db,owner,artifactId,version);const original=await this.artifacts().readVersion(db,owner,artifactId,version),images=readArtifactMessageImageSnapshots(await prepareArtifactMessageImages(db,owner,original.content,this.readImage,signal));signal?.throwIfAborted();await db.query('commit');return {source:{artifactId,version},contentHash:artifactPublicationHash(original,images),artifact:original,...(images.length?{messageImages:images}:{})}}
  catch(error){await db.query('rollback');throw error}finally{db.release()}
 }
 async publish(owner:string,input:unknown):Promise<ArtifactPublication>{
  ownerInput(owner);const request=readArtifactPublicationInput(input),db=await this.pool.connect()
  try{
   await db.query('begin');const publication=await this.publishInTransaction(db,owner,request);await db.query('commit');return publication
  }catch(error){await db.query('rollback');throw error}finally{db.release()}
 }
 async previewRecord(owner:string,input:unknown){
  ownerInput(owner);const r=artifactInput(input,['reference']),reference=businessObjectReference(r.reference),db=await this.pool.connect()
  try{await db.query('begin');const {snapshot}=await this.recordSource(db,owner,reference);await db.query('commit');return {ownerId:owner,source:{kind:'business-record' as const,record:reference},record:snapshot,contentHash:recordPublicationHash(snapshot)}}
  catch(error){await db.query('rollback');throw error}finally{db.release()}
 }
 private async recordSource(db:PoolClient,owner:string,reference:BusinessObjectReference){
  if(!this.readRecord)throw new WorkError('teloa/dependency-unavailable','业务记录发布来源尚未就绪。')
  const read=await this.readRecord(db,owner,reference),snapshot=readRecordPublicationSnapshot(read.snapshot)
  if(!isDeepStrictEqual(reference,businessObjectReference({scope:snapshot.scope,type:snapshot.type,id:snapshot.id,version:snapshot.version,snapshotHash:snapshot.snapshotHash})))throw new WorkError('teloa/version-conflict','业务记录发布来源与所选固定版本不一致。')
  return {snapshot,provenance:readDerivedSourceProvenance(read.provenance)}
 }
 /** 调用方须持有本人显式命令或当前预设规则的授权；不单独提交事务。 */
 async publishInTransaction(db:PoolClient,owner:string,input:unknown):Promise<ArtifactPublication>{
   ownerInput(owner);const request=readArtifactPublicationInput(input)
   await db.query('select pg_advisory_xact_lock(hashtextextended($1,0))',[JSON.stringify(['artifact-publication',owner,request.requestId])])
   const previous=(await db.query('select * from teloa_artifact_publications where owner_id=$1 and request_id=$2',[owner,request.requestId])).rows[0]
   if(previous){const saved=readArtifactPublicationRow(previous);if(!isDeepStrictEqual(readArtifactPublicationInput(previous.request_spec),request))throw new WorkError('teloa/conflict','原发布请求不能更换内容版本或发布目标。');await readArtifactPublicationSource(db,owner,saved.publication.artifactId,1);return saved.publication}
   await assertTeamHistoryChange(db,owner,[request.target.scope,...(isArtifactPublicationRecordSource(request.source)?[request.source.record.scope]:[])])
   await db.query('select pg_advisory_xact_lock(hashtextextended($1,0))',[JSON.stringify(['artifact',owner,request.requestId])])
   if((await db.query('select 1 from teloa_artifacts where owner_id=$1 and request_id=$2',[owner,request.requestId])).rowCount)throw new WorkError('teloa/conflict','此请求已用于保存其他成果，请重新核对发布操作。')
   if(isArtifactPublicationRecordSource(request.source)){
    const {snapshot,provenance}=await this.recordSource(db,owner,request.source.record)
    if(recordPublicationHash(snapshot)!==request.contentHash)throw new WorkError('teloa/version-conflict','记录发布内容与已核对的固定版本不一致，请重新预览。')
    await assertArtifactPublicationTarget(db,owner,request.target)
    await new ArtifactSnapshotStore(db).save(owner,recordPublicationFile(snapshot))
    const publication:ArtifactPublication={...request,ownerId:owner,artifactId:this.identity.id(),publishedAt:this.identity.now()}
    await this.persist(db,owner,publication,recordPublishedVersion(snapshot,publication),snapshot,provenance)
    return publication
   }
   await assertArtifactAvailable(db,owner,request.source.artifactId,request.source.version)
   const original=await this.artifacts().readVersion(db,owner,request.source.artifactId,request.source.version)
   if(artifactPublicationHash(original,request.messageImages)!==request.contentHash)throw new WorkError('teloa/version-conflict','发布内容与已核对的固定版本不一致，请重新预览。')
   const content=artifactContent({...original.content,...(request.messageImages?{messageImages:request.messageImages}:{})})
   if((original.content.messageImages??[]).some(image=>!content.messageImages?.some(candidate=>isDeepStrictEqual(candidate,image))))throw new WorkError('teloa/version-conflict','已保存的图片不能在发布时换成其他内容。')
   const messages=new Map<string,SavedArtifactMessage>(),files=new Map<string,ArtifactFile>();let bytes=0
   for(const id of content.messageSnapshotIds??[])messages.set(id,await new ArtifactMessageStore(db).read(owner,id))
   for(const id of artifactContentSnapshotIds(content)){const file=await new ArtifactSnapshotStore(db).read(owner,id);files.set(id,file);bytes+=file.bytes}
   if(bytes>artifactFileTotalBytes)throw new WorkError('teloa/invalid-input','成果图片或文件总量超过允许大小。',{reason:'publication-images-too-large'})
   validateArtifactMessageImages(content,messages,files,true)
   await assertArtifactPublicationTarget(db,owner,request.target)
   const origin=await readArtifactProvenance(db,owner,request.source),provenance=readDerivedSourceProvenance({projects:origin.projects,parents:origin.parents,...(origin.resources?{resources:origin.resources}:{})}),publication:ArtifactPublication={...request,ownerId:owner,artifactId:this.identity.id(),publishedAt:this.identity.now()},copy=artifactPublishedVersion(original,publication)
   await this.persist(db,owner,publication,copy,original,provenance)
   return publication
 }
 private async persist(db:PoolClient,owner:string,publication:ArtifactPublication,copy:SavedArtifactVersion,original:SavedArtifactVersion|BusinessObjectSnapshot,provenance:ArtifactProvenance){
   const {artifactId,ownerId,publishedAt,...request}=publication
   await db.query('insert into teloa_artifacts values($1,$2,$3,$4,$5,1)',[copy.artifactId,owner,request.requestId,JSON.stringify({source:copy.source,content:copy.content}),JSON.stringify([copy.source.kind,copy.source.id,copy.source.scope,''])])
   await db.query('insert into teloa_artifact_versions values($1,$2,1,$3,$4,$5)',[owner,copy.artifactId,JSON.stringify(copy.source),JSON.stringify(copy.content),copy.createdAt])
   for(const snapshot of artifactContentSnapshotIds(copy.content))await db.query('insert into teloa_artifact_files values($1,$2,1,$3)',[owner,copy.artifactId,snapshot])
   for(const snapshot of copy.content.messageSnapshotIds??[])await db.query('insert into teloa_artifact_messages values($1,$2,1,$3)',[owner,copy.artifactId,snapshot])
   // 独立副本不继承原访问条件；原条件留在不可变发布审计，普通原件与旧记忆不变。
   await db.query('insert into teloa_artifact_source_snapshots values($1,$2,1,$3)',[owner,copy.artifactId,JSON.stringify({projects:[],parents:[]})])
   const record=isArtifactPublicationRecordSource(request.source)?request.source.record:undefined
   await db.query('insert into teloa_artifact_publications(owner_id,artifact_id,request_id,request_spec,source_artifact_id,source_version,original_snapshot,original_provenance,published_at,source_record) values($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)',[owner,copy.artifactId,request.requestId,JSON.stringify(request),'artifactId'in request.source?request.source.artifactId:null,'version'in request.source?request.source.version:null,JSON.stringify(original),JSON.stringify(provenance),copy.createdAt,record?JSON.stringify(record):null])
 }
 async list(owner:string,input:unknown):Promise<ArtifactPublication[]>{
  ownerInput(owner);const r=artifactInput(input,['artifactId','record'])
  if((r.artifactId===undefined)===(r.record===undefined))throw new WorkError('teloa/invalid-input','需要明确的发布来源。')
  const record=r.record===undefined?undefined:businessObjectReference(r.record),id=record?undefined:projectRuntimeUuid(r.artifactId)
  const rows=(record?await this.pool.query("select * from teloa_artifact_publications where owner_id=$1 and source_record is not null and source_record->>'scope'=$2 and source_record->>'type'=$3 and source_record->>'id'=$4 order by published_at,artifact_id limit 501",[owner,record.scope,record.type,record.id]):await this.pool.query('select * from teloa_artifact_publications where owner_id=$1 and (source_artifact_id=$2 or artifact_id=$2) order by published_at,artifact_id limit 501',[owner,id])).rows
  if(rows.length>500)throw new WorkError('teloa/conflict','发布版本过多，请缩小查询范围。')
  return rows.map(row=>readArtifactPublicationRow(row).publication)
 }
}
