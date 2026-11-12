import {isRecord} from './resources.ts'
import {WorkError} from './work-error.ts'

export type IndustryUpgradePreviewRequest={loadId:string;candidateContentId:string;expectedMappingHash:string}
const changes=['unchanged','package-only','local-only','converged','conflict'] as const
export type IndustryUpgradeResourceComparison={
 id:string;title:string;baseline:string|null;current:string|null;candidate:string|null;change:typeof changes[number]
}
export type IndustryUpgradePreview=IndustryUpgradePreviewRequest&{digest:string;resources:IndustryUpgradeResourceComparison[]}

const uuid=(value:unknown):value is string=>typeof value==='string'&&/^[a-f0-9]{8}-[a-f0-9]{4}-[1-8][a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i.test(value)
const hash=(value:unknown):value is string=>typeof value==='string'&&/^[a-f0-9]{64}$/.test(value)
const version=(value:unknown):value is string|null=>value===null||typeof value==='string'&&value.length<=80&&/^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?(?:\+[0-9A-Za-z.-]+)?$/.test(value)
const exact=(value:unknown,keys:readonly string[]):value is Record<string,unknown>=>isRecord(value)&&Object.keys(value).length===keys.length&&keys.every(key=>Object.hasOwn(value,key))
const requestKeys=['loadId','candidateContentId','expectedMappingHash'] as const

export function readIndustryUpgradePreviewRequest(value:unknown):IndustryUpgradePreviewRequest{
 if(!exact(value,requestKeys)||!uuid(value.loadId)||!uuid(value.candidateContentId)||!hash(value.expectedMappingHash))
  throw new WorkError('teloa/invalid-input','请选择有效的当前加载与候选包。')
 return {loadId:value.loadId.toLowerCase(),candidateContentId:value.candidateContentId.toLowerCase(),expectedMappingHash:value.expectedMappingHash}
}

export function readIndustryUpgradePreview(value:unknown,request:IndustryUpgradePreviewRequest):IndustryUpgradePreview{
 const bad=()=>new WorkError('teloa/invalid-host-response','整包升级预览的来源或资源版本不正确。')
 if(!exact(value,[...requestKeys,'digest','resources'])||value.loadId!==request.loadId||value.candidateContentId!==request.candidateContentId||
  value.expectedMappingHash!==request.expectedMappingHash||!hash(value.digest)||!Array.isArray(value.resources)||value.resources.length>1500)throw bad()
 const ids=new Set<string>()
 const resources=value.resources.map((row:unknown):IndustryUpgradeResourceComparison=>{
  if(!exact(row,['id','title','baseline','current','candidate','change'])||typeof row.id!=='string'||!/^[a-zA-Z0-9][a-zA-Z0-9-]{0,119}$/.test(row.id)||ids.has(row.id)||
   typeof row.title!=='string'||!row.title.trim()||row.title.length>120||!version(row.baseline)||!version(row.current)||!version(row.candidate)||
   !changes.some(change=>change===row.change))throw bad()
  ids.add(row.id)
  return {id:row.id,title:row.title,baseline:row.baseline,current:row.current,candidate:row.candidate,change:row.change as IndustryUpgradeResourceComparison['change']}
 })
 return {...request,digest:value.digest,resources}
}
