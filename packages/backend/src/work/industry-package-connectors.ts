import type {PoolClient} from 'pg'
import {
 WorkError,isIndustryPackageConnectorKind,marketResourceIdentityKey,readIndustryDataSourceDefinition,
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

type Resource=IndustryLoadSourceSnapshot['resources'][number]
const invalid=()=>new WorkError('teloa/invalid-input','请选择当前业务包内同一资源的已安装版本。')

export async function listPackageConnectorCandidates(db:PoolClient,owner:string,load:IndustryLoadRecord,content:MarketContent):Promise<IndustryConnectorCandidates>{
 const manifest=validateManifest(content.metadata),items:IndustryConnectorCandidates['items']=[]
 if(manifest.format!=='teloa.business-package/v5')return {loadId:load.id,mappingHash:load.mappingHash,items}
 const byLocal=new Map(load.items.map(item=>[item.localId,item]))
 const resources=manifest.resources.flatMap(resource=>{
  const item=byLocal.get(resource.id)
  return resource.identity&&resource.source.kind==='local'&&item&&isIndustryPackageConnectorKind(resource.kind)?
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
  if(versions.length)items.push({localId:item.localId,title:item.title,kind:item.kind,version:item.version,versions})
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
 const items:IndustryConnectorPreview['items']=[]
 for(const {localId,entryId} of changes){
  const previous=load.items.find(item=>item.localId===localId),item=resources.find(item=>item.localId===localId)
  const original=baseline.resources.find(resource=>resource.id===localId),entry=entryId?entries.get(entryId):undefined
  if(!previous||!item||!original?.identity||!isIndustryPackageConnectorKind(previous.kind)||previous.kind!==original.kind||
   entryId&&(!entry?.identity||entry.kind!==previous.kind||marketResourceIdentityKey(entry.identity)!==marketResourceIdentityKey(original.identity)))throw invalid()
  const content=await get(entry?.source.contentId??load.contentId)
  const source=entry?readInstalledPackageResource(content,entry):undefined
  const definition=source?.selectedResource??original
  if(previous.version===definition.version&&previous.status!=='skipped'&&previous.status!=='detached')
   throw new WorkError('teloa/conflict','所选资源已经采用此版本，请重新选择。')
  const pin=entry&&content.id!==load.contentId?entry.source:undefined
  const fixed={...(pin??{contentId:load.contentId,contentHash:load.contentHash}),localId,kind:item.kind,version:definition.version}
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
 return items
}
