import {isRecord} from './resources.ts'
import {WorkError} from './work-error.ts'
import {industryUpdateDetachableKinds} from './industry-update-compare.ts'

export type IndustryDefinitionSource={contentId:string;contentHash:string;resourceId?:string}

const definitionKinds=['work-template','plan','object-type','business-view','business-action'] as const
export function isIndustryPackageDefinitionKind(kind:unknown):kind is typeof definitionKinds[number]{
 return definitionKinds.some(value=>value===kind)
}
export function isIndustryPackageConnectorKind(kind:unknown){
 return typeof kind==='string'&&industryUpdateDetachableKinds.includes(kind)
}
export function isIndustryPackageWorkflowKind(kind:unknown):kind is 'work-template'|'plan'{
 return kind==='work-template'||kind==='plan'
}
export function isIndustryPackageVersionSelectionKind(kind:unknown){
 return kind==='role'||isIndustryPackageWorkflowKind(kind)||isIndustryPackageConnectorKind(kind)
}
export function isIndustryPackageAdoptionRemovalKind(kind:unknown){
 return isIndustryPackageVersionSelectionKind(kind)||kind==='application'||kind==='knowledge'||kind==='skill'
}
export function isIndustryPinnedDefinitionKind(kind:unknown){
 return isIndustryPackageDefinitionKind(kind)||isIndustryPackageVersionSelectionKind(kind)
}

export function readIndustryDefinitionSource(value:unknown):IndustryDefinitionSource{
 if(!isRecord(value)||Object.keys(value).some(key=>!['contentId','contentHash','resourceId'].includes(key))||typeof value.contentId!=='string'||
  !/^[a-f0-9]{8}-[a-f0-9]{4}-[1-8][a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/.test(value.contentId)||
  typeof value.contentHash!=='string'||!/^[a-f0-9]{64}$/.test(value.contentHash)||
  value.resourceId!==undefined&&(typeof value.resourceId!=='string'||!/^[a-zA-Z0-9][a-zA-Z0-9-]{0,119}$/.test(value.resourceId)))
  throw new WorkError('teloa/invalid-input','包内定义的固定来源不正确。')
 return {contentId:value.contentId,contentHash:value.contentHash,...value.resourceId===undefined?{}:{resourceId:value.resourceId}}
}
