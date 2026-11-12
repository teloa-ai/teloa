import {createHash} from 'node:crypto'
import type {PoolClient} from 'pg'
import {WorkError,industryResourceModelDependencies,industryUpdateDetachableKinds,isRecord,readIndustryDefinitionSource,type IndustryDefinitionSource,type IndustryModelDependency} from '@teloa/contract'
import {validateManifest,type MarketContent,type MarketContentStore,type MarketResourceKind} from '../market/content-store.ts'
import type {IndustryLoadItem,IndustryLoadRecord} from './industry-loads.ts'

type FixedDefinition=IndustryDefinitionSource&{localId:string;kind:MarketResourceKind;version:string;templateId?:string;scope?:string}
const unavailable=()=>new WorkError('teloa/source-unavailable','包内定义与采用的固定来源不一致。')

export function readIndustryDefinitionPins(snapshot:unknown){
 if(!isRecord(snapshot)||!Array.isArray(snapshot.resources))throw unavailable()
 return new Map(snapshot.resources.flatMap(item=>isRecord(item)&&typeof item.localId==='string'&&item.definitionSource!==undefined?
  [[item.localId,readIndustryDefinitionSource(item.definitionSource)] as const]:[]))
}

export function readIndustryDefinitionArtifact(content:MarketContent,target:FixedDefinition,manifest=validateManifest(content.metadata)){
 if(content.kind!=='industry-template'||content.id!==target.contentId||content.hash!==target.contentHash)throw unavailable()
 if(target.resourceId!==undefined&&manifest.format!=='teloa.business-package/v5')throw unavailable()
 if(target.resourceId===undefined&&(target.templateId!==undefined&&target.templateId!==manifest.id||target.scope!==undefined&&target.scope!==manifest.scope))throw unavailable()
 const resourceId=target.resourceId??target.localId
 const resource=manifest.resources.find(row=>row.id===resourceId)
 if(!resource||resource.kind!==target.kind||resource.version!==target.version||resource.source.kind!=='local')throw unavailable()
 const path=content.manifestPath.slice(0,content.manifestPath.lastIndexOf('/')+1)+resource.source.path
 const provided=content.provides.find(row=>row.resourceId===resourceId)
 const file=content.files.find(row=>row.path===path)
 if(!provided||provided.kind!==target.kind||provided.version!==target.version||provided.path!==path||!file||file.bytes.byteLength>128*1024||
  createHash('sha256').update(file.bytes).digest('hex')!==file.hash)throw unavailable()
 let body:unknown
 try{body=JSON.parse(new TextDecoder('utf-8',{fatal:true,ignoreBOM:true}).decode(file.bytes))}catch{throw unavailable()}
 return {resource,body,fileHash:file.hash}
}

export async function readIndustryDefinitionContent(market:Pick<MarketContentStore,'get'|'getInTransaction'>,ownerId:string,source:IndustryDefinitionSource,db?:PoolClient,lock=true){
 const actor={ownerId,kind:'human'} as const,input={contentId:source.contentId}
 const content=db?await market.getInTransaction(db,actor,input,lock):await market.get(actor,input)
 if(content.ownerId!==ownerId||content.kind!=='industry-template'||content.id!==source.contentId||content.hash!==source.contentHash)throw unavailable()
 return content
}

/** 实例身份仍绑定加载，读取正文时使用该加载项固定采用的发行。 */
export async function readLoadedIndustryDefinitionArtifact(db:PoolClient,ownerId:string,market:Pick<MarketContentStore,'getInTransaction'>,
 load:Pick<IndustryLoadRecord,'contentId'|'contentHash'|'templateId'|'templateVersion'|'scope'>,item:Pick<IndustryLoadItem,'localId'|'kind'|'version'|'definitionSource'>,lock=true){
 const pin=item.definitionSource??{contentId:load.contentId,contentHash:load.contentHash}
 const content=await market.getInTransaction(db,{ownerId,kind:'human'},{contentId:pin.contentId},lock)
 if(content.ownerId!==ownerId)throw unavailable()
 const manifest=validateManifest(content.metadata)
 if(!item.definitionSource&&manifest.version!==load.templateVersion)throw unavailable()
 return readIndustryDefinitionArtifact(content,{...pin,...item,templateId:load.templateId,...item.definitionSource?{scope:load.scope}:{}},manifest)
}

/** 同时解析已登记实例的持有项与尚待准备的加载项所固定的定义。 */
export async function readIndustryConnectorDefinitionSources(db:PoolClient,owner:string,scope:string,holders:readonly string[]){
 const result=new Map<string,FixedDefinition&{title:string;modelDependencies?:IndustryModelDependency[];sourceNoun?:string}>()
 if(!holders.length)return result
 const {rows}=await db.query(`select i.instance_id,i.local_id,i.kind,i.version,i.title,
  coalesce(source."definitionSource"->>'contentId',l.content_id::text) content_id,
  coalesce(source."definitionSource"->>'contentHash',l.content_hash) content_hash,
  source."definitionSource"->>'resourceId' resource_id,source."modelDependencies",source."sourceNoun"
  from teloa_industry_load_items i join teloa_industry_loads l on l.id=i.load_id
  join lateral jsonb_to_recordset(l.source_snapshot->'resources') source("localId" text,"definitionSource" jsonb,"modelDependencies" jsonb,"sourceNoun" text)
   on source."localId"=i.local_id
  where l.owner_id=$1 and l.scope=$2 and i.instance_id=any($3::uuid[])
   and i.kind=any($4::text[]) and i.status='pending-adapter'`,[owner,scope,holders,industryUpdateDetachableKinds])
 if(rows.length!==new Set(holders).size)throw unavailable()
 for(const row of rows)result.set(row.instance_id,{...readIndustryDefinitionSource({contentId:row.content_id,contentHash:row.content_hash,...row.resource_id===null?{}:{resourceId:row.resource_id}}),
  localId:row.local_id,kind:row.kind,version:row.version,title:row.title,...industryResourceModelDependencies(row.kind,row.modelDependencies??undefined),
  ...(row.sourceNoun!==null?{sourceNoun:row.sourceNoun}:{})})
 return result
}
