import {WorkError,isRecord,sha256Digest,industryUpdateCanonical,readTeamConfigurationRestoreRequest,readTeamConfigurationRestoreConfirm,readTeamConfigurationRestorePreview,readTeamConfigurationRestoreReceipt,teamConfigurationRestoreSelectionLimit,type TeamConfigurationRestoreConfirm,type TeamConfigurationRestorePreview,type TeamConfigurationRevision} from '@teloa/contract'
import {recoveryStorageError} from './recovery-error.ts'
type Journal={read:()=>string|null;write:(value:string)=>void;clear:()=>void}
const hash=async(value:unknown)=>Array.from(new Uint8Array(await sha256Digest(new TextEncoder().encode(industryUpdateCanonical(value)))),byte=>byte.toString(16).padStart(2,'0')).join('')
const bad=()=>new WorkError('teloa/invalid-host-response','团队配置恢复回包与原请求不一致。')
const equal=(a:unknown,b:unknown)=>industryUpdateCanonical(a)===industryUpdateCanonical(b)
async function revision(value:TeamConfigurationRevision){const {hash:digest,...body}=value;if(digest!==await hash(body)||value.snapshotHash!==await hash(value.snapshot))throw bad()}
export function createTeamConfigurationRestoreApi(call:(endpoint:string,payload:unknown)=>Promise<unknown>,owner:string,journal:Journal,newId:()=>string=()=>crypto.randomUUID()){
 let pending:TeamConfigurationRestoreConfirm|undefined,error:Error|undefined,busy=false,stored:string|null|undefined
 try{const raw=stored=journal.read();if(raw!==null){if(raw.length>5000+teamConfigurationRestoreSelectionLimit*131)throw Error();const value=JSON.parse(raw);if(!isRecord(value)||Object.keys(value).length!==3||value.schema!=='teloa.team-configuration-restore/v1'||value.ownerId!==owner)throw Error();pending=readTeamConfigurationRestoreConfirm(value.request)}}catch{error=recoveryStorageError()}
 const current=()=>{if(journal.read()!==stored)throw new WorkError('teloa/conflict','另一页面已更改团队恢复记录，请重新读取。')}
 const save=()=>{const text=JSON.stringify({schema:'teloa.team-configuration-restore/v1',ownerId:owner,request:pending});if(journal.read()!==text)current();journal.write(text);if(journal.read()!==text)throw new WorkError('teloa/recovery-write-failed','团队恢复请求未可靠保存，尚未发送。');stored=text}
 const clear=()=>{if(journal.read()!==null)current();journal.clear();if(journal.read()!==null)throw new WorkError('teloa/recovery-clear-failed','团队恢复记录尚未清除。');stored=null;pending=undefined}
 const send=async(scope:string,version:number)=>{
  if(error)throw error
  if(busy||!pending||pending.scope!==scope||pending.version!==version)throw new WorkError('teloa/conflict','请在原业务及历史修订中核对恢复请求。')
  busy=true;const fixed=pending
  try{
   save();const raw=await call('team-configuration/restore/confirm',fixed)
   let result;try{result=readTeamConfigurationRestoreReceipt(raw);const {receiptHash,...body}=result;await revision(result.target);await revision(result.result);const baseline=result.packageLayout?.base??result.selectionBase;if(baseline)await revision(baseline);if(result.ownerId!==owner||!equal(result.request,fixed)||receiptHash!==await hash(body))throw bad()}catch{throw bad()}
   clear();return result
  }finally{busy=false}
  // 包括提交后连接撤销在内的任何失败都保留原请求；不凭错误码猜测服务端是否已提交。
 }
 return {
  pending:()=>pending?structuredClone(pending):undefined,recoveryMessage:()=>error,
  recover:send,
  discard(){if(busy)throw new WorkError('teloa/conflict','恢复请求仍在执行。');clear();error=undefined},
  async preview(scope:string,version:number,selection?:readonly string[]){
   const request=readTeamConfigurationRestoreRequest({scope,version,...selection?{selection:[...selection].sort()}:{}}),raw=await call('team-configuration/restore/preview',request)
   try{const result=readTeamConfigurationRestorePreview(raw),{previewHash,...body}=result,{comparisonHash,...comparison}=result.comparison;await revision(comparison.target);if(comparison.ownerId!==owner||comparison.scope!==scope||comparison.target.version!==version||!equal(result.selection??null,request.selection??null)||previewHash!==await hash(body)||comparisonHash!==await hash(comparison))throw bad();return result}catch{throw bad()}
  },
  confirm(preview:TeamConfigurationRestorePreview){
   if(error)throw error
   if(pending||busy)throw new WorkError('teloa/conflict','请先核对原恢复请求。')
   const value=readTeamConfigurationRestorePreview(preview)
   if(value.comparison.ownerId!==owner||value.blockers.length||!value.comparison.differences.length)throw new WorkError('teloa/conflict','恢复计划尚不能提交。')
   pending=readTeamConfigurationRestoreConfirm({requestId:newId(),scope:value.comparison.scope,version:value.comparison.target.version,previewHash:value.previewHash,...value.selection?{selection:value.selection}:{}});return send(pending.scope,pending.version)
  },
 }
}
export type TeamConfigurationRestoreApi=ReturnType<typeof createTeamConfigurationRestoreApi>
