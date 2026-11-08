import {WorkError,isRecord,resourceId,sha256Digest,industryUpdateCanonical,readApplicationAdoptionSource,readApplicationAdoptionCommand,readApplicationAdoptionDirectory,readApplicationAdoptionCandidates,readApplicationAdoptionHistory,applicationKey,readApplicationAdoptionPreview,readApplicationAdoptionReceipt,type ApplicationAdoptionState,type ApplicationAdoptionCommand,type ApplicationAdoptionSource,type ApplicationAdoptionPreview} from '@teloa/contract'
import {recoveryStorageError,type RecoveryJournal} from './recovery-error.ts'

const hash=async(value:unknown)=>Array.from(new Uint8Array(await sha256Digest(new TextEncoder().encode(industryUpdateCanonical(value)))),byte=>byte.toString(16).padStart(2,'0')).join('')
const same=(a:unknown,b:unknown)=>industryUpdateCanonical(a)===industryUpdateCanonical(b)
const bad=()=>new WorkError('teloa/invalid-host-response','应用采用回包与原请求不一致。')
type Pending={loadId:string;command:ApplicationAdoptionCommand}
export function createApplicationAdoptionApi(call:(endpoint:string,payload:unknown)=>Promise<unknown>,owner:string,journal:RecoveryJournal,newId:()=>string=()=>crypto.randomUUID()){
 let pending:Pending|undefined,error:Error|undefined,busy=false
 const parse=(raw:string):Pending=>{if(raw.length>50000)throw bad();const row:unknown=JSON.parse(raw);if(!isRecord(row)||Object.keys(row).length!==4||row.schema!=='teloa.application-adoption/v1'||row.ownerId!==owner||!resourceId(row.loadId))throw bad();return {loadId:row.loadId,command:readApplicationAdoptionCommand(row.command)}}
 try{const raw=journal.read();if(raw!==null)pending=parse(raw)}catch{error=recoveryStorageError()}
 const checkPreview=async(raw:unknown,loadId?:string)=>{try{const result=readApplicationAdoptionPreview(raw),{impactDigest,...body}=result;if(result.ownerId!==owner||loadId&&result.changes.some(c=>c.loadId!==loadId)||await hash(body)!==impactDigest)throw bad();return result}catch{throw bad()}}
 const checkReceipt=async(raw:unknown)=>{try{const result=readApplicationAdoptionReceipt(raw);await checkPreview(result.preview);if(result.ownerId!==owner)throw bad();return result}catch{throw bad()}}
 const clear=(expected?:Pending)=>{const raw=journal.read();if(expected&&raw!==null&&!same(parse(raw),expected))throw new WorkError('teloa/conflict','另一页面已更改待核对请求。');journal.clear();if(journal.read()!==null)throw new WorkError('teloa/recovery-clear-failed','原请求记录尚未清除。')}
 const send=async()=>{
  if(error)throw error;if(busy||!pending)throw new WorkError('teloa/conflict','请先核对原应用采用请求。')
  const fixed=structuredClone(pending);busy=true
  try{
   try{const raw=journal.read();if(raw!==null&&!same(parse(raw),fixed))throw Error();const value=JSON.stringify({schema:'teloa.application-adoption/v1',ownerId:owner,...fixed});journal.write(value);if(journal.read()!==value)throw Error()}catch{throw new WorkError('teloa/recovery-write-failed','原请求未可靠保存，尚未发送。')}
   const result=await checkReceipt(await call('application-adoptions/change',fixed.command));await checkPreview(result.preview,fixed.loadId)
   if(result.requestId!==fixed.command.requestId||result.preview.impactDigest!==fixed.command.expectedImpactDigest||!same(result.preview.source,fixed.command.source))throw bad()
   clear(fixed);pending=undefined;return result
  }finally{busy=false}
 }
 return {
  async directory(loadId:string){if(!resourceId(loadId))throw new WorkError('teloa/invalid-input','请选择业务包。');try{const result=readApplicationAdoptionDirectory(await call('application-adoptions/directory',{loadId}));if(result.items.some(s=>s.loadId!==loadId))throw bad();return result}catch(e){if(e instanceof WorkError&&e.code!=='teloa/invalid-input')throw e;throw bad()}},
  async candidates(state:ApplicationAdoptionState,query='',cursor?:string){
   if(!resourceId(state.loadId)||!resourceId(state.itemInstanceId)||query.length>200||cursor!==undefined&&!resourceId(cursor))throw new WorkError('teloa/invalid-input','请选择应用与有效分页。')
   const raw=await call('application-adoptions/candidates',{loadId:state.loadId,itemInstanceId:state.itemInstanceId,query,...cursor?{cursor}:{}})
   try{const result=readApplicationAdoptionCandidates(raw);if(result.items.some(r=>applicationKey(r.definition)!==applicationKey(state.original.definition))||cursor&&result.nextCursor===cursor)throw bad();return result}catch{throw bad()}
  },
  async history(loadId:string,before?:string){
   if(!resourceId(loadId)||before!==undefined&&!resourceId(before))throw new WorkError('teloa/invalid-input','请选择业务包与有效分页。')
   const raw=await call('application-adoptions/history',{loadId,...before?{before}:{}})
   let result:ReturnType<typeof readApplicationAdoptionHistory>;try{result=readApplicationAdoptionHistory(raw);if(before&&result.nextBefore===before)throw bad()}catch{throw bad()}
   return {...result,items:await Promise.all(result.items.map(checkReceipt))}
  },
  async preview(loadId:string,source:ApplicationAdoptionSource){if(error)throw error;if(busy||pending)throw new WorkError('teloa/conflict','请先核对原应用采用请求。');const fixed=readApplicationAdoptionSource(source),result=await checkPreview(await call('application-adoptions/preview',{source:fixed}),loadId);if(!same(result.source,fixed))throw bad();return result},
  async change(loadId:string,preview:ApplicationAdoptionPreview){if(error)throw error;if(busy||pending)throw new WorkError('teloa/conflict','请先核对原应用采用请求。');const value=await checkPreview(preview,loadId);if(busy||pending)throw new WorkError('teloa/conflict','请先核对原应用采用请求。');pending={loadId,command:readApplicationAdoptionCommand({requestId:newId(),source:value.source,expectedImpactDigest:value.impactDigest})};return send()},
  pending:()=>pending?structuredClone(pending):undefined,recoveryMessage:()=>error,recover:send,
  discard(){if(busy)throw new WorkError('teloa/conflict','原请求仍在核对。');clear(error?undefined:pending);pending=undefined;error=undefined},
 }
}
export type ApplicationAdoptionApi=ReturnType<typeof createApplicationAdoptionApi>
