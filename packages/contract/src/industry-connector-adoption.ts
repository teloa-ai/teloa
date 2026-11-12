import {isIndustryPackageConnectorKind} from './industry-definition-source.ts'
import type {IndustryUpdateChoices} from './industry-update-compare.ts'
import {isRecord} from './resources.ts'
import {WorkError} from './work-error.ts'

export type IndustryConnectorSelection={localId:string;entryId:string|null}
export type IndustryConnectorAdoption={changes:IndustryConnectorSelection[];previewHash:string}
export type IndustryConnectorPreviewRequest={loadId:string;expectedMappingHash:string;changes:IndustryConnectorSelection[]}
type Version={entryId:string|null;version:string}
export type IndustryConnectorCandidates={loadId:string;mappingHash:string;items:{
 localId:string;title:string;kind:string;version:string;versions:Version[]
}[]}
export type IndustryConnectorPreview={loadId:string;mappingHash:string;previewHash:string;plansToPause:number;items:{
 localId:string;title:string;beforeVersion:string;version:string;requiresPreparation:boolean
}[]}

const invalid=()=>new WorkError('teloa/invalid-input','包内连接版本采用格式不正确。')
const uuid=(value:unknown):value is string=>typeof value==='string'&&/^[a-f0-9]{8}-[a-f0-9]{4}-[1-8][a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i.test(value)
const hash=(value:unknown):value is string=>typeof value==='string'&&/^[a-f0-9]{64}$/.test(value)
const local=(value:unknown):value is string=>typeof value==='string'&&/^[a-zA-Z0-9][a-zA-Z0-9-]{0,119}$/.test(value)
const text=(value:unknown,max:number):value is string=>typeof value==='string'&&!!value.trim()&&value.length<=max
function exact(value:unknown,keys:readonly string[]){
 if(!isRecord(value)||Object.keys(value).length!==keys.length||keys.some(key=>!Object.hasOwn(value,key)))throw invalid()
 return value
}
function changes(value:unknown):IndustryConnectorSelection[]{
 if(!Array.isArray(value)||value.length<1||value.length>500)throw invalid()
 const items=value.map(item=>{
  const row=exact(item,['localId','entryId'])
  if(!local(row.localId)||row.entryId!==null&&!uuid(row.entryId))throw invalid()
  return {localId:row.localId,entryId:row.entryId===null?null:row.entryId.toLowerCase()}
 }).sort((a,b)=>a.localId.localeCompare(b.localId))
 if(new Set(items.map(item=>item.localId)).size!==items.length)throw invalid()
 return items
}
export function readIndustryConnectorAdoption(value:unknown):IndustryConnectorAdoption{
 const row=exact(value,['changes','previewHash'])
 if(!hash(row.previewHash))throw invalid()
 return {changes:changes(row.changes),previewHash:row.previewHash}
}
export function readIndustryConnectorPreviewRequest(value:unknown):IndustryConnectorPreviewRequest{
 const row=exact(value,['loadId','expectedMappingHash','changes'])
 if(!uuid(row.loadId)||!hash(row.expectedMappingHash))throw invalid()
 return {loadId:row.loadId.toLowerCase(),expectedMappingHash:row.expectedMappingHash,changes:changes(row.changes)}
}
export function industryConnectorAdoptionChoices(items:readonly IndustryConnectorSelection[]):IndustryUpdateChoices{
 return {resources:Object.fromEntries(items.map(item=>[item.localId,'candidate'])),roles:{},relations:'keep',entrypoints:'keep',positioning:'keep'}
}
export function readIndustryConnectorCandidates(value:unknown):IndustryConnectorCandidates{
 const row=exact(value,['loadId','mappingHash','items'])
 if(!uuid(row.loadId)||!hash(row.mappingHash)||!Array.isArray(row.items)||row.items.length>500)throw invalid()
 const items=row.items.map(value=>{
  const item=exact(value,['localId','title','kind','version','versions'])
  if(!local(item.localId)||!text(item.title,120)||typeof item.kind!=='string'||!isIndustryPackageConnectorKind(item.kind)||!text(item.version,80)||!Array.isArray(item.versions))throw invalid()
  const versions=item.versions.map(value=>{
   const release=exact(value,['entryId','version'])
   if(release.entryId!==null&&!uuid(release.entryId)||!text(release.version,80))throw invalid()
   return {entryId:release.entryId,version:release.version}
  })
  if(new Set(versions.map(item=>item.entryId)).size!==versions.length)throw invalid()
  return {localId:item.localId,title:item.title,kind:item.kind,version:item.version,versions}
 })
 if(new Set(items.map(item=>item.localId)).size!==items.length)throw invalid()
 return {loadId:row.loadId,mappingHash:row.mappingHash,items}
}
export function readIndustryConnectorPreview(value:unknown):IndustryConnectorPreview{
 const row=exact(value,['loadId','mappingHash','previewHash','plansToPause','items'])
 if(!uuid(row.loadId)||!hash(row.mappingHash)||!hash(row.previewHash)||typeof row.plansToPause!=='number'||!Number.isSafeInteger(row.plansToPause)||row.plansToPause<0||
  !Array.isArray(row.items)||row.items.length<1||row.items.length>500)throw invalid()
 const items=row.items.map(value=>{
  const item=exact(value,['localId','title','beforeVersion','version','requiresPreparation'])
  if(!local(item.localId)||!text(item.title,120)||!text(item.beforeVersion,80)||!text(item.version,80)||typeof item.requiresPreparation!=='boolean')throw invalid()
  return {localId:item.localId,title:item.title,beforeVersion:item.beforeVersion,version:item.version,requiresPreparation:item.requiresPreparation}
 })
 if(new Set(items.map(item=>item.localId)).size!==items.length)throw invalid()
 return {loadId:row.loadId,mappingHash:row.mappingHash,previewHash:row.previewHash,plansToPause:row.plansToPause,items}
}
