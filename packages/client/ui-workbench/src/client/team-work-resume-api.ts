import {WorkError,isRecord,sha256Digest,industryUpdateCanonical,readTeamWorkResumeRequest,readTeamWorkResumeConfirm,readTeamWorkResumePreview,readTeamWorkResumeReceipt,type TeamWorkResumeConfirm,type TeamWorkResumePreview} from '@teloa/contract'
import {recoveryStorageError} from './recovery-error.ts'
type Journal={read:()=>string|null;write:(value:string)=>void;clear:()=>void}
const hash=async(value:unknown)=>Array.from(new Uint8Array(await sha256Digest(new TextEncoder().encode(industryUpdateCanonical(value)))),byte=>byte.toString(16).padStart(2,'0')).join('')
const bad=()=>new WorkError('teloa/invalid-host-response','团队恢复接单回包与原请求不一致。')
export function createTeamWorkResumeApi(call:(endpoint:string,payload:unknown)=>Promise<unknown>,owner:string,journal:Journal,newId:()=>string=()=>crypto.randomUUID()){
 let pending:TeamWorkResumeConfirm|undefined,error:Error|undefined,busy=false,stored:string|null|undefined
 try{const raw=stored=journal.read();if(raw!==null){if(raw.length>5000)throw Error();const value=JSON.parse(raw);if(!isRecord(value)||Object.keys(value).length!==3||value.schema!=='teloa.team-work-resume/v1'||value.ownerId!==owner)throw Error();pending=readTeamWorkResumeConfirm(value.request)}}catch{error=recoveryStorageError()}
 const current=()=>{if(journal.read()!==stored)throw new WorkError('teloa/conflict','另一页面已更改恢复接单记录，请重新读取。')}
 const save=()=>{const value=JSON.stringify({schema:'teloa.team-work-resume/v1',ownerId:owner,request:pending});if(journal.read()!==value)current();journal.write(value);if(journal.read()!==value)throw new WorkError('teloa/recovery-write-failed','恢复接单请求未可靠保存，尚未发送。');stored=value}
 const clear=()=>{if(journal.read()!==null)current();journal.clear();if(journal.read()!==null)throw new WorkError('teloa/recovery-clear-failed','恢复接单记录尚未清除。');stored=null;pending=undefined}
 const verify=async(raw:unknown,scope:string)=>{const value=readTeamWorkResumePreview(raw),{previewHash,...body}=value;if(value.ownerId!==owner||value.scope!==scope||previewHash!==await hash(body))throw bad();return value}
 const send=async(scope:string)=>{
  if(error)throw error
  if(busy||!pending||pending.scope!==scope)throw new WorkError('teloa/conflict','请在原业务中核对恢复接单请求。')
  busy=true;const fixed=pending
  try{
   save();const raw=await call('team-work/resume/confirm',fixed)
   let result;try{result=readTeamWorkResumeReceipt(raw);const {receiptHash,...body}=result;await verify(result.preview,scope);if(industryUpdateCanonical(result.request)!==industryUpdateCanonical(fixed)||receiptHash!==await hash(body))throw bad()}catch{throw bad()}
   clear();return result
  }finally{busy=false}
 }
 return {
  pending:()=>pending?structuredClone(pending):undefined,recoveryMessage:()=>error,recover:send,
  discard(){if(busy)throw new WorkError('teloa/conflict','恢复请求仍在执行。');clear();error=undefined},
  async preview(scope:string){const request=readTeamWorkResumeRequest({scope}),raw=await call('team-work/resume/preview',request);try{return await verify(raw,scope)}catch{throw bad()}},
  confirm(preview:TeamWorkResumePreview){
   if(error)throw error
   if(pending||busy)throw new WorkError('teloa/conflict','请先核对原恢复接单请求。')
   const value=readTeamWorkResumePreview(preview)
   if(value.ownerId!==owner||value.blockers.length||!value.loadIds.length)throw new WorkError('teloa/conflict','团队仍有未就绪项。')
   pending=readTeamWorkResumeConfirm({scope:value.scope,requestId:newId(),previewHash:value.previewHash});return send(value.scope)
  },
 }
}
export type TeamWorkResumeApi=ReturnType<typeof createTeamWorkResumeApi>
