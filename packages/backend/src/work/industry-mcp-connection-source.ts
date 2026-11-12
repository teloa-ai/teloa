import type {PoolClient} from 'pg'
import {WorkError,readIndustryMcpConnectionDefinition,type IndustryMcpConnectionDefinition} from '@teloa/contract'
import type {MarketContentStore} from '../market/content-store.ts'
import type {IndustryLoadService} from './industry-loads.ts'
import {readLoadedIndustryDefinitionArtifact} from './industry-definition-artifact.ts'

export type IndustryMcpConnectionSourceSnapshot={
 loadId:string
 itemInstanceId:string
 itemLocalId:string
 contentId:string
 contentHash:string
 itemVersion:string
 fileHash:string
 definition:IndustryMcpConnectionDefinition
}

const unavailable=(message:string)=>new WorkError('teloa/source-unavailable',message)
const uuid=(value:unknown):value is string=>typeof value==='string'&&/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value)

/**
 * 从已固定的市场内容读取 MCP 连接声明。调用方不能提供服务名、工具名或文件路径，
 * 因而连接只能针对加载时已经审阅并持久化的字节。
 */
export class IndustryMcpConnectionSource{
 private readonly market:Pick<MarketContentStore,'getInTransaction'>
 private readonly loads:Pick<IndustryLoadService,'getInTransaction'|'storedItemStatus'>
 constructor(market:Pick<MarketContentStore,'getInTransaction'>,loads:Pick<IndustryLoadService,'getInTransaction'|'storedItemStatus'>){this.market=market;this.loads=loads}

 async read(db:PoolClient,owner:string,input:{loadId:string;itemInstanceId:string}):Promise<IndustryMcpConnectionSourceSnapshot>{
  if(!owner||owner.length>128||!uuid(input.loadId)||!uuid(input.itemInstanceId))throw unavailable('行业 MCP 连接来源身份不正确。')
  const load=await this.loads.getInTransaction(db,owner,{loadId:input.loadId}),item=load.items.find(candidate=>candidate.instanceId.toLowerCase()===input.itemInstanceId.toLowerCase())
  if(!item||item.kind!=='mcp'||await this.loads.storedItemStatus(db,owner,item.instanceId)!=='pending-adapter')throw unavailable('目标不是可连接的行业 MCP 连接。')
  const {fileHash,body}=await readLoadedIndustryDefinitionArtifact(db,owner,this.market,load,item)
  let definition:IndustryMcpConnectionDefinition
  try{definition=readIndustryMcpConnectionDefinition(body)}catch{throw unavailable('MCP 连接定义格式、服务名或工具名不正确。')}
  return {loadId:load.id,itemInstanceId:item.instanceId,itemLocalId:item.localId,contentId:load.contentId,contentHash:load.contentHash,itemVersion:item.version,fileHash,definition}
 }
}
