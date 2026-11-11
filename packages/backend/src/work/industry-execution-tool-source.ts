import {createHash} from 'node:crypto'
import type {PoolClient} from 'pg'
import {WorkError,isRecord} from '@teloa/contract'
import {validateManifest,type MarketContentStore} from '../market/content-store.ts'
import type {IndustryLoadService} from './industry-loads.ts'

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
  const content=await this.market.getInTransaction(db,{ownerId:owner,kind:'human'},{contentId:load.contentId},lock)
  if(content.ownerId!==owner||content.id.toLowerCase()!==load.contentId.toLowerCase()||content.kind!=='industry-template'||content.hash!==load.contentHash)throw unavailable('执行工具固定内容与加载记录不一致。')
  const manifest=validateManifest(content.metadata)
  if(manifest.id!==load.templateId||manifest.version!==load.templateVersion)throw unavailable('执行工具所属模板身份或版本不一致。')
  const resource=manifest.resources.find(candidate=>candidate.id===item.localId)
  if(!resource||resource.kind!=='execution-tool'||resource.version!==item.version)throw unavailable('执行工具声明与加载记录不一致。')
  if(resource.source.kind!=='local')throw unavailable('首批执行工具只支持行业模板内的固定本地定义。')
  const root=content.manifestPath.includes('/')?content.manifestPath.slice(0,content.manifestPath.lastIndexOf('/')+1):'',path=root+resource.source.path
  const provided=content.provides.find(candidate=>candidate.resourceId===item.localId),file=content.files.find(candidate=>candidate.path===path)
  if(!provided||provided.kind!=='execution-tool'||provided.version!==item.version||provided.path!==path||!file||file.bytes.byteLength>128*1024)throw unavailable('执行工具文件不存在、过大或身份不一致。')
  const fileHash=createHash('sha256').update(file.bytes).digest('hex')
  if(file.hash!==fileHash)throw unavailable('执行工具文件摘要不一致。')
  let raw:string
  try{raw=new TextDecoder('utf-8',{fatal:true,ignoreBOM:true}).decode(file.bytes)}catch{throw unavailable('执行工具定义不是有效 UTF-8。')}
  let parsed:unknown
  try{parsed=JSON.parse(raw)}catch{throw unavailable('执行工具定义不是有效 JSON。')}
  return {loadId:load.id,itemInstanceId:item.instanceId,itemLocalId:item.localId,contentId:load.contentId,contentHash:load.contentHash,itemVersion:item.version,fileHash,definition:readIndustryExecutionToolDefinition(parsed)}
 }
}
