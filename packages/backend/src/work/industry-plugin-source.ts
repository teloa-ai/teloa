import type {PoolClient} from 'pg'
import {WorkError,readIndustryPluginDefinition,type IndustryPluginDefinition} from '@teloa/contract'
import {validateManifest,type MarketContent,type MarketContentStore} from '../market/content-store.ts'
import type {IndustryLoadService} from './industry-loads.ts'
import {readIndustryDefinitionArtifact,readLoadedIndustryDefinitionArtifact} from './industry-definition-artifact.ts'

export type IndustryPluginSourceSnapshot={
 loadId:string
 itemInstanceId:string
 itemLocalId:string
 contentId:string
 contentHash:string
 itemVersion:string
 fileHash:string
 definition:IndustryPluginDefinition
}

const unavailable=(message:string)=>new WorkError('teloa/source-unavailable',message)
const uuid=(value:unknown):value is string=>typeof value==='string'&&/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value)

export function readIndustryPluginFile(content:MarketContent,manifest:ReturnType<typeof validateManifest>,localId:string,version:string){
 const {fileHash,body}=readIndustryDefinitionArtifact(content,{contentId:content.id,contentHash:content.hash,kind:'plugin',localId,version},manifest)
 let definition:IndustryPluginDefinition
 try{definition=readIndustryPluginDefinition(body)}catch{throw unavailable('扩展定义格式、registry 或版本不正确。')}
 return {fileHash,definition}
}

/**
 * 从已固定的市场内容读取插件声明。调用方不能提供 registry、包名或文件路径，
 * 因而安装只能针对加载时已经审阅并持久化的字节。
 */
export class IndustryPluginSource{
 private readonly market:Pick<MarketContentStore,'getInTransaction'>
 private readonly loads:Pick<IndustryLoadService,'getInTransaction'|'storedItemStatus'>
 constructor(market:Pick<MarketContentStore,'getInTransaction'>,loads:Pick<IndustryLoadService,'getInTransaction'|'storedItemStatus'>){this.market=market;this.loads=loads}

 async read(db:PoolClient,owner:string,input:{loadId:string;itemInstanceId:string}):Promise<IndustryPluginSourceSnapshot>{
  if(!owner||owner.length>128||!uuid(input.loadId)||!uuid(input.itemInstanceId))throw unavailable('行业扩展来源身份不正确。')
  const load=await this.loads.getInTransaction(db,owner,{loadId:input.loadId}),item=load.items.find(candidate=>candidate.instanceId.toLowerCase()===input.itemInstanceId.toLowerCase())
  if(!item||item.kind!=='plugin'||await this.loads.storedItemStatus(db,owner,item.instanceId)!=='pending-adapter')throw unavailable('目标不是可安装的行业扩展。')
  const {fileHash,body}=await readLoadedIndustryDefinitionArtifact(db,owner,this.market,load,item)
  let definition:IndustryPluginDefinition
  try{definition=readIndustryPluginDefinition(body)}catch{throw unavailable('扩展定义格式、registry 或版本不正确。')}
  return {loadId:load.id,itemInstanceId:item.instanceId,itemLocalId:item.localId,contentId:load.contentId,contentHash:load.contentHash,itemVersion:item.version,fileHash,definition}
 }
}
