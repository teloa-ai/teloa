import {marketResourceIdentityKey,type MarketResourceIdentity,type MarketTaxonomy,type MarketLibraryEntry,type MarketCatalogModule,type MarketConfigurationAdoption,type MarketApplicationAdoption,type BusinessScopeLabel} from '@teloa/contract'
import {marketModuleIndex,marketModuleKinds,marketNavigation,type MarketModuleRow,type MarketModuleSource,type MarketModuleType} from './market-module-index.ts'
import {isIndustryManifest} from './industry-manifest.ts'
import {marketCatalogItemCopy,marketPrimaryCatalogItem,marketPrimaryItem} from './market-home-presentation.ts'
import {marketItemId} from './market-item-identity.ts'
import {marketItemTaxonomy,type TaxonomyTags} from './market-taxonomy-metadata.ts'
import {catalogText,type MarketCatalogItem} from './market-catalog-api.ts'
import type {MarketItem} from './market-preview.ts'
import type {IndustryLoadRecord} from './industry-load-api.ts'

export type MarketDirectorySource=MarketModuleSource&{summary?:string;contentHash?:string}
export type MarketDirectoryRow=Omit<MarketModuleRow,'kind'|'sources'>&{kind:MarketModuleRow['kind']|'team';sources:MarketDirectorySource[];team?:Pick<BusinessScopeLabel,'scope'|'workState'>;installedOnly?:true}
export type MarketDirectoryType=MarketModuleType|'teams'|'all'
const typesByKind=new Map(Object.entries(marketModuleKinds).flatMap(([type,kinds])=>kinds.map(kind=>[kind,type as MarketModuleType] as const)))
export const marketDirectoryType=(kind:MarketDirectoryRow['kind']):'teams'|MarketModuleType=>kind==='team'?'teams':typesByKind.get(kind as Parameters<typeof typesByKind.get>[0])!
const emptyTaxonomy=():MarketTaxonomy=>({functions:[],industries:[]})
const contentHash=(item:MarketItem)=>item.packageContent?.hash??(item.contentStorage?.loaded===false?item.hash:undefined)

/** 团队与模块目录共用固定来源、用途分类和实际采用记录。 */
export function marketDirectoryIndex(items:readonly MarketItem[],installed:readonly MarketLibraryEntry[],locale:string,remote:readonly MarketCatalogModule[]=[],catalog:readonly MarketCatalogItem[]=[],loads:readonly IndustryLoadRecord[]=[],scopeNames:Readonly<Record<string,string>>={},configurationAdoptions:readonly MarketConfigurationAdoption[]=[],applicationAdoptions:readonly MarketApplicationAdoption[]=[]):MarketDirectoryRow[]{
 const teams=new Map<string,MarketDirectoryRow>(),entries=catalog.filter(item=>marketPrimaryCatalogItem(item,'teams'))
 const identityKey=(identity:MarketResourceIdentity)=>'identity:'+marketResourceIdentityKey(identity)
 const dashboardContents=new Set(catalog.flatMap(entry=>entry.entry.kind==='dashboard'&&entry.addedContentId?[entry.addedContentId]:[]))
 const local=items.filter(item=>{
  if(item.source.kind==='catalog'||!marketPrimaryItem(item,'teams')||dashboardContents.has(item.contentStorage?.contentId??''))return false
  const manifest=isIndustryManifest(item.manifest)?item.manifest:undefined
  return manifest?.purpose==='team'||!manifest?.resources.length||manifest.resources.some(resource=>resource.kind!=='business-configuration')
 }),byContent=new Map(local.flatMap(item=>item.contentStorage?[[item.contentStorage.contentId,item] as const]:[]))
 const exactLocal=(entry:MarketCatalogItem)=>{
  const item=entry.addedContentId?byContent.get(entry.addedContentId):undefined
  return item&&item.version===entry.entry.version&&isIndustryManifest(item.manifest)&&entry.entry.kind==='solution'&&item.manifest.id===entry.entry.solution.packageId&&(!entry.packageSummary||contentHash(item)===entry.packageSummary.contentHash)?item:undefined
 }
 const entryByLocal=new Map(entries.flatMap(entry=>{const item=exactLocal(entry);return item?[[item,entry] as const]:[]}))
 const entryKey=(entry:MarketCatalogItem)=>{
  const item=exactLocal(entry),identity=entry.packageSummary?.identity??(isIndustryManifest(item?.manifest)?item.manifest.identity:undefined)
  return identity?identityKey(identity):item?JSON.stringify(['team-content',item.contentStorage!.contentId]):JSON.stringify(['team-catalog',entry.entry.id])
 }
 const seenLoads=new Set<string>()
 const loadsByContent=new Map<string,IndustryLoadRecord[]>()
 for(const load of loads)if(load.status==='active'){const current=loadsByContent.get(load.contentId);if(current)current.push(load);else loadsByContent.set(load.contentId,[load])}
 const add=(key:string,title:string,identity:MarketResourceIdentity|undefined,taxonomy:TaxonomyTags|undefined,source:MarketDirectorySource,contentId?:string,installedOnly?:true)=>{
  let row=teams.get(key)
  if(!row){row={key,kind:'team',title,...(identity?{identity}:{}),taxonomy:emptyTaxonomy(),sources:[],conflict:false,...(installedOnly?{installedOnly}:{})};teams.set(key,row)}
  for(const dimension of ['functions','industries'] as const)row.taxonomy[dimension]=[...new Set([...row.taxonomy[dimension],...(taxonomy?.[dimension]??[])])]
  const adoptions=(contentId?loadsByContent.get(contentId)??[]:[]).filter(load=>load.templateId===source.resourceId&&load.templateVersion===source.version&&(!source.contentHash||load.contentHash===source.contentHash)).map(load=>{
   seenLoads.add(load.id)
   return {id:load.id,scope:load.scope,title:Object.hasOwn(scopeNames,load.scope)?scopeNames[load.scope]!:load.templateTitle,version:load.templateVersion}
  })
  row.sources.push({...source,...(adoptions.length?{adoptions}:{})})
 }
 for(const item of local){
  const manifest=isIndustryManifest(item.manifest)?item.manifest:undefined,identity=manifest?.identity,entry=entryByLocal.get(item)
  const key=identity?identityKey(identity):entry?entryKey(entry):JSON.stringify(['team-content',item.contentStorage?.contentId??marketItemId(item)])
  const copy=marketCatalogItemCopy(item,locale),hash=contentHash(item)
  add(key,copy.title,identity,marketItemTaxonomy(item),{key:JSON.stringify(['team-item',marketItemId(item)]),itemId:item.id,title:copy.title,summary:copy.summary,version:item.version,resourceId:manifest?.id??item.id,available:!!item.contentStorage,...(hash?{contentHash:hash}:{})},item.contentStorage?.contentId)
 }
 for(const item of entries){
  const entry=item.entry;if(entry.kind!=='solution')continue
  const key=entryKey(item),title=catalogText(entry.solution.title,locale),identity=item.packageSummary?.identity
  add(key,title,identity,entry.taxonomy,{key:JSON.stringify(['team-catalog',entry.id,entry.version,item.artifact?.treeHash]),title,summary:catalogText(entry.solution.summary,locale),version:entry.version,resourceId:entry.solution.packageId,available:entry.compatibility.status!=='unsupported',catalogEntry:{entryId:entry.id,version:entry.version,delivery:entry.delivery},...(item.packageSummary?{contentHash:item.packageSummary.contentHash}:{})},item.addedContentId??undefined)
 }
 // 原包已不在可见目录时仍能进入真实团队管理，不能因目录下架而抹去已有采用。
 for(const load of loads)if(load.status==='active'&&!seenLoads.has(load.id)){
  const key=JSON.stringify(['team-adopted-content',load.contentId,load.contentHash,load.templateVersion])
  add(key,load.templateTitle,undefined,undefined,{key,resourceId:load.templateId,title:load.templateTitle,version:load.templateVersion,available:false,contentHash:load.contentHash},load.contentId,true)
 }
 // 包与内部资源共享稳定身份命名空间。类型冲突也只能占一张卡，不能生成两个可安装对象。
 // 包的 contentHash 包含目录路径和固定引用；不冒充已去掉外层目录的规范发行 artifactHash。
 for(const module of marketModuleIndex(items,installed,locale,remote,catalog,configurationAdoptions,scopeNames,applicationAdoptions))if(module.kind!=='execution-tool'){
  const existing=teams.get(module.key)
  if(existing){existing.conflict=true;existing.sources.push(...module.sources);for(const dimension of ['functions','industries'] as const)existing.taxonomy[dimension]=[...new Set([...existing.taxonomy[dimension],...module.taxonomy[dimension]])]}
  else teams.set(module.key,module)
 }
 return [...teams.values()].sort((a,b)=>marketNavigation.indexOf(marketDirectoryType(a.kind))-marketNavigation.indexOf(marketDirectoryType(b.kind))||a.title.localeCompare(b.title,locale)||a.key.localeCompare(b.key))
}

/** 已安装团队以业务范围为身份，每个实际包的版本和管理入口留在该范围内。 */
export function marketInstalledTeamIndex(rows:readonly MarketDirectoryRow[],scopes:readonly BusinessScopeLabel[],locale:string):MarketDirectoryRow[]{
 const teams=new Map<string,MarketDirectoryRow>(),seenLoads=new Set<string>()
 const add=(scope:string,title:string,workState?:BusinessScopeLabel['workState'])=>{
  const team={scope,...(workState?{workState}:{})}
  const row:MarketDirectoryRow={key:JSON.stringify(['team-scope',scope]),kind:'team',title,team,taxonomy:emptyTaxonomy(),sources:[],conflict:false}
  teams.set(scope,row)
  return row
 }
 for(const scope of scopes)if(scope.scope!=='general')add(scope.scope,scope.title,scope.workState)
 for(const row of rows)if(row.kind==='team')for(const source of row.sources)for(const use of source.adoptions??[]){
  if(!use.scope||use.scope==='general'||seenLoads.has(use.id))continue
  seenLoads.add(use.id)
  const team=teams.get(use.scope)??add(use.scope,use.title)
  team.sources.push({...source,key:JSON.stringify([source.key,use.id]),adoptions:[use]})
  for(const dimension of ['functions','industries'] as const)team.taxonomy[dimension]=[...new Set([...team.taxonomy[dimension],...row.taxonomy[dimension]])]
 }
 return [...teams.values()].sort((a,b)=>a.title.localeCompare(b.title,locale)||a.key.localeCompare(b.key))
}
