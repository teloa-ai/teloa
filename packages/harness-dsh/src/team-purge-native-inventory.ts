import {createHash} from 'node:crypto'
import {isDeepStrictEqual} from 'node:util'
import type {SessionHeader} from '@deepseek-ai/dsh-session'
import type {SessionPersistenceSnapshot} from '@deepseek-ai/dsh-session-persistence'
import type {TeamPurgeSessionReference,ConversationService} from '@teloa/backend'
import {isBusinessScopeKey,readTeamPurgeNativeInventory,type TeamPurgeNativeInventory} from '@teloa/contract'

export type TeamPurgeNativeObservationPorts={list:(signal:AbortSignal)=>Promise<readonly SessionPersistenceSnapshot[]>;attached:()=>readonly {header:SessionHeader}[];retained:(input:NativeSelectionInput)=>Promise<readonly string[]>}
const canonical=(v:unknown):unknown=>Array.isArray(v)?v.map(canonical):v&&typeof v==='object'?Object.fromEntries(Object.entries(v).sort(([a],[b])=>a<b?-1:a>b?1:0).map(([key,child])=>[key,canonical(child)])):v
export const teamPurgeNativeEvidenceHash=(v:unknown)=>createHash('sha256').update(JSON.stringify(canonical(v))).digest('hex')
const digest=teamPurgeNativeEvidenceHash
// 当前 SDK 存储端将省略的根委托深度写为 0；公开头契约明确二者同义。
export const teamPurgeNativeHeaderIdentity=(value:SessionHeader)=>({...value,delegationDepth:value.delegationDepth??0})
const headerIdentity=teamPurgeNativeHeaderIdentity
const id=(v:unknown):v is string=>typeof v==='string'&&/^[a-zA-Z0-9_-]{1,128}$/.test(v)
const count=(v:unknown):v is number=>Number.isSafeInteger(v)&&Number(v)>=0
type Node={header:SessionHeader;stored?:SessionPersistenceSnapshot;attached:boolean}
type StoredConversation=Awaited<ReturnType<ConversationService['repository']['read']>>[number]
type NativeSelectionInput={scope:string;references:readonly TeamPurgeSessionReference[]}
function freeze<T>(value:T):T{if(value&&typeof value==='object'){for(const child of Object.values(value))freeze(child);Object.freeze(value)}return value}
export type TeamPurgeNativeSelectionTarget=Readonly<{header?:SessionHeader;stored?:SessionPersistenceSnapshot;attached:boolean;sessionId:string;ownership:'team'|'shared'|'unresolved';referenceHash:string;depth:number}>
export type TeamPurgeNativeSelection=Extract<TeamPurgeNativeInventory,{state:'unavailable'}>|Readonly<{state:'observed';inventory:Extract<TeamPurgeNativeInventory,{state:'observed'}>;ownershipHash:string;targets:readonly TeamPurgeNativeSelectionTarget[]}>
export function isIndependentPurgeConversation(owner:string,row:StoredConversation,reference?:TeamPurgeSessionReference):boolean{
 if(row.ownerId!==owner||row.purpose==='assistant')return true
 if(row.purpose==='task-run')return !row.requestId||!reference?.runReservations?.includes(row.requestId)
 if(row.requestedRoleId!==undefined&&reference?.employeeIds?.includes(row.requestedRoleId))return false
 return row.requestId!==undefined&&row.requestId!==reference?.businessReservation
}
export async function readTeamPurgeRetainedSessions(owner:string,repository:ConversationService['repository'],input?:NativeSelectionInput):Promise<readonly string[]>{
 const references=new Map(input?.references.map(reference=>[reference.sessionId,reference]))
 return (await repository.read()).filter(row=>isIndependentPurgeConversation(owner,row,references.get(row.sessionId))).map(row=>row.sessionId)
}

/** 一次只读目录扫描，不恢复 Agent、不 flush、不读取正文或附件。观察结果不能用于删除准入。 */
export async function inspectTeamPurgeNativeInventory(input:{scope:string;references:readonly TeamPurgeSessionReference[]},ports:TeamPurgeNativeObservationPorts,signal:AbortSignal):Promise<TeamPurgeNativeInventory>{
 const result=await inspectTeamPurgeNativeSelection(input,ports,signal);return result.state==='observed'?result.inventory:result
}
/** 仅供内部准备器使用的具体归属；共享及未知父链与只读盘点共用一个判据。 */
export async function inspectTeamPurgeNativeSelection(input:{scope:string;references:readonly TeamPurgeSessionReference[]},ports:TeamPurgeNativeObservationPorts,signal:AbortSignal):Promise<TeamPurgeNativeSelection>{
 signal.throwIfAborted()
 try{
  if(!isBusinessScopeKey(input.scope)||input.scope==='general'||!Array.isArray(input.references))throw Error('invalid native reference scope')
  if(input.references.length>10000)return {state:'unavailable',reason:'limit'}
  const references=new Map<string,TeamPurgeSessionReference>()
  for(const r of input.references){
   if(!r||!id(r.sessionId)||references.has(r.sessionId)||!Array.isArray(r.scopes)||r.scopes.some((scope:unknown)=>!isBusinessScopeKey(scope))||new Set(r.scopes).size!==r.scopes.length||typeof r.unresolved!=='boolean'||typeof r.referenceHash!=='string'||!/^[a-f0-9]{64}$/.test(r.referenceHash))throw Error('invalid native reference')
   references.set(r.sessionId,{sessionId:r.sessionId,scopes:[...r.scopes].sort(),unresolved:r.unresolved,referenceHash:r.referenceHash})
  }
  const retainedIds=await ports.retained(input);signal.throwIfAborted()
  if(!Array.isArray(retainedIds))throw Error('invalid retained identities')
  if(retainedIds.length>10000)return {state:'unavailable',reason:'limit'}
  if([...retainedIds].some(v=>!id(v)))throw Error('invalid retained identity')
  const retained=new Set(retainedIds),persisted=await ports.list(signal);signal.throwIfAborted();const attached=ports.attached()
  if(!Array.isArray(persisted)||!Array.isArray(attached))throw Error('invalid native directory')
  if(persisted.length>10000||attached.length>10000||input.references.length>10000)return {state:'unavailable',reason:'limit'}
  const nodes=new Map<string,Node>()
  const header=(h:SessionHeader)=>{if(!h||!id(h.id)||h.parentSession!==undefined&&!id(h.parentSession)||!Number.isSafeInteger(h.version)||h.version<1)throw Error('invalid native metadata')}
  for(const row of persisted){
   header(row.header)
   if(nodes.has(row.header.id)||typeof row.revision!=='string'||!row.revision||row.sizeBytes!==undefined&&!count(row.sizeBytes)||row.eventCount!==undefined&&!count(row.eventCount))throw Error('invalid stored observation')
   const copy=structuredClone(row);nodes.set(row.header.id,{header:copy.header,stored:copy,attached:false})
  }
  const liveIds=new Set<string>()
  for(const row of attached){
   header(row.header);if(liveIds.has(row.header.id))throw Error('duplicate live identity');liveIds.add(row.header.id)
   const prior=nodes.get(row.header.id);if(prior&&!isDeepStrictEqual(headerIdentity(prior.header),headerIdentity(row.header)))throw Error('native identity changed')
   nodes.set(row.header.id,{header:structuredClone(row.header),...prior?.stored?{stored:prior.stored}:{},attached:true})
  }
  if(nodes.size>10000)return {state:'unavailable',reason:'limit'}
  const direct=new Set([...references.values()].filter(r=>r.scopes.includes(input.scope)).map(r=>r.sessionId)),selected=new Set(direct),children=new Map<string,string[]>()
  for(const [sessionId,node]of nodes)if(node.header.origin==='subagent'&&node.header.parentSession){const rows=children.get(node.header.parentSession)??[];rows.push(sessionId);children.set(node.header.parentSession,rows)}
  const queue=[...direct]
  for(let i=0;i<queue.length;i++)for(const child of children.get(queue[i]!)??[])if(!selected.has(child)){selected.add(child);queue.push(child)}
  if(selected.size>10000)return {state:'unavailable',reason:'limit'}
  type Ownership={state:'team'|'shared'|'unresolved';ancestors:string[];evidence:unknown[];protectedBy:unknown[]}
  const ownership=new Map<string,Ownership>()
  for(const sessionId of selected){
   const scopes=new Set<string>(),seen=new Set<string>(),ancestors:string[]=[],evidence:unknown[]=[];let cursor:string|undefined=sessionId,unresolved=false
   while(cursor){
    signal.throwIfAborted()
    if(seen.size>=128)return {state:'unavailable',reason:'limit'}
    if(seen.has(cursor)){unresolved=true;break}seen.add(cursor)
    const reference=references.get(cursor),node=nodes.get(cursor)
    if(reference){for(const scope of reference.scopes)scopes.add(scope);unresolved||=reference.unresolved}
    // 个人助手及他人公共会话预约具有独立生命周期，不能因一次业务交办而被团队认领。
    if(retained.has(cursor))scopes.add('general')
    evidence.push([cursor,reference?.referenceHash??null,node?digest(headerIdentity(node.header)):null,retained.has(cursor)])
    if(node?.header.origin!=='subagent')break
    const parent=node.header.parentSession
    if(!parent||!nodes.has(parent)){unresolved=true;break}
    ancestors.push(parent);cursor=parent
   }
   if(!scopes.has(input.scope))unresolved=true
   ownership.set(sessionId,{state:[...scopes].some(scope=>scope!==input.scope)?'shared':unresolved?'unresolved':'team',ancestors,evidence,protectedBy:[]})
  }
  // 保留子会话不能留下已删除的原生父链；共享或不明分支同时约束其所依赖的父会话。
  const protectedRoots=[...ownership].filter(([,row])=>row.state!=='team').map(([id,row])=>({id,state:row.state,ancestors:row.ancestors,evidenceHash:digest(row.evidence)})).sort((a,b)=>a.id<b.id?-1:a.id>b.id?1:0)
  for(const row of protectedRoots)for(const ancestor of row.ancestors){const parent=ownership.get(ancestor);if(parent){parent.protectedBy.push([row.id,row.state,row.evidenceHash]);if(row.state==='shared'||parent.state==='team')parent.state=row.state}}
  const value={state:'observed' as const,direct:direct.size,descendants:selected.size-direct.size,shared:0,unresolved:0,stored:0,attached:0,missing:0,unsupported:0,bytes:0,unknownBytes:0,independentForks:0,evidenceHash:''},facts:unknown[]=[],targets:TeamPurgeNativeSelectionTarget[]=[]
  for(const sessionId of [...selected].sort()){
   signal.throwIfAborted();const node=nodes.get(sessionId),reference=ownership.get(sessionId)!,stored=node?.stored
   if(reference.state!=='team')value[reference.state]++
   const state=node?.attached?'attached':stored?'stored':'missing';value[state]++
   if(node&&(node.header.version!==4||stored&&stored.formatStatus!=='current'))value.unsupported++
   if(stored?.sizeBytes!==undefined)value.bytes+=stored.sizeBytes;else value.unknownBytes++
   const referenceHash=digest({scope:input.scope,sessionId,state:reference.state,evidence:reference.evidence,protectedBy:reference.protectedBy})
   targets.push({...node,sessionId,ownership:reference.state,referenceHash,attached:node?.attached??false,depth:reference.ancestors.length})
   facts.push([sessionId,referenceHash,state,stored?{revision:stored.revision,format:stored.formatStatus??null,events:stored.eventCount??null,bytes:stored.sizeBytes??null}:null])
  }
  const forks=[...nodes].filter(([sessionId,node])=>!selected.has(sessionId)&&node.header.origin!=='subagent'&&node.header.parentSession&&selected.has(node.header.parentSession)).map(([sessionId,node])=>[sessionId,digest(headerIdentity(node.header))]).sort(([a],[b])=>a!<b!?-1:a!>b!?1:0)
  value.independentForks=forks.length;value.evidenceHash=digest({scope:input.scope,facts,forks});signal.throwIfAborted()
  const inventory=readTeamPurgeNativeInventory(value) as Extract<TeamPurgeNativeInventory,{state:'observed'}>
  return freeze({state:'observed',inventory,targets,ownershipHash:digest({scope:input.scope,targets:targets.map(row=>[row.sessionId,row.referenceHash]),forks})})
 }catch(error){signal.throwIfAborted();return {state:'unavailable',reason:'read-failed'}}
}
