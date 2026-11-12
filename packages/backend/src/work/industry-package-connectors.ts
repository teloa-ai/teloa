import {createHash} from 'node:crypto'
import type {PoolClient} from 'pg'
import {
 WorkError,industryUpdateCanonical,isIndustryPackageAdoptionRemovalKind,isIndustryPackageVersionSelectionKind,isIndustryPackageWorkflowKind,marketResourceIdentityKey,readIndustryDataSourceDefinition,
 readIndustryMcpConnectionDefinition,readIndustryPluginDefinition,resolveIndustryWorkflowReferences,type IndustryConnectorCandidates,
 type IndustryConnectorPreview,type IndustryConnectorSelection,type IndustryDefinitionSource,type IndustryPackageTemplateCreate,type IndustryPluginDefinition,type IndustryUpdateManifest,type IndustryWorkflowDefinition,
} from '@teloa/contract'
import {validateIndustryResourceRelations,validateManifest,type MarketContent,type MarketContentStore} from '../market/content-store.ts'
import {readInstalledMarketLibraryEntries,readInstalledMarketReleases} from '../market/library.ts'
import {readInstalledPackageResource} from '../market/team-resource-adoption.ts'
import {readIndustryDefinitionArtifact} from './industry-definition-artifact.ts'
import {readIndustryExecutionToolDefinition} from './industry-execution-tool-source.ts'
import type {IndustryLoadRecord} from './industry-loads.ts'
import {industryManifestResourceAvailable,type IndustryLoadSourceSnapshot} from './industry-load-source.ts'
import {assertTeamPluginAdoptionVersions} from './team-plugin-versions.ts'
import {loadedIndustryRoleTarget,readIndustryRoleTemplate} from './industry-role-source.ts'
import {planEmployeeTemplateChange,readAdoptedEmployeeTemplateRole,resolveEmployeeTemplateChange,type EmployeeTemplatePlan} from './employee-template-upgrade.ts'
import {readIndustryWorkflowArtifact} from './industry-workflow-artifact.ts'

type Resource=IndustryLoadSourceSnapshot['resources'][number]
const invalid=()=>new WorkError('teloa/invalid-input','请选择当前业务包内同一资源的已安装版本。')
const digest=(value:unknown)=>createHash('sha256').update(industryUpdateCanonical(value)).digest('hex')
type TemplateChange={itemInstanceId:string;localId:string;holder:string;plan:EmployeeTemplatePlan;choice:IndustryConnectorSelection['employeeChoice']}

function editedTemplateContent(owner:string,load:IndustryLoadRecord,item:Resource,resource:NonNullable<IndustryUpdateManifest['resources'][number]['identity']>,
 source:MarketContent|undefined,edit:IndustryPackageTemplateCreate|NonNullable<IndustryConnectorSelection['employeeEdit']|IndustryConnectorSelection['workflowEdit']>){
 const employee=edit.definition.format==='teloa.role/v1'
 const name=(employee?'employee-template-':'workflow-template-')+digest([owner,load.scope,load.templateId,resource]).slice(0,28)
 const version='1.0.0+local.'+digest([name,source?.hash??null,item.version,item.modelDependencies??[],edit]).slice(0,32)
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
 const root=source?.manifestPath.slice(0,source.manifestPath.lastIndexOf('/')+1)??''
 const files=[{path:manifestPath,bytes:Buffer.from(JSON.stringify(manifest))},{path,bytes:body},
  ...source?.files.filter(file=>['LICENSE','LICENSE.txt'].some(name=>file.path===root+name)).map(file=>({path:file.path.slice(root.length),bytes:file.bytes}))??[]]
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

function localResource(content:MarketContent,load:IndustryLoadRecord,item:IndustryLoadRecord['items'][number]){
 const pin=item.definitionSource
 if(!pin||item.kind!=='role'&&!isIndustryPackageWorkflowKind(item.kind))throw invalid()
 return readIndustryDefinitionArtifact(content,{...pin,...item,templateId:load.templateId,scope:load.scope}).resource
}

export async function listPackageConnectorCandidates(db:PoolClient,owner:string,load:IndustryLoadRecord,content:MarketContent,market:MarketContentStore):Promise<IndustryConnectorCandidates>{
 const manifest=validateManifest(content.metadata),items:IndustryConnectorCandidates['items']=[]
 if(manifest.format!=='teloa.business-package/v5')return {loadId:load.id,mappingHash:load.mappingHash,items}
 const definitions=new Map([[content.id,content]])
 const getDefinition=async(id:string)=>{
  const cached=definitions.get(id)
  if(cached)return cached
  const fixed=await market.getInTransaction(db,{ownerId:owner,kind:'human'},{contentId:id},false)
  if(fixed.ownerId!==owner)throw invalid()
  definitions.set(id,fixed)
  return fixed
 }
 const byLocal=new Map(manifest.resources.map(item=>[item.id,item])),resources=[]
 for(const item of load.items){
  const original=byLocal.get(item.localId)
  const versionable=isIndustryPackageVersionSelectionKind(item.kind)
  const resource=original??(versionable&&item.definitionSource?localResource(await getDefinition(item.definitionSource.contentId),load,item):undefined)
  if(versionable&&resource?.identity&&resource.source.kind==='local')resources.push({original,resource,item,identity:resource.identity})
  else if(isIndustryPackageAdoptionRemovalKind(item.kind)){
   const canRemove=item.status!=='skipped'&&!item.required
   const versions=item.status==='skipped'&&original&&industryManifestResourceAvailable(content,original)?[{entryId:null,version:original.version}]:[]
   if(canRemove||versions.length)items.push({localId:item.localId,title:item.title,kind:item.kind,version:item.version,versions,...(canRemove?{canRemove:true}:{})})
  }
 }
 const releases=await readInstalledMarketReleases(db,owner,resources.map(row=>row.identity))
 const byIdentity=new Map<string,typeof releases>()
 for(const entry of releases){
  if(!entry.identity)continue
  const key=marketResourceIdentityKey(entry.identity),versions=byIdentity.get(key)??[]
  versions.push(entry);byIdentity.set(key,versions)
 }
 for(const {original,resource,item,identity} of resources){
  const available=item.status!=='skipped'&&item.status!=='detached'
  const canRemove=item.status!=='skipped'&&!item.required
  const versions=[
   ...(!original||available&&item.version===resource.version||!industryManifestResourceAvailable(content,original)?[]:[{entryId:null,version:resource.version}]),
   ...(byIdentity.get(marketResourceIdentityKey(identity))??[]).filter(entry=>entry.kind===item.kind&&entry.version!==original?.version&&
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
  if(versions.length||employeeTemplate||workflowTemplate||canRemove)items.push({localId:item.localId,title:item.title,kind:item.kind,version:item.version,versions,
   ...(employeeTemplate?{employeeTemplate}:{}),...(workflowTemplate?{workflowTemplate}:{}),...(canRemove?{canRemove:true}:{})})
 }
 return {loadId:load.id,mappingHash:load.mappingHash,items:items.sort((a,b)=>a.localId.localeCompare(b.localId))}
}

/** 只改变明确选择的资源定义。实例和运行权限在现有准备入口核对。 */
export async function preparePackageConnectorChanges(db:PoolClient,owner:string,market:MarketContentStore,load:IndustryLoadRecord,
 baseline:IndustryUpdateManifest,snapshot:IndustryLoadSourceSnapshot,changes:readonly IndustryConnectorSelection[]){
 const {resources}=snapshot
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
 const removed=new Set(changes.filter(change=>change.remove).map(change=>change.localId))
 const restored=new Set<string>()
 const links=changes.flatMap(({localId,create})=>(create?.links??[]).map(link=>{
  if(link.from!==localId&&link.to!==localId)throw new WorkError('teloa/invalid-input','新增模板的关联必须包含该模板。')
  return link
 }))
 for(const {localId,entryId,employeeEdit,employeeChoice,workflowEdit,create,remove} of changes){
  const previous=load.items.find(item=>item.localId===localId),item=resources.find(item=>item.localId===localId)
  const published=baseline.resources.find(resource=>resource.id===localId)
  if(create){
   if(previous||item||published)throw new WorkError('teloa/conflict','此业务包已使用该资源编号，请为新模板选择其他编号。',{resourceId:localId})
   const definition=create.definition,kind=definition.format==='teloa.role/v1'?'role':definition.format==='teloa.plan/v1'?'plan':'work-template'
   if(definition.format==='teloa.work-template/v1'&&(definition.id!==localId||definition.domain!==load.scope))throw new WorkError('teloa/invalid-input','新任务模板的编号和业务范围须与当前包一致。')
   const resource:Resource={localId,kind,title:definition.format==='teloa.role/v1'?definition.name:definition.title,version:'version' in definition?definition.version:'1.0.0',required:false,available:true}
   const identity={namespace:'local.'+digest([owner,load.scope]).slice(0,24),name:kind+'-'+digest([load.templateId,localId]).slice(0,28)}
   const edit=editedTemplateContent(owner,load,resource,identity,undefined,create)
   resource.version=edit.version
   resources.push(resource)
   if(kind==='work-template')snapshot.entrypoints.push(localId)
   derived.push({item:resource,input:edit.input})
   const workflow=edit.definition.format==='teloa.role/v1'?undefined:{before:null,after:edit.definition}
   if(workflow)workflowOverrides.set(localId,workflow.after)
   items.push({localId,title:resource.title,beforeVersion:null,version:edit.version,requiresPreparation:kind==='role',...(workflow?{workflow}:{})})
   continue
  }
  if(remove){
   if(!previous||!item||!isIndustryPackageAdoptionRemovalKind(item.kind)||previous.required||previous.status==='skipped')
    throw new WorkError('teloa/conflict','只能解除当前业务包正在采用的可选资源。',{resourceId:localId})
   if(item.kind!=='role'&&!isIndustryPackageWorkflowKind(item.kind)&&snapshot.relations.some(link=>link.to===localId&&!removed.has(link.from)))
    throw new WorkError('teloa/conflict','仍有员工模板依赖此资源，请先处理关联。',{resourceId:localId})
   if(published){item.available=false;delete item.definitionSource}
   else resources.splice(resources.indexOf(item),1)
   items.push({localId,title:previous.title,beforeVersion:previous.version,version:null,requiresPreparation:false})
   continue
  }
  if(previous?.status==='skipped'&&published)restored.add(localId)
  if(previous?.status==='skipped'&&item&&published&&(!isIndustryPackageVersionSelectionKind(item.kind)||published.source.kind==='public')){
   if(entryId||employeeEdit||employeeChoice||workflowEdit||!isIndustryPackageAdoptionRemovalKind(item.kind))throw invalid()
   if(!industryManifestResourceAvailable(await get(load.contentId),published))throw new WorkError('teloa/source-unavailable','原包资源尚不可用，无法恢复采用。',{resourceId:localId})
   item.version=published.version;item.title=published.title;item.available=true
   items.push({localId,title:item.title,beforeVersion:previous.version,version:item.version,requiresPreparation:true})
   continue
  }
  const original=published??(previous?.definitionSource?localResource(await get(previous.definitionSource.contentId),load,previous):undefined)
  const entry=entryId?entries.get(entryId):undefined
  if(!previous||!item||!original?.identity||!isIndustryPackageVersionSelectionKind(previous.kind)||previous.kind!==original.kind||
   (employeeEdit||employeeChoice)&&previous.kind!=='role'||
   workflowEdit&&!isIndustryPackageWorkflowKind(previous.kind)||
   entryId&&(!entry?.identity||entry.kind!==previous.kind||marketResourceIdentityKey(entry.identity)!==marketResourceIdentityKey(original.identity)))throw invalid()
  const content=await get(entry?.source.contentId??(published?load.contentId:previous.definitionSource!.contentId))
  const source=entry?readInstalledPackageResource(content,entry):undefined
  const definition=source?.selectedResource??original
  if(!employeeEdit&&!workflowEdit&&previous.version===definition.version&&previous.status!=='skipped'&&previous.status!=='detached')
   throw new WorkError('teloa/conflict','所选资源已经采用此版本，请重新选择。')
  const pin=entry&&content.id!==load.contentId?entry.source:published?undefined:previous.definitionSource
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
 if(resources.length>500)throw new WorkError('teloa/invalid-input','业务包资源不能超过 500 项。')
 const active=new Set(resources.filter(resource=>resource.available).map(resource=>resource.localId))
 if(links.some(link=>!active.has(link.from)||!active.has(link.to)))throw new WorkError('teloa/conflict','新增模板关联的资源尚未采用。')
 const existing=snapshot.relations.filter(link=>!removed.has(link.from)&&!removed.has(link.to)),selected=[...existing,...links]
 const keys=new Set(selected.map(link=>digest(link)))
 for(const link of baseline.relations)if((restored.has(link.from)||restored.has(link.to))&&active.has(link.from)&&active.has(link.to)&&!keys.has(digest(link)))selected.push(link)
 snapshot.relations=validateIndustryResourceRelations(selected,
  new Map(resources.map(resource=>[resource.localId,resource])))
 snapshot.entrypoints=[...new Set([...snapshot.entrypoints.filter(id=>!removed.has(id)),...baseline.entrypoints.filter(id=>restored.has(id))])]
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
