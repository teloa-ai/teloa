import {isIndustryPackageAdoptionRemovalKind,isIndustryPackageVersionSelectionKind} from './industry-definition-source.ts'
import {readIndustryWorkflowDefinition,type IndustryWorkflowDefinition} from './industry-workflow-definition.ts'
import type {IndustryUpdateChoices} from './industry-update-compare.ts'
import {readMarketEmployeeTemplateChange,type MarketEmployeeTemplateChange} from './market-library.ts'
import {isRecord} from './resources.ts'
import {readRoleTemplateDefinition,type RoleTemplateDefinition} from './roles.ts'
import {WorkError} from './work-error.ts'

type EmployeeTemplate=RoleTemplateDefinition&{format:'teloa.role/v1'}
type PackageRelation={kind:string;from:string;to:string}
export type IndustryPackageEmployeeTemplate={fileHash:string;definition:EmployeeTemplate}
export type IndustryPackageWorkflowTemplate={fileHash:string;definition:IndustryWorkflowDefinition}
export type IndustryPackageTemplateCreate={definition:EmployeeTemplate|IndustryWorkflowDefinition;links?:PackageRelation[]}
export type IndustryConnectorSelection={localId:string;entryId:string|null;employeeEdit?:IndustryPackageEmployeeTemplate;
 employeeChoice?:'keep-local'|'use-template';workflowEdit?:IndustryPackageWorkflowTemplate;create?:IndustryPackageTemplateCreate;remove?:true}
export type IndustryConnectorAdoption={changes:IndustryConnectorSelection[];previewHash:string}
export type IndustryConnectorPreviewRequest={loadId:string;expectedMappingHash:string;changes:IndustryConnectorSelection[]}
type Version={entryId:string|null;version:string}
export type IndustryConnectorCandidates={loadId:string;mappingHash:string;items:{
 localId:string;title:string;kind:string;version:string;versions:Version[];
 employeeTemplate?:IndustryPackageEmployeeTemplate;workflowTemplate?:IndustryPackageWorkflowTemplate;canRemove?:true
}[]}
export type IndustryConnectorPreview={loadId:string;mappingHash:string;previewHash:string;plansToPause:number;items:{
 localId:string;title:string;beforeVersion:string|null;version:string|null;requiresPreparation:boolean;employee?:MarketEmployeeTemplateChange;
 workflow?:{before:IndustryWorkflowDefinition|null;after:IndustryWorkflowDefinition}
}[]}

const invalid=()=>new WorkError('teloa/invalid-input','包内资源版本采用格式不正确。')
const uuid=(value:unknown):value is string=>typeof value==='string'&&/^[a-f0-9]{8}-[a-f0-9]{4}-[1-8][a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i.test(value)
const hash=(value:unknown):value is string=>typeof value==='string'&&/^[a-f0-9]{64}$/.test(value)
const local=(value:unknown):value is string=>typeof value==='string'&&/^[a-zA-Z0-9][a-zA-Z0-9-]{0,119}$/.test(value)
const text=(value:unknown,max:number):value is string=>typeof value==='string'&&!!value.trim()&&value.length<=max
function exact(value:unknown,keys:readonly string[]){
 if(!isRecord(value)||Object.keys(value).length!==keys.length||keys.some(key=>!Object.hasOwn(value,key)))throw invalid()
 return value
}
function employeeDefinition(value:unknown):EmployeeTemplate{
 const {definition,ignoredModelSelection}=readRoleTemplateDefinition(value)
 if(definition.kind!=='employee'||ignoredModelSelection)throw invalid()
 return {format:'teloa.role/v1',...definition}
}
function employeeTemplate(value:unknown):IndustryPackageEmployeeTemplate{
 const row=exact(value,['fileHash','definition'])
 if(!hash(row.fileHash))throw invalid()
 return {fileHash:row.fileHash,definition:employeeDefinition(row.definition)}
}
function workflowTemplate(value:unknown):IndustryPackageWorkflowTemplate{
 const row=exact(value,['fileHash','definition'])
 if(!hash(row.fileHash))throw invalid()
 try{
  if(new TextEncoder().encode(JSON.stringify(row.definition)).byteLength>128*1024)throw invalid()
  return {fileHash:row.fileHash,definition:readIndustryWorkflowDefinition(row.definition)}
 }catch{throw invalid()}
}
export function readIndustryPackageTemplateCreate(value:unknown):IndustryPackageTemplateCreate{
 if(!isRecord(value))throw invalid()
 const row=exact(value,['definition',...(Object.hasOwn(value,'links')?['links']:[])])
 if(!isRecord(row.definition)||new TextEncoder().encode(JSON.stringify(row.definition)).byteLength>128*1024)throw invalid()
 const definition=row.definition.format==='teloa.role/v1'?employeeDefinition(row.definition):readIndustryWorkflowDefinition(row.definition)
 if(row.links===undefined)return {definition}
 if(!Array.isArray(row.links)||row.links.length>500)throw invalid()
 const links=row.links.map(value=>{
  const link=exact(value,['kind','from','to'])
  if(!text(link.kind,80)||!local(link.from)||!local(link.to))throw invalid()
  return {kind:link.kind,from:link.from,to:link.to} as PackageRelation
 }).sort((a,b)=>`${a.kind}:${a.from}:${a.to}`.localeCompare(`${b.kind}:${b.from}:${b.to}`))
 return {definition,links}
}
function changes(value:unknown):IndustryConnectorSelection[]{
 if(!Array.isArray(value)||value.length<1||value.length>500)throw invalid()
 const items=value.map((item):IndustryConnectorSelection=>{
  if(!isRecord(item))throw invalid()
  const row=exact(item,['localId','entryId',...['employeeEdit','employeeChoice','workflowEdit','create','remove'].filter(key=>Object.hasOwn(item,key))])
  const {localId,entryId,employeeChoice}=row
  if(!local(localId)||entryId!==null&&!uuid(entryId)||(row.employeeEdit!==undefined||row.workflowEdit!==undefined)&&entryId!==null||
   row.workflowEdit!==undefined&&(row.employeeEdit!==undefined||employeeChoice!==undefined)||
   employeeChoice!==undefined&&employeeChoice!=='keep-local'&&employeeChoice!=='use-template')throw invalid()
  if(Object.hasOwn(row,'create')||Object.hasOwn(row,'remove')){
   if(entryId!==null||Object.keys(row).length!==3)throw invalid()
   if(Object.hasOwn(row,'create'))return {localId,entryId:null,create:readIndustryPackageTemplateCreate(row.create)}
   if(row.remove!==true)throw invalid()
   return {localId,entryId:null,remove:true}
  }
  const edit=row.employeeEdit===undefined?undefined:employeeTemplate(row.employeeEdit)
  const workflowEdit=row.workflowEdit===undefined?undefined:workflowTemplate(row.workflowEdit)
  return {localId,entryId:entryId===null?null:entryId.toLowerCase(),...(edit?{employeeEdit:edit}:{}),...(employeeChoice?{employeeChoice}:{}),
   ...(workflowEdit?{workflowEdit}:{})}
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
 return {resources:Object.fromEntries(items.map(item=>[item.localId,item.remove?'skip':'candidate'])),roles:{},relations:'keep',entrypoints:'keep',positioning:'keep'}
}
export function readIndustryConnectorCandidates(value:unknown):IndustryConnectorCandidates{
 const row=exact(value,['loadId','mappingHash','items'])
 if(!uuid(row.loadId)||!hash(row.mappingHash)||!Array.isArray(row.items)||row.items.length>500)throw invalid()
 const items=row.items.map(value=>{
  if(!isRecord(value))throw invalid()
  const item=exact(value,['localId','title','kind','version','versions',...['employeeTemplate','workflowTemplate','canRemove'].filter(key=>Object.hasOwn(value,key))])
  if(!local(item.localId)||!text(item.title,120)||typeof item.kind!=='string'||!isIndustryPackageAdoptionRemovalKind(item.kind)||!text(item.version,80)||!Array.isArray(item.versions)||
   item.employeeTemplate!==undefined&&item.kind!=='role'||item.canRemove!==undefined&&item.canRemove!==true)throw invalid()
  const versions=item.versions.map(value=>{
   const release=exact(value,['entryId','version'])
   if(release.entryId!==null&&(!uuid(release.entryId)||!isIndustryPackageVersionSelectionKind(item.kind))||!text(release.version,80))throw invalid()
   return {entryId:release.entryId,version:release.version}
  })
  if(new Set(versions.map(item=>item.entryId)).size!==versions.length)throw invalid()
  const workflow=item.workflowTemplate===undefined?undefined:workflowTemplate(item.workflowTemplate)
  if(workflow&&(item.kind!==(workflow.definition.format==='teloa.plan/v1'?'plan':'work-template')||workflow.definition.version!==item.version||
   workflow.definition.format==='teloa.work-template/v1'&&workflow.definition.id!==item.localId))throw invalid()
  return {localId:item.localId,title:item.title,kind:item.kind,version:item.version,versions,
   ...(item.employeeTemplate===undefined?{}:{employeeTemplate:employeeTemplate(item.employeeTemplate)}),...(workflow?{workflowTemplate:workflow}:{}),...(item.canRemove?{canRemove:true as const}:{})}
 })
 if(new Set(items.map(item=>item.localId)).size!==items.length)throw invalid()
 return {loadId:row.loadId,mappingHash:row.mappingHash,items}
}
export function readIndustryConnectorPreview(value:unknown):IndustryConnectorPreview{
 const row=exact(value,['loadId','mappingHash','previewHash','plansToPause','items'])
 if(!uuid(row.loadId)||!hash(row.mappingHash)||!hash(row.previewHash)||typeof row.plansToPause!=='number'||!Number.isSafeInteger(row.plansToPause)||row.plansToPause<0||
  !Array.isArray(row.items)||row.items.length<1||row.items.length>500)throw invalid()
 const items=row.items.map(value=>{
  if(!isRecord(value))throw invalid()
  const item=exact(value,['localId','title','beforeVersion','version','requiresPreparation',...['employee','workflow'].filter(key=>Object.hasOwn(value,key))])
  if(!local(item.localId)||!text(item.title,120)||item.beforeVersion!==null&&!text(item.beforeVersion,80)||item.version!==null&&!text(item.version,80)||
   item.beforeVersion===null&&item.version===null||typeof item.requiresPreparation!=='boolean')throw invalid()
  let workflow:IndustryConnectorPreview['items'][number]['workflow']
  if(item.workflow!==undefined){
   const diff=exact(item.workflow,['before','after'])
   const before=diff.before===null?null:readIndustryWorkflowDefinition(diff.before),after=readIndustryWorkflowDefinition(diff.after)
   if(item.employee!==undefined||after.version!==item.version||after.title!==item.title||
    after.format==='teloa.work-template/v1'&&after.id!==item.localId||
    before&&(before.format!==after.format||before.version!==item.beforeVersion||before.format==='teloa.work-template/v1'&&before.id!==item.localId))throw invalid()
   workflow={before,after}
  }
  return {localId:item.localId,title:item.title,beforeVersion:item.beforeVersion,version:item.version,requiresPreparation:item.requiresPreparation,
   ...(item.employee===undefined?{}:{employee:readMarketEmployeeTemplateChange(item.employee)}),...(workflow?{workflow}:{})}
 })
 if(new Set(items.map(item=>item.localId)).size!==items.length)throw invalid()
 return {loadId:row.loadId,mappingHash:row.mappingHash,previewHash:row.previewHash,plansToPause:row.plansToPause,items}
}
