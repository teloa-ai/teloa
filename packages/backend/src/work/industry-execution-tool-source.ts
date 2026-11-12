import type {PoolClient} from 'pg'
import {WorkError,isRecord} from '@teloa/contract'
import type {MarketContentStore} from '../market/content-store.ts'
import type {IndustryLoadService} from './industry-loads.ts'
import {readLoadedIndustryDefinitionArtifact} from './industry-definition-artifact.ts'

export type IndustryExecutionToolDefinition={
 format:'teloa.execution-tool/v1'
 adapterId:'security-action-http'
 tools:['security.endpoint.isolate']
}

export type IndustryExecutionToolSourceSnapshot={
 loadId:string
 itemInstanceId:string
 itemLocalId:string
 contentId:string
 contentHash:string
 itemVersion:string
 fileHash:string
 definition:IndustryExecutionToolDefinition
}

const unavailable=(message:string)=>new WorkError('teloa/source-unavailable',message)
const uuid=(value:unknown):value is string=>typeof value==='string'&&/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value)

export function readIndustryExecutionToolDefinition(parsed:unknown):IndustryExecutionToolDefinition{
 if(!isRecord(parsed)||Object.keys(parsed).length!==3||Object.keys(parsed).some(key=>!['format','adapterId','tools'].includes(key))||parsed.format!=='teloa.execution-tool/v1'||parsed.adapterId!=='security-action-http'||!Array.isArray(parsed.tools)||parsed.tools.length!==1||parsed.tools[0]!=='security.endpoint.isolate')throw unavailable('执行工具格式、适配器或工具声明不正确。')
 return {format:'teloa.execution-tool/v1',adapterId:'security-action-http',tools:['security.endpoint.isolate']}
}

/**
 * 从已固定的市场内容读取执行工具声明。调用方不能提供适配器、工具名或文件路径，
 * 因而授权只能针对加载时已经审阅并持久化的字节。
 */
export class IndustryExecutionToolSource{
 private readonly market:Pick<MarketContentStore,'getInTransaction'>
 private readonly loads:Pick<IndustryLoadService,'getInTransaction'|'storedItemStatus'>
 constructor(market:Pick<MarketContentStore,'getInTransaction'>,loads:Pick<IndustryLoadService,'getInTransaction'|'storedItemStatus'>){this.market=market;this.loads=loads}

 async read(db:PoolClient,owner:string,input:{loadId:string;itemInstanceId:string},lock=true):Promise<IndustryExecutionToolSourceSnapshot>{
  if(!owner||owner.length>128||!uuid(input.loadId)||!uuid(input.itemInstanceId))throw unavailable('行业执行工具来源身份不正确。')
  const load=await this.loads.getInTransaction(db,owner,{loadId:input.loadId}),item=load.items.find(candidate=>candidate.instanceId.toLowerCase()===input.itemInstanceId.toLowerCase())
  if(!item||item.kind!=='execution-tool'||await this.loads.storedItemStatus(db,owner,item.instanceId)!=='pending-adapter')throw unavailable('目标不是可授权的行业执行工具。')
  const {fileHash,body}=await readLoadedIndustryDefinitionArtifact(db,owner,this.market,load,item,lock)
  return {loadId:load.id,itemInstanceId:item.instanceId,itemLocalId:item.localId,contentId:load.contentId,contentHash:load.contentHash,itemVersion:item.version,fileHash,definition:readIndustryExecutionToolDefinition(body)}
 }
}
