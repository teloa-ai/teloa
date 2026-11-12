import {sha256Digest} from '@teloa/contract'
import {industryUpdateCanonical,isIndustryPackageWorkflowKind,readBusinessDashboardResource,skillFrontmatterName,type BusinessDashboardResourceDefinition,type DigitalRole,type EmployeeKnowledgeContent,type SourceReference,type WorkResource} from '@teloa/contract'
import {assertCompleteBusinessKnowledgeScope,completeBusinessCrossScope,type CompleteBusinessAdoptedDefinition,type CompleteBusinessPackageInput} from './complete-business-package.ts'
import type {BusinessShareSource} from './business-share-source.ts'
import type {IndustryLoadApi,IndustryLoadRecord} from './industry-load-api.ts'
import type {IndustryRoleApi,IndustryRoleInstance} from './industry-role-api.ts'
import type {MarketContentApi} from './market-content-api.ts'
import type {ResourceApi} from './resource-api.ts'
import type {RoleApi} from './role-api.ts'
import type {ShareSkillSource} from './share-package-plan.ts'
import type {IndustryKnowledgeApi} from './industry-knowledge-api.ts'
import {inspectIndustryContent} from './industry-content.ts'
import {isIndustryManifest} from './industry-manifest.ts'
import type {CompleteBusinessSkillTarget} from './template-share-skill-sources.ts'

export type CompleteBusinessSnapshot=Pick<CompleteBusinessPackageInput,'scope'|'packages'|'roles'|'declarations'|'knowledge'|'configuration'>
export type CompleteBusinessSource={read:(scope:string)=>Promise<CompleteBusinessSnapshot>}
type Ports={
 declarations:BusinessShareSource;loads:Pick<IndustryLoadApi,'list'>;roles:Pick<RoleApi,'list'>
 readDeclarations?:(scope:string,loads:readonly IndustryLoadRecord[])=>ReturnType<BusinessShareSource['read']>
 industryRoles:Pick<IndustryRoleApi,'list'>;market:Pick<MarketContentApi,'list'|'hydrate'>
 resources:Pick<ResourceApi,'directory'|'sources'|'employeeKnowledge'|'listKnowledgeVersions'|'readKnowledgeVersion'>;skills:(targets:readonly CompleteBusinessSkillTarget[])=>Promise<ShareSkillSource[][]>
 industryKnowledge:Pick<IndustryKnowledgeApi,'list'>
 readConfiguration?:(scope:string)=>Promise<{resource:BusinessDashboardResourceDefinition;configurationHash:string}|null>
}
const changed=()=>Object.assign(Error('业务包内容在读取期间发生变化，请重新生成预览。'),{code:'teloa/version-conflict'})
const unavailable=()=>Object.assign(Error('完整业务包所需的固定内容暂不可读取，请刷新后重试。'),{code:'teloa/source-unavailable'})
const loadKey=(rows:readonly IndustryLoadRecord[])=>JSON.stringify(rows.map(row=>[row.id,row.mappingHash,row.contentHash,row.status,
 row.items.flatMap(item=>item.status==='skipped'||item.definitionSource?[[item.localId,item.version,item.status,item.definitionSource]]:[])]).sort(([a],[b])=>String(a).localeCompare(String(b))))
const roleKey=(rows:readonly DigitalRole[])=>JSON.stringify([...rows].sort((a,b)=>a.id.localeCompare(b.id)))
const documentKey=(rows:readonly Pick<EmployeeKnowledgeContent,'resourceId'|'bodyVersion'|'contentHash'|'resource'>[])=>JSON.stringify(rows.map(row=>[row.resourceId,row.bodyVersion,row.contentHash,row.resource.id,row.resource.version]).sort(([a],[b])=>String(a).localeCompare(String(b))))
const resourceKey=(rows:readonly WorkResource[])=>industryUpdateCanonical([...rows].sort((a,b)=>a.id.localeCompare(b.id)))
const configurationKey=(value:{resource:BusinessDashboardResourceDefinition;configurationHash:string}|null|undefined)=>industryUpdateCanonical(value)
const contentHash=async(text:string)=>Array.from(new Uint8Array(await sha256Digest(new TextEncoder().encode(text))),byte=>byte.toString(16).padStart(2,'0')).join('')
function origin(role:DigitalRole,loads:readonly IndustryLoadRecord[],instances:readonly IndustryRoleInstance[]){
 for(const load of loads)for(const item of load.items){
  if(item.kind!=='role'||item.status==='skipped')continue
  if(instances.some(row=>row.role?.id===role.id&&(row.loadId===load.id&&row.itemInstanceId===item.instanceId||item.carriedFrom!==undefined&&row.itemInstanceId===item.carriedFrom)))return {loadId:load.id,localId:item.localId}
 }
 return undefined
}

function skillTargets(scope:string,roles:readonly DigitalRole[],loads:readonly IndustryLoadRecord[],instances:readonly IndustryRoleInstance[],packages:CompleteBusinessSnapshot['packages']):CompleteBusinessSkillTarget[]{
 const scopedLoads=loads.filter(load=>load.scope===scope),namesByLoad=new Map<string,Map<string,string|undefined>>()
 for(const {loadId,item} of packages){
  if(!scopedLoads.some(load=>load.id===loadId)||!isIndustryManifest(item.manifest))continue
  namesByLoad.set(loadId,new Map(inspectIndustryContent(item.manifest,item.packageContent!).flatMap(row=>row.definition?.kind==='skill'?[[row.id,skillFrontmatterName(row.definition.text)]]:[])))
 }
 return roles.map(role=>({names:role.skills,items:scopedLoads.flatMap(load=>{
  const source=origin(role,[load],instances),roleItem=load.items.find(item=>item.localId===source?.localId)
  if(!roleItem)return []
  const links=new Set(load.relations.filter(link=>link.kind==='role-skill'&&link.from===roleItem.instanceId).map(link=>link.to))
  return load.items.filter(item=>item.kind==='skill'&&links.has(item.instanceId)).map(item=>{
   const name=namesByLoad.get(load.id)?.get(item.localId)
   return {loadId:load.id,itemInstanceId:item.instanceId,localId:item.localId,...(name?{name}:{})}
  })
 })}))
}

/** 固定业务包和员工当前正文的只读快照；读取后重核版本，不把半旧半新的内容交给打包器。 */
export function createCompleteBusinessSource(ports:Ports):CompleteBusinessSource{
 return {async read(scope){
  if(!/^[a-zA-Z0-9_-]{1,64}$/.test(scope))throw unavailable()
  const readConfiguration=async()=>{
   if(!ports.readConfiguration)return undefined
   const value=await ports.readConfiguration(scope)
   if(value===null)return null
   const resource=readBusinessDashboardResource(value.resource)
   if(!/^[a-f0-9]{64}$/.test(value.configurationHash))throw unavailable()
   if(resource.configuration.scope!==scope&&resource.configuration.scope!=='template')throw completeBusinessCrossScope(resource.configuration.title,scope)
   return {resource:structuredClone(resource),configurationHash:value.configurationHash}
  }
  const [allLoads,allRoles,instances,marketItems,directory,knowledgeInstances,sources,configuration]=await Promise.all([ports.loads.list(),ports.roles.list(),ports.industryRoles.list(),ports.market.list(),ports.resources.directory(),ports.industryKnowledge.list(),ports.resources.sources(),readConfiguration()])
  const roles=allRoles.filter(row=>row.kind==='employee'&&row.state!=='retired'&&row.scopes.includes(scope)).sort((a,b)=>a.id.localeCompare(b.id))
  const activeLoads=allLoads.filter(row=>row.status==='active'),selectedLoads=new Set(activeLoads.filter(row=>row.scope===scope&&row.space.scope===scope).map(row=>row.id))
  for(const role of roles){const inherited=origin(role,activeLoads,instances);if(inherited)selectedLoads.add(inherited.loadId)}
  const loads=activeLoads.filter(row=>selectedLoads.has(row.id)).sort((a,b)=>a.id.localeCompare(b.id))
  const declarations=await (ports.readDeclarations?ports.readDeclarations(scope,loads):ports.declarations.read(scope))
  const marketByContent=new Map(marketItems.flatMap(item=>item.contentStorage?[[item.contentStorage.contentId,item] as const]:[]))
  const contents=new Map<string,ReturnType<Ports['market']['hydrate']>>()
  const readContent=async(contentId:string,hash:string)=>{
   let pending=contents.get(contentId)
   if(!pending){
    const summary=marketByContent.get(contentId)
    if(!summary)throw unavailable()
    pending=ports.market.hydrate(summary);contents.set(contentId,pending)
   }
   const item=await pending
   if(!item.packageContent||item.contentStorage?.contentId!==contentId||item.packageContent.hash!==hash)throw unavailable()
   return item
  }
  const packages=await Promise.all(loads.map(async load=>{
   const item=await readContent(load.contentId,load.contentHash),adoptedDefinitions:CompleteBusinessAdoptedDefinition[]=[]
   for(const adopted of load.items){
    if(!adopted.definitionSource)continue
    const fixed=await readContent(adopted.definitionSource.contentId,adopted.definitionSource.contentHash)
    const sourceId=adopted.definitionSource.resourceId??adopted.localId
    if(!isIndustryManifest(fixed.manifest))throw unavailable()
    const resource=fixed.manifest.resources.find(row=>row.id===sourceId)
    if(!resource||resource.kind!==adopted.kind||resource.version!==adopted.version||resource.source.kind!=='local')throw unavailable()
    const content=fixed.packageContent!,path=content.manifestPath.slice(0,content.manifestPath.lastIndexOf('/')+1)+resource.source.path
    const file=content.files.find(row=>row.path===path)
    if(!file)throw unavailable()
    adoptedDefinitions.push({resource:{...resource,id:adopted.localId,required:adopted.required},bytes:file.bytes,fileHash:file.hash,
     ...adopted.definitionSource.resourceId&&isIndustryPackageWorkflowKind(resource.kind)?
      {workflowSource:{resourceId:sourceId,resources:fixed.manifest.resources}}:{}})
   }
   const skippedResourceIds=load.items.filter(item=>item.status==='skipped').map(item=>item.localId)
   const localIds=new Map(load.items.map(row=>[row.instanceId,row.localId]))
   const baseIds=new Set(isIndustryManifest(item.manifest)?item.manifest.resources.map(row=>row.id):[])
   const layout=adoptedDefinitions.some(({resource})=>!baseIds.has(resource.id))?{
    relations:load.relations.map(link=>({kind:link.kind,from:localIds.get(link.from)??'',to:localIds.get(link.to)??''})),
    entrypoints:load.entrypoints.map(id=>localIds.get(id)??''),
   }:undefined
   return {loadId:load.id,loadScope:load.scope,item:structuredClone(item),...adoptedDefinitions.length?{adoptedDefinitions}:{},...skippedResourceIds.length?{skippedResourceIds}:{},
    ...(layout?{layout}:{}),...(load.standaloneResourceId?{standaloneResourceId:load.standaloneResourceId}:{})}
  }))
  const targets=roles.some(role=>role.skills.length)?skillTargets(scope,roles,loads,instances,packages):[]
  const skills=targets.length?await ports.skills(targets):[]
  const employee=ports.resources.employeeKnowledge
  if(roles.some(role=>role.knowledge.length)&&!employee)throw unavailable()
  const roleSnapshots=await Promise.all(roles.map(async (role,index)=>{
   const documents:EmployeeKnowledgeContent[]=[]
   if(employee){
    const listed=await employee.list(role.id,{requireReady:true})
    if(new Set(listed.map(row=>row.resourceId)).size!==listed.length||listed.some(doc=>!role.knowledge.includes(doc.resourceId)))throw changed()
    for(const row of listed){
     assertCompleteBusinessKnowledgeScope(scope,row.title,row.resource.scopeIds)
     const value=await employee.read({roleId:role.id,resourceId:row.resourceId,version:row.bodyVersion})
     if(value.contentHash!==row.contentHash||value.resource.id!==row.resource.id)throw changed()
     assertCompleteBusinessKnowledgeScope(scope,value.title,value.resource.scopeIds)
     documents.push(value)
    }
   }
   const source=origin(role,loads,instances)
   return {role:{...structuredClone(role),scopes:[scope],knowledge:documents.map(document=>document.resourceId)},...(source?{origin:source}:{}),documents,skills:role.skills.map(name=>{const source=skills[index]?.find(row=>row.name===name);if(!source)throw unavailable();return source})}
  }))
  const included=new Set([...roles.flatMap(role=>role.knowledge),...roleSnapshots.flatMap(row=>row.documents.flatMap(document=>[document.resourceId,document.resource.id])),...knowledgeInstances.filter(row=>selectedLoads.has(row.loadId)).flatMap(row=>row.resource?[row.resource.id]:[])])
  const knowledgeSources=(rows:readonly SourceReference[])=>rows.filter(row=>row.knowledge?.scopeIds.includes(scope)).sort((a,b)=>a.id.localeCompare(b.id))
  const nativeSources=knowledgeSources(sources),nativeById=new Map(nativeSources.map(source=>[source.id,source.knowledge!]))
  const represented=(rows:readonly WorkResource[])=>rows.filter(row=>row.scopeIds.includes(scope)&&nativeById.has(row.sourceId))
  const projectedResources=represented(directory.resources),currentResources=projectedResources.filter(row=>row.status==='active'),extra=currentResources.filter(row=>!included.has(row.id)),knowledge:NonNullable<CompleteBusinessPackageInput['knowledge']>[number][]=[]
  for(const resource of currentResources)assertCompleteBusinessKnowledgeScope(scope,resource.title,resource.scopeIds)
  for(const resource of extra){
   const native=nativeById.get(resource.sourceId)!
   assertCompleteBusinessKnowledgeScope(scope,resource.title,native.scopeIds)
   const versions=await ports.resources.listKnowledgeVersions(native.knowledgeId),version=versions.find(row=>row.contentHash===resource.sourceVersion)
   if(!version)throw unavailable()
   const {ownerId,contentHash:versionHash,markdown}=await ports.resources.readKnowledgeVersion(native.knowledgeId,version.version)
   if(ownerId!==resource.ownerId||versionHash!==resource.sourceVersion)throw changed()
   if(await contentHash(markdown)!==resource.sourceVersion)throw changed()
   knowledge.push({title:resource.title,markdown,contentHash:resource.sourceVersion,sourceKey:'resource:'+resource.id})
  }
  // 已有工作资料投影的知识沿投影状态和版本分发。撤回后不能再由独立知识入口捎带进包。
  const representedSources=new Set([...projectedResources.map(row=>row.sourceId),...roleSnapshots.flatMap(row=>row.documents.flatMap(document=>[document.resource.sourceId,document.origin.sourceId]))])
  const standaloneSources=nativeSources.filter(source=>!representedSources.has(source.id))
  for(const source of standaloneSources){
   assertCompleteBusinessKnowledgeScope(scope,source.title,source.knowledge!.scopeIds)
   const value=await ports.resources.readKnowledgeVersion(source.knowledge!.knowledgeId,source.knowledge!.knowledgeVersion)
   if(value.contentHash!==source.version||await contentHash(value.markdown)!==source.version)throw changed()
   knowledge.push({title:source.title,markdown:value.markdown,contentHash:value.contentHash,sourceKey:'knowledge:'+source.knowledge!.knowledgeId})
  }
  const [currentLoads,currentRoles,currentDirectory,currentDeclarations,currentSkills,currentConfiguration,currentSources]=await Promise.all([ports.loads.list(),ports.roles.list(),ports.resources.directory(),ports.readDeclarations?ports.readDeclarations(scope,loads):ports.declarations.read(scope),targets.length?ports.skills(targets):Promise.resolve([]),readConfiguration(),ports.resources.sources()])
  if(loadKey(loads)!==loadKey(currentLoads.filter(row=>row.status==='active'&&(selectedLoads.has(row.id)||row.scope===scope&&row.space.scope===scope)))||roleKey(roles)!==roleKey(currentRoles.filter(row=>row.kind==='employee'&&row.state!=='retired'&&row.scopes.includes(scope)))||resourceKey(projectedResources)!==resourceKey(represented(currentDirectory.resources))||industryUpdateCanonical(nativeSources)!==industryUpdateCanonical(knowledgeSources(currentSources))||industryUpdateCanonical(declarations)!==industryUpdateCanonical(currentDeclarations)||industryUpdateCanonical(skills)!==industryUpdateCanonical(currentSkills)||configurationKey(configuration)!==configurationKey(currentConfiguration))throw changed()
  if(employee)for(const row of roleSnapshots){if(documentKey(row.documents)!==documentKey(await employee.list(row.role.id,{requireReady:true})))throw changed()}
  return {scope,packages,roles:roleSnapshots,declarations,knowledge,...(configuration===undefined?{}:{configuration:configuration?.resource??null})}
 }}
}
