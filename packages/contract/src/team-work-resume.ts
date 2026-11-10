import {WorkError} from './work-error.ts'
import {isRecord} from './resources.ts'
import {isBusinessScopeKey} from './business-scopes.ts'

export type TeamWorkResumeRequest={scope:string}
export type TeamWorkResumeConfirm=TeamWorkResumeRequest&{requestId:string;previewHash:string}
export type TeamWorkResumeEmployee={id:string;name:string;version:number;state:'active'|'paused'|'retired'}
export type TeamWorkResumePlan={id:string;title:string;version:number;state:'active'|'paused'|'archived'}
export type TeamWorkResumeBlocker={kind:'team'|'employee'|'resource';id:string;title:string;message:string}
export type TeamWorkResumePreview={ownerId:string;scope:string;archiveRequestId:string;archiveLoadId:string;archivedAt:string;configurationHash:string;evidenceHash:string;loadIds:string[];employees:TeamWorkResumeEmployee[];plans:TeamWorkResumePlan[];blockers:TeamWorkResumeBlocker[];previewHash:string}
export type TeamWorkResumeReceipt={request:TeamWorkResumeConfirm;preview:TeamWorkResumePreview;resumedAt:string;receiptHash:string}
const bad=()=>new WorkError('teloa/invalid-input','团队恢复接单记录不完整。')
const uuid=(v:unknown):v is string=>typeof v==='string'&&/^[a-f0-9]{8}-[a-f0-9]{4}-[1-8][a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/.test(v)
const hash=(v:unknown):v is string=>typeof v==='string'&&/^[a-f0-9]{64}$/.test(v)
const text=(v:unknown,max:number):v is string=>typeof v==='string'&&!!v.trim()&&v.length<=max
const stamp=(v:unknown):v is string=>typeof v==='string'&&Number.isFinite(Date.parse(v))&&new Date(v).toISOString()===v
const version=(v:unknown)=>Number.isSafeInteger(v)&&Number(v)>0&&Number(v)<=2147483647
function exact(v:unknown,keys:readonly string[]){if(!isRecord(v)||Object.keys(v).length!==keys.length||keys.some(k=>!Object.hasOwn(v,k)))throw bad();return v}
function list<T>(v:unknown,max:number,read:(v:unknown)=>T,key:(v:T)=>string):T[]{if(!Array.isArray(v)||v.length>max)throw bad();const result=v.map(read);if(new Set(result.map(key)).size!==result.length)throw bad();return result}
export function readTeamWorkResumeRequest(value:unknown):TeamWorkResumeRequest{const row=exact(value,['scope']);if(!isBusinessScopeKey(row.scope)||row.scope==='general')throw bad();return {scope:row.scope}}
export function readTeamWorkResumeConfirm(value:unknown):TeamWorkResumeConfirm{const row=exact(value,['scope','requestId','previewHash']),request=readTeamWorkResumeRequest({scope:row.scope});if(!uuid(row.requestId)||!hash(row.previewHash))throw bad();return {...request,requestId:row.requestId,previewHash:row.previewHash}}
export function readTeamWorkResumePreview(value:unknown):TeamWorkResumePreview{
 const row=exact(value,['ownerId','scope','archiveRequestId','archiveLoadId','archivedAt','configurationHash','evidenceHash','loadIds','employees','plans','blockers','previewHash']),{scope}=readTeamWorkResumeRequest({scope:row.scope})
 if(!text(row.ownerId,128)||!uuid(row.archiveRequestId)||!uuid(row.archiveLoadId)||!stamp(row.archivedAt)||!hash(row.configurationHash)||!hash(row.evidenceHash)||!hash(row.previewHash))throw bad()
 const loadIds=list(row.loadIds,1000,v=>{if(!uuid(v))throw bad();return v},v=>v)
 const employees=list(row.employees,1000,v=>{const e=exact(v,['id','name','version','state']);if(!uuid(e.id)||!text(e.name,120)||!version(e.version)||!['active','paused','retired'].includes(String(e.state)))throw bad();return e as TeamWorkResumeEmployee},v=>v.id)
 const plans=list(row.plans,1000,v=>{const p=exact(v,['id','title','version','state']);if(!uuid(p.id)||!text(p.title,300)||!version(p.version)||!['active','paused','archived'].includes(String(p.state)))throw bad();return p as TeamWorkResumePlan},v=>v.id)
 const blockers=list(row.blockers,3000,v=>{const b=exact(v,['kind','id','title','message']);if(!['team','employee','resource'].includes(String(b.kind))||!text(b.title,300)||!text(b.message,2048)||(b.kind==='team'?b.id!==scope:!uuid(b.id))||b.kind==='employee'&&!employees.some(e=>e.id===b.id))throw bad();return b as TeamWorkResumeBlocker},v=>v.kind+':'+v.id)
 return {ownerId:row.ownerId,scope,archiveRequestId:row.archiveRequestId,archiveLoadId:row.archiveLoadId,archivedAt:row.archivedAt,configurationHash:row.configurationHash,evidenceHash:row.evidenceHash,loadIds,employees,plans,blockers,previewHash:row.previewHash}
}
export function readTeamWorkResumeReceipt(value:unknown):TeamWorkResumeReceipt{
 const row=exact(value,['request','preview','resumedAt','receiptHash']),request=readTeamWorkResumeConfirm(row.request),preview=readTeamWorkResumePreview(row.preview)
 if(request.scope!==preview.scope||request.previewHash!==preview.previewHash||preview.blockers.length||!preview.loadIds.length||!stamp(row.resumedAt)||row.resumedAt<preview.archivedAt||!hash(row.receiptHash))throw bad()
 return {request,preview,resumedAt:row.resumedAt,receiptHash:row.receiptHash}
}
