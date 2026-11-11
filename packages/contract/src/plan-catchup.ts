import {WorkError} from './work-error.ts'
import {isRecord} from './resources.ts'
import {isScheduledOccurrenceId} from './plan-schedule.ts'
import {workTaskStates,type WorkTask} from './tasks.ts'
import {taskRunStates,type TaskRunState} from './task-run-submission.ts'

export type PlanCatchupLimits={maxTokens:number;maxGoalRounds:number;maxElapsedMs:number;maxConcurrent:number}
export type PlanCatchupRequest={planId:string;kind:'schedule'|'event';fromAt:string;throughAt:string;limit:number;limits:PlanCatchupLimits}
export type PlanCatchupCandidate={
 key:string;boundaryId:string;configVersion:number;occurrenceId:string;scheduledAt:string;eventId:string|null
 state:'available'|'already-created'|'configuration-changed'|'source-unavailable';claimId:string|null
}
export type PlanCatchupPreview={
 planId:string;planTitle:string;planVersion:number;configVersion:number;request:PlanCatchupRequest
 items:PlanCatchupCandidate[];hasMore:boolean;previewHash:string
}
export type PlanCatchupConfirm={requestId:string;request:PlanCatchupRequest;previewHash:string;selectedKeys:string[]}
export type PlanCatchupReceipt={id:string;ownerId:string;planId:string;planVersion:number;configVersion:number;requestId:string;createdAt:string;limits:PlanCatchupLimits;items:(Omit<PlanCatchupCandidate,'state'|'claimId'>&{claimId:string})[]}
export type PlanCatchupAttempt={phase:'dispatch'|'execute';at:string;code:string|null}
export type PlanCatchupProgress={receipt:PlanCatchupReceipt;items:{claimId:string;task:{id:string;state:WorkTask['state']}|null;run:{id:string;state:TaskRunState}|null;invalidated:boolean;failure:PlanCatchupAttempt|null}[]}
export type PlanCatchupHistoryCursor={id:string;createdAt:string}
export type PlanCatchupHistory={items:(PlanCatchupHistoryCursor&{count:number})[];cursor:PlanCatchupHistoryCursor|null}

const invalid=()=>new WorkError('teloa/invalid-input','补跑需要明确的时间范围、次数和有限资源上限。')
const uuid=(v:unknown):v is string=>typeof v==='string'&&/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(v)
const hash=(v:unknown):v is string=>typeof v==='string'&&/^[0-9a-f]{64}$/.test(v)
const stamp=(v:unknown):v is string=>typeof v==='string'&&/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(v)&&Number.isFinite(Date.parse(v))&&new Date(v).toISOString()===v
const positive=(v:unknown):v is number=>Number.isSafeInteger(v)&&Number(v)>0
const exact=(v:unknown,keys:readonly string[]):Record<string,unknown>=>{if(!isRecord(v)||Object.keys(v).length!==keys.length||Object.keys(v).some(k=>!keys.includes(k)))throw invalid();return v}

export function readPlanCatchupLimits(value:unknown):PlanCatchupLimits{
 const row=exact(value,['maxTokens','maxGoalRounds','maxElapsedMs','maxConcurrent'])
 if(!positive(row.maxTokens)||!positive(row.maxGoalRounds)||!positive(row.maxElapsedMs)||!positive(row.maxConcurrent)||row.maxConcurrent>100)throw invalid()
 return {maxTokens:row.maxTokens,maxGoalRounds:row.maxGoalRounds,maxElapsedMs:row.maxElapsedMs,maxConcurrent:row.maxConcurrent}
}
export function readPlanCatchupRequest(value:unknown):PlanCatchupRequest{
 const row=exact(value,['planId','kind','fromAt','throughAt','limit','limits']),limits=readPlanCatchupLimits(row.limits)
 if(!uuid(row.planId)||row.kind!=='schedule'&&row.kind!=='event'||!stamp(row.fromAt)||!stamp(row.throughAt)||row.fromAt>row.throughAt||!positive(row.limit)||row.limit>100||limits.maxConcurrent>row.limit)throw invalid()
 return {planId:row.planId,kind:row.kind,fromAt:row.fromAt,throughAt:row.throughAt,limit:row.limit,limits}
}
export function readPlanCatchupCandidate(value:unknown):PlanCatchupCandidate{
 const row=exact(value,['key','boundaryId','configVersion','occurrenceId','scheduledAt','eventId','state','claimId'])
 if(!hash(row.key)||!uuid(row.boundaryId)||!positive(row.configVersion)||!stamp(row.scheduledAt)||row.eventId!==null&&!uuid(row.eventId)||row.claimId!==null&&!uuid(row.claimId)||!['available','already-created','configuration-changed','source-unavailable'].includes(String(row.state)))throw invalid()
 if(row.eventId===null?!isScheduledOccurrenceId(row.occurrenceId):row.occurrenceId!=='event:'+row.eventId)throw invalid()
 if(row.state==='already-created'?row.claimId===null:row.claimId!==null)throw invalid()
 return {key:row.key,boundaryId:row.boundaryId,configVersion:row.configVersion,occurrenceId:row.occurrenceId as string,scheduledAt:row.scheduledAt,eventId:row.eventId as string|null,state:row.state as PlanCatchupCandidate['state'],claimId:row.claimId as string|null}
}
export function readPlanCatchupPreview(value:unknown):PlanCatchupPreview{
 const row=exact(value,['planId','planTitle','planVersion','configVersion','request','items','hasMore','previewHash']),request=readPlanCatchupRequest(row.request)
 if(row.planId!==request.planId||typeof row.planTitle!=='string'||!row.planTitle.trim()||row.planTitle.length>1000||!positive(row.planVersion)||!positive(row.configVersion)||row.configVersion>row.planVersion||!Array.isArray(row.items)||row.items.length>request.limit||typeof row.hasMore!=='boolean'||!hash(row.previewHash))throw invalid()
 const items=row.items.map(readPlanCatchupCandidate)
 if(new Set(items.map(i=>i.key)).size!==items.length||items.some(i=>i.scheduledAt<request.fromAt||i.scheduledAt>request.throughAt||(request.kind==='event')!==(i.eventId!==null)||i.state==='available'&&(i.configVersion!==row.configVersion||i.claimId!==null)))throw invalid()
 return {planId:request.planId,planTitle:row.planTitle,planVersion:row.planVersion,configVersion:row.configVersion,request,items,hasMore:row.hasMore,previewHash:row.previewHash}
}
export function readPlanCatchupConfirm(value:unknown):PlanCatchupConfirm{
 const row=exact(value,['requestId','request','previewHash','selectedKeys']),request=readPlanCatchupRequest(row.request)
 if(!uuid(row.requestId)||!hash(row.previewHash)||!Array.isArray(row.selectedKeys)||!row.selectedKeys.length||row.selectedKeys.length>request.limit||row.selectedKeys.some(v=>!hash(v))||new Set(row.selectedKeys).size!==row.selectedKeys.length)throw invalid()
 return {requestId:row.requestId,request,previewHash:row.previewHash,selectedKeys:[...row.selectedKeys].sort() as string[]}
}
export function readPlanCatchupReceiptItem(value:unknown):PlanCatchupReceipt['items'][number]{
 const row=exact(value,['key','boundaryId','configVersion','occurrenceId','scheduledAt','eventId','claimId']),{state,...item}=readPlanCatchupCandidate({...row,state:'already-created'})
 return {...item,claimId:item.claimId!}
}
export function readPlanCatchupReceipt(value:unknown):PlanCatchupReceipt{
 const row=exact(value,['id','ownerId','planId','planVersion','configVersion','requestId','createdAt','limits','items']),limits=readPlanCatchupLimits(row.limits)
 if(!uuid(row.id)||typeof row.ownerId!=='string'||!row.ownerId.trim()||row.ownerId.length>128||!uuid(row.planId)||!positive(row.planVersion)||!positive(row.configVersion)||row.configVersion>row.planVersion||!uuid(row.requestId)||!stamp(row.createdAt)||!Array.isArray(row.items)||!row.items.length||row.items.length>100)throw invalid()
 const items=row.items.map(readPlanCatchupReceiptItem)
 if(new Set(items.map(i=>i.key)).size!==items.length||new Set(items.map(i=>i.claimId)).size!==items.length||items.some(i=>i.configVersion!==row.configVersion))throw invalid()
 return {id:row.id,ownerId:row.ownerId,planId:row.planId,planVersion:row.planVersion,configVersion:row.configVersion,requestId:row.requestId,createdAt:row.createdAt,limits,items}
}
export function readPlanCatchupLookup(value:unknown):{planId:string;batchId:string}{const row=exact(value,['planId','batchId']);if(!uuid(row.planId)||!uuid(row.batchId))throw invalid();return {planId:row.planId,batchId:row.batchId}}
function historyCursor(value:unknown):PlanCatchupHistoryCursor{const row=exact(value,['id','createdAt']);if(!uuid(row.id)||!stamp(row.createdAt))throw invalid();return {id:row.id,createdAt:row.createdAt}}
export function readPlanCatchupHistoryInput(value:unknown):{planId:string;cursor:PlanCatchupHistoryCursor|null}{const row=exact(value,['planId','cursor']);if(!uuid(row.planId))throw invalid();return {planId:row.planId,cursor:row.cursor===null?null:historyCursor(row.cursor)}}
export function readPlanCatchupHistory(value:unknown):PlanCatchupHistory{
 const row=exact(value,['items','cursor']);if(!Array.isArray(row.items)||row.items.length>20)throw invalid()
 const items=row.items.map(v=>{const r=exact(v,['id','createdAt','count']),key=historyCursor({id:r.id,createdAt:r.createdAt});if(!positive(r.count)||r.count>100)throw invalid();return {...key,count:r.count}})
 const cursor=row.cursor===null?null:historyCursor(row.cursor)
 if(new Set(items.map(i=>i.id)).size!==items.length||cursor&&(!items.length||cursor.id!==items.at(-1)!.id||cursor.createdAt!==items.at(-1)!.createdAt))throw invalid()
 return {items,cursor}
}
export function readPlanCatchupAttempt(value:unknown):PlanCatchupAttempt{
 const {phase,at,code}=exact(value,['phase','at','code'])
 if((phase!=='dispatch'&&phase!=='execute')||!stamp(at)||(code!==null&&(typeof code!=='string'||code.length>100||!/^teloa\/[a-z0-9][a-z0-9.-]*$/.test(code))))throw invalid()
 return {phase,at,code}
}

export function readPlanCatchupProgress(value:unknown):PlanCatchupProgress{
 const row=exact(value,['receipt','items']),receipt=readPlanCatchupReceipt(row.receipt)
 if(!Array.isArray(row.items)||row.items.length!==receipt.items.length)throw invalid()
 const items=row.items.map(value=>{
  const r=exact(value,['claimId','task','run','invalidated','failure']);if(!uuid(r.claimId)||typeof r.invalidated!=='boolean')throw invalid()
  let task:PlanCatchupProgress['items'][number]['task']=null,run:PlanCatchupProgress['items'][number]['run']=null
  if(r.task!==null){const t=exact(r.task,['id','state']);if(!uuid(t.id)||!workTaskStates.includes(t.state as WorkTask['state']))throw invalid();task={id:t.id,state:t.state as WorkTask['state']}}
  if(r.run!==null){const v=exact(r.run,['id','state']);if(!task||!uuid(v.id)||!taskRunStates.includes(v.state as TaskRunState))throw invalid();run={id:v.id,state:v.state as TaskRunState}}
  if(task&&r.invalidated)throw invalid()
  const failure=r.failure===null?null:readPlanCatchupAttempt(r.failure)
  if(failure&&(failure.code===null||(failure.phase==='dispatch'?task!==null:task===null)))throw invalid()
  return {claimId:r.claimId,task,run,invalidated:r.invalidated,failure}
 })
 if(new Set(items.map(i=>i.claimId)).size!==items.length||items.some((i,index)=>i.claimId!==receipt.items[index]!.claimId))throw invalid()
 return {receipt,items}
}
