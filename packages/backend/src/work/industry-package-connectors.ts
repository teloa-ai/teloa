import {createHash} from 'node:crypto'
import type {PoolClient} from 'pg'
import {
 WorkError,industryUpdateCanonical,isIndustryPackageVersionSelectionKind,isIndustryPackageWorkflowKind,marketResourceIdentityKey,readIndustryDataSourceDefinition,
 readIndustryMcpConnectionDefinition,readIndustryPluginDefinition,resolveIndustryWorkflowReferences,type IndustryConnectorCandidates,
 type IndustryConnectorPreview,type IndustryConnectorSelection,type IndustryDefinitionSource,type IndustryPluginDefinition,type IndustryUpdateManifest,type IndustryWorkflowDefinition,
} from '@teloa/contract'
import {validateManifest,type MarketContent,type MarketContentStore} from '../market/content-store.ts'
import {readInstalledMarketLibraryEntries,readInstalledMarketReleases} from '../market/library.ts'
import {readInstalledPackageResource} from '../market/team-resource-adoption.ts'
import {readIndustryDefinitionArtifact} from './industry-definition-artifact.ts'
import {readIndustryExecutionToolDefinition} from './industry-execution-tool-source.ts'
import type {IndustryLoadRecord} from './industry-loads.ts'
import type {IndustryLoadSourceSnapshot} from './industry-load-source.ts'
import {assertTeamPluginAdoptionVersions} from './team-plugin-versions.ts'
import {loadedIndustryRoleTarget,readIndustryRoleTemplate} from './industry-role-source.ts'
import {planEmployeeTemplateChange,readAdoptedEmployeeTemplateRole,resolveEmployeeTemplateChange,type EmployeeTemplatePlan} from './employee-template-upgrade.ts'
import {readIndustryWorkflowArtifact} from './industry-workflow-artifact.ts'

type Resource=IndustryLoadSourceSnapshot['resources'][number]
const invalid=()=>new WorkError('teloa/invalid-input','请选择当前业务包内同一资源的已安装版本。')
const digest=(value:unknown)=>createHash('sha256').update(industryUpdateCanonical(value)).digest('hex')
type TemplateChange={itemInstanceId:string;localId:string;holder:string;plan:EmployeeTemplatePlan;choice:IndustryConnectorSelection['employeeChoice']}

function editedTemplateContent(owner:string,load:IndustryLoadRecord,item:Resource,resource:NonNullable<IndustryUpdateManifest['resources'][number]['identity']>,
 source:MarketContent,edit:NonNullable<IndustryConnectorSelection['employeeEdit']|IndustryConnectorSelection['workflowEdit']>){
 const employee=edit.definition.format==='teloa.role/v1'
 const name=(employee?'employee-template-':'workflow-template-')+digest([owner,load.scope,load.templateId,resource]).slice(0,28)
 const version='1.0.0+local.'+digest([name,source.hash,item.version,item.modelDependencies??[],edit]).slice(0,32)
 const definition=employee?edit.definition:{...edit.definition,version}
 const title=definition.format==='teloa.role/v1'?definition.name:definition.title,manifestPath='teloa.json'
 const description=employee?'当前业务的员工模板修订':'当前业务的工作定义修订',path=employee?'role.json':'definition.json'
 const body=Buffer.from(JSON.stringify(definition))
 if(body.byteLength>128*1024)throw new WorkError('teloa/invalid-input','定义正文超过 128 KiB。')
 const manifest={format:'teloa.business-package/v5',...employee?{purpose:'employee'}:{},id:employee?name:load.templateId,
  identity:{namespace:'local.'+digest(owner).slice(0,16),name},
  version,title,description,domain:load.domain,scope:load.scope,
  resources:[{id:item.localId,kind:item.kind,identity:resource,title,version,required:true,source:{kind:'local',path},
   ...(item.modelDependencies?{modelDependencies:item.modelDependencies}:{})}],relations:[],entrypoints:[]}
 const root=source.manifestPath.slice(0,source.manifestPath.lastIndexOf('/')+1)
 const files=[{path:manifestPath,bytes:Buffer.from(JSON.stringify(manifest))},{path,bytes:body},
  ...source.files.filter(file=>['LICENSE','LICENSE.txt'].some(name=>file.path===root+name)).map(file=>({path:file.path.slice(root.length),bytes:file.bytes}))]
 return {version,title,definition,input:{kind:'industry-template',source:{kind:'upload',name:employee?'员工模板修订':'工作定义修订'},manifestPath,files,references:[]}}
}

function readWorkflowVersion(content:MarketContent,load:IndustryLoadRecord,
 item:Pick<Resource,'localId'|'kind'|'version'>,target:ReturnType<typeof validateManifest>,pin?:IndustryDefinitionSource){
 const manifest=content.id===load.contentId?target:validateManifest(content.metadata)
 const artifact=readIndustryDefinitionArtifact(content,{...(pin??load),localId:item.localId,kind:item.kind,version:item.version,
  templateId:load.templateId,scope:load.scope},manifest)
 const raw=readIndustryWorkflowArtifact(artifact,load.scope)
 const definition=pin?.resourceId?resolveIndustryWorkflowReferences(raw,manifest.resources,target.resources):raw
 return {fileHash:artifact.fileHash,definition:definition.format==='teloa.work-template/v1'?{...definition,id:item.localId}:definition}
}

export async function listPackageConnectorCandidates(db:PoolClient,owner:string,load:IndustryLoadRecord,content:MarketContent,market:MarketContentStore):Promise<IndustryConnectorCandidates>{
 const manifest=validateManifest(content.metadata),items:IndustryConnectorCandidates['items']=[]
 if(manifest.format!=='teloa.business-package/v5')return {loadId:load.id,mappingHash:load.mappingHash,items}
 const byLocal=new Map(load.items.map(item=>[item.localId,item]))
 const resources=manifest.resources.flatMap(resource=>{
  const item=byLocal.get(resource.id)
  return resource.identity&&resource.source.kind==='local'&&item&&isIndustryPackageVersionSelectionKind(resource.kind)?
   [{resource,item,identity:resource.identity}]:[]
 })
 const releases=await readInstalledMarketReleases(db,owner,resources.map(row=>row.identity))
 const byIdentity=new Map<string,typeof releases>()
 for(const entry of releases){
  if(!entry.identity)continue
  const key=marketResourceIdentityKey(entry.identity),versions=byIdentity.get(key)??[]
  versions.push(entry);byIdentity.set(key,versions)
 }
 const definitions=new Map([[content.id,content]])
 const getDefinition=async(id:string)=>{
  const cached=definitions.get(id)
  if(cached)return cached
  const fixed=await market.getInTransaction(db,{ownerId:owner,kind:'human'},{contentId:id},false)
  if(fixed.ownerId!==owner)throw invalid()
  definitions.set(id,fixed)
  return fixed
 }
 for(const {resource,item,identity} of resources){
  const available=item.status!=='skipped'&&item.status!=='detached'
  const versions=[
   ...(available&&item.version===resource.version?[]:[{entryId:null,version:resource.version}]),
   ...(byIdentity.get(marketResourceIdentityKey(identity))??[]).filter(entry=>entry.kind===item.kind&&entry.version!==resource.version&&
    (!available||entry.version!==item.version)).map(entry=>({entryId:entry.id,version:entry.version})),
  ]
  let employeeTemplate:IndustryConnectorCandidates['items'][number]['employeeTemplate']
  let workflowTemplate:IndustryConnectorCandidates['items'][number]['workflowTemplate']
  if(item.kind==='role'&&available){
   const target=loadedIndustryRoleTarget(load,item)
   const {definition,fileHash}=readIndustryRoleTemplate(await getDefinition(target.contentId),target)
   if(definition.kind==='employee')employeeTemplate={fileHash,definition:{format:'teloa.role/v1',...definition}}
  }
  if(isIndustryPackageWorkflowKind(item.kind)&&available){
   const pin=item.definitionSource
   workflowTemplate=readWorkflowVersion(await getDefinition(pin?.contentId??content.id),load,item,manifest,pin)
  }
  if(versions.length||employeeTemplate||workflowTemplate)items.push({localId:item.localId,title:item.title,kind:item.kind,version:item.version,versions,
   ...(employeeTemplate?{employeeTemplate}:{}),...(workflowTemplate?{workflowTemplate}:{})})
 }
 return {loadId:load.id,mappingHash:load.mappingHash,items}
}

/** 只改变明确选择的资源定义。实例和运行权限在现有准备入口核对。 */
export async function preparePackageConnectorChanges(db:PoolClient,owner:string,market:MarketContentStore,load:IndustryLoadRecord,
 baseline:IndustryUpdateManifest,resources:Resource[],changes:readonly IndustryConnectorSelection[]){
 const ids=[...new Set(changes.flatMap(item=>item.entryId?[item.entryId]:[]))]
 const entries=new Map((await readInstalledMarketLibraryEntries(db,owner,ids)).map(entry=>[entry.id,entry]))
 const contents=new Map<string,MarketContent>()
 const get=async(contentId:string)=>{
  let content=contents.get(contentId)
  if(!content){
   content=await market.getInTransaction(db,{ownerId:owner,kind:'human'},{contentId},false)
   if(content.ownerId!==owner)throw invalid()
   contents.set(contentId,content)
  }
  return content
 }
 const items:IndustryConnectorPreview['items']=[],employees:TemplateChange[]=[]
 const derived:{item:Resource;input:ReturnType<typeof editedTemplateContent>['input']}[]=[]
 const workflowOverrides=new Map<string,IndustryWorkflowDefinition>()
 for(const {localId,entryId,employeeEdit,employeeChoice,workflowEdit} of changes){
  const previous=load.items.find(item=>item.localId===localId),item=resources.find(item=>item.localId===localId)
  const original=baseline.resources.find(resource=>resource.id===localId),entry=entryId?entries.get(entryId):undefined
  if(!previous||!item||!original?.identity||!isIndustryPackageVersionSelectionKind(previous.kind)||previous.kind!==original.kind||
   (employeeEdit||employeeChoice)&&previous.kind!=='role'||
   workflowEdit&&!isIndustryPackageWorkflowKind(previous.kind)||
   entryId&&(!entry?.identity||entry.kind!==previous.kind||marketResourceIdentityKey(entry.identity)!==marketResourceIdentityKey(original.identity)))throw invalid()
  const content=await get(entry?.source.contentId??load.contentId)
  const source=entry?readInstalledPackageResource(content,entry):undefined
  const definition=source?.selectedResource??original
  if(!employeeEdit&&!workflowEdit&&previous.version===definition.version&&previous.status!=='skipped'&&previous.status!=='detached')
   throw new WorkError('teloa/conflict','所选资源已经采用此版本，请重新选择。')
  const pin=entry&&content.id!==load.contentId?entry.source:undefined
  const fixed={...(pin??{contentId:load.contentId,contentHash:load.contentHash}),localId,kind:item.kind,version:definition.version}
  if(item.kind==='role'){
   const role=await readAdoptedEmployeeTemplateRole(db,owner,load,previous,true)
   const basis=loadedIndustryRoleTarget(load,previous),currentContent=await get(basis.contentId)
   const before=readIndustryRoleTemplate(currentContent,basis)
   const next=employeeEdit?.definition??readIndustryRoleTemplate(content,{...fixed,itemLocalId:localId,itemVersion:definition.version}).definition
   if(before.definition.kind!=='employee'||next.kind!=='employee')throw invalid()
   if(employeeEdit&&(previous.status==='skipped'||previous.status==='detached'||employeeEdit.fileHash!==before.fileHash))
    throw new WorkError('teloa/version-conflict','员工模板已变化，请重新读取正文后编辑。')
   if(employeeEdit&&digest(employeeEdit.definition)===digest({format:'teloa.role/v1',...before.definition}))
    throw new WorkError('teloa/conflict','员工模板没有实际修改。')
   const edit=employeeEdit?editedTemplateContent(owner,load,item,original.identity,currentContent,employeeEdit):undefined
   const plan=role?planEmployeeTemplateChange(role,before.definition,next,!edit&&digest(item.modelDependencies??[])!==digest(definition.modelDependencies??[])):undefined
   if(employeeChoice&&!plan?.fields.some(field=>field.change==='conflict'))throw invalid()
   if(plan)employees.push({itemInstanceId:previous.instanceId,localId,holder:previous.carriedFrom??previous.instanceId,plan,choice:employeeChoice})
   const employee=plan?{roleId:plan.role.id,name:plan.role.name,fields:plan.fields,dependenciesChanged:plan.dependenciesChanged,
    mayPause:resolveEmployeeTemplateChange(plan,employeeChoice??'keep-local').pause||!employeeChoice&&resolveEmployeeTemplateChange(plan,'use-template').pause}:undefined
   item.version=edit?.version??definition.version
   item.title=edit?.title??definition.title
   item.available=true
   if(edit)derived.push({item,input:edit.input})
   else{
    if(pin)item.definitionSource=pin
    else delete item.definitionSource
    if(definition.modelDependencies)item.modelDependencies=definition.modelDependencies
    else delete item.modelDependencies
   }
   items.push({localId,title:item.title,beforeVersion:previous.version,version:item.version,requiresPreparation:!role||!!employee?.mayPause,...(employee?{employee}:{})})
   continue
  }
  if(isIndustryPackageWorkflowKind(item.kind)){
   const root=validateManifest((await get(load.contentId)).metadata)
   const beforeContent=await get(previous.definitionSource?.contentId??load.contentId)
   const before=previous.status==='skipped'?null:readWorkflowVersion(beforeContent,load,previous,root,previous.definitionSource)
   let after:IndustryWorkflowDefinition
   if(workflowEdit){
    if(!before||before.fileHash!==workflowEdit.fileHash)
     throw new WorkError('teloa/version-conflict','工作定义已变化，请重新读取正文后编辑。')
    const edited=workflowEdit.definition,current=before.definition
    if(edited.format!==current.format||edited.version!==previous.version||
     edited.format==='teloa.work-template/v1'&&(current.format!=='teloa.work-template/v1'||edited.id!==localId||edited.domain!==current.domain))
     throw new WorkError('teloa/invalid-input','编辑必须沿用当前定义的类型、编号、业务范围和版本。')
    if(digest(edited)===digest(current))throw new WorkError('teloa/conflict','工作定义没有实际修改。')
    const edit=editedTemplateContent(owner,load,item,original.identity,beforeContent,workflowEdit)
    if(edit.definition.format==='teloa.role/v1')throw invalid()
    after=edit.definition
    derived.push({item,input:edit.input})
    workflowOverrides.set(localId,after)
    delete item.definitionSource
   }else{
    after=readWorkflowVersion(content,load,{...item,version:definition.version},root,pin).definition
    if(pin)item.definitionSource=pin
    else delete item.definitionSource
    if(definition.modelDependencies)item.modelDependencies=definition.modelDependencies
    else delete item.modelDependencies
   }
   item.version=after.version
   item.title=after.title
   item.available=true
   items.push({localId,title:item.title,beforeVersion:previous.version,version:item.version,requiresPreparation:false,
    workflow:{before:before?.definition??null,after}})
   continue
  }
  const {body}=readIndustryDefinitionArtifact(content,fixed,source?.manifest)
  if(item.kind==='data-source'){
   const data=readIndustryDataSourceDefinition(body)
   if(!data.scopes.includes(load.scope))throw new WorkError('teloa/conflict','数据源声明的范围不包含当前业务。')
   if(data.sourceNoun!==undefined)item.sourceNoun=data.sourceNoun
   else delete item.sourceNoun
  }
  if(item.kind==='mcp')readIndustryMcpConnectionDefinition(body)
  if(item.kind==='execution-tool')readIndustryExecutionToolDefinition(body)
  item.version=definition.version
  item.title=definition.title
  item.available=true
  if(pin)item.definitionSource=pin
  else delete item.definitionSource
  if(definition.modelDependencies)item.modelDependencies=definition.modelDependencies
  else delete item.modelDependencies
  items.push({localId,title:item.title,beforeVersion:previous.version,version:item.version,requiresPreparation:true})
 }
 const plugins:IndustryPluginDefinition[]=[]
 for(const item of resources){
  if(item.kind!=='plugin'||!item.available)continue
  const pin=item.definitionSource??{contentId:load.contentId,contentHash:load.contentHash}
  const {body}=readIndustryDefinitionArtifact(await get(pin.contentId),{...pin,...item,templateId:load.templateId,scope:load.scope})
  plugins.push(readIndustryPluginDefinition(body))
 }
 await assertTeamPluginAdoptionVersions(db,owner,market,load.scope,plugins,[load.id],false)
 return {items,employees,derived,workflowOverrides}
}
