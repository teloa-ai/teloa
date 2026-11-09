import {artifactInput} from './artifacts.ts'
import type {SavedArtifactImage} from './artifact-messages.ts'
import {WorkError} from './work-error.ts'

export type ArtifactMessageImageSnapshot={messageSnapshotId:string;blockIndex:number;snapshotId:string}
export function readArtifactMessageImageSnapshots(value:unknown):ArtifactMessageImageSnapshot[]{
 if(!Array.isArray(value)||value.length>400)throw new WorkError('teloa/invalid-input','成果图片引用不正确。')
 const rows=value.map(value=>{const row=artifactInput(value,['messageSnapshotId','blockIndex','snapshotId']);if(typeof row.messageSnapshotId!=='string'||!/^[a-f0-9]{64}$/.test(row.messageSnapshotId)||typeof row.snapshotId!=='string'||!/^[a-f0-9]{64}$/.test(row.snapshotId)||!Number.isSafeInteger(row.blockIndex)||(row.blockIndex as number)<0)throw new WorkError('teloa/invalid-input','成果图片引用不正确。');return {messageSnapshotId:row.messageSnapshotId,blockIndex:row.blockIndex as number,snapshotId:row.snapshotId}})
 if(new Set(rows.map(row=>row.messageSnapshotId+':'+row.blockIndex)).size!==rows.length)throw new WorkError('teloa/invalid-input','成果图片引用重复。')
 return rows.sort((a,b)=>a.messageSnapshotId.localeCompare(b.messageSnapshotId)||a.blockIndex-b.blockIndex)
}
/** 图片归档使用实际媒体类型的扩展名，原附件名称不能改变路径或生成活动文档。 */
export function artifactMessageImagePath(messageSnapshotId:string,image:SavedArtifactImage){
 const extension={'image/png':'png','image/jpeg':'jpg','image/webp':'webp','image/gif':'gif'}[image.attachment.mediaType]
 const name=(image.attachment.name??'image').replace(/[\\/:*?"<>|\x00-\x1f\x7f]/g,'_').replace(/^\.+/,'').slice(0,120).replace(/\.[^.]*$/,'')||'image'
 return `message-images/${messageSnapshotId}/${image.blockIndex}-${name}.${extension}`
}
