import type {PoolClient} from 'pg'
import {WorkError,assertIndustryModelsReady,type IndustryModelProbe,type IndustryWorkSkill} from '@teloa/contract'
import type {MarketContentStore} from '../market/content-store.ts'
import type {IndustryLoadService} from './industry-loads.ts'
import {readIndustryDefinitionArtifact,readIndustryDefinitionContent} from './industry-definition-artifact.ts'
import {readLoadedIndustryWorkflowArtifact} from './industry-workflow-artifact.ts'

export type {IndustryWorkSkill} from '@teloa/contract'
export type IndustryWorkSnapshot={loadId:string;itemInstanceId:string;itemLocalId:string;contentId:string;contentHash:string;templateId:string;templateVersion:string;fileHash:string;title:string;method:string;requirements:string[];output:string;skills:IndustryWorkSkill[];scope:string}
const unavailable=(message:string)=>new WorkError('teloa/source-unavailable',message)
export class IndustryWorkSource{
 private readonly market:Pick<MarketContentStore,'get'|'getInTransaction'>;private readonly loads:Pick<IndustryLoadService,'get'|'getInTransaction'>
 private readonly models:IndustryModelProbe|undefined
 constructor(market:Pick<MarketContentStore,'get'|'getInTransaction'>,loads:Pick<IndustryLoadService,'get'|'getInTransaction'>,models?:IndustryModelProbe){this.market=market;this.loads=loads;this.models=models}
 /** 运行已有任务只重验其固定版本的模型声明；不把模型检查变成重建任务或追随最新方案。 */
 async assertModelsReady(owner:string,snapshot:IndustryWorkSnapshot,client?:PoolClient):Promise<void>{
  const content=await readIndustryDefinitionContent(this.market,owner,snapshot,client)
  const {contentId,contentHash,templateId,templateVersion}=snapshot
  const {resource,fileHash}=readIndustryDefinitionArtifact(content,{contentId,contentHash,localId:templateId,kind:'work-template',version:templateVersion})
  if(fileHash!==snapshot.fileHash)throw unavailable('工作模板固定声明与任务来源不一致。')
  await assertIndustryModelsReady(resource.modelDependencies,this.models)
 }
 async read(owner:string,loadId:string,itemInstanceId:string,client?:PoolClient):Promise<IndustryWorkSnapshot>{
  const {snapshot,models}=await this.readDefinition(owner,loadId,itemInstanceId,client)
  await assertIndustryModelsReady(models,this.models)
  return snapshot
 }
 /** 组合校验仅核对固定定义，模型与其他运行要求在实际使用前检查。 */
 async readDefinition(owner:string,loadId:string,itemInstanceId:string,client?:PoolClient){
  const load=client?await this.loads.getInTransaction(client,owner,{loadId}):await this.loads.get(owner,{loadId}),item=load.items.find(row=>row.instanceId===itemInstanceId)
  if(!item||item.kind!=='work-template'||item.status!=='pending-adapter')throw unavailable('目标不是可使用的行业工作模板。')
  const {resource,definition,contentId,contentHash,fileHash}=await readLoadedIndustryWorkflowArtifact(this.market,owner,load,item,client)
  if(definition.format!=='teloa.work-template/v1')throw unavailable('目标不是行业工作模板。')
  const {id:templateId,version:templateVersion,title,description:method,requirements,output,skills}=definition
  const snapshot:IndustryWorkSnapshot={loadId:load.id,itemInstanceId:item.instanceId,itemLocalId:item.localId,contentId,contentHash,fileHash,
   templateId,templateVersion,title,method,requirements,output,skills,scope:load.space.scope}
  return {snapshot,models:resource.modelDependencies}
 }
}
