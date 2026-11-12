import type {PoolClient} from 'pg'
import {WorkError,type ScheduleTrigger} from '@teloa/contract'
import type {MarketContentStore} from '../market/content-store.ts'
import type {IndustryLoadService} from './industry-loads.ts'
import type {IndustryWorkSnapshot,IndustryWorkSource} from './industry-work-source.ts'
import {readLoadedIndustryWorkflowArtifact} from './industry-workflow-artifact.ts'

export type IndustryPlanSnapshot={loadId:string;itemInstanceId:string;itemLocalId:string;resourceId?:string;contentId:string;contentHash:string;planVersion:string;planFileHash:string;title:string;work:IndustryWorkSnapshot;dataScope:string;trigger:ScheduleTrigger;scope:string}
const unavailable=(message:string)=>new WorkError('teloa/source-unavailable',message)
export class IndustryPlanSource{
 private readonly market:Pick<MarketContentStore,'get'|'getInTransaction'>;private readonly loads:Pick<IndustryLoadService,'get'|'getInTransaction'>;private readonly works:Pick<IndustryWorkSource,'read'|'assertModelsReady'>
 constructor(market:Pick<MarketContentStore,'get'|'getInTransaction'>,loads:Pick<IndustryLoadService,'get'|'getInTransaction'>,works:Pick<IndustryWorkSource,'read'|'assertModelsReady'>){this.market=market;this.loads=loads;this.works=works}
 async assertModelsReady(owner:string,snapshot:IndustryPlanSnapshot,client?:PoolClient){await this.works.assertModelsReady(owner,snapshot.work,client)}
 async read(owner:string,loadId:string,itemInstanceId:string,client?:PoolClient,scope?:string):Promise<IndustryPlanSnapshot>{
  const load=client?await this.loads.getInTransaction(client,owner,{loadId}):await this.loads.get(owner,{loadId})
  if(scope!==undefined&&load.scope!==scope)throw new WorkError('teloa/forbidden','只能读取当前业务生效的计划模板。')
  if(load.status!=='active')throw new WorkError('teloa/conflict','计划模板已经换版或退出采用，请刷新资源。')
  const item=load.items.find(row=>row.instanceId===itemInstanceId)
  if(!item||item.kind!=='plan'||item.status!=='pending-adapter')throw unavailable('目标不是可使用的行业持续计划。')
  const {definition,resource,contentId,contentHash,fileHash}=await readLoadedIndustryWorkflowArtifact(this.market,owner,load,item,client)
  if(definition.format!=='teloa.plan/v1')throw unavailable('目标不是行业持续计划。')
  const {workTemplate,title,dataScope,trigger}=definition
  const workItem=load.items.find(row=>row.localId===workTemplate)
  if(!workItem||workItem.kind!=='work-template'||workItem.status!=='pending-adapter')throw unavailable('持续计划引用的工作模板不存在或不可用。')
  const work=await this.works.read(owner,load.id,workItem.instanceId,client)
  return {loadId:load.id,itemInstanceId:item.instanceId,itemLocalId:item.localId,...resource.id===item.localId?{}:{resourceId:resource.id},
   contentId,contentHash,planVersion:item.version,planFileHash:fileHash,title,work,dataScope,trigger,scope:load.space.scope}
 }
}
