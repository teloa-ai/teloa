import {compareSemver} from './semver-range.ts'
import {taskInput} from './tasks.ts'
import {WorkError} from './work-error.ts'

export const industryAutomaticUpdateKinds=['metadata','presentation','optional-fields'] as const
export const industryAutomaticUpdateEndpoints=['industry-automatic-updates/get','industry-automatic-updates/set'] as const
export type IndustryAutomaticUpdateKind=typeof industryAutomaticUpdateKinds[number]
export type IndustryAutomaticUpdatePolicy={
 sourceKey:string
 minimumVersion:string
 maximumVersion:string
 changes:IndustryAutomaticUpdateKind[]
}
export type IndustryAutomaticUpdateSource={key:string;label:string}
export const industryAutomaticUpdateReasons=['scope','permissions','structure','conflict','dependencies','plans','ambiguous','source'] as const
export type IndustryAutomaticUpdateReason=typeof industryAutomaticUpdateReasons[number]
export type IndustryAutomaticUpdateObservation={candidateVersion:string;state:'adopted'|'review';reason?:IndustryAutomaticUpdateReason}
export type IndustryAutomaticUpdateView={
 loadId:string;activeLoadId:string|null;version:number;policy:IndustryAutomaticUpdatePolicy|null
 sources:IndustryAutomaticUpdateSource[];observation:IndustryAutomaticUpdateObservation|null
}
const invalid=()=>new WorkError('teloa/invalid-input','自动采用需要固定来源、有效版本范围及允许的变更类型。')
const version=(value:unknown):value is string=>typeof value==='string'&&value.length<=100&&/^(?:0|[1-9][0-9]{0,9})\.(?:0|[1-9][0-9]{0,9})\.(?:0|[1-9][0-9]{0,9})(?:-[0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*)?(?:\+[0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*)?$/.test(value)
export const industryAutomaticUpdateUuid=(v:unknown):v is string=>typeof v==='string'&&/^[a-f0-9]{8}-[a-f0-9]{4}-[1-8][a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/.test(v)
const sourceKey=(value:unknown):value is string=>typeof value==='string'&&value.length>0&&value.length<=500

export function readIndustryAutomaticUpdatePolicy(value:unknown):IndustryAutomaticUpdatePolicy{
 const row=taskInput(value,['sourceKey','minimumVersion','maximumVersion','changes'])
 const {changes}=row
 if(!sourceKey(row.sourceKey)||!version(row.minimumVersion)||!version(row.maximumVersion)||compareSemver(row.minimumVersion,row.maximumVersion)>0||
  !Array.isArray(changes)||!changes.length||new Set(changes).size!==changes.length||
  changes.some(kind=>!(industryAutomaticUpdateKinds as readonly unknown[]).includes(kind)))throw invalid()
 return {sourceKey:row.sourceKey,minimumVersion:row.minimumVersion,maximumVersion:row.maximumVersion,
  changes:industryAutomaticUpdateKinds.filter(kind=>changes.includes(kind))}
}
export function industryAutomaticUpdateAllowsVersion(policy:IndustryAutomaticUpdatePolicy,candidate:string,current:string){
 return compareSemver(candidate,current)>0&&compareSemver(candidate,policy.minimumVersion)>=0&&compareSemver(candidate,policy.maximumVersion)<=0
}
export function readIndustryAutomaticUpdateView(value:unknown):IndustryAutomaticUpdateView{
 const row=taskInput(value,['loadId','activeLoadId','version','policy','sources','observation'])
 if(!industryAutomaticUpdateUuid(row.loadId)||row.activeLoadId!==null&&!industryAutomaticUpdateUuid(row.activeLoadId)||
  !Number.isSafeInteger(row.version)||Number(row.version)<0||!Array.isArray(row.sources)||row.sources.length>100)throw invalid()
 const sources=row.sources.map(value=>{
  const item=taskInput(value,['key','label'])
  if(!sourceKey(item.key)||typeof item.label!=='string'||!item.label.trim()||item.label.length>400)throw invalid()
  return {key:item.key,label:item.label}
 })
 if(new Set(sources.map(source=>source.key)).size!==sources.length)throw invalid()
 let observation:IndustryAutomaticUpdateObservation|null=null
 if(row.observation!==null){
  const seen=taskInput(row.observation,['candidateVersion','state','reason'])
  if(!version(seen.candidateVersion)||(seen.state!=='adopted'&&seen.state!=='review')||
   (seen.state==='review'?!(industryAutomaticUpdateReasons as readonly unknown[]).includes(seen.reason):seen.reason!==undefined))throw invalid()
  observation=seen as IndustryAutomaticUpdateObservation
 }
 return {loadId:row.loadId,activeLoadId:row.activeLoadId,version:Number(row.version),policy:row.policy===null?null:readIndustryAutomaticUpdatePolicy(row.policy),sources,observation}
}
