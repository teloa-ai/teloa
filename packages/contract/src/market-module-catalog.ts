import {isRecord} from './resources.ts'
import {WorkError} from './work-error.ts'
import {localizedMetadata,type LocalizedMetadata} from './localized-metadata.ts'
import {readMarketResourceIdentity,type MarketResourceIdentity} from './market-resource-identity.ts'
import {readMarketTaxonomy,type MarketTaxonomy} from './market-taxonomy.ts'
import {marketLibraryKinds,type MarketLibraryKind} from './market-library.ts'
import {businessConfigurationLimits} from './business-configuration.ts'

export const marketModuleCatalogEndpoint='market-modules/list'
export type MarketModuleCatalogSource={entryId:string;version:string;treeHash:string;contentHash:string;contentId:string|null;resourceId:string;title:string;localizedTitle?:LocalizedMetadata}
export type MarketModuleCatalogUse={entryId:string;version:string;resourceId:string;title:string;localizedTitle?:LocalizedMetadata}
export type MarketConfigurationModule={id:string;kind:'object-type'|'business-view';title:string;localizedTitle?:LocalizedMetadata;version:string;artifactHash:string}
export type MarketCatalogModule={key:string;id:string;artifactHash?:string;identity?:MarketResourceIdentity;kind:MarketLibraryKind;title:string;localizedTitle?:LocalizedMetadata;version:string;taxonomy?:MarketTaxonomy;configurationModules?:MarketConfigurationModule[];required:boolean;available:boolean;source:MarketModuleCatalogSource;via:MarketModuleCatalogUse}
export type MarketModuleCatalogRequest={cursor?:string;revision?:string;limit:number}
export type MarketModuleCatalogPage={revision:string;items:MarketCatalogModule[];nextCursor:string|null;total:number;issues:{entryId:string;reason:string}[]}
const hex=(value:unknown):value is string=>typeof value==='string'&&/^[0-9a-f]{64}$/.test(value)
const uuid=(value:unknown):value is string=>typeof value==='string'&&/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value)
const version=(value:unknown):value is string=>typeof value==='string'&&value.length<=80&&/^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?(?:\+[0-9A-Za-z.-]+)?$/.test(value)
const id=(value:unknown):value is string=>typeof value==='string'&&/^[a-zA-Z0-9][a-zA-Z0-9-]{0,119}$/.test(value)
const entryId=(value:unknown):value is string=>typeof value==='string'&&value.length<=120&&/^[a-z0-9]+(?:-[a-z0-9]+)*(?:\.[a-z0-9]+(?:-[a-z0-9]+)*){1,2}$/.test(value)
const bad=()=>new WorkError('teloa/invalid-input','市场模块索引格式不正确。')
const object=(value:unknown,keys:readonly string[])=>{if(!isRecord(value)||Object.keys(value).some(key=>!keys.includes(key)))throw bad();return value}
const text=(value:unknown,max=120)=>{if(typeof value!=='string'||!value.trim()||value.length>max||/[\u0000-\u001f]/.test(value))throw bad();return value}
const title=(row:Record<string,unknown>)=>{const value=text(row.title),localized=row.localizedTitle===undefined?undefined:localizedMetadata(row.localizedTitle);if(localized&&localized.original!==value)throw bad();return {title:value,...(localized?{localizedTitle:localized}:{})}}
export function readMarketConfigurationModules(input:unknown):MarketConfigurationModule[]{
 if(!Array.isArray(input)||input.length>businessConfigurationLimits.definitions)throw bad()
 const modules=input.map<MarketConfigurationModule>(value=>{
  const row=object(value,['id','kind','title','localizedTitle','version','artifactHash'])
  if(!id(row.id)||!version(row.version)||!hex(row.artifactHash)||row.kind!=='object-type'&&row.kind!=='business-view')throw bad()
  const label=row.title
  if(typeof label!=='string'||!label.trim()||label.length>120||/[\x00-\x08\x0a-\x1f\x7f]/.test(label))throw bad()
  const localizedTitle=row.localizedTitle===undefined?undefined:localizedMetadata(row.localizedTitle)
  if(localizedTitle&&localizedTitle.original!==label)throw bad()
  return {id:row.id,kind:row.kind,title:label,version:row.version,artifactHash:row.artifactHash,...(localizedTitle?{localizedTitle}:{})}
 })
 if(new Set(modules.map(module=>module.kind+':'+module.id)).size!==modules.length)throw bad()
 return modules
}
export function readMarketModuleCatalogRequest(input:unknown):MarketModuleCatalogRequest{
 const row=object(input,['cursor','revision','limit']),limit=row.limit===undefined?100:row.limit
 if(row.cursor!==undefined&&!hex(row.cursor)||row.revision!==undefined&&!hex(row.revision)||row.cursor!==undefined&&row.revision===undefined||!Number.isSafeInteger(limit)||Number(limit)<1||Number(limit)>100)throw bad()
 return {limit:Number(limit),...(row.cursor===undefined?{}:{cursor:row.cursor as string}),...(row.revision===undefined?{}:{revision:row.revision as string})}
}
function use(value:unknown):MarketModuleCatalogUse{
 const row=object(value,['entryId','version','resourceId','title','localizedTitle'])
 if(!entryId(row.entryId)||!version(row.version)||!id(row.resourceId))throw bad()
 return {entryId:row.entryId,version:row.version,resourceId:row.resourceId,...title(row)}
}
function source(value:unknown):MarketModuleCatalogSource{
 const row=object(value,['entryId','version','resourceId','title','localizedTitle','treeHash','contentHash','contentId'])
 if(!hex(row.treeHash)||!hex(row.contentHash)||!(row.contentId===null||uuid(row.contentId)))throw bad()
 return {...use(Object.fromEntries(Object.entries(row).filter(([key])=>!['treeHash','contentHash','contentId'].includes(key)))),treeHash:row.treeHash,contentHash:row.contentHash,contentId:row.contentId===null?null:row.contentId.toLowerCase()}
}
export function readMarketCatalogModule(value:unknown):MarketCatalogModule{
 const row=object(value,['key','id','artifactHash','identity','kind','title','localizedTitle','version','taxonomy','configurationModules','required','available','source','via'])
 if(!hex(row.key)||!id(row.id)||row.artifactHash!==undefined&&!hex(row.artifactHash)||row.identity!==undefined&&row.available===true&&!hex(row.artifactHash)||!marketLibraryKinds.includes(row.kind as MarketLibraryKind)||!version(row.version)||typeof row.required!=='boolean'||typeof row.available!=='boolean')throw bad()
 const via=use(row.via);if(via.resourceId!==row.id)throw bad()
 if(row.configurationModules!==undefined&&row.kind!=='business-configuration')throw bad()
 return {key:row.key,id:row.id,...(row.artifactHash===undefined?{}:{artifactHash:row.artifactHash as string}),...(row.identity===undefined?{}:{identity:readMarketResourceIdentity(row.identity)}),kind:row.kind as MarketLibraryKind,...title(row),version:row.version,...(row.taxonomy===undefined?{}:{taxonomy:readMarketTaxonomy(row.taxonomy)}),...(row.configurationModules===undefined?{}:{configurationModules:readMarketConfigurationModules(row.configurationModules)}),required:row.required,available:row.available,source:source(row.source),via}
}
export function readMarketModuleCatalogPage(value:unknown):MarketModuleCatalogPage{
 const row=object(value,['revision','items','nextCursor','total','issues'])
 if(!hex(row.revision)||!Array.isArray(row.items)||row.items.length>100||!(row.nextCursor===null||hex(row.nextCursor))||!Number.isSafeInteger(row.total)||Number(row.total)<row.items.length||!Array.isArray(row.issues)||row.issues.length>5000)throw bad()
 const items=row.items.map(readMarketCatalogModule),issues=row.issues.map(value=>{const issue=object(value,['entryId','reason']);if(!entryId(issue.entryId))throw bad();return {entryId:issue.entryId,reason:text(issue.reason,500)}})
 if(new Set(items.map(item=>item.key)).size!==items.length||new Set(issues.map(issue=>issue.entryId)).size!==issues.length||row.nextCursor!==null&&(!items.length||row.nextCursor!==items.at(-1)!.key))throw bad()
 return {revision:row.revision,items,nextCursor:row.nextCursor,total:Number(row.total),issues}
}
