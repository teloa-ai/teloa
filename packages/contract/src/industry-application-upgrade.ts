import {WorkError} from './work-error.ts'
import {isRecord,resourceId} from './resources.ts'
import {readApplicationAdoptionResource,type ApplicationAdoptionResource} from './application-adoptions.ts'
import {industryUpdateCanonical as canonical} from './industry-update-compare.ts'

export type IndustryApplicationUpgradeItem={localId:string;itemInstanceId:string;title:string;packageVersion:string;revision:number;current:ApplicationAdoptionResource;target:ApplicationAdoptionResource|null;action:'keep'|'candidate'|'skip'}
export type IndustryApplicationUpgradePreview={loadId:string;candidateContentId:string;digest:string;items:IndustryApplicationUpgradeItem[]}
const bad=()=>new WorkError('teloa/invalid-input','升级前应用采用清单格式不正确。')
const exact=(v:unknown,keys:readonly string[])=>{if(!isRecord(v)||Object.keys(v).length!==keys.length||keys.some(k=>!Object.hasOwn(v,k)))throw bad();return v}
const text=(v:unknown,max:number):v is string=>typeof v==='string'&&!!v.trim()&&v.length<=max
export function readIndustryApplicationUpgradePreview(value:unknown):IndustryApplicationUpgradePreview{
 const row=exact(value,['loadId','candidateContentId','digest','items']);if(!resourceId(row.loadId)||!resourceId(row.candidateContentId)||typeof row.digest!=='string'||!/^[a-f0-9]{64}$/.test(row.digest)||!Array.isArray(row.items)||row.items.length>500)throw bad()
 const items=row.items.map(value=>{const r=exact(value,['localId','itemInstanceId','title','packageVersion','revision','current','target','action']);if(!text(r.localId,120)||!resourceId(r.itemInstanceId)||!text(r.title,120)||!text(r.packageVersion,80)||!Number.isSafeInteger(r.revision)||Number(r.revision)<0||Number(r.revision)>2147483647||!['keep','candidate','skip'].includes(String(r.action)))throw bad()
  const current=readApplicationAdoptionResource(r.current),target=r.target===null?null:readApplicationAdoptionResource(r.target);if((r.action==='skip')!==(target===null)||r.action==='keep'&&canonical(target)!==canonical(current))throw bad()
  return {localId:r.localId,itemInstanceId:r.itemInstanceId,title:r.title,packageVersion:r.packageVersion,revision:r.revision as number,current,target,action:r.action as IndustryApplicationUpgradeItem['action']}
 })
 if(new Set(items.map(i=>i.localId)).size!==items.length||new Set(items.map(i=>i.itemInstanceId)).size!==items.length)throw bad()
 return {loadId:row.loadId,candidateContentId:row.candidateContentId,digest:row.digest,items}
}
export function industryApplicationUpgradeFromError(error:unknown):IndustryApplicationUpgradePreview|undefined{
 if(!isRecord(error)||error.rejected!==true||!['teloa/conflict','teloa/version-conflict'].includes(String(error.code))||!isRecord(error.details)||error.details.reason!=='industry-application-adoption-review')return
 return readIndustryApplicationUpgradePreview(error.details.applicationAdoptions)
}
