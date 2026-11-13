import {WorkError} from './work-error.ts'
import {isRecord} from './resources.ts'
import {isBusinessScopeKey} from './business-scopes.ts'

/** 清除盘点是只读事实，不是清除授权，也不代表外部会话和文件已删除。 */
export const teamPurgeAreas=['loads','employees','tasks','task-runs','plans','projects','groups','business-records','artifacts','method-drafts','security-actions','employee-memories','employee-logs','project-context','knowledge','knowledge-sources','native-links'] as const
export const teamPurgeRetainedAreas=['shared-employees','shared-knowledge','shared-knowledge-sources','shared-memories','shared-logs','skill-installations','application-connections','application-credentials','published-copies','method-references','security-references'] as const
export type TeamPurgeArea=typeof teamPurgeAreas[number]
export type TeamPurgeRetainedArea=typeof teamPurgeRetainedAreas[number]
export type TeamPurgeCount<K extends string>={kind:K;count:number}
export type TeamPurgeRecoveryPoint={version:number;hash:string;createdAt:string}
/** 只盘点目录和归属证据，不读取会话正文、不颁发删除许可。 */
export type TeamPurgeNativeInventory=
 |{state:'unavailable';reason:'not-connected'|'read-failed'|'limit'}
 |{state:'observed';direct:number;descendants:number;shared:number;unresolved:number;stored:number;attached:number;missing:number;unsupported:number;bytes:number;unknownBytes:number;independentForks:number;evidenceHash:string}
export type TeamPurgeImpact={
 ownerId:string;scope:string;title:string;archiveRequestId:string;archivedAt:string
 affected:TeamPurgeCount<TeamPurgeArea>[];retained:TeamPurgeCount<TeamPurgeRetainedArea>[]
 recoveryPoints:{total:number;items:TeamPurgeRecoveryPoint[]}
 references:{projectShares:number;otherTeamRecoveryPoints:number}
 pending:{activeLoads:number;openTasks:number;openRuns:number;nativeInputs:number;dataSyncs:number;securityActions:number}
 externalChecks:readonly ['native-store','managed-files']
 native:TeamPurgeNativeInventory
 evidenceHash:string;impactHash:string
}
export const teamPurgeOwnerEndpoints=['team-work/purge/status','team-work/purge/confirm'] as const
export type TeamPurgeRequest={requestId:string;scope:string;archiveRequestId:string;impactHash:string}
export type TeamPurgeReceipt={scope:string;requestId:string;state:'completed';completedAt:string}
export type TeamPurgeStatus=(TeamPurgeRequest&{state:'reserved'|'started'})|TeamPurgeReceipt|null
const bad=()=>new WorkError('teloa/invalid-input','团队清除影响记录不完整。')
const hash=(v:unknown):v is string=>typeof v==='string'&&/^[a-f0-9]{64}$/.test(v)
const uuid=(v:unknown):v is string=>typeof v==='string'&&/^[a-f0-9]{8}-[a-f0-9]{4}-[1-8][a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/.test(v)
const count=(v:unknown):v is number=>Number.isSafeInteger(v)&&Number(v)>=0
const stamp=(v:unknown):v is string=>typeof v==='string'&&Number.isFinite(Date.parse(v))&&new Date(v).toISOString()===v
function exact(v:unknown,keys:readonly string[]){if(!isRecord(v)||Object.keys(v).length!==keys.length||keys.some(k=>!Object.hasOwn(v,k)))throw bad();return v}
function counts<K extends string>(v:unknown,keys:readonly K[]):TeamPurgeCount<K>[]{if(!Array.isArray(v)||v.length!==keys.length)throw bad();return keys.map((key,i)=>{const r=exact(v[i],['kind','count']);if(r.kind!==key||!count(r.count))throw bad();return {kind:key,count:r.count}})}
export function readTeamPurgeNativeInventory(value:unknown):TeamPurgeNativeInventory{
 if(isRecord(value)&&value.state==='unavailable'){const r=exact(value,['state','reason']);if(!['not-connected','read-failed','limit'].includes(String(r.reason)))throw bad();return {state:'unavailable',reason:r.reason as 'not-connected'|'read-failed'|'limit'}}
 const keys=['direct','descendants','shared','unresolved','stored','attached','missing','unsupported','bytes','unknownBytes','independentForks'] as const
 const r=exact(value,['state',...keys,'evidenceHash'])
 if(r.state!=='observed'||keys.some(k=>!count(r[k]))||!hash(r.evidenceHash))throw bad()
 const total=Number(r.direct)+Number(r.descendants)
 if(!count(total)||Number(r.stored)+Number(r.attached)+Number(r.missing)!==total||Number(r.shared)+Number(r.unresolved)>total||['unsupported','unknownBytes'].some(k=>Number(r[k])>total)||Number(r.unsupported)>total-Number(r.missing))throw bad()
 return {state:'observed',...Object.fromEntries(keys.map(k=>[k,r[k]])),evidenceHash:r.evidenceHash} as TeamPurgeNativeInventory
}
export function readTeamPurgeImpactRequest(value:unknown):{scope:string}{const r=exact(value,['scope']);if(!isBusinessScopeKey(r.scope)||r.scope==='general')throw bad();return {scope:r.scope}}
export function readTeamPurgeRequest(input:unknown):TeamPurgeRequest{
 const r=exact(input,['requestId','scope','archiveRequestId','impactHash']),{scope}=readTeamPurgeImpactRequest({scope:r.scope})
 if(!uuid(r.requestId)||!uuid(r.archiveRequestId)||!hash(r.impactHash))throw bad()
 return {scope,requestId:r.requestId,archiveRequestId:r.archiveRequestId,impactHash:r.impactHash}
}
export function readTeamPurgeStatus(input:unknown):TeamPurgeStatus{
 if(input===null)return null
 if(!isRecord(input))throw bad()
 const {state,...r}=input
 if(state==='reserved'||state==='started')return {...readTeamPurgeRequest(r),state}
 const receipt=exact(r,['scope','requestId','completedAt']),{scope}=readTeamPurgeImpactRequest({scope:receipt.scope})
 if(state!=='completed'||!uuid(receipt.requestId)||!stamp(receipt.completedAt))throw bad()
 return {scope,requestId:receipt.requestId,state,completedAt:receipt.completedAt}
}
export function readTeamPurgeImpact(value:unknown):TeamPurgeImpact{
 const r=exact(value,['ownerId','scope','title','archiveRequestId','archivedAt','affected','retained','recoveryPoints','references','pending','externalChecks','native','evidenceHash','impactHash']),{scope}=readTeamPurgeImpactRequest({scope:r.scope})
 if(typeof r.ownerId!=='string'||!r.ownerId.trim()||r.ownerId.length>128||typeof r.title!=='string'||!r.title.trim()||r.title.length>80||!uuid(r.archiveRequestId)||!stamp(r.archivedAt)||!hash(r.evidenceHash)||!hash(r.impactHash))throw bad()
 const recovery=exact(r.recoveryPoints,['total','items']);if(!count(recovery.total)||!Array.isArray(recovery.items)||recovery.items.length!==Math.min(recovery.total,20))throw bad()
 const items=recovery.items.map((v,i)=>{const p=exact(v,['version','hash','createdAt']);if(!Number.isSafeInteger(p.version)||Number(p.version)<1||!hash(p.hash)||!stamp(p.createdAt)||i>0&&Number((recovery.items as Record<string,unknown>[])[i-1]!.version)<=Number(p.version))throw bad();return {version:Number(p.version),hash:p.hash,createdAt:p.createdAt}})
 const references=exact(r.references,['projectShares','otherTeamRecoveryPoints']),pending=exact(r.pending,['activeLoads','openTasks','openRuns','nativeInputs','dataSyncs','securityActions'])
 if(Object.values(references).some(v=>!count(v))||Object.values(pending).some(v=>!count(v))||!Array.isArray(r.externalChecks)||r.externalChecks.length!==2||r.externalChecks[0]!=='native-store'||r.externalChecks[1]!=='managed-files')throw bad()
 const affected=counts(r.affected,teamPurgeAreas),retained=counts(r.retained,teamPurgeRetainedAreas)
 const native=readTeamPurgeNativeInventory(r.native)
 if(native.state==='observed'&&native.direct!==affected.find(row=>row.kind==='native-links')!.count)throw bad()
 for(const [pendingKey,area] of [['activeLoads','loads'],['openTasks','tasks'],['openRuns','task-runs'],['securityActions','security-actions']] as const)if(Number(pending[pendingKey])>affected.find(row=>row.kind===area)!.count)throw bad()
 return {ownerId:r.ownerId,scope,title:r.title,archiveRequestId:r.archiveRequestId,archivedAt:r.archivedAt,affected,retained,recoveryPoints:{total:recovery.total,items},references:references as TeamPurgeImpact['references'],pending:pending as TeamPurgeImpact['pending'],externalChecks:['native-store','managed-files'],native,evidenceHash:r.evidenceHash,impactHash:r.impactHash}
}
