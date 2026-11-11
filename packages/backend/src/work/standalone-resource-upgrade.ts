import type {PoolClient} from 'pg'
import {WorkError,industryUpdateCanonical,marketResourceIdentityKey,readIndustryDataSourceDefinition,type IndustryUpdateChoices,type MarketDataSourceChange} from '@teloa/contract'
import {validateManifest,type MarketContent} from '../market/content-store.ts'
import type {teamResourceAdoptionContent} from '../market/team-resource-adoption.ts'
import {marketResourceArtifactHash} from '../market/resource-releases.ts'
import type {IndustryLoadRecord} from './industry-loads.ts'
import {detachTableByKind,presentTables} from './industry-load-retire.ts'
import {industryUpgradePlanBlockers} from './industry-upgrade-plans.ts'
import {readIndustryExecutionToolDefinition} from './industry-execution-tool-source.ts'
import {previewIndustrySkillUpgrade} from './industry-skill-upgrade.ts'
import {planSelectedLoad} from './plan-industry-selection.ts'

type Resource=ReturnType<typeof validateManifest>['resources'][number]
type Candidate=Pick<ReturnType<typeof teamResourceAdoptionContent>,'resources'>
const connectorKinds=['data-source','execution-tool'] as const
const isConnector=(kind:string):kind is typeof connectorKinds[number]=>kind==='data-source'||kind==='execution-tool'
const corrupt=()=>new WorkError('teloa/storage-corrupt','团队资源的采用版本与固定工件不一致。')

function artifact(content:MarketContent,resource:Resource){
 if(resource.source.kind==='public'){
  const reference=content.references.find(row=>row.resourceId===resource.id)
  if(!reference)throw corrupt()
  return reference.sourceHash
 }
 const path=content.manifestPath.slice(0,content.manifestPath.lastIndexOf('/')+1)+resource.source.path
 return marketResourceArtifactHash(resource.kind,content.files,path,resource.modelDependencies)
}

function connectionDefinition(content:MarketContent,resource:Resource){
 if(resource.source.kind!=='local')throw corrupt()
 const path=content.manifestPath.slice(0,content.manifestPath.lastIndexOf('/')+1)+resource.source.path
 const file=content.files.find(file=>file.path===path)
 if(!file||file.bytes.byteLength>128*1024)throw corrupt()
 const body:unknown=JSON.parse(new TextDecoder('utf-8',{fatal:true,ignoreBOM:true}).decode(file.bytes))
 if(resource.kind==='data-source'){
  const {sourceId,scopes}=readIndustryDataSourceDefinition(body)
  return {kind:'data-source',binding:{sourceId,scopes:[...scopes].sort()},models:resource.modelDependencies??[]} as const
 }
 return {kind:'execution-tool',binding:readIndustryExecutionToolDefinition(body),models:resource.modelDependencies??[]} as const
}

/** 只沿用同一固定定义仍在使用的连接及技能安装。新增能力在继任加载上单独准备。 */
export async function prepareStandaloneResourceUpgrade(db:PoolClient,owner:string,current:IndustryLoadRecord,base:MarketContent,
 original:MarketContent,candidate:Candidate,root:string,lock:boolean){
 const baseline=validateManifest(base.metadata),before=new Map(baseline.resources.map(resource=>[resource.id,resource]))
 const after=new Map(candidate.resources.map(resource=>[resource.id,resource]))
 const choices:IndustryUpdateChoices={resources:{},roles:{},relations:'keep',entrypoints:'candidate',positioning:'candidate'}
 const carried=new Map<string,string>()
 const detach:{table:string;itemInstanceId:string}[]=[]
 let sourceChange:Omit<MarketDataSourceChange,'synchronizations'>|undefined
 for(const item of current.items){
  const old=before.get(item.localId),next=after.get(item.localId===current.standaloneResourceId?root:item.localId)
  if(!old?.identity)throw corrupt()
  const sameIdentity=next?.identity&&next.kind===old.kind&&marketResourceIdentityKey(next.identity)===marketResourceIdentityKey(old.identity)
  const beforeConnection=sameIdentity&&isConnector(item.kind)?connectionDefinition(base,old):undefined
  const afterConnection=beforeConnection&&next?connectionDefinition(original,next):undefined
  const unchanged=sameIdentity&&next&&(beforeConnection?industryUpdateCanonical(beforeConnection)===industryUpdateCanonical(afterConnection):
    next.id===old.id&&next.version===old.version&&artifact(base,old)===artifact(original,next))
  if(!unchanged)choices.resources[item.localId]=next?'candidate':'detach'
  if(!unchanged&&beforeConnection?.kind==='data-source'&&afterConnection?.kind==='data-source')
   sourceChange={previous:beforeConnection.binding,candidate:afterConnection.binding}
  if(!isConnector(item.kind)||!['active','instantiated'].includes(item.status))continue
  const holder=item.carriedFrom??item.instanceId
  if(unchanged&&next)carried.set(next.id,holder)
  else{
   const shared=(await db.query(`select 1 from teloa_industry_load_items i join teloa_industry_loads l on l.id=i.load_id
    where l.owner_id=$1 and l.status='active' and l.id<>$2 and coalesce(i.carried_from,i.instance_id)=$3 limit 1`,[owner,current.id,holder])).rowCount
   if(!shared)detach.push({table:detachTableByKind[item.kind],itemInstanceId:holder})
  }
 }
 const tables=current.items.some(item=>item.kind==='plan')?
  await presentTables(db,['teloa_plans','teloa_industry_plan_sources','teloa_plan_occurrences','teloa_tasks','teloa_task_runs','teloa_plan_task_links']):new Set<string>()
 const plans=tables.has('teloa_plans')&&tables.has('teloa_industry_plan_sources')?(await db.query(`
  select p.id,p.version,p.config_version,p.state,p.trigger_retirement from teloa_plans p
   join teloa_industry_plan_sources s on s.plan_id=p.id and s.owner_id=p.owner_id
   where p.owner_id=$1 and ${planSelectedLoad()}=$2 and p.state<>'archived' order by p.id${lock?' for update of p':''}`,[owner,current.id])).rows:[]
 const blockers=await industryUpgradePlanBlockers(db,owner,current.id,tables)
 if(blockers.length)throw new WorkError('teloa/conflict','此自动化仍有尚未固定执行版本或结果未知的工作，请先处理这些工作。',{blockers})
 const skills=await previewIndustrySkillUpgrade(db,owner,current,{id:original.id,hash:original.hash},choices,lock)
 return {choices,carried,detach,tables,plans,skills,sourceChange,plansToPause:plans.filter(plan=>plan.state==='active'&&!plan.trigger_retirement).length,
  connectionsToPrepare:candidate.resources.filter(resource=>connectorKinds.some(kind=>kind===resource.kind)&&
   !current.items.some(item=>(item.carriedFrom??item.instanceId)===carried.get(resource.id)&&item.status==='active')).length}
}
