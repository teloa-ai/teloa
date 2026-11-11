import {createHash} from 'node:crypto'
import type {Pool} from 'pg'
import {savedArtifactMessage,WorkError,type SavedArtifactMessage} from '@teloa/contract'
import {initializeArtifactSnapshotLifecycle} from './artifact-snapshot-lifecycle.ts'
const identity=(message:SavedArtifactMessage)=>createHash('sha256').update(JSON.stringify(message)).digest('hex')
/** 普通读取与清单准备共用原消息的严格格式及完整身份校验。 */
export function readStoredArtifactMessage(id:string,content:unknown):SavedArtifactMessage{
 try{const message=savedArtifactMessage(content);if(identity(message)!==id)throw Error();return message}
 catch{throw new WorkError('teloa/storage-corrupt','原消息快照损坏，请核对记录。')}
}
function ownerInput(owner:string){if(typeof owner!=='string'||!owner.trim()||owner.length>128)throw new WorkError('teloa/forbidden','缺少有效的本人身份。')}
export async function initializeArtifactMessages(pool:Pool){await pool.query(`create table if not exists teloa_artifact_message_snapshots (
 owner_id text not null,snapshot_id text not null check(snapshot_id ~ '^[a-f0-9]{64}$'),content jsonb not null check(jsonb_typeof(content)='object'),primary key(owner_id,snapshot_id)
)`);await initializeArtifactSnapshotLifecycle(pool,'message')}
/** 内部存储：调用方必须先从可信会话历史核对消息，不能直接保存客户端声明。 */
export class ArtifactMessageStore{
 readonly pool:Pick<Pool,'query'>
 constructor(pool:Pick<Pool,'query'>){this.pool=pool}
 async save(owner:string,value:unknown):Promise<string>{
  ownerInput(owner);const message=savedArtifactMessage(value),id=identity(message)
  try{await this.pool.query('insert into teloa_artifact_message_snapshots(owner_id,snapshot_id,content) values($1,$2,$3) on conflict(owner_id,snapshot_id) do nothing',[owner,id,JSON.stringify(message)])}
  catch(error){if(error&&typeof error==='object'&&'constraint' in error&&error.constraint==='teloa_artifact_message_purged')throw new WorkError('teloa/source-unavailable','该消息快照已被永久清除，不能重新保存。');throw error}
  await this.read(owner,id);return id
 }
 async read(owner:string,id:string):Promise<SavedArtifactMessage>{
  ownerInput(owner);if(typeof id!=='string'||!/^[a-f0-9]{64}$/.test(id))throw new WorkError('teloa/invalid-input','消息快照身份无效。')
  const result=await this.pool.query('select content from teloa_artifact_message_snapshots where owner_id=$1 and snapshot_id=$2',[owner,id])
  if(!result.rows[0])throw new WorkError('teloa/forbidden','消息快照不存在或不属于当前本人。')
  return readStoredArtifactMessage(id,result.rows[0].content)
 }
}
