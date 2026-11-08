import {WorkError,isRecord,resourceId,sha256Digest,industryUpdateCanonical,readKnowledgeAdoptionSource,readKnowledgeAdoptionCommand,readKnowledgeAdoptionDirectory,readKnowledgeAdoptionPreview,readKnowledgeAdoptionReceipt,type KnowledgeAdoptionCommand,type KnowledgeAdoptionSource,type KnowledgeAdoptionPreview} from '@teloa/contract'
import {recoveryStorageError,type RecoveryJournal} from './recovery-error.ts'

const hash=async(value:unknown)=>Array.from(new Uint8Array(await sha256Digest(new TextEncoder().encode(industryUpdateCanonical(value)))),byte=>byte.toString(16).padStart(2,'0')).join('')
const same=(a:unknown,b:unknown)=>industryUpdateCanonical(a)===industryUpdateCanonical(b)
const bad=()=>new WorkError('teloa/invalid-host-response','知识采用回包与原请求不一致。')
type Pending={loadId:string;command:KnowledgeAdoptionCommand}
export function createKnowledgeAdoptionApi(call:(endpoint:string,payload:unknown)=>Promise<unknown>,owner:string,journal:RecoveryJournal,newId:()=>string=()=>crypto.randomUUID()){
 let pending:Pending|undefined,error:Error|undefined,busy=false
 const parse=(raw:string):Pending=>{if(raw.length>50000)throw bad();const row:unknown=JSON.parse(raw);if(!isRecord(row)||Object.keys(row).length!==4||row.schema!=='teloa.knowledge-adoption/v1'||row.ownerId!==owner||!resourceId(row.loadId))throw bad();return {loadId:row.loadId,command:readKnowledgeAdoptionCommand(row.command)}}
 try{const raw=journal.read();if(raw!==null)pending=parse(raw)}catch{error=recoveryStorageError()}
 const checkPreview=async(raw:unknown,loadId?:string)=>{try{const result=readKnowledgeAdoptionPreview(raw),{impactDigest,...body}=result;if(result.ownerId!==owner||loadId&&result.changes.some(c=>c.loadId!==loadId)||await hash(body)!==impactDigest)throw bad();return result}catch{throw bad()}}
 const checkReceipt=async(raw:unknown)=>{try{const result=readKnowledgeAdoptionReceipt(raw);await checkPreview(result.preview);if(result.ownerId!==owner)throw bad();return result}catch{throw bad()}}
 const clear=(expected?:Pending)=>{const raw=journal.read();if(expected&&raw!==null&&!same(parse(raw),expected))throw new WorkError('teloa/conflict','另一页面已更改待核对请求。');journal.clear();if(journal.read()!==null)throw new WorkError('teloa/recovery-clear-failed','原请求记录尚未清除。')}
 const send=async()=>{
  if(error)throw error;if(busy||!pending)throw new WorkError('teloa/conflict','请先核对原知识采用请求。')
  const fixed=structuredClone(pending);busy=true
  try{
   try{const raw=journal.read();if(raw!==null&&!same(parse(raw),fixed))throw Error();const value=JSON.stringify({schema:'teloa.knowledge-adoption/v1',ownerId:owner,...fixed});journal.write(value);if(journal.read()!==value)throw Error()}catch{throw new WorkError('teloa/recovery-write-failed','原请求未可靠保存，尚未发送。')}
   const result=await checkReceipt(await call('knowledge-adoptions/change',fixed.command));await checkPreview(result.preview,fixed.loadId)
   if(result.requestId!==fixed.command.requestId||result.preview.impactDigest!==fixed.command.expectedImpactDigest||!same(result.preview.source,fixed.command.source))throw bad()
   clear(fixed);pending=undefined;return result
  }finally{busy=false}
 }
 return {
  async directory(loadId:string){if(!resourceId(loadId))throw new WorkError('teloa/invalid-input','请选择业务包。');try{const result=readKnowledgeAdoptionDirectory(await call('knowledge-adoptions/directory',{loadId}));if(result.items.some(s=>s.loadId!==loadId||s.current.ownerId!==owner))throw bad();return result}catch(e){if(e instanceof WorkError&&e.code!=='teloa/invalid-input')throw e;throw bad()}},
  async history(loadId:string){if(!resourceId(loadId))throw new WorkError('teloa/invalid-input','请选择业务包。');const raw=await call('knowledge-adoptions/history',{loadId});if(!isRecord(raw)||Object.keys(raw).length!==1||!Array.isArray(raw.items)||raw.items.length>20)throw bad();return Promise.all(raw.items.map(checkReceipt))},
  async preview(loadId:string,source:KnowledgeAdoptionSource){if(error)throw error;if(busy||pending)throw new WorkError('teloa/conflict','请先核对原知识采用请求。');const fixed=readKnowledgeAdoptionSource(source),result=await checkPreview(await call('knowledge-adoptions/preview',{source:fixed}),loadId);if(!same(result.source,fixed))throw bad();return result},
  async change(loadId:string,preview:KnowledgeAdoptionPreview){if(error)throw error;if(busy||pending)throw new WorkError('teloa/conflict','请先核对原知识采用请求。');const value=await checkPreview(preview,loadId);if(busy||pending)throw new WorkError('teloa/conflict','请先核对原知识采用请求。');pending={loadId,command:readKnowledgeAdoptionCommand({requestId:newId(),source:value.source,expectedImpactDigest:value.impactDigest})};return send()},
  pending:()=>pending?structuredClone(pending):undefined,recoveryMessage:()=>error,recover:send,
  discard(){if(busy)throw new WorkError('teloa/conflict','原请求仍在核对。');clear(error?undefined:pending);pending=undefined;error=undefined},
 }
}
export type KnowledgeAdoptionApi=ReturnType<typeof createKnowledgeAdoptionApi>
