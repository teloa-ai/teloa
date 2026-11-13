import {WorkError,industryUpdateCanonical,isRecord,sha256Digest,readTeamPurgeImpactRequest,readTeamPurgeImpact,readTeamPurgeRequest,readTeamPurgeStatus,type TeamPurgeRequest} from '@teloa/contract'
import {recoveryStorageError} from './recovery-error.ts'
type Journal={read:()=>string|null;write:(value:string)=>void;clear:()=>void}
export function createTeamPurgeImpactApi(call:(endpoint:string,payload:unknown)=>Promise<unknown>,owner:string,journal?:Journal){
 const pending=()=>{
  const raw=journal?.read()
  if(!raw)return undefined
  try{
   const value:unknown=JSON.parse(raw)
   if(!isRecord(value)||value.ownerId!==owner||value.schema!=='teloa.team-purge/v1')throw Error()
   return readTeamPurgeRequest(value.request)
  }catch{throw recoveryStorageError()}
 }
 const clear=(input:TeamPurgeRequest)=>{
  if(pending()?.requestId!==input.requestId)return
  journal?.clear()
  if(pending()?.requestId===input.requestId)throw new WorkError('teloa/recovery-clear-failed','本机清除请求仍待核对。')
 }
 return {
 async inspect(scope:string){
  const request=readTeamPurgeImpactRequest({scope}),raw=await call('team-work/purge/impact',request)
  try{const value=readTeamPurgeImpact(raw),{impactHash,...body}=value,digest=Array.from(new Uint8Array(await sha256Digest(new TextEncoder().encode(industryUpdateCanonical(body)))),byte=>byte.toString(16).padStart(2,'0')).join('');if(value.ownerId!==owner||value.scope!==scope||impactHash!==digest)throw Error();return value}catch{throw new WorkError('teloa/invalid-host-response','清除影响回包与当前业务不一致。')}
 },
 async status(scope:string){
  const input=readTeamPurgeImpactRequest({scope}),value=readTeamPurgeStatus(await call('team-work/purge/status',input))
  if(value&&value.scope!==scope)throw new WorkError('teloa/invalid-host-response','清除状态与当前业务不一致。')
  const saved=pending()
  if(saved?.scope===scope&&value&&(value.state==='completed'||value.requestId!==saved.requestId))clear(saved)
  return value
 },
 pending,
 discardUnstarted(input:TeamPurgeRequest){clear(input)},
 async confirm(input:TeamPurgeRequest){
  const fixed=readTeamPurgeRequest(input),saved=pending()
  if(saved&&industryUpdateCanonical(saved)!==industryUpdateCanonical(fixed))throw new WorkError('teloa/conflict','请先核对原团队的清除请求。')
  if(journal&&!saved){
   const encoded=JSON.stringify({schema:'teloa.team-purge/v1',ownerId:owner,request:fixed})
   journal.write(encoded)
   if(journal.read()!==encoded)throw new WorkError('teloa/recovery-write-failed','本机清除请求未可靠保存。')
  }
  const value=readTeamPurgeStatus(await call('team-work/purge/confirm',fixed))
  if(!value||value.state!=='completed'||value.scope!==fixed.scope||value.requestId!==fixed.requestId)
   throw new WorkError('teloa/invalid-host-response','清除结果与原请求不一致。')
  clear(fixed)
  return value
 },
 }}
export type TeamPurgeImpactApi=Pick<ReturnType<typeof createTeamPurgeImpactApi>,'inspect'>&Partial<Omit<ReturnType<typeof createTeamPurgeImpactApi>,'inspect'>>
