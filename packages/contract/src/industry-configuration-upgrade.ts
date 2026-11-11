import {isRecord,resourceId} from './resources.ts'
import {WorkError} from './work-error.ts'
import {readBusinessConfigurationChanges,type BusinessConfigurationPreviewResponse} from './business-configuration-page.ts'
import {readBusinessTemplateUpgradeImpact,type BusinessTemplateUpgradeImpact} from './business-template-upgrade-impact.ts'
import {readBusinessSyncBaselinePlan,type BusinessSyncBaselinePlan} from './business-sync-baseline.ts'

export type IndustryConfigurationChoices=Record<string,'keep-local'|'use-incoming'>
export const industryLoadUpgradeRequestMaxBytes=150_000
export type IndustryConfigurationReviewRequest={basis:string;choices:IndustryConfigurationChoices;digest?:string}
export type IndustryConfigurationConflict={key:string;before:string|null;local:string|null;incoming:string|null}
export const industryConfigurationUpgradeBlockers=['dependency','record-constraints','shared-configuration'] as const
export type IndustryConfigurationUpgradePreview={
 loadId:string;candidateContentId:string;basis:string;digest:string;currentVersion:number;mode:'keep'|'merge'
 conflicts:IndustryConfigurationConflict[];choices:IndustryConfigurationChoices
 blockers:(typeof industryConfigurationUpgradeBlockers)[number][]
 changes:BusinessConfigurationPreviewResponse['changes']|null
 impact:BusinessTemplateUpgradeImpact|null
 synchronization?:BusinessSyncBaselinePlan
}

const bad=()=>new WorkError('teloa/invalid-input','业务配置升级复核格式不正确。')
const hash=(value:unknown):value is string=>typeof value==='string'&&/^[a-f0-9]{64}$/.test(value)
const key=(value:unknown):value is string=>typeof value==='string'&&/^(definition:(object-type|view|source-mapping|widget|dashboard):[a-zA-Z0-9][a-zA-Z0-9-]{0,119}|page:[a-zA-Z0-9][a-zA-Z0-9-]{0,119}|metadata:homePageId)$/.test(value)
const display=(value:unknown):value is string|null=>value===null||typeof value==='string'&&value.length<=2000
function exact(value:unknown,required:readonly string[],optional:readonly string[]=[]){
 if(!isRecord(value)||required.some(name=>!Object.hasOwn(value,name))||Object.keys(value).some(name=>!required.includes(name)&&!optional.includes(name)))throw bad()
 return value
}
function choices(value:unknown):IndustryConfigurationChoices{
 if(!isRecord(value)||Object.keys(value).length>281)throw bad()
 return Object.fromEntries(Object.entries(value).sort(([a],[b])=>a.localeCompare(b)).map(([name,choice])=>{
  if(!key(name)||choice!=='keep-local'&&choice!=='use-incoming')throw bad()
  return [name,choice]
 }))
}
export function readIndustryConfigurationReviewRequest(value:unknown):IndustryConfigurationReviewRequest{
 const row=exact(value,['basis','choices'],['digest'])
 if(!hash(row.basis)||Object.hasOwn(row,'digest')&&!hash(row.digest))throw bad()
 return {basis:row.basis,choices:choices(row.choices),...row.digest===undefined?{}:{digest:row.digest as string}}
}
export function readIndustryConfigurationUpgradePreview(value:unknown):IndustryConfigurationUpgradePreview{
 const row=exact(value,['loadId','candidateContentId','basis','digest','currentVersion','mode','conflicts','choices','blockers','changes','impact'],['synchronization'])
 if(!resourceId(row.loadId)||!resourceId(row.candidateContentId)||!hash(row.basis)||!hash(row.digest)||
  !Number.isSafeInteger(row.currentVersion)||Number(row.currentVersion)<1||Number(row.currentVersion)>2147483647||
  row.mode!=='keep'&&row.mode!=='merge'||!Array.isArray(row.conflicts)||row.conflicts.length>281||!Array.isArray(row.blockers)||
  new Set(row.blockers).size!==row.blockers.length||!row.blockers.every(value=>(industryConfigurationUpgradeBlockers as readonly unknown[]).includes(value)))throw bad()
 const conflicts=row.conflicts.map(value=>{
  const item=exact(value,['key','before','local','incoming'])
  if(!key(item.key)||!display(item.before)||!display(item.local)||!display(item.incoming))throw bad()
  return {key:item.key,before:item.before,local:item.local,incoming:item.incoming}
 })
 const selected=choices(row.choices),names=new Set(conflicts.map(item=>item.key))
 if(names.size!==conflicts.length||Object.keys(selected).some(name=>!names.has(name))||row.mode==='keep'&&conflicts.length)throw bad()
 const changes=row.changes===null?null:readBusinessConfigurationChanges(row.changes)
 const impact=row.impact===null?null:readBusinessTemplateUpgradeImpact(row.impact)
 const synchronization=Object.hasOwn(row,'synchronization')?readBusinessSyncBaselinePlan(row.synchronization):undefined
 if(!!changes!==!!impact||synchronization&&!changes||!changes&&names.size===Object.keys(selected).length&&!row.blockers.length)throw bad()
 return {loadId:row.loadId,candidateContentId:row.candidateContentId,basis:row.basis,digest:row.digest,currentVersion:row.currentVersion as number,mode:row.mode,
  conflicts,choices:selected,blockers:row.blockers,changes,impact,...synchronization?{synchronization}:{}}
}
export function industryConfigurationUpgradeCanApply(preview:IndustryConfigurationUpgradePreview):boolean{
 return !!preview.impact&&!preview.impact.blocked&&!preview.blockers.length&&preview.conflicts.every(conflict=>Object.hasOwn(preview.choices,conflict.key))
}
export function industryConfigurationUpgradeFromError(error:unknown):IndustryConfigurationUpgradePreview|undefined{
 if(!isRecord(error)||error.rejected!==true||!['teloa/conflict','teloa/version-conflict'].includes(String(error.code))||
  !isRecord(error.details)||error.details.reason!=='industry-configuration-review')return
 return readIndustryConfigurationUpgradePreview(error.details.configuration)
}
