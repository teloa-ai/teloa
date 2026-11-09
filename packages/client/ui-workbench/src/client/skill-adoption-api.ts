import {WorkError,sha256Digest,isRecord,readSkillAdoptionSource,readSkillAdoptionCommand,readSkillAdoptionState,readSkillAdoptionPreview,readSkillAdoptionReceipt,skillAdoptionCanonical as stable,skillAdoptionKey,type SkillAdoptionSource,type SkillAdoptionCommand,type SkillAdoptionPreview,type SkillAdoptionReceipt} from '@teloa/contract'
import {createSkillInstallApi,type SkillInstallationRecord} from './skill-install-api.js'
import {recoveryStorageError,type RecoveryJournal} from './recovery-error.js'

type Call=(endpoint:string,payload:unknown)=>Promise<unknown>
export type SkillAdoptionPending={ownerId:string;recordId:string;recordHash:string;command:SkillAdoptionCommand}
const bad=()=>new WorkError('teloa/invalid-host-response','团队技能采用返回身份或摘要不一致。')
const digest=async(value:unknown)=>Array.from(new Uint8Array(await sha256Digest(new TextEncoder().encode(stable(value)))),byte=>byte.toString(16).padStart(2,'0')).join('')
const same=(a:unknown,b:unknown)=>stable(a)===stable(b)
async function record(value:SkillInstallationRecord){return createSkillInstallApi(async()=>value).get(value.id)}
async function preview(value:unknown,expected:SkillInstallationRecord,enforceTarget=true):Promise<SkillAdoptionPreview>{
 try{const result=readSkillAdoptionPreview(value),{impactDigest,...body}=result
  if(result.ownerId!==expected.ownerId||await digest(body)!==impactDigest||!result.changes.some(change=>change.current.installationId===expected.id||change.target.installationId===expected.id))throw bad()
  if(enforceTarget&&result.source.kind==='select'&&result.changes.some(change=>change.target.installationId!==expected.id||change.target.bundleHash!==expected.bundleHash||change.target.nativeName!==expected.native.name||change.target.installationVersion!==expected.version||change.target.trustHash!==(expected.trustHash??null)))throw bad()
  return result
 }catch{throw bad()}
}
async function receipt(value:unknown,expected:SkillInstallationRecord){try{const result=readSkillAdoptionReceipt(value);await preview(result.preview,expected,false);if(result.ownerId!==expected.ownerId)throw bad();return result}catch{throw bad()}}
function pending(value:unknown):SkillAdoptionPending{
 if(typeof value!=='string'||value.length>50_000)throw bad();const row:unknown=JSON.parse(value)
 if(!isRecord(row)||Object.keys(row).length!==5||row.schema!=='teloa.skill-adoption/v1'||typeof row.ownerId!=='string'||!row.ownerId||typeof row.recordId!=='string'||!/^[a-f0-9-]{36}$/.test(row.recordId)||typeof row.recordHash!=='string'||!/^[a-f0-9]{64}$/.test(row.recordHash))throw bad()
 return {ownerId:row.ownerId,recordId:row.recordId,recordHash:row.recordHash,command:readSkillAdoptionCommand(row.command)}
}
export type SkillAdoptionApi=Omit<ReturnType<typeof createSkillAdoptionApi>,'subscribeDirectory'>&{subscribeDirectory?:((listener:()=>void)=>()=>void)|undefined}
export function createSkillAdoptionApi(call:Call,journal?:RecoveryJournal){
 const listeners=new Set<()=>void>()
 let original:SkillAdoptionPending|undefined,recoveryError:WorkError|undefined,busy=false
 try{const raw=journal?.read();if(raw!==undefined&&raw!==null)original=pending(raw)}catch{recoveryError=recoveryStorageError()}
 const clear=(expected?:SkillAdoptionPending)=>{try{const raw=journal?.read();if(expected&&raw!==undefined&&raw!==null&&!same(pending(raw),expected))throw Error();journal?.clear();if(journal&&journal.read()!==null)throw Error()}catch{throw new WorkError('teloa/recovery-clear-failed','团队技能采用原请求未能清除。')}}
 const send=async(target:SkillInstallationRecord)=>{
  if(recoveryError)throw recoveryError;if(busy||!original)throw new WorkError('teloa/conflict','请先核对当前团队技能采用请求。')
  busy=true
  try{
   const fixed=original
   if(fixed.ownerId!==target.ownerId||fixed.recordId!==target.id||fixed.recordHash!==await digest(target))throw new WorkError('teloa/conflict','请返回原技能安装核对采用请求。')
   try{const raw=journal?.read();if(raw!==null&&raw!==undefined&&!same(pending(raw),fixed))throw Error();const text=JSON.stringify({schema:'teloa.skill-adoption/v1',...fixed});journal?.write(text);if(journal&&journal.read()!==text)throw Error()}catch{throw new WorkError('teloa/recovery-write-failed','采用原请求未可靠保存，尚未发送。')}
   const result=await receipt(await call('skill-adoptions/change',fixed.command),target)
   if(result.requestId!==fixed.command.requestId||!same(result.preview.source,fixed.command.source)||result.preview.impactDigest!==fixed.command.expectedImpactDigest)throw bad()
   clear(fixed);original=undefined;for(const listener of listeners)try{listener()}catch{/* 观察器不能改变已核验的采用回执。 */}return result
  }finally{busy=false}
 }
 return {
  subscribeDirectory:(listener:()=>void)=>{listeners.add(listener);return()=>{listeners.delete(listener)}},
  async directory(value:SkillInstallationRecord){const target=await record(value),response=await call('skill-adoptions/directory',{targetInstallationId:target.id});if(!isRecord(response)||Object.keys(response).length!==1||!Array.isArray(response.items)||response.items.length>100)throw bad();try{const items=response.items.map(readSkillAdoptionState);if(items.some(item=>item.current.nativeName!==target.native.name)||new Set(items.map(skillAdoptionKey)).size!==items.length)throw bad();return items}catch{throw bad()}},
  async history(value:SkillInstallationRecord){const target=await record(value),response=await call('skill-adoptions/history',{targetInstallationId:target.id});if(!isRecord(response)||Object.keys(response).length!==1||!Array.isArray(response.items)||response.items.length>20)throw bad();return Promise.all(response.items.map(value=>receipt(value,target)))},
  async preview(value:SkillInstallationRecord,source:SkillAdoptionSource){if(recoveryError)throw recoveryError;if(original||busy)throw new WorkError('teloa/conflict','请先核对原团队技能采用请求。');const target=await record(value),fixed=readSkillAdoptionSource(source),result=await preview(await call('skill-adoptions/preview',{source:fixed}),target);if(!same(result.source,fixed))throw bad();return result},
  async change(value:SkillInstallationRecord,plan:SkillAdoptionPreview){if(recoveryError)throw recoveryError;if(original||busy)throw new WorkError('teloa/conflict','请先核对原团队技能采用请求。');const target=await record(value),fixed=await preview(plan,target),recordHash=await digest(target);if(original||busy)throw new WorkError('teloa/conflict','请先核对原团队技能采用请求。');original={ownerId:target.ownerId,recordId:target.id,recordHash,command:{requestId:crypto.randomUUID(),source:fixed.source,expectedImpactDigest:fixed.impactDigest}};return send(target)},
  async recover(value:SkillInstallationRecord){return send(await record(value))},
  pending:()=>original?structuredClone(original):undefined,
  recoveryMessage:()=>recoveryError,
  discard(value?:SkillInstallationRecord){if(busy)throw new WorkError('teloa/conflict','团队技能采用正在核对。');if(original&&value&&(original.ownerId!==value.ownerId||original.recordId!==value.id))throw new WorkError('teloa/conflict','请返回原技能安装核对采用请求。');clear(original);original=undefined;recoveryError=undefined},
 }
}
