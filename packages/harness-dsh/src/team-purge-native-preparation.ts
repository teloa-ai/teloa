import {isDeepStrictEqual} from 'node:util'
import type {SessionHeader,SessionEvent} from '@deepseek-ai/dsh-session'
import {readTeamPurgeNativeManifest,type TeamPurgeNativeManifest,type TeamPurgeNativeTarget,type TeamPurgeNativeSnapshot,type TeamPurgeNativePreparationSource,type WorkAccessLease} from '@teloa/backend'
import {WorkError,isBusinessScopeKey,isRecord} from '@teloa/contract'
import {inspectTeamPurgeNativeSelection,teamPurgeNativeEvidenceHash as hash,teamPurgeNativeHeaderIdentity as headerIdentity,type TeamPurgeNativeSelection,type TeamPurgeNativeObservationPorts} from './team-purge-native-inventory.ts'

export type TeamPurgeNativePreparationContext=Readonly<{ownerId:string;scope:string;archiveRequestId:string}>
export type TeamPurgeNativeRead=TeamPurgeNativeSnapshot&Readonly<{sessionId:string;header:SessionHeader;events:readonly SessionEvent[];inheritedEventCount:number}>
export type TeamPurgeNativeQuiescence=Readonly<{sessionIds:readonly string[];signal:AbortSignal;assertCurrent:()=>undefined}>
export type TeamPurgeNativePreparationPorts=TeamPurgeNativeObservationPorts&{
 source:()=>Promise<TeamPurgeNativePreparationSource>
 inspect?:((sessionId:string,signal:AbortSignal)=>Promise<TeamPurgeNativeRead>)|undefined
 quiesce?:(<T>(ids:readonly string[],lease:Readonly<{assertCurrent:()=>undefined}>,operation:(input:TeamPurgeNativeQuiescence)=>Promise<T>,signal:AbortSignal)=>Promise<T>)|undefined
}
type Blocker=TeamPurgeNativeManifest['blockedBy'][number]
type Observed=Extract<TeamPurgeNativeSelection,{state:'observed'}>
const invalid=()=>new WorkError('teloa/invalid-host-response','原生清单准备端口与本人、归档或固定会话不一致。')
const protectedError=(error:unknown)=>error instanceof WorkError&&['teloa/forbidden','teloa/conflict','teloa/version-conflict','teloa/invalid-input','teloa/invalid-host-response','teloa/storage-corrupt'].includes(error.code)
function assertLease(lease:WorkAccessLease){
 if(!lease||typeof lease.assertCurrent!=='function')throw new WorkError('teloa/forbidden','准备清除需要当前本人许可。')
 const result:unknown=lease.assertCurrent();if(result!==undefined){void Promise.resolve(result).catch(()=>{});throw new WorkError('teloa/forbidden','准备清除需要同步的当前许可。')}
}
function blockers(selection:TeamPurgeNativeSelection):Blocker[]{
 if(selection.state==='unavailable')return [selection.reason==='limit'?'limit':'not-scanned']
 const blocked=new Set<Blocker>()
 for(const target of selection.targets){
  if(target.ownership==='unresolved')blocked.add('unknown-reference')
  if(target.ownership!=='team')continue
  if(!target.header)blocked.add('missing-content')
  else if(target.header.version!==4||target.stored&&target.stored.formatStatus!=='current')blocked.add('unsupported-store')
 }
 return [...blocked].sort()
}

/**
 * 明确准备清除时使用：核对原归档和归属，关闭并限制整批独占会话的启动，再读取真实固定文件。
 * 共享会话不关闭、不读正文。只返回清单元数据；无数据库保存、日志删除或模型调用。
 * 观察不是跨存储事务，真正执行仍须按原清单逐步核验当前权限、引用和存储写锁。
 */
export async function prepareTeamPurgeNativeManifest(context:TeamPurgeNativePreparationContext,ports:TeamPurgeNativePreparationPorts,lease:WorkAccessLease,signal:AbortSignal):Promise<TeamPurgeNativeManifest>{
 if(!context||typeof context.ownerId!=='string'||!context.ownerId.trim()||context.ownerId.length>128||!isBusinessScopeKey(context.scope)||context.scope==='general'||typeof context.archiveRequestId!=='string'||!/^[a-f0-9]{8}-[a-f0-9]{4}-[1-8][a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/.test(context.archiveRequestId))throw new WorkError('teloa/invalid-input','准备清除的本人或原归档身份不完整。')
 context=Object.freeze({ownerId:context.ownerId,scope:context.scope,archiveRequestId:context.archiveRequestId})
 let active=true
 const check=()=>{signal.throwIfAborted();if(!active)throw invalid();assertLease(lease);signal.throwIfAborted()}
 const seal=Object.freeze({assertCurrent(){check();return undefined}})
 const section=(selection:TeamPurgeNativeSelection,blockedBy:readonly Blocker[],snapshots:ReadonlyMap<string,TeamPurgeNativeTarget>=new Map()):TeamPurgeNativeManifest=>{
  const blocked=[...new Set(blockedBy)].sort()
  const sessions:TeamPurgeNativeTarget[]=selection.state==='unavailable'?[]:selection.targets.map(row=>row.ownership==='team'&&snapshots.has(row.sessionId)?snapshots.get(row.sessionId)!:{sessionId:row.sessionId,referenceHash:row.referenceHash,action:'retain',snapshot:null})
  return readTeamPurgeNativeManifest({evidenceHash:hash({context,observation:selection.state==='observed'?selection.inventory.evidenceHash:selection,blockedBy:blocked,sessions}),blockedBy:blocked,sessions})
 }
 const observe=async(observationSignal:AbortSignal,assertCurrent:()=>void):Promise<TeamPurgeNativeSelection>=>{
  assertCurrent();let source:TeamPurgeNativePreparationSource
  try{source=await ports.source()}catch(error){assertCurrent();if(protectedError(error))throw error;return {state:'unavailable',reason:'read-failed'}}
  assertCurrent()
  if(!source||source.ownerId!==context.ownerId||source.scope!==context.scope||source.archiveRequestId!==context.archiveRequestId)throw invalid()
  if(source.references===null)return {state:'unavailable',reason:'limit'}
  const selected=await inspectTeamPurgeNativeSelection({scope:context.scope,references:source.references},ports,observationSignal);assertCurrent();return selected
 }
 try{
  check();const first=await observe(signal,check),initial=blockers(first)
  if(initial.length||first.state!=='observed')return section(first,initial)
  const ids=Object.freeze(first.targets.filter(row=>row.ownership==='team').map(row=>row.sessionId).sort())
  const prepare=async(baseline:Observed,operationSignal:AbortSignal,assertCurrent:()=>void):Promise<TeamPurgeNativeManifest>=>{
   const snapshots=new Map<string,TeamPurgeNativeTarget>(),blocked=new Set<Blocker>()
   for(const row of baseline.targets){
    if(row.ownership!=='team')continue
    assertCurrent()
    try{
     const snapshot=await ports.inspect!(row.sessionId,operationSignal);assertCurrent()
     if(!isRecord(snapshot)||snapshot.sessionId!==row.sessionId||!snapshot.header||snapshot.header.version!==4||!row.header||!isDeepStrictEqual(headerIdentity(snapshot.header),headerIdentity(row.header))||!Array.isArray(snapshot.events)||!Number.isSafeInteger(snapshot.inheritedEventCount)||snapshot.inheritedEventCount<0||snapshot.inheritedEventCount>snapshot.events.length||hash({header:snapshot.header,events:snapshot.events,inheritedEventCount:Number(snapshot.inheritedEventCount)})!==snapshot.snapshotHash)throw Error('invalid native snapshot')
     const target:TeamPurgeNativeTarget={sessionId:row.sessionId,referenceHash:row.referenceHash,action:'purge',snapshot:{snapshotHash:snapshot.snapshotHash,manifestHash:snapshot.manifestHash,files:snapshot.files}}
     const checked=readTeamPurgeNativeManifest({evidenceHash:baseline.inventory.evidenceHash,blockedBy:[],sessions:[target]}).sessions[0]!
     snapshots.set(row.sessionId,checked)
    }catch(error){
     assertCurrent()
     const name=error instanceof Error?error.name:''
     blocked.add(name==='SessionAlreadyOwnedError'||name==='SessionOwnershipLostError'?'active-writer':name==='SessionPersistenceNotFoundError'?'missing-content':name==='SessionPurgeUnsupportedError'?'unsupported-store':'not-scanned')
     break
    }
   }
   const after=await observe(operationSignal,assertCurrent)
   if(after.state!=='observed')return section(after,blockers(after))
   if(after.inventory.evidenceHash!==baseline.inventory.evidenceHash)return section(after,['source-changed'])
   return section(after,[...blocked].sort(),snapshots)
  }
  if(!ids.length)return await prepare(first,signal,check)
  if(typeof ports.inspect!=='function'||typeof ports.quiesce!=='function')return section(first,['unsupported-store'])
  let entered=false,prepared:TeamPurgeNativeManifest|undefined
  try{
   const result=await ports.quiesce(ids,seal,async owned=>{
    if(entered)throw invalid();entered=true
    if(!owned||!Array.isArray(owned.sessionIds)||!isDeepStrictEqual([...owned.sessionIds].sort(),ids))throw invalid()
    const current=()=>{check();owned.signal.throwIfAborted();assertLease(owned);owned.signal.throwIfAborted()}
    current();const baseline=await observe(owned.signal,current)
    if(baseline.state!=='observed'){prepared=section(baseline,blockers(baseline));return prepared}
    if(baseline.ownershipHash!==first.ownershipHash){prepared=section(baseline,['source-changed']);return prepared}
    const blocked=blockers(baseline)
    if(baseline.targets.some(row=>row.ownership==='team'&&(row.attached||!row.stored)))blocked.push(baseline.targets.some(row=>row.ownership==='team'&&row.attached)?'active-writer':'missing-content')
    prepared=blocked.length?section(baseline,blocked):await prepare(baseline,owned.signal,current)
    current();return prepared
   },signal)
   check();if(!entered||!prepared||result!==prepared)throw invalid();return result
  }catch(error){check();if(protectedError(error))throw error;return section(first,['active-writer'])}
 }finally{active=false}
}
