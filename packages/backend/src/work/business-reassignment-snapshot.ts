import {createHash} from 'node:crypto'
import type {Pool} from 'pg'
import {WorkError,readBusinessReassignmentSnapshot,canonicalBusinessReassignmentSnapshot,type BusinessReassignmentSnapshot} from '@teloa/contract'
import type {ConversationWorkReserveInput} from './conversation-work.ts'

/** 新消息负责改派身份，原材料仍保留；应用目标另由受信快照传入新任务。 */
export function reserveInputFromReassignment(value:BusinessReassignmentSnapshot):ConversationWorkReserveInput{
 const snapshot=readBusinessReassignmentSnapshot(value),{instruction,newTarget}=snapshot
 return {requestId:instruction.requestId,sessionId:instruction.sessionId,messageId:instruction.messageId,messageSeq:instruction.messageSeq,kind:'task',scope:snapshot.scope,title:snapshot.title,goal:snapshot.goal,roleId:newTarget.roleId,expectedRoleVersion:newTarget.roleVersion,...(snapshot.sourceText===undefined?{}:{sourceText:snapshot.sourceText}),...(snapshot.reference===undefined?{}:{reference:{...snapshot.reference}}),...(snapshot.responsibility===null?{}:{responsibility:{...snapshot.responsibility}})}
}
export function fixedReassignmentSnapshot(value:Omit<BusinessReassignmentSnapshot,'snapshotHash'>):BusinessReassignmentSnapshot{
 const snapshotHash=createHash('sha256').update(canonicalBusinessReassignmentSnapshot(value)).digest('hex')
 return readBusinessReassignmentSnapshot({...value,snapshotHash})
}
export function readStoredReassignmentSnapshot(row:Record<string,unknown>):BusinessReassignmentSnapshot{
 try{
  const snapshot=readBusinessReassignmentSnapshot(row.snapshot),{snapshotHash,...fixed}=snapshot
  if(row.snapshot_hash!==snapshotHash||fixedReassignmentSnapshot(fixed).snapshotHash!==snapshotHash||snapshot.instruction.requestId!==row.new_request_id||snapshot.instruction.selection.oldRequestId!==row.old_request_id||!(row.created_at instanceof Date))throw Error()
  return snapshot
 }catch{throw new WorkError('teloa/storage-corrupt','改派后继记录与固定快照不一致，请核对原请求。')}
}
/** Task 可以独立初始化；这里只创建来源关系，不依赖原生会话或运行服务。 */
export async function initializeBusinessReassignmentStore(pool:Pool):Promise<void>{
 await pool.query(`create table if not exists teloa_conversation_work_successors(
  owner_id text not null,old_request_id uuid not null,new_request_id uuid not null,
  snapshot jsonb not null check(jsonb_typeof(snapshot)='object'),snapshot_hash text not null check(snapshot_hash~'^[a-f0-9]{64}$'),
  created_at timestamptz not null,primary key(owner_id,old_request_id),unique(owner_id,new_request_id),
  check(old_request_id<>new_request_id),
  foreign key(owner_id,old_request_id) references teloa_conversation_work_requests(owner_id,request_id),
  foreign key(owner_id,new_request_id) references teloa_conversation_work_requests(owner_id,request_id)
 )`)
}
