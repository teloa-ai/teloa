import {createHash} from 'node:crypto'
import type {PoolClient} from 'pg'
import {
 WorkError,industryUpdateCanonical,isIndustryPackageVersionSelectionKind,marketResourceIdentityKey,readIndustryDataSourceDefinition,
 readIndustryMcpConnectionDefinition,readIndustryPluginDefinition,type IndustryConnectorCandidates,
 type IndustryConnectorPreview,type IndustryConnectorSelection,type IndustryPluginDefinition,type IndustryUpdateManifest,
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

type Resource=IndustryLoadSourceSnapshot['resources'][number]
const invalid=()=>new WorkError('teloa/invalid-input','请选择当前业务包内同一资源的已安装版本。')
const digest=(value:unknown)=>createHash('sha256').update(industryUpdateCanonical(value)).digest('hex')
type TemplateChange={itemInstanceId:string;localId:string;holder:string;plan:EmployeeTemplatePlan;choice:IndustryConnectorSelection['employeeChoice']}

function editedTemplateContent(owner:string,load:IndustryLoadRecord,item:Resource,resource:NonNullable<IndustryUpdateManifest['resources'][number]['identity']>,
 source:MarketContent,edit:NonNullable<IndustryConnectorSelection['employeeEdit']>){
 const id='employee-template-'+digest([owner,load.scope,load.templateId,resource]).slice(0,28)
 const version='1.0.0+local.'+digest([id,source.hash,item.version,item.modelDependencies??[],edit]).slice(0,32)
 const title=edit.definition.name,manifestPath='teloa.json'
 const manifest={format:'teloa.business-package/v5',purpose:'employee',id,identity:{namespace:'local.'+digest(owner).slice(0,16),name:id},
  version,title,description:'当前业务的员工模板修订',domain:load.domain,scope:load.scope,
  resources:[{id:item.localId,kind:'role',identity:resource,title,version,required:true,source:{kind:'local',path:'role.json'},
   ...(item.modelDependencies?{modelDependencies:item.modelDependencies}:{})}],relations:[],entrypoints:[]}
 const root=source.manifestPath.slice(0,source.manifestPath.lastIndexOf('/')+1)
 const files=[{path:manifestPath,bytes:Buffer.from(JSON.stringify(manifest))},{path:'role.json',bytes:Buffer.from(JSON.stringify(edit.definition))},
  ...source.files.filter(file=>['LICENSE','LICENSE.txt'].some(name=>file.path===root+name)).map(file=>({path:file.path.slice(root.length),bytes:file.bytes}))]
 return {version,title,input:{kind:'industry-template',source:{kind:'upload',name:'员工模板修订'},manifestPath,files,references:[]}}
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
 for(const {resource,item,identity} of resources){
  const available=item.status!=='skipped'&&item.status!=='detached'
  const versions=[
   ...(available&&item.version===resource.version?[]:[{entryId:null,version:resource.version}]),
   ...(byIdentity.get(marketResourceIdentityKey(identity))??[]).filter(entry=>entry.kind===item.kind&&entry.version!==resource.version&&
    (!available||entry.version!==item.version)).map(entry=>({entryId:entry.id,version:entry.version})),
  ]
  let employeeTemplate:IndustryConnectorCandidates['items'][number]['employeeTemplate']
  if(item.kind==='role'&&available){
   const target=loadedIndustryRoleTarget(load,item)
   const fixed=target.contentId===content.id?content:await market.getInTransaction(db,{ownerId:owner,kind:'human'},{contentId:target.contentId},false)
   const {definition,fileHash}=readIndustryRoleTemplate(fixed,target)
   if(definition.kind==='employee')employeeTemplate={fileHash,definition:{format:'teloa.role/v1',...definition}}
  }
  if(versions.length||employeeTemplate)items.push({localId:item.localId,title:item.title,kind:item.kind,version:item.version,versions,
   ...(employeeTemplate?{employeeTemplate}:{})})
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
 for(const {localId,entryId,employeeEdit,employeeChoice} of changes){
  const previous=load.items.find(item=>item.localId===localId),item=resources.find(item=>item.localId===localId)
  const original=baseline.resources.find(resource=>resource.id===localId),entry=entryId?entries.get(entryId):undefined
  if(!previous||!item||!original?.identity||!isIndustryPackageVersionSelectionKind(previous.kind)||previous.kind!==original.kind||
   (employeeEdit||employeeChoice)&&previous.kind!=='role'||
   entryId&&(!entry?.identity||entry.kind!==previous.kind||marketResourceIdentityKey(entry.identity)!==marketResourceIdentityKey(original.identity)))throw invalid()
  const content=await get(entry?.source.contentId??load.contentId)
  const source=entry?readInstalledPackageResource(content,entry):undefined
  const definition=source?.selectedResource??original
  if(!employeeEdit&&previous.version===definition.version&&previous.status!=='skipped'&&previous.status!=='detached')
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
 return {items,employees,derived}
}
