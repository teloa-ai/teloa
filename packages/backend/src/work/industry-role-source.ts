import type {Pool,PoolClient} from 'pg'
import {WorkError,readRoleTemplateDefinition,type IndustryDefinitionSource,type RoleDefinition} from '@teloa/contract'
import type {MarketContent,MarketContentStore} from '../market/content-store.ts'
import {readIndustryDefinitionArtifact,readIndustryDefinitionContent} from './industry-definition-artifact.ts'
import type {IndustryLoadItem,IndustryLoadRecord,IndustryLoadService} from './industry-loads.ts'

export type IndustryRoleSnapshot={loadId:string;itemInstanceId:string;itemLocalId:string;contentId:string;contentHash:string;templateVersion:string;itemVersion:string;fileHash:string;definition:Pick<RoleDefinition,'name'|'kind'|'avatarKey'|'duty'|'dataScope'|'executionScope'|'responsibility'|'runtimeConfig'>;ignoredModelSelection:boolean}
/**
 * 固定内容里某个岗位资源的模板字段：不含空间范围、能力与知识（那三项由实例化时的加载现场决定）。
 * `ignoredModelSelection`：模板 `runtimeConfig` 带了 `model`/`fallbackModel`（终审 I-2：本期方案包不能指定岗位模型，含 GitHub 导入），已剥离、不应用到岗位，由调用方给出可见提示。
 */
export type IndustryRoleTemplate={fileHash:string;definition:IndustryRoleSnapshot['definition'];ignoredModelSelection:boolean}
type TemplateTarget=IndustryDefinitionSource&{itemLocalId:string;itemVersion:string}
const unavailable=(message:string)=>new WorkError('teloa/source-unavailable',message)

export function readIndustryRoleTemplate(content:MarketContent,input:TemplateTarget):IndustryRoleTemplate{
 const {body,fileHash}=readIndustryDefinitionArtifact(content,{...input,contentId:input.contentId.toLowerCase(),localId:input.itemLocalId,version:input.itemVersion,kind:'role'})
 try{return {fileHash,...readRoleTemplateDefinition(body)}}catch{throw unavailable('员工定义字段不合法。')}
}
export function loadedIndustryRoleTarget(load:Pick<IndustryLoadRecord,'contentId'|'contentHash'>,item:Pick<IndustryLoadItem,'localId'|'version'|'definitionSource'>):TemplateTarget{
 return {...(item.definitionSource??{contentId:load.contentId,contentHash:load.contentHash}),itemLocalId:item.localId,itemVersion:item.version}
}

export class IndustryRoleSource{
 private readonly market:Pick<MarketContentStore,'get'|'getInTransaction'>
 private readonly loads:Pick<IndustryLoadService,'get'|'storedItemStatus'>
 constructor(market:Pick<MarketContentStore,'get'|'getInTransaction'>,loads:Pick<IndustryLoadService,'get'|'storedItemStatus'>){this.market=market;this.loads=loads}
 async read(db:Pool|PoolClient,owner:string,loadId:string,itemInstanceId:string):Promise<IndustryRoleSnapshot>{
  const load=await this.loads.get(owner,{loadId}),item=load.items.find(row=>row.instanceId===itemInstanceId)
  if(!item||item.kind!=='role'||await this.loads.storedItemStatus(db,owner,item.instanceId)!=='pending-adapter')throw unavailable('目标不是可实例化的行业员工。')
  const target=loadedIndustryRoleTarget(load,item),template=await this.readTemplate(owner,target)
  return {loadId:load.id,itemInstanceId:item.instanceId,itemLocalId:item.localId,contentId:target.contentId,contentHash:target.contentHash,templateVersion:load.templateVersion,itemVersion:item.version,...template}
 }
 /**
  * 只按固定内容读出岗位模板字段：不需要加载记录，因此升级时也能读候选版本的岗位定义。
  * 判据与 `read` 完全一致（清单资源、`provides` 与包内文件三方自洽），只是身份由调用方给出。
  * 给了 `db` 就复用调用方的连接（升级持有写事务时必须如此，仓库的连接池上限可能只有 1）。
  */
 async readTemplate(owner:string,input:TemplateTarget,db?:PoolClient,lock=true):Promise<IndustryRoleTemplate>{
  const content=await readIndustryDefinitionContent(this.market,owner,{...input,contentId:input.contentId.toLowerCase()},db,lock)
  return readIndustryRoleTemplate(content,input)
 }
}
