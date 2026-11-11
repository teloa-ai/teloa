import type {PoolClient} from 'pg'
import {
 WorkError,isRecord,marketResourceIdentityKey,readBusinessConfigurationCandidateV2,readBusinessObjectTypeDefinitionV2,
 readBusinessViewDefinitionVersioned,readMarketLibraryEntry,
 type BusinessConfigurationCandidateDefinitionV2,type MarketLibraryEntry,
} from '@teloa/contract'
import {validateManifest,type MarketContent,type MarketContentStore} from '../market/content-store.ts'
import {marketResourceArtifactHash} from '../market/resource-releases.ts'
import {readInstalledMarketLibraryEntries} from '../market/library.ts'
import type {BusinessConfigurationCurrent} from './business-configuration-store.ts'
import {prepareBusinessConfigurationDefinition} from './business-definition-write.ts'

type Definition=Extract<BusinessConfigurationCandidateDefinitionV2,{kind:'object-type'|'view'}>
export type MarketDefinitionPin={entry:MarketLibraryEntry;kind:Definition['kind'];localId:string;definitionHash:string}
const key=(kind:string,id:string)=>kind+':'+id
const invalidSource=()=>new WorkError('teloa/source-unavailable','所选资源的固定业务定义或发行身份不一致。')
const resourceIdentity=(entry:MarketLibraryEntry)=>{
 if(!entry.identity)throw invalidSource()
 return marketResourceIdentityKey(entry.identity)
}
export function readMarketDefinitionPin(value:unknown):MarketDefinitionPin{
 if(!isRecord(value)||typeof value.localId!=='string'||!/^[a-zA-Z0-9][a-zA-Z0-9-]{0,119}$/.test(value.localId)||
  typeof value.definitionHash!=='string'||!/^[0-9a-f]{64}$/.test(value.definitionHash))throw invalidSource()
 const entry=readMarketLibraryEntry(value.entry)
 const kind=entry.kind==='object-type'?'object-type':'view'
 if(!entry.identity||entry.kind!=='object-type'&&entry.kind!=='business-view'||value.kind!==kind)throw invalidSource()
 return {entry,kind,localId:value.localId,definitionHash:value.definitionHash}
}

function readDefinition(content:MarketContent,entry:MarketLibraryEntry):Definition{
 if(content.kind!=='industry-template'||content.id!==entry.source.contentId||content.hash!==entry.source.contentHash)throw invalidSource()
 const manifest=validateManifest(content.metadata),resource=manifest.resources.find(row=>row.id===entry.source.resourceId)
 if(manifest.format!=='teloa.business-package/v5'||!resource?.identity||resource.source.kind!=='local'||resource.kind!==entry.kind||
  resource.version!==entry.version||marketResourceIdentityKey(resource.identity)!==resourceIdentity(entry))throw invalidSource()
 const path=content.manifestPath.slice(0,content.manifestPath.lastIndexOf('/')+1)+resource.source.path,file=content.files.find(row=>row.path===path)
 if(!file||marketResourceArtifactHash(resource.kind,content.files,path,resource.modelDependencies)!==entry.artifactHash)throw invalidSource()
 let body:unknown
 try{body=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(file.bytes))}catch{throw invalidSource()}
 const item:Definition=resource.kind==='object-type'?{kind:'object-type',definition:readBusinessObjectTypeDefinitionV2(body)}:{kind:'view',definition:readBusinessViewDefinitionVersioned(body)}
 if(item.definition.id!==resource.id||item.definition.version!==resource.version||item.definition.domain!==manifest.scope)throw invalidSource()
 if(item.kind==='object-type'){
  const {sourceId,defaultAction}=item.definition
  if(defaultAction||manifest.resources.some(row=>row.kind==='data-source'&&row.id===sourceId)){
   throw new WorkError('teloa/conflict','此对象类型依赖业务动作或外部数据源，请先按业务包配置其依赖。')
  }
 }
 return item
}

/** 同一发行可来自多个包。变更时按实际采用的稳定身份保留目标业务的本地标识。 */
export async function planMarketDefinitionPreparation(db:PoolClient,market:Pick<MarketContentStore,'getInTransaction'>,ownerId:string,current:BusinessConfigurationCurrent,ids:readonly string[]){
 const entries=await readInstalledMarketLibraryEntries(db,ownerId,ids)
 if(entries.some(entry=>entry.kind!=='object-type'&&entry.kind!=='business-view'))throw new WorkError('teloa/invalid-input','请选择已安装的对象类型或业务视图。')
 if(new Set(entries.map(resourceIdentity)).size!==entries.length)throw new WorkError('teloa/invalid-input','同一资源每次只能采用一个版本。')
 const contents=new Map<string,MarketContent>()
 for(const contentId of new Set(entries.map(entry=>entry.source.contentId)))contents.set(contentId,await market.getInTransaction(db,{ownerId,kind:'human'},{contentId},false))
 const before=readBusinessConfigurationCandidateV2({...current.manifest,definitions:current.leaves.map(leaf=>({kind:leaf.kind,definition:JSON.parse(leaf.body)}))})
 const leaves=new Map(current.leaves.map(leaf=>[key(leaf.kind,leaf.localId),leaf.definitionHash]))
 const {rows}=await db.query(`
  select selected.value as pin from teloa_business_dashboard_preparations p
  join teloa_business_configuration_drafts d on d.owner_id=p.owner_id and d.id=p.draft_id and d.status='applied'
  join teloa_business_configuration_versions applied on applied.owner_id=d.owner_id and applied.scope_id=d.scope_id and applied.version=d.base_version+1
  cross join lateral jsonb_array_elements(p.source->'definitions') selected(value)
  where p.owner_id=$1 and d.scope_id=$2 and d.base_version<$3 and p.source->>'kind'='market-definitions'
   and applied.manifest->'definitions' @> jsonb_build_array(jsonb_build_object(
    'kind',selected.value->>'kind','localId',selected.value->>'localId','definitionHash',selected.value->>'definitionHash'))
  order by d.base_version desc,d.id`,[ownerId,current.scope,current.version])
 const previous=new Map<string,MarketDefinitionPin>(),active=new Map<string,MarketDefinitionPin>()
 for(const {pin} of rows){
  const fixed=readMarketDefinitionPin(pin),identity=resourceIdentity(fixed.entry)
  if(!previous.has(identity))previous.set(identity,fixed)
  if(leaves.get(key(fixed.kind,fixed.localId))===fixed.definitionHash&&!active.has(identity))active.set(identity,fixed)
 }
 const selected=entries.map(entry=>{
  const identity=resourceIdentity(entry),item=readDefinition(contents.get(entry.source.contentId)!,entry)
  const accepted=active.get(identity),localId=(accepted??previous.get(identity))?.localId??item.definition.id
  if(leaves.has(key(item.kind,localId))&&accepted?.localId!==localId)throw new WorkError('teloa/conflict','业务中已有「'+item.definition.title+'」的独立定义或本地改动，请先核对当前配置。')
  return {entry,item,localId}
 })
 if(new Set(selected.map(({item,localId})=>key(item.kind,localId))).size!==selected.length)throw new WorkError('teloa/conflict','所选定义在目标业务中使用了同一个标识。')
 const objectIds=new Map<string,string>()
 const sourceKey=(entry:MarketLibraryEntry,id:string)=>JSON.stringify([entry.source.contentId,entry.source.contentHash,id])
 for(const pin of active.values())if(pin.kind==='object-type')objectIds.set(sourceKey(pin.entry,pin.entry.source.resourceId),pin.localId)
 for(const {item,entry,localId} of selected)if(item.kind==='object-type')objectIds.set(sourceKey(entry,item.definition.id),localId)
 const pins:MarketDefinitionPin[]=[]
 const upserts=selected.map<Definition>(({entry,item,localId})=>{
  const identity={id:localId,domain:before.scope}
  const mappedObjectId=(id:string)=>objectIds.get(sourceKey(entry,id))??id
  const definition:Definition=item.kind==='object-type'?{kind:item.kind,definition:{
   ...item.definition,...identity,sourceId:before.sources[0]!.sourceId,
   fields:item.definition.fields.map(field=>'referenceType' in field?{...field,referenceType:mappedObjectId(field.referenceType)}:field),
  }}:{kind:item.kind,definition:{...item.definition,...identity,objectType:mappedObjectId(item.definition.objectType)}}
  const prepared=prepareBusinessConfigurationDefinition(before.scope,definition.kind,definition.definition,before.format)
  pins.push({entry,kind:definition.kind,localId,definitionHash:prepared.definitionHash})
  return definition
 })
 const definitions=new Map(before.definitions.map(item=>[key(item.kind,item.definition.id),item]))
 for(const item of upserts)definitions.set(key(item.kind,item.definition.id),item)
 readBusinessConfigurationCandidateV2({...before,definitions:[...definitions.values()]})
 return {upserts,pins}
}
