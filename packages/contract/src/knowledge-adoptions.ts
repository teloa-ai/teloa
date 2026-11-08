import {WorkError} from './work-error.ts'
import {isRecord,isWorkResource,resourceId,type WorkResource} from './resources.ts'
import {isBusinessScopeKey} from './business-scopes.ts'
import {industryUpdateCanonical} from './industry-update-compare.ts'

export type KnowledgeAdoptionItem={loadId:string;itemInstanceId:string}
export type KnowledgeAdoptionChoice=KnowledgeAdoptionItem&{targetResourceId:string}
export type KnowledgeAdoptionSource={kind:'select';changes:KnowledgeAdoptionChoice[]}|{kind:'restore';requestId:string}
export type KnowledgeAdoptionState=KnowledgeAdoptionItem&{scope:string;teamTitle:string;title:string;revision:number;original:WorkResource;current:WorkResource}
export type KnowledgeAdoptionDirectory={items:KnowledgeAdoptionState[];candidates:WorkResource[];versions:{resourceId:string;version:string}[];targets:(KnowledgeAdoptionItem&{resourceIds:string[]})[]}
export type KnowledgeAdoptionEmployee={roleId:string;name:string;originResourceId:string;currentResourceId:string;targetResourceId:string;action:'follow'|'preserve';selectionRevision:number}
export type KnowledgeAdoptionEffect=KnowledgeAdoptionState&{target:WorkResource;currentPublishedVersion:string;targetPublishedVersion:string;available:boolean;employees:KnowledgeAdoptionEmployee[];stateHash:string}
export type KnowledgeAdoptionPreview={ownerId:string;source:KnowledgeAdoptionSource;changes:KnowledgeAdoptionEffect[];impactDigest:string}
export type KnowledgeAdoptionCommand={requestId:string;source:KnowledgeAdoptionSource;expectedImpactDigest:string}
export type KnowledgeAdoptionReceipt={ownerId:string;requestId:string;preview:KnowledgeAdoptionPreview;results:(KnowledgeAdoptionItem&{revision:number})[];createdAt:string}
export const knowledgeAdoptionKey=(v:KnowledgeAdoptionItem)=>v.loadId+':'+v.itemInstanceId
const bad=()=>new WorkError('teloa/invalid-input','团队知识采用记录或请求不完整。')
const hash=(v:unknown):v is string=>typeof v==='string'&&/^[a-f0-9]{64}$/.test(v)
const revision=(v:unknown):v is number=>Number.isSafeInteger(v)&&Number(v)>=0&&Number(v)<=2147483647
const text=(v:unknown):v is string=>typeof v==='string'&&!!v.trim()&&v.length<=1000
const uuid=(v:unknown):v is string=>resourceId(v)&&v===v.toLowerCase()
const publishedVersion=(v:unknown):v is string=>typeof v==='string'&&v.length<=100&&/^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?(?:\+[0-9A-Za-z.-]+)?$/.test(v)
function exact(v:unknown,keys:readonly string[]){if(!isRecord(v)||Object.keys(v).length!==keys.length||keys.some(k=>!Object.hasOwn(v,k)))throw bad();return v}
function item(v:Record<string,unknown>):KnowledgeAdoptionItem{if(!uuid(v.loadId)||!uuid(v.itemInstanceId))throw bad();return {loadId:v.loadId,itemInstanceId:v.itemInstanceId}}
function rows<T extends KnowledgeAdoptionItem>(v:unknown,read:(v:unknown)=>T):T[]{if(!Array.isArray(v)||!v.length||v.length>100)throw bad();const values=v.map(read).sort((a,b)=>knowledgeAdoptionKey(a).localeCompare(knowledgeAdoptionKey(b)));if(new Set(values.map(knowledgeAdoptionKey)).size!==values.length)throw bad();return values}
export function readKnowledgeAdoptionSource(value:unknown):KnowledgeAdoptionSource{
 if(isRecord(value)&&value.kind==='restore'){const row=exact(value,['kind','requestId']);if(!uuid(row.requestId))throw bad();return {kind:'restore',requestId:row.requestId}}
 const row=exact(value,['kind','changes']);if(row.kind!=='select')throw bad()
 return {kind:'select',changes:rows(row.changes,v=>{const r=exact(v,['loadId','itemInstanceId','targetResourceId']);if(!uuid(r.targetResourceId))throw bad();return {...item(r),targetResourceId:r.targetResourceId}})}
}
export function readKnowledgeAdoptionCommand(value:unknown):KnowledgeAdoptionCommand{const row=exact(value,['requestId','source','expectedImpactDigest']);if(!uuid(row.requestId)||!hash(row.expectedImpactDigest))throw bad();return {requestId:row.requestId,source:readKnowledgeAdoptionSource(row.source),expectedImpactDigest:row.expectedImpactDigest}}
const stateKeys=['loadId','itemInstanceId','scope','teamTitle','title','revision','original','current'] as const
function state(row:Record<string,unknown>):KnowledgeAdoptionState{
 const target=item(row)
 if(!isBusinessScopeKey(row.scope)||!text(row.teamTitle)||!text(row.title)||!revision(row.revision)||!isWorkResource(row.original)||!isWorkResource(row.current)||row.current.ownerId!==row.original.ownerId||[row.current,row.original].some(r=>r.scopeIds.length!==1||r.scopeIds[0]!==row.scope))throw bad()
 return {...target,scope:row.scope,teamTitle:row.teamTitle,title:row.title,revision:row.revision,original:row.original,current:row.current}
}
export function readKnowledgeAdoptionState(value:unknown):KnowledgeAdoptionState{return state(exact(value,stateKeys))}
export function readKnowledgeAdoptionDirectory(value:unknown):KnowledgeAdoptionDirectory{
 const row=exact(value,['items','candidates','versions','targets'])
 if(!Array.isArray(row.items)||row.items.length>100||!Array.isArray(row.candidates)||row.candidates.length>1000||row.candidates.some(r=>!isWorkResource(r))||!Array.isArray(row.targets)||row.targets.length!==row.items.length)throw bad()
 const items=row.items.map(readKnowledgeAdoptionState),candidates=row.candidates as WorkResource[],byId=new Map(candidates.map(r=>[r.id,r])),byKey=new Map(items.map(r=>[knowledgeAdoptionKey(r),r]))
 if(byKey.size!==items.length||byId.size!==candidates.length)throw bad()
 if(!Array.isArray(row.versions)||row.versions.length!==candidates.length)throw bad()
 const versions=row.versions.map(v=>{const r=exact(v,['resourceId','version']);if(!uuid(r.resourceId)||!byId.has(r.resourceId)||!publishedVersion(r.version))throw bad();return {resourceId:r.resourceId,version:r.version}})
 if(new Set(versions.map(v=>v.resourceId)).size!==versions.length)throw bad()
 const targets=row.targets.map(v=>{const r=exact(v,['loadId','itemInstanceId','resourceIds']),key=item(r),s=byKey.get(knowledgeAdoptionKey(key));if(!s||!Array.isArray(r.resourceIds)||!r.resourceIds.length||r.resourceIds.length>1000||new Set(r.resourceIds).size!==r.resourceIds.length||r.resourceIds.some(id=>!uuid(id)||!byId.has(id)||byId.get(id)!.ownerId!==s.current.ownerId||byId.get(id)!.scopeIds.length!==1||byId.get(id)!.scopeIds[0]!==s.scope))throw bad();return {...key,resourceIds:r.resourceIds as string[]}})
 if(new Set(targets.map(knowledgeAdoptionKey)).size!==items.length)throw bad()
 return {items,candidates,versions,targets}
}
export function readKnowledgeAdoptionPreview(value:unknown):KnowledgeAdoptionPreview{
 const row=exact(value,['ownerId','source','changes','impactDigest']);if(!text(row.ownerId)||!hash(row.impactDigest))throw bad()
 const source=readKnowledgeAdoptionSource(row.source),changes=rows(row.changes,v=>{
  const r=exact(v,[...stateKeys,'target','currentPublishedVersion','targetPublishedVersion','available','employees','stateHash']),current=state(r)
  if(current.current.ownerId!==row.ownerId||!isWorkResource(r.target)||r.target.ownerId!==row.ownerId||r.target.scopeIds.length!==1||r.target.scopeIds[0]!==current.scope||r.target.id===current.current.id||!hash(r.stateHash)||!Array.isArray(r.employees)||r.employees.length>1000)throw bad()
  if(typeof r.available!=='boolean'||r.available&&r.target.status!=='active')throw bad()
  if(!publishedVersion(r.currentPublishedVersion)||!publishedVersion(r.targetPublishedVersion))throw bad()
  const target=r.target
  const employees=r.employees.map(v=>{const e=exact(v,['roleId','name','originResourceId','currentResourceId','targetResourceId','action','selectionRevision']);if(![e.roleId,e.originResourceId,e.currentResourceId,e.targetResourceId].every(uuid)||!text(e.name)||!revision(e.selectionRevision)||!['follow','preserve'].includes(String(e.action))||e.action==='follow'&&e.targetResourceId!==target.id||e.action==='preserve'&&e.targetResourceId!==e.currentResourceId)throw bad();return e as KnowledgeAdoptionEmployee})
  if(new Set(employees.map(e=>e.roleId+':'+e.originResourceId)).size!==employees.length)throw bad()
  return {...current,target:r.target,currentPublishedVersion:r.currentPublishedVersion,targetPublishedVersion:r.targetPublishedVersion,available:r.available,employees,stateHash:r.stateHash}
 })
 if(source.kind==='select'&&industryUpdateCanonical(source.changes)!==industryUpdateCanonical(changes.map(c=>({loadId:c.loadId,itemInstanceId:c.itemInstanceId,targetResourceId:c.target.id}))))throw bad()
 return {ownerId:row.ownerId,source,changes,impactDigest:row.impactDigest}
}
export function readKnowledgeAdoptionReceipt(value:unknown):KnowledgeAdoptionReceipt{
 const row=exact(value,['ownerId','requestId','preview','results','createdAt']);if(!text(row.ownerId)||!uuid(row.requestId)||typeof row.createdAt!=='string'||!Number.isFinite(Date.parse(row.createdAt))||new Date(row.createdAt).toISOString()!==row.createdAt)throw bad()
 const preview=readKnowledgeAdoptionPreview(row.preview),results=rows(row.results,v=>{const r=exact(v,['loadId','itemInstanceId','revision']);if(!revision(r.revision)||r.revision<1)throw bad();return {...item(r),revision:r.revision}})
 if(preview.ownerId!==row.ownerId||results.length!==preview.changes.length||results.some((r,i)=>knowledgeAdoptionKey(r)!==knowledgeAdoptionKey(preview.changes[i]!)||r.revision!==preview.changes[i]!.revision+1))throw bad()
 return {ownerId:row.ownerId,requestId:row.requestId,preview,results,createdAt:row.createdAt}
}
