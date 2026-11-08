import {isRecord,resourceId,resourceVersion} from './resources.ts'
import {WorkError} from './work-error.ts'

/** 固定升级前的实际采用，不能用包清单版本替代本地选择。 */
export type IndustrySkillUpgradeItem={localId:string;itemInstanceId:string;title:string;packageVersion:string;installationId:string;installationVersion:number;resourceVersion:string;bundleHash:string;nativeName:string;revision:string;availability:'enabled'|'disabled';availabilityVersion:number;action:'keep'|'candidate'|'skip'}
export type IndustrySkillUpgradeRoleChange={roleId:string;roleVersion:number;name:string;state:'active'|'paused';before:string[];after:string[]}
export type IndustrySkillUpgradePreview={loadId:string;candidateContentId:string;digest:string;items:IndustrySkillUpgradeItem[];roleChanges?:IndustrySkillUpgradeRoleChange[]}
export type IndustrySkillUpgradeSnapshot={preview:IndustrySkillUpgradePreview;carried:{localId:string;itemInstanceId:string;revision:string}[]}
const hash=(v:unknown):v is string=>typeof v==='string'&&/^[a-f0-9]{64}$/.test(v)
const text=(v:unknown,n:number):v is string=>typeof v==='string'&&!!v.trim()&&v.length<=n
const exact=(v:unknown,keys:string[])=>{if(!isRecord(v)||Object.keys(v).length!==keys.length||keys.some(k=>!Object.hasOwn(v,k)))throw bad();return v}
const bad=()=>new WorkError('teloa/invalid-input','升级前技能采用清单格式不正确。')
export function readIndustrySkillUpgradePreview(value:unknown):IndustrySkillUpgradePreview{
 const hasRoles=isRecord(value)&&Object.hasOwn(value,'roleChanges')
 const row=exact(value,['loadId','candidateContentId','digest','items',...(hasRoles?['roleChanges']:[])])
 if(!resourceId(row.loadId)||!resourceId(row.candidateContentId)||!hash(row.digest)||!Array.isArray(row.items)||row.items.length>500)throw bad()
 const items=row.items.map(value=>{
  const r=exact(value,['localId','itemInstanceId','title','packageVersion','installationId','installationVersion','resourceVersion','bundleHash','nativeName','revision','availability','availabilityVersion','action'])
  if(!text(r.localId,120)||!resourceId(r.itemInstanceId)||!text(r.title,120)||!text(r.packageVersion,80)||!resourceId(r.installationId)||!resourceVersion(r.installationVersion)||!text(r.resourceVersion,80)||!hash(r.bundleHash)||!text(r.nativeName,128)||!resourceId(r.revision)||!['enabled','disabled'].includes(String(r.availability))||!resourceVersion(r.availabilityVersion)||!['keep','candidate','skip'].includes(String(r.action)))throw bad()
  return r as IndustrySkillUpgradeItem
 })
 if(new Set(items.map(i=>i.localId)).size!==items.length||new Set(items.map(i=>i.itemInstanceId)).size!==items.length)throw bad()
 let roleChanges:IndustrySkillUpgradeRoleChange[]|undefined
 if(hasRoles){
  if(!Array.isArray(row.roleChanges)||!row.roleChanges.length||row.roleChanges.length>500)throw bad()
  roleChanges=row.roleChanges.map(value=>{
   const r=exact(value,['roleId','roleVersion','name','state','before','after'])
   const names=(value:unknown):value is string[]=>Array.isArray(value)&&value.length<=30&&value.every(v=>typeof v==='string'&&/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(v))&&new Set(value).size===value.length
   if(!resourceId(r.roleId)||!resourceVersion(r.roleVersion)||!text(r.name,120)||!['active','paused'].includes(String(r.state))||!names(r.before)||!names(r.after)||JSON.stringify(r.before)===JSON.stringify(r.after))throw bad()
   return r as IndustrySkillUpgradeRoleChange
  })
  if(new Set(roleChanges.map(r=>r.roleId)).size!==roleChanges.length)throw bad()
 }
 return {loadId:row.loadId,candidateContentId:row.candidateContentId,digest:row.digest,items,...(roleChanges?{roleChanges}:{})}
}
export function industrySkillUpgradeFromError(error:unknown):IndustrySkillUpgradePreview|undefined{
 if(!isRecord(error)||error.rejected!==true||!['teloa/conflict','teloa/version-conflict'].includes(String(error.code))||!isRecord(error.details)||error.details.reason!=='industry-skill-adoption-review')return
 return readIndustrySkillUpgradePreview(error.details.skillAdoptions)
}
export function readIndustrySkillUpgradeSnapshot(value:unknown,context?:{previousLoadId:string;contentId:string;items:{localId:string;instanceId:string;kind:string}[]}):IndustrySkillUpgradeSnapshot{
 const row=exact(value,['preview','carried']),preview=readIndustrySkillUpgradePreview(row.preview)
 if(!Array.isArray(row.carried)||row.carried.length>500)throw bad()
 const carried=row.carried.map(value=>{const item=exact(value,['localId','itemInstanceId','revision']);if(!text(item.localId,120)||!resourceId(item.itemInstanceId)||!resourceId(item.revision))throw bad();return {localId:item.localId,itemInstanceId:item.itemInstanceId,revision:item.revision}})
 const kept=preview.items.filter(item=>item.action==='keep')
 if(carried.length!==kept.length||new Set(carried.map(i=>i.localId)).size!==carried.length||new Set(carried.map(i=>i.itemInstanceId)).size!==carried.length||new Set(carried.map(i=>i.revision)).size!==carried.length)throw bad()
 for(const item of carried){const before=kept.find(i=>i.localId===item.localId);if(!before||preview.items.some(i=>i.itemInstanceId===item.itemInstanceId||i.revision===item.revision))throw bad()}
 if(context&&(preview.loadId!==context.previousLoadId||preview.candidateContentId!==context.contentId||carried.some(item=>!context.items.some(i=>i.localId===item.localId&&i.instanceId===item.itemInstanceId&&i.kind==='skill'))))throw bad()
 return {preview,carried}
}
