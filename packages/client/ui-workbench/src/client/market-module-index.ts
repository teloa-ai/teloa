import {resolveMarketLocalizedMetadata} from './market-locale-metadata.ts'
import {marketResourceIdentityKey,type MarketLibraryEntry,type MarketLibrarySource,type MarketResourceIdentity,type MarketTaxonomy,type MarketCatalogModule,type MarketConfigurationModule,type MarketModuleCatalogUse,type MarketConfigurationAdoption,type MarketModuleAdoption} from '@teloa/contract'
import {isIndustryManifest,type IndustryResourceKind} from './industry-manifest.ts'
import {localizedMarketItemCopy,marketEntryCategory,type MarketBrowseKind} from './market-home-presentation.ts'
import {localizedIndustryResourceTitle} from './industry-template-presentation.ts'
import {marketItemId} from './market-item-identity.ts'
import type {MarketItem} from './market-preview.ts'
import {catalogEntryTitle,catalogText,type MarketCatalogItem} from './market-catalog-api.ts'

export const marketModuleKinds={employees:['role'],apps:['application','mcp'],skill:['skill'],knowledge:['knowledge'],'data-source':['data-source'],'work-template':['work-template'],plan:['plan'],'object-type':['object-type'],'business-view':['business-view'],'business-action':['business-action'],dashboard:['business-configuration'],plugin:['plugin']} as const satisfies Record<string,readonly IndustryResourceKind[]>
export type MarketModuleType=keyof typeof marketModuleKinds
export const marketNavigation=['teams','employees','apps','skill','knowledge','data-source','work-template','plan','object-type','business-view','business-action','dashboard','plugin','model','all'] as const
export function marketModuleType(kind:MarketBrowseKind):MarketModuleType|undefined{const key=marketEntryCategory(kind);return Object.hasOwn(marketModuleKinds,key)?key as MarketModuleType:undefined}
export type MarketModuleSource={key:string;itemId?:string;title:string;version:string;resourceId:string;target?:{contentId:string;contentHash:string};resolvedSource?:MarketLibrarySource;artifactHash?:string;installed?:MarketLibraryEntry;available:boolean;configurationModules?:MarketConfigurationModule[];component?:Pick<MarketConfigurationModule,'kind'|'id'>;adoptions?:{id:string;title:string;version:string;scope?:string;withdrawn?:true;loadId?:string}[];catalog?:{entryId:string;version:string;treeHash:string};catalogEntry?:{entryId:string;version:string;delivery:MarketCatalogItem['entry']['delivery']};via?:{key:string;title:string;version:string}[]}
export type MarketModuleRow={key:string;kind:IndustryResourceKind;identity?:MarketResourceIdentity;title:string;taxonomy:MarketTaxonomy;sources:MarketModuleSource[];conflict:boolean}
const emptyTaxonomy=():MarketTaxonomy=>({functions:[],industries:[]})
const keyFor=(identity:MarketResourceIdentity|undefined,source:string,resourceId:string)=>identity?'identity:'+marketResourceIdentityKey(identity):JSON.stringify(['source',source,resourceId])

/** 仅索引可见摘要和本人安装记录。身份合并不挑选来源、不合并信任声明，也不赋予执行权限。 */
export function marketModuleIndex(items:readonly MarketItem[],installed:readonly MarketLibraryEntry[],locale:string,remote:readonly MarketCatalogModule[]=[],catalog:readonly MarketCatalogItem[]=[],configurationAdoptions:readonly MarketConfigurationAdoption[]=[],scopeNames:Readonly<Record<string,string>>={},moduleAdoptions:readonly MarketModuleAdoption[]=[]):MarketModuleRow[]{
 const rows=new Map<string,MarketModuleRow>()
 const savedItems=new Map(items.flatMap(item=>item.contentStorage?[[item.contentStorage.contentId,item] as const]:[]))
 const localizedTitle=(row:Pick<MarketModuleCatalogUse,'title'|'localizedTitle'>)=>row.localizedTitle?resolveMarketLocalizedMetadata(row.localizedTitle,locale).value:row.title
 const add=(key:string,kind:IndustryResourceKind,title:string,identity:MarketResourceIdentity|undefined,taxonomy:MarketTaxonomy|undefined,source:MarketModuleSource)=>{
  let row=rows.get(key)
  if(!row){row={key,kind,title,...(identity?{identity}:{}),taxonomy:emptyTaxonomy(),sources:[],conflict:false};rows.set(key,row)}
  if(row.kind!==kind||source.artifactHash&&row.sources.some(prior=>prior.version===source.version&&prior.artifactHash&&prior.artifactHash!==source.artifactHash))row.conflict=true
  for(const dimension of ['functions','industries'] as const)row.taxonomy[dimension]=[...new Set([...row.taxonomy[dimension],...(taxonomy?.[dimension]??[])])]
  const prior=row.sources.find(value=>value.key===source.key)
  if(prior){if(prior.version!==source.version||prior.target?.contentHash!==source.target?.contentHash)row.conflict=true;if(source.installed)prior.installed=source.installed;if(source.artifactHash)prior.artifactHash=source.artifactHash;if(source.catalog)prior.catalog=source.catalog;if(source.configurationModules)prior.configurationModules=source.configurationModules;if(source.adoptions)(prior.adoptions??=[]).push(...source.adoptions);prior.available||=source.available;prior.via=[...new Map([...(prior.via??[]),...(source.via??[])].map(use=>[use.key,use])).values()]}else row.sources.push(source)
 }
 for(const item of items){
  const storage=item.contentStorage,contentHash=item.packageContent?.hash??item.hash,target=storage&&contentHash?{contentId:storage.contentId,contentHash}:undefined
  const sourceId=storage?.contentId??marketItemId(item),copy=localizedMarketItemCopy(item,locale)
  if(isIndustryManifest(item.manifest)){
   for(const resource of item.manifest.resources){
    // execution-tool 是旧操作适配器，留在来源详情；不创建独立的工具或应用资源卡。
    if(resource.kind==='execution-tool')continue
    const reference=storage?.references?.find(row=>row.resourceId===resource.id)??item.packageContent?.resolved?.find(row=>row.resourceId===resource.id)
    const identitySource=resource.source.kind==='public'&&reference?.sourceContentId?reference.sourceContentId:sourceId
    const resourceId=resource.source.kind==='public'&&reference?.sourceResourceId?reference.sourceResourceId:resource.id
    const localPath=resource.source.kind==='local'?resource.source.path:undefined
    const available=storage?.resourceIds?storage.resourceIds.includes(resource.id):resource.source.kind==='local'?!!item.packageContent?.files.some(file=>file.path===(item.packageContent!.manifestPath.includes('/')?item.packageContent!.manifestPath.slice(0,item.packageContent!.manifestPath.lastIndexOf('/')+1):'')+localPath):!!reference
    const resolvedSource=resource.source.kind==='public'&&reference?.sourceContentId?{contentId:reference.sourceContentId,contentHash:reference.sourceHash,resourceId}:undefined
    const origin=resolvedSource?savedItems.get(resolvedSource.contentId):item
    const summaries=origin?.contentStorage?.configurationModules
    const configurationModules=resource.kind==='business-configuration'&&summaries&&Object.hasOwn(summaries,resourceId)&&(!resolvedSource||(origin?.packageContent?.hash??origin?.hash)===resolvedSource.contentHash)?summaries[resourceId]:undefined
    add(keyFor(resource.identity,identitySource,resourceId),resource.kind,localizedIndustryResourceTitle(resource,locale),resource.identity,resource.taxonomy,{key:JSON.stringify([sourceId,resource.id]),itemId:item.id,title:copy.title,version:resource.version,resourceId:resource.id,...(target?{target}:{}),...(resolvedSource?{resolvedSource}:{}),...(configurationModules?{configurationModules}:{}),available})
   }
  }else{
   const kind=item.resourceKind??(item.kind==='skill'?'skill':item.kind==='role'?'role':item.kind==='template'?'work-template':undefined)
   if(!kind||kind==='execution-tool')continue
   const identity=item.atomicSkill?.identity??storage?.identity,resourceId=item.atomicSkill?.id??storage?.resourceIds?.[0]??item.manifest?.id??item.id
   add(keyFor(identity,sourceId,resourceId),kind,copy.title,identity,item.taxonomy,{key:JSON.stringify([sourceId,resourceId]),itemId:item.id,title:copy.title,version:item.version,resourceId,...(target?{target}:{}),available:!!target})
  }
 }
 const moduleRows=new Map<string,string>(),modules=new Map(remote.map(module=>[module.key,module]))
 const entries=new Map(catalog.map(item=>[item.entry.id,item]))
 for(const module of remote){
  if(module.kind==='execution-tool')continue
  const source=module.source,entry=entries.get(source.entryId),verifiedContent=entry?.entry.version===source.version&&entry.artifact?.treeHash===source.treeHash?entry.addedContentId:null
  const contentId=source.contentId??verifiedContent,sourceId=contentId??JSON.stringify(['catalog',source.entryId,source.version,source.treeHash]),target=contentId?{contentId,contentHash:source.contentHash}:undefined
  const key=keyFor(module.identity,sourceId,source.resourceId);moduleRows.set(module.key,key)
  add(key,module.kind,localizedTitle(module),module.identity,module.taxonomy,{key:JSON.stringify([sourceId,source.resourceId]),title:localizedTitle(source),version:module.version,resourceId:source.resourceId,...(target?{target}:{}),available:module.available,...(module.artifactHash?{artifactHash:module.artifactHash}:{}),...(module.configurationModules?{configurationModules:module.configurationModules}:{}),catalog:{entryId:source.entryId,version:source.version,treeHash:source.treeHash},via:[{key:JSON.stringify([module.via.entryId,module.via.version,module.via.resourceId]),title:localizedTitle(module.via),version:module.via.version}]})
 }
 // 内容关联由宿主对实际工件核验而来；没有稳定身份的旧资源也能与其确切导入合并。
 const contentRows=new Map<string,string|null>()
 const remember=(contentId:string,resourceId:string,rowKey:string)=>{const key=JSON.stringify([contentId,resourceId]),prior=contentRows.get(key);contentRows.set(key,prior===undefined||prior===rowKey?rowKey:null)}
 for(const row of rows.values())for(const source of row.sources)if(source.target)remember(source.target.contentId,source.resourceId,row.key)
 for(const entry of installed)remember(entry.source.contentId,entry.source.resourceId,keyFor(entry.identity,entry.source.contentId,entry.source.resourceId))
 for(const item of catalog){
  const entry=item.entry,kind=entry.kind==='skill'?'skill':entry.kind==='role'?'role':entry.kind==='connector'?'mcp':entry.kind==='dashboard'?'business-configuration':undefined
  if(!kind)continue // 团队/看板包装不重复计为其内部模块；模型保留专用目录。
  if(entry.kind==='dashboard'&&!item.moduleKey&&remote.some(module=>module.via.entryId===entry.id&&module.kind==='business-configuration'))continue
  const module=item.moduleKey?modules.get(item.moduleKey):undefined,verified=entry.kind!=='skill'||module?.source.entryId===entry.id&&module.source.version===entry.version&&module.source.treeHash===item.artifact?.treeHash
  const alias=verified&&module?.kind===kind?moduleRows.get(module.key):undefined
  const resourceId=entry.kind==='skill'?entry.skill.name:module?.source.resourceId??entry.id
  const imported=item.addedContentId&&entry.kind==='skill'?contentRows.get(JSON.stringify([item.addedContentId,resourceId])):undefined
  const key=alias??imported??JSON.stringify(['catalog-entry',entry.id]),row=rows.get(key),title=catalogText(catalogEntryTitle(entry),locale)
  add(key,kind,title,row?.identity??(alias?module?.identity:undefined),entry.taxonomy,{key:JSON.stringify(['catalog-entry',entry.id,entry.version,item.artifact?.treeHash]),title,version:alias?module!.version:entry.version,resourceId,available:entry.compatibility.status!=='unsupported',catalogEntry:{entryId:entry.id,version:entry.version,delivery:entry.delivery},...(alias&&module?.artifactHash?{artifactHash:module.artifactHash}:{})})
 }
 for(const adoption of moduleAdoptions){
  const {source,identity,version,title,sourceTitle,artifactHash,scope,teamTitle,itemInstanceId,taxonomy,kind,withdrawn,loadId}=adoption
  if(kind==='execution-tool')continue
  const {contentId,contentHash,resourceId}=source
  add(keyFor(identity,contentId,resourceId),kind,title,identity,taxonomy,{
   key:JSON.stringify([contentId,resourceId]),title:sourceTitle,version,resourceId,target:{contentId,contentHash},available:true,artifactHash,
   adoptions:[{id:itemInstanceId,scope,title:Object.hasOwn(scopeNames,scope)?scopeNames[scope]!:teamTitle,version,...(withdrawn?{withdrawn}:{}),...(loadId?{loadId}:{})}],
  })
 }
 for(const entry of installed){
  if(entry.kind==='execution-tool')continue
  const key=keyFor(entry.identity,entry.source.contentId,entry.source.resourceId)
  add(key,entry.kind,entry.title,entry.identity,entry.taxonomy,{key:JSON.stringify([entry.source.contentId,entry.source.resourceId]),title:entry.title,version:entry.version,resourceId:entry.source.resourceId,target:{contentId:entry.source.contentId,contentHash:entry.source.contentHash},installed:entry,available:true,...(entry.identity?{artifactHash:entry.artifactHash}:{})})
  // 同一发行在多个包中可见，安装事实匹配版本和身份；来源与信任仍独立展示。
  if(entry.identity)for(const source of rows.get(key)!.sources)if(source.version===entry.version&&(!source.artifactHash||source.artifactHash===entry.artifactHash))source.installed=entry
 }
 for(const row of rows.values()){
  if(row.kind!=='business-configuration')continue
  for(const {configurationModules,...source} of row.sources)for(const module of configurationModules??[]){
   const component={kind:module.kind,id:module.id}
   const key=JSON.stringify(['configuration-module',row.key,module.kind,module.id])
   add(key,module.kind,localizedTitle(module),undefined,row.taxonomy,{
    ...source,key:JSON.stringify([source.key,module.kind,module.id]),version:module.version,artifactHash:module.artifactHash,component,
   })
   if(row.conflict)rows.get(key)!.conflict=true
  }
 }
 const fixedKey=({contentId,contentHash,resourceId}:MarketLibrarySource)=>JSON.stringify([contentId,contentHash,resourceId])
 const adoptionsBySource=new Map<string,MarketConfigurationAdoption[]>()
 for(const adoption of configurationAdoptions){
  const key=fixedKey(adoption.source),matches=adoptionsBySource.get(key)
  if(matches)matches.push(adoption)
  else adoptionsBySource.set(key,[adoption])
 }
 if(adoptionsBySource.size)for(const row of rows.values())for(const source of row.sources){
  const definitionKind=row.kind==='object-type'||row.kind==='business-view'?row.kind:undefined
  if(row.kind!=='business-configuration'&&!definitionKind)continue
  const fixed=source.resolvedSource??(source.target?{...source.target,resourceId:source.resourceId}:undefined)
  if(!fixed)continue
  const component=source.component??(definitionKind?{kind:definitionKind,id:fixed.resourceId}:undefined)
  const adoptions=(adoptionsBySource.get(fixedKey(fixed))??[]).filter(adoption=>component
   ? adoption.modules.some(module=>module.kind===component.kind&&module.id===component.id&&module.version===source.version)
   : adoption.configuration&&adoption.version===source.version)
  for(const adoption of adoptions)(source.adoptions??=[]).push({
   id:adoption.draftId,title:Object.hasOwn(scopeNames,adoption.scope)?scopeNames[adoption.scope]!:adoption.title,version:source.version,
  })
 }
 return [...rows.values()].sort((a,b)=>a.title.localeCompare(b.title,locale)||a.key.localeCompare(b.key))
}
