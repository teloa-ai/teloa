import {createHash} from 'node:crypto'
import type {Pool} from 'pg'
import {artifactMessageImagePath,artifactFileMaxBytes,artifactFileTotalBytes,WorkError,type ArtifactContent,type ArtifactFile,type ArtifactMessageImageSnapshot,type SavedArtifactImage,type SavedArtifactMessage} from '@teloa/contract'
import {ArtifactMessageStore} from './artifact-messages.ts'
import {ArtifactSnapshotStore} from './artifact-snapshots.ts'

type Db=Pick<Pool,'query'>
export type ArtifactImageReader=(image:SavedArtifactImage['attachment'],signal?:AbortSignal)=>Promise<Uint8Array>
const corrupt=()=>new WorkError('teloa/storage-corrupt','成果图片内容或来源不一致，已停止使用。')
const hash=(value:string|Uint8Array)=>createHash('sha256').update(value).digest('hex')
const imageId=(messageSnapshotId:string,image:SavedArtifactImage)=>hash(JSON.stringify(['artifact-message-image/v1',messageSnapshotId,image.blockIndex,image.attachment]))
function media(bytes:Uint8Array){
 const ascii=(start:number,end:number)=>Buffer.from(bytes.subarray(start,end)).toString('ascii')
 if(bytes.length>=24&&Buffer.from(bytes.subarray(0,8)).equals(Buffer.from([137,80,78,71,13,10,26,10])))return 'image/png'
 if(bytes.length>=4&&bytes[0]===255&&bytes[1]===216&&bytes[2]===255)return 'image/jpeg'
 if(bytes.length>=12&&ascii(0,4)==='RIFF'&&ascii(8,12)==='WEBP')return 'image/webp'
 if(bytes.length>=10&&['GIF87a','GIF89a'].includes(ascii(0,6)))return 'image/gif'
 return undefined
}
function check(messageSnapshotId:string,message:SavedArtifactMessage,image:SavedArtifactImage,file:ArtifactFile){
 if(file.sessionId!==message.sessionId||file.id!==imageId(messageSnapshotId,image)||file.path!==artifactMessageImagePath(messageSnapshotId,image)||file.capturedAt!==message.at||file.bytes!==image.attachment.bytes||media(Buffer.from(file.contentBase64,'base64'))!==image.attachment.mediaType)throw corrupt()
}
/** 校验内容中保存的确切图片映射；发布副本必须覆盖每一张选定图片。 */
export function validateArtifactMessageImages(content:ArtifactContent,messages:ReadonlyMap<string,SavedArtifactMessage>,files:ReadonlyMap<string,ArtifactFile>,complete=false){
 const selected=new Map((content.messageImages??[]).map(row=>[row.messageSnapshotId+':'+row.blockIndex,row]))
 for(const row of selected.values()){
  const message=messages.get(row.messageSnapshotId),image=message?.images.find(image=>image.blockIndex===row.blockIndex),file=files.get(row.snapshotId)
  if(!message||!image||!file)throw corrupt();check(row.messageSnapshotId,message,image,file)
 }
 if(complete)for(const [id,message]of messages)for(const image of message.images)if(!selected.has(id+':'+image.blockIndex))throw new WorkError('teloa/dependency-unavailable','原消息图片尚未保存为独立发布文件，请重新核对发布内容。',{reason:'publication-image-not-ready'})
}
/** 只从已保存的可信消息引用读取宿主附件。新字节在原预览事务中固化；确认发布不再访问附件仓。 */
export async function prepareArtifactMessageImages(db:Db,owner:string,content:ArtifactContent,readImage:ArtifactImageReader|undefined,signal?:AbortSignal){
 const store=new ArtifactSnapshotStore(db),messages=new Map<string,SavedArtifactMessage>(),files=new Map<string,ArtifactFile>(),images:ArtifactMessageImageSnapshot[]=[]
 let total=0
 for(const id of content.snapshotIds){const file=await store.read(owner,id);files.set(id,file);total+=file.bytes}
 for(const id of content.messageSnapshotIds??[])messages.set(id,await new ArtifactMessageStore(db).read(owner,id))
 const previous=new Map((content.messageImages??[]).map(row=>[row.messageSnapshotId+':'+row.blockIndex,row]))
 for(const [messageSnapshotId,message]of messages)for(const image of message.images){
  signal?.throwIfAborted()
  const existing=previous.get(messageSnapshotId+':'+image.blockIndex)
  let snapshotId:string,file:ArtifactFile
  if(existing){snapshotId=existing.snapshotId;file=files.get(snapshotId)??await store.read(owner,snapshotId);check(messageSnapshotId,message,image,file)}
  else{
   if(!readImage)throw new WorkError('teloa/dependency-unavailable','原消息图片读取暂不可用，请稍后核对发布内容。',{reason:'publication-image-not-ready'})
   if(image.attachment.bytes>artifactFileMaxBytes||total+image.attachment.bytes>artifactFileTotalBytes)throw new WorkError('teloa/invalid-input','成果图片或文件总量超过允许大小。',{reason:'publication-images-too-large'})
   const bytes=await readImage(image.attachment,signal);signal?.throwIfAborted()
   if(bytes.length!==image.attachment.bytes||media(bytes)!==image.attachment.mediaType)throw new WorkError('teloa/source-unavailable','原消息图片与已保存的附件信息不一致，请核对原成果。')
   file={schema:'teloa.file-snapshot/v1',sessionId:message.sessionId,id:imageId(messageSnapshotId,image),path:artifactMessageImagePath(messageSnapshotId,image),sha256:hash(bytes),bytes:bytes.length,capturedAt:message.at,contentBase64:Buffer.from(bytes).toString('base64')}
   snapshotId=await store.save(owner,file)
  }
  if(!files.has(snapshotId)){files.set(snapshotId,file);total+=file.bytes}
  if(total>artifactFileTotalBytes)throw new WorkError('teloa/invalid-input','成果图片或文件总量超过允许大小。',{reason:'publication-images-too-large'})
  images.push({messageSnapshotId,blockIndex:image.blockIndex,snapshotId})
 }
 return images
}
