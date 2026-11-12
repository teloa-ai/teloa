import type {PoolClient} from 'pg'
import {WorkError,readIndustryDataSourceDefinition,type IndustryDataSourceDefinition} from '@teloa/contract'
import type {MarketContentStore} from '../market/content-store.ts'
import type {IndustryLoadService} from './industry-loads.ts'
import {readLoadedIndustryDefinitionArtifact} from './industry-definition-artifact.ts'

export type IndustryDataSourceSourceSnapshot={
 loadId:string
 itemInstanceId:string
 itemLocalId:string
 contentId:string
 contentHash:string
 itemVersion:string
 fileHash:string
 definition:IndustryDataSourceDefinition
}

const unavailable=(message:string)=>new WorkError('teloa/source-unavailable',message)
const uuid=(value:unknown):value is string=>typeof value==='string'&&/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value)

/**
 * 从已固定的市场内容读取数据源声明。调用方不能提供来源标识、范围或文件路径，
 * 因而授权只能针对加载时已经审阅并持久化的字节。
 */
export class IndustryDataSourceSource{
 private readonly market:Pick<MarketContentStore,'getInTransaction'>
 private readonly loads:Pick<IndustryLoadService,'getInTransaction'|'storedItemStatus'>
 constructor(market:Pick<MarketContentStore,'getInTransaction'>,loads:Pick<IndustryLoadService,'getInTransaction'|'storedItemStatus'>){this.market=market;this.loads=loads}

 async read(db:PoolClient,owner:string,input:{loadId:string;itemInstanceId:string}):Promise<IndustryDataSourceSourceSnapshot>{
  if(!owner||owner.length>128||!uuid(input.loadId)||!uuid(input.itemInstanceId))throw unavailable('行业数据源来源身份不正确。')
  const load=await this.loads.getInTransaction(db,owner,{loadId:input.loadId}),item=load.items.find(candidate=>candidate.instanceId.toLowerCase()===input.itemInstanceId.toLowerCase())
  if(!item||item.kind!=='data-source'||await this.loads.storedItemStatus(db,owner,item.instanceId)!=='pending-adapter')throw unavailable('目标不是可连接的行业数据源。')
  const {fileHash,body}=await readLoadedIndustryDefinitionArtifact(db,owner,this.market,load,item)
  let definition:IndustryDataSourceDefinition
  try{definition=readIndustryDataSourceDefinition(body)}catch{throw unavailable('数据源定义格式、来源标识或范围不正确。')}
  return {loadId:load.id,itemInstanceId:item.instanceId,itemLocalId:item.localId,contentId:load.contentId,contentHash:load.contentHash,itemVersion:item.version,fileHash,definition}
 }
}
