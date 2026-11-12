import {createHash} from 'node:crypto'
import type {PoolClient} from 'pg'
import {WorkError,isRecord,readIndustryDefinitionSource,type IndustryDefinitionSource} from '@teloa/contract'
import {validateManifest,type MarketContent,type MarketContentStore,type MarketResourceKind} from '../market/content-store.ts'

type FixedDefinition=IndustryDefinitionSource&{localId:string;kind:MarketResourceKind;version:string;templateId?:string;scope?:string}
const unavailable=()=>new WorkError('teloa/source-unavailable','包内定义与采用的固定来源不一致。')

export function readIndustryDefinitionPins(snapshot:unknown){
 if(!isRecord(snapshot)||!Array.isArray(snapshot.resources))throw unavailable()
 return new Map(snapshot.resources.flatMap(item=>isRecord(item)&&typeof item.localId==='string'&&item.definitionSource!==undefined?
  [[item.localId,readIndustryDefinitionSource(item.definitionSource)] as const]:[]))
}

export function readIndustryDefinitionArtifact(content:MarketContent,target:FixedDefinition,manifest=validateManifest(content.metadata)){
 if(content.kind!=='industry-template'||content.id!==target.contentId||content.hash!==target.contentHash)throw unavailable()
 if(target.templateId!==undefined&&target.templateId!==manifest.id||target.scope!==undefined&&target.scope!==manifest.scope)throw unavailable()
 const resource=manifest.resources.find(row=>row.id===target.localId)
 if(!resource||resource.kind!==target.kind||resource.version!==target.version||resource.source.kind!=='local')throw unavailable()
 const path=content.manifestPath.slice(0,content.manifestPath.lastIndexOf('/')+1)+resource.source.path
 const provided=content.provides.find(row=>row.resourceId===target.localId)
 const file=content.files.find(row=>row.path===path)
 if(!provided||provided.kind!==target.kind||provided.version!==target.version||provided.path!==path||!file||file.bytes.byteLength>128*1024||
  createHash('sha256').update(file.bytes).digest('hex')!==file.hash)throw unavailable()
 let body:unknown
 try{body=JSON.parse(new TextDecoder('utf-8',{fatal:true,ignoreBOM:true}).decode(file.bytes))}catch{throw unavailable()}
 return {resource,body,fileHash:file.hash}
}

export async function readIndustryDefinitionContent(market:Pick<MarketContentStore,'get'|'getInTransaction'>,ownerId:string,source:IndustryDefinitionSource,db?:PoolClient){
 const actor={ownerId,kind:'human'} as const,input={contentId:source.contentId}
 const content=db?await market.getInTransaction(db,actor,input):await market.get(actor,input)
 if(content.ownerId!==ownerId||content.kind!=='industry-template'||content.id!==source.contentId||content.hash!==source.contentHash)throw unavailable()
 return content
}

/** 沿用连接的实际定义属于持有该实例的固定加载。 */
export async function readIndustryConnectorDefinitionSources(db:PoolClient,owner:string,scope:string,holders:readonly string[]){
 const result=new Map<string,FixedDefinition>()
 if(!holders.length)return result
 const {rows}=await db.query(`select i.instance_id,i.local_id,i.kind,i.version,l.content_id,l.content_hash
  from teloa_industry_load_items i join teloa_industry_loads l on l.id=i.load_id
  where l.owner_id=$1 and l.scope=$2 and i.instance_id=any($3::uuid[])
   and i.kind in ('data-source','execution-tool') and i.carried_from is null and i.status='pending-adapter'`,[owner,scope,holders])
 if(rows.length!==new Set(holders).size)throw unavailable()
 for(const row of rows)result.set(row.instance_id,{localId:row.local_id,kind:row.kind,version:row.version,contentId:row.content_id,contentHash:row.content_hash})
 return result
}
