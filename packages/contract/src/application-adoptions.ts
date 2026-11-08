import {WorkError} from './work-error.ts'
import {isRecord,resourceId} from './resources.ts'
import {isBusinessScopeKey} from './business-scopes.ts'
import {readApplicationDefinition,type ApplicationDefinition} from './application-definition.ts'
import {applicationKey} from './application-access.ts'
import {industryUpdateCanonical as canonical} from './industry-update-compare.ts'

export type ApplicationAdoptionItem={loadId:string;itemInstanceId:string}
/** 只保存固定定义的来源；连接、账号与操作许可不随采用记录迁移。 */
export type ApplicationAdoptionResource={contentId:string;contentHash:string;resourceId:string;libraryEntryId:string|null;definition:ApplicationDefinition}
export type ApplicationAdoptionChoice=ApplicationAdoptionItem&{libraryEntryId:string|null}
export type ApplicationAdoptionSource={kind:'select';changes:ApplicationAdoptionChoice[]}|{kind:'restore';requestId:string}
export type ApplicationAdoptionState=ApplicationAdoptionItem&{scope:string;teamTitle:string;title:string;revision:number;original:ApplicationAdoptionResource;current:ApplicationAdoptionResource}
export type ApplicationAdoptionEffect=ApplicationAdoptionState&{target:ApplicationAdoptionResource;employees:{roleId:string;name:string;version:number;ready:boolean}[];stateHash:string}
export type ApplicationAdoptionPreview={ownerId:string;source:ApplicationAdoptionSource;changes:ApplicationAdoptionEffect[];impactDigest:string}
export type ApplicationAdoptionCommand={requestId:string;source:ApplicationAdoptionSource;expectedImpactDigest:string}
export type ApplicationAdoptionReceipt={ownerId:string;requestId:string;preview:ApplicationAdoptionPreview;results:(ApplicationAdoptionItem&{revision:number})[];createdAt:string}
export type TeamConfigurationApplicationAdoption=ApplicationAdoptionItem&{target:ApplicationAdoptionResource}
export const applicationAdoptionKey=(v:ApplicationAdoptionItem)=>v.loadId+':'+v.itemInstanceId
const bad=()=>new WorkError('teloa/invalid-input','应用版本采用记录或请求不完整。')
const uuid=(v:unknown):v is string=>resourceId(v)&&v===v.toLowerCase()
const hash=(v:unknown):v is string=>typeof v==='string'&&/^[a-f0-9]{64}$/.test(v)
const revision=(v:unknown):v is number=>Number.isSafeInteger(v)&&Number(v)>=0&&Number(v)<=2147483647
const text=(v:unknown):v is string=>typeof v==='string'&&!!v.trim()&&v.length<=1000
function exact(v:unknown,keys:readonly string[]){if(!isRecord(v)||Object.keys(v).length!==keys.length||keys.some(k=>!Object.hasOwn(v,k)))throw bad();return v}
function item(v:Record<string,unknown>):ApplicationAdoptionItem{if(!uuid(v.loadId)||!uuid(v.itemInstanceId))throw bad();return {loadId:v.loadId,itemInstanceId:v.itemInstanceId}}
function changes<T extends ApplicationAdoptionItem>(v:unknown,read:(v:unknown)=>T):T[]{if(!Array.isArray(v)||!v.length||v.length>100)throw bad();const result=v.map(read).sort((a,b)=>applicationAdoptionKey(a).localeCompare(applicationAdoptionKey(b)));if(new Set(result.map(applicationAdoptionKey)).size!==result.length)throw bad();return result}
export function readApplicationAdoptionResource(value:unknown):ApplicationAdoptionResource{
 const r=exact(value,['contentId','contentHash','resourceId','libraryEntryId','definition']);if(!uuid(r.contentId)||!hash(r.contentHash)||typeof r.resourceId!=='string'||!/^[a-zA-Z0-9][a-zA-Z0-9-]{0,119}$/.test(r.resourceId)||r.libraryEntryId!==null&&!uuid(r.libraryEntryId))throw bad()
 return {contentId:r.contentId,contentHash:r.contentHash,resourceId:r.resourceId,libraryEntryId:r.libraryEntryId as string|null,definition:readApplicationDefinition(r.definition)}
}
export function readApplicationAdoptionSource(value:unknown):ApplicationAdoptionSource{
 if(isRecord(value)&&value.kind==='restore'){const r=exact(value,['kind','requestId']);if(!uuid(r.requestId))throw bad();return {kind:'restore',requestId:r.requestId}}
 const r=exact(value,['kind','changes']);if(r.kind!=='select')throw bad();return {kind:'select',changes:changes(r.changes,v=>{const c=exact(v,['loadId','itemInstanceId','libraryEntryId']);if(c.libraryEntryId!==null&&!uuid(c.libraryEntryId))throw bad();return {...item(c),libraryEntryId:c.libraryEntryId as string|null}})}
}
export function readApplicationAdoptionCommand(value:unknown):ApplicationAdoptionCommand{const r=exact(value,['requestId','source','expectedImpactDigest']);if(!uuid(r.requestId)||!hash(r.expectedImpactDigest))throw bad();return {requestId:r.requestId,source:readApplicationAdoptionSource(r.source),expectedImpactDigest:r.expectedImpactDigest}}
const stateKeys=['loadId','itemInstanceId','scope','teamTitle','title','revision','original','current'] as const
function state(r:Record<string,unknown>):ApplicationAdoptionState{
 if(!isBusinessScopeKey(r.scope)||!text(r.teamTitle)||!text(r.title)||!revision(r.revision))throw bad()
 const original=readApplicationAdoptionResource(r.original),current=readApplicationAdoptionResource(r.current);if(applicationKey(original.definition)!==applicationKey(current.definition))throw bad()
 return {...item(r),scope:r.scope,teamTitle:r.teamTitle,title:r.title,revision:r.revision,original,current}
}
export function readApplicationAdoptionState(value:unknown):ApplicationAdoptionState{return state(exact(value,stateKeys))}
export function readApplicationAdoptionEmployees(value:unknown):ApplicationAdoptionEffect['employees']{
 if(!Array.isArray(value)||value.length>10000)throw bad()
 const employees=value.map(v=>{const e=exact(v,['roleId','name','version','ready']);if(!uuid(e.roleId)||!text(e.name)||!revision(e.version)||!e.version||typeof e.ready!=='boolean')throw bad();return {roleId:e.roleId,name:e.name,version:e.version,ready:e.ready}}).sort((a,b)=>a.roleId.localeCompare(b.roleId))
 if(new Set(employees.map(e=>e.roleId)).size!==employees.length)throw bad();return employees
}
export function readApplicationAdoptionEffect(value:unknown):ApplicationAdoptionEffect{
  const row=exact(value,[...stateKeys,'target','employees','stateHash']),s=state(row),target=readApplicationAdoptionResource(row.target)
  if(applicationKey(s.original.definition)!==applicationKey(target.definition)||canonical(s.current)===canonical(target)||!hash(row.stateHash)||!Array.isArray(row.employees)||row.employees.length>10000)throw bad()
  const employees=readApplicationAdoptionEmployees(row.employees)
  return {...s,target,employees,stateHash:row.stateHash}
}
export function readApplicationAdoptionPreview(value:unknown):ApplicationAdoptionPreview{
 const r=exact(value,['ownerId','source','changes','impactDigest']);if(!text(r.ownerId)||!hash(r.impactDigest))throw bad()
 const source=readApplicationAdoptionSource(r.source),rows=changes(r.changes,readApplicationAdoptionEffect)
 if(source.kind==='select'&&(source.changes.length!==rows.length||source.changes.some((c,i)=>applicationAdoptionKey(c)!==applicationAdoptionKey(rows[i]!)||(c.libraryEntryId===null?canonical(rows[i]!.target)!==canonical(rows[i]!.original):c.libraryEntryId!==rows[i]!.target.libraryEntryId))))throw bad()
 return {ownerId:r.ownerId,source,changes:rows,impactDigest:r.impactDigest}
}
export function readApplicationAdoptionReceipt(value:unknown):ApplicationAdoptionReceipt{
 const r=exact(value,['ownerId','requestId','preview','results','createdAt']),preview=readApplicationAdoptionPreview(r.preview)
 if(r.ownerId!==preview.ownerId||!uuid(r.requestId)||typeof r.createdAt!=='string'||!Number.isFinite(Date.parse(r.createdAt))||new Date(r.createdAt).toISOString()!==r.createdAt||!Array.isArray(r.results)||r.results.length!==preview.changes.length)throw bad()
 const results=r.results.map((v,i)=>{const row=exact(v,['loadId','itemInstanceId','revision']),key=item(row);if(applicationAdoptionKey(key)!==applicationAdoptionKey(preview.changes[i]!)||row.revision!==preview.changes[i]!.revision+1||!revision(row.revision))throw bad();return {...key,revision:row.revision}})
 return {ownerId:r.ownerId as string,requestId:r.requestId,preview,results,createdAt:r.createdAt}
}
export function readApplicationAdoptionDirectory(value:unknown):{items:ApplicationAdoptionState[]}{const r=exact(value,['items']);if(!Array.isArray(r.items)||r.items.length>500)throw bad();const items=r.items.map(readApplicationAdoptionState);if(new Set(items.map(applicationAdoptionKey)).size!==items.length)throw bad();return {items}}
export function readApplicationAdoptionCandidates(value:unknown):{items:ApplicationAdoptionResource[];nextCursor:string|null}{const r=exact(value,['items','nextCursor']);if(!Array.isArray(r.items)||r.items.length>100||r.nextCursor!==null&&!uuid(r.nextCursor))throw bad();const items=r.items.map(readApplicationAdoptionResource);if(items.some(i=>!i.libraryEntryId)||new Set(items.map(i=>i.libraryEntryId)).size!==items.length)throw bad();return {items,nextCursor:r.nextCursor as string|null}}
export function readApplicationAdoptionHistory(value:unknown):{items:ApplicationAdoptionReceipt[];nextBefore:string|null}{const r=exact(value,['items','nextBefore']);if(!Array.isArray(r.items)||r.items.length>20||r.nextBefore!==null&&!uuid(r.nextBefore))throw bad();const items=r.items.map(readApplicationAdoptionReceipt);if(new Set(items.map(i=>i.requestId)).size!==items.length||r.nextBefore!==null&&(items.length!==20||r.nextBefore!==items.at(-1)!.requestId))throw bad();return {items,nextBefore:r.nextBefore as string|null}}
export function readTeamConfigurationApplicationAdoptions(value:unknown,packages:readonly {loadId:string;items:readonly {instanceId:string;kind:string;skipped:boolean}[]}[]):TeamConfigurationApplicationAdoption[]{
 if(!Array.isArray(value)||value.length>50000)throw bad();const allowed=new Set(packages.flatMap(p=>p.items.filter(i=>i.kind==='application'&&!i.skipped).map(i=>applicationAdoptionKey({loadId:p.loadId,itemInstanceId:i.instanceId}))))
 const rows=value.map(v=>{const r=exact(v,['loadId','itemInstanceId','target']),key=item(r);if(!allowed.has(applicationAdoptionKey(key)))throw bad();return {...key,target:readApplicationAdoptionResource(r.target)}}).sort((a,b)=>applicationAdoptionKey(a).localeCompare(applicationAdoptionKey(b)))
 if(new Set(rows.map(applicationAdoptionKey)).size!==rows.length)throw bad();return rows
}
