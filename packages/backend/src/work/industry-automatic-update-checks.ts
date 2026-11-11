import type {PoolClient} from 'pg'
import {
 WorkError,industryUpdateCanonical,compareIndustryUpdateCore,
 type BusinessConfigurationCandidateV2,type IndustryAutomaticUpdateKind,type IndustryAutomaticUpdatePolicy,
 type IndustryAutomaticUpdateReason,type IndustryUpdateChoices,
} from '@teloa/contract'
import type {IndustryLoadContent,IndustryLoadRecord} from './industry-loads.ts'

type Candidate={id:string;hash:string;version:string}
export type IndustryAutomaticUpgradeAdmission={
 policyVersion:number
 policy:IndustryAutomaticUpdatePolicy
 beforeUpgrade:(db:PoolClient,current:IndustryLoadRecord,candidate:Candidate)=>Promise<void>
 afterUpgrade:(db:PoolClient,successor:IndustryLoadRecord)=>Promise<void>
}
const same=(a:unknown,b:unknown)=>industryUpdateCanonical(a)===industryUpdateCanonical(b)
export const automaticUpgradeReview=(reason:IndustryAutomaticUpdateReason,message:string)=>
 new WorkError('teloa/conflict',message,{automaticUpdateReason:reason})

/** 配置采用只允许声明可证明的变更；其余资源或关系变化仍使用人工升级。 */
export function automaticIndustryUpgradeChoices(
 before:IndustryLoadContent,after:IndustryLoadContent,policy:IndustryAutomaticUpdatePolicy,
):IndustryUpdateChoices{
 const diff=compareIndustryUpdateCore(before,after),changes=diff.resources.filter(row=>row.change!=='unchanged')
 type Manifest=IndustryLoadContent['manifest']&{version:string;applicationPresets?:unknown}
 const previous=before.manifest as Manifest,candidate=after.manifest as Manifest
 if(diff.relationsChanged||!same(previous.applicationPresets,candidate.applicationPresets)||
  changes.some(row=>['application','role','execution-tool','mcp','plugin','data-source','business-action'].includes(row.kind)||row.reasons.includes('模型依赖')||
   previous.resources.find(item=>item.id===row.id)?.required!==candidate.resources.find(item=>item.id===row.id)?.required))
  throw automaticUpgradeReview('permissions','应用、员工、运行能力或权限关系变化需要人工核对。')
 if(diff.entrypointsChanged||changes.some(row=>row.change!=='changed'||row.kind!=='business-configuration'))
  throw automaticUpgradeReview('structure','资源增减、入口或方法变化需要人工核对。')
 if(changes.length&&!policy.changes.some(kind=>kind==='presentation'||kind==='optional-fields'))
  throw automaticUpgradeReview('scope','业务配置变化超出当前自动采用范围。')
 const metadata=(side:IndustryLoadContent)=>{
  const {resources:_,relations:_relations,entrypoints:_entrypoints,version:_version,...rest}=side.manifest as Manifest
  return rest
 }
 if((!changes.length||!same(metadata(before),metadata(after)))&&!policy.changes.includes('metadata'))
  throw automaticUpgradeReview('scope','发布说明或分类变化超出当前自动采用范围。')
 const files=(side:IndustryLoadContent)=>{
  const base=side.manifestPath.slice(0,side.manifestPath.lastIndexOf('/')+1)
  const changedPaths=new Set(changes.flatMap(change=>side.manifest.resources.filter(item=>item.id===change.id&&item.source.kind==='local')
   .map(item=>base+(item.source as {path:string}).path)))
  return side.files.filter(file=>file.path!==side.manifestPath&&!changedPaths.has(file.path)).sort((a,b)=>a.path.localeCompare(b.path))
 }
 if(!same(files(before),files(after)))throw automaticUpgradeReview('structure','候选包的其他文件有变化，需要人工核对。')
 return {resources:Object.fromEntries(changes.map(row=>[row.id,'candidate'])),roles:{},
  relations:'keep',entrypoints:'keep',positioning:'candidate'}
}

/** 只比较有明确语义的字段。保留已有查询、来源、约束、记录操作和同步调度。 */
export function assertAutomaticBusinessConfigurationChange(
 before:BusinessConfigurationCandidateV2,after:BusinessConfigurationCandidateV2,allowed:readonly IndustryAutomaticUpdateKind[],
){
 const requireKind=(kind:IndustryAutomaticUpdateKind)=>{
  if(!allowed.includes(kind))throw automaticUpgradeReview('scope','业务配置变化超出当前自动采用范围。')
 }
 const structure=()=>automaticUpgradeReview('structure','对象字段、页面访问或查询结构变化需要人工核对。')
 const {title,pages,homePageId,definitions,...configuration}=before
 const {title:nextTitle,pages:nextPages,homePageId:nextHome,definitions:nextDefinitions,...nextConfiguration}=after
 if(!same(configuration,nextConfiguration)||pages.length!==nextPages.length||definitions.length!==nextDefinitions.length)throw structure()
 const pagesById=new Map(nextPages.map(page=>[page.id,page]))
 for(const {title:pageTitle,...page} of pages){
  const found=pagesById.get(page.id)
  if(!found)throw structure()
  const {title:newTitle,...other}=found
  if(!same(page,other))throw structure()
  if(pageTitle!==newTitle)requireKind('presentation')
 }
 if(title!==nextTitle||homePageId!==nextHome||!same(pages.map(page=>page.id),nextPages.map(page=>page.id)))requireKind('presentation')
 const keyOf=(item:BusinessConfigurationCandidateV2['definitions'][number])=>item.kind+':'+item.definition.id
 if(!same(definitions.map(keyOf),nextDefinitions.map(keyOf)))requireKind('presentation')
 const nextById=new Map(nextDefinitions.map(item=>[keyOf(item),item]))
 for(const item of definitions){
  const other=nextById.get(keyOf(item))
  if(!other||other.kind!==item.kind)throw structure()
  if(same(item,other))continue
  if(item.kind==='source-mapping'||other.kind==='source-mapping')throw structure()
  const {title,localized,version,...body}=item.definition,{title:nextTitle,localized:nextLocalized,version:_version,...nextBody}=other.definition
  if(title!==nextTitle||!same(localized,nextLocalized))requireKind('presentation')
  if(item.kind==='object-type'&&other.kind==='object-type'){
   const {fields,...object}=body as Omit<typeof item.definition,'title'|'localized'|'version'>
   const {fields:nextFields,...nextObject}=nextBody as Omit<typeof other.definition,'title'|'localized'|'version'>
   if(!same(object,nextObject))throw structure()
   const byName=new Map(nextFields.map(field=>[field.name,field])),original=new Set(fields.map(field=>field.name))
   if(!same(fields.map(field=>field.name),nextFields.filter(field=>original.has(field.name)).map(field=>field.name)))requireKind('presentation')
   for(const {label,...field} of fields){
    const next=byName.get(field.name)
    if(!next)throw structure()
    const {label:nextLabel,...shape}=next
    if(!same(field,shape))throw structure()
    if(label!==nextLabel)requireKind('presentation')
   }
   const added=nextFields.filter(field=>!original.has(field.name))
   if(added.some(field=>field.required||field.type==='reference'||('unique' in field&&field.unique)))throw structure()
   if(added.length)requireKind('optional-fields')
   else if(version!==_version)requireKind('presentation')
   continue
  }
  const presentation=(definition:Record<string,unknown>)=>Object.fromEntries(Object.entries(definition)
   .filter(([key])=>key!==(item.kind==='dashboard'?'layout':item.kind==='view'?'chart':'title')))
  if(!same(presentation(body),presentation(nextBody)))throw structure()
  requireKind('presentation')
 }
}
