import type {PoolClient} from 'pg'
import {WorkError,sameTeamPackageInstanceAdoption,teamPackageRestorationInstances,type TeamConfigurationComparison,type TeamConfigurationPackageInstance,type TeamPackageInstanceRestoration} from '@teloa/contract'
import {detachIndustryInstanceByItem,industryDetachedState} from './industry-instance-kit.ts'
import {readTeamConfigurationPackageInstancesProjection,teamConfigurationInstanceTables} from './team-configuration-package-instances.ts'
import {teamConfigurationHash} from './team-configuration-composition.ts'

export type PreparedPackageInstanceAdoptions={
 preview:TeamPackageInstanceRestoration
 detach:TeamConfigurationPackageInstance[]
 registerAgain:string[]
}
const conflict=(message:string)=>new WorkError('teloa/conflict',message,{reason:'package-instance-conflict'})
const corrupt=()=>new WorkError('teloa/storage-corrupt','团队配置中的包内实例与原来源不一致。')
const holder=(instance:TeamConfigurationPackageInstance)=>instance.kind+':'+instance.source.itemInstanceId
const fixedIdentity=(instance:TeamConfigurationPackageInstance)=>{
 const identity={kind:instance.kind,id:instance.instanceId,source:instance.source}
 return instance.kind==='plugin'?{...identity,definition:instance.definition,definitionHash:instance.definitionHash}:identity
}

export async function preparePackageInstanceAdoptions(
 db:PoolClient,owner:string,comparison:TeamConfigurationComparison,removedLoadIds:readonly string[],restoredLoadIds:readonly string[],lock:boolean,
 verifyContent:(contentId:string,contentHash:string)=>Promise<unknown>,
):Promise<PreparedPackageInstanceAdoptions|undefined>{
 const {before,after}=teamPackageRestorationInstances(comparison.current,comparison.target.snapshot,removedLoadIds,restoredLoadIds)
 const instances=new Map([...before,...after].map(item=>[holder(item),item]))
 if(!instances.size)return
 const facts=new Map<string,{state:string;revision:number;instance:TeamConfigurationPackageInstance}>()
 for(const {kind,table} of teamConfigurationInstanceTables){
  const wanted=[...instances.values()].filter(item=>item.kind===kind)
  if(!wanted.length)continue
  const {rows}=await db.query(`
   select jsonb_build_object('kind',$4::text,'loadId',wanted."loadId",'itemInstanceId',wanted."itemInstanceId",'value',to_jsonb(x),
    'sourceLoad',jsonb_build_object('id',s.id,'ownerId',s.owner_id,'scope',s.scope,'contentId',s.content_id,'contentHash',s.content_hash),
    'sourceItem',jsonb_build_object('id',i.instance_id,'loadId',i.load_id,'localId',i.local_id,'version',i.version,'kind',i.kind)) projection
   from jsonb_to_recordset($3::jsonb) wanted("loadId" uuid,"itemInstanceId" uuid,"holderItemId" uuid)
   join ${table} x on x.owner_id=$1 and x.scope=$2 and x.item_instance_id=wanted."holderItemId"
   left join teloa_industry_loads s on s.id=x.load_id
   left join teloa_industry_load_items i on i.instance_id=x.item_instance_id
   order by x.item_instance_id${lock?' for update of x':''}`,
  [owner,comparison.scope,JSON.stringify(wanted.map(item=>({loadId:item.loadId,itemInstanceId:item.itemInstanceId,holderItemId:item.source.itemInstanceId}))),kind])
  if(rows.length!==wanted.length)throw corrupt()
  for(const {projection} of rows){
   const [instance]=readTeamConfigurationPackageInstancesProjection([projection],owner,comparison.scope)
   const {state,revision}=projection.value
   if(!instance||typeof state!=='string'||!Number.isSafeInteger(revision)||revision<1||facts.has(holder(instance)))throw corrupt()
   facts.set(holder(instance),{state,revision,instance})
  }
 }
 for(const expected of before){
  const fact=facts.get(holder(expected))
  if(!fact||!sameTeamPackageInstanceAdoption(fact.instance,expected))throw corrupt()
 }
 const activeAdoptions=new Set('packageInstances'in comparison.current?comparison.current.packageInstances.map(item=>item.instanceId):[])
 const reprepare=after.filter(expected=>{
  const fact=facts.get(holder(expected))
  if(!fact||teamConfigurationHash(fixedIdentity(fact.instance))!==teamConfigurationHash(fixedIdentity(expected)))throw corrupt()
  return !activeAdoptions.has(expected.instanceId)||fact.state===industryDetachedState||!sameTeamPackageInstanceAdoption(fact.instance,expected)
 })
 // 仅当前采用可以继续使用原实例。重新登记由恢复后的加载项发起。
 const registerAgain=new Set(reprepare.map(item=>item.itemInstanceId))
 const {detach}=teamPackageRestorationInstances(comparison.current,comparison.target.snapshot,removedLoadIds,restoredLoadIds,registerAgain)
 const historicalBound=reprepare.map(item=>facts.get(holder(item))!).filter(fact=>{
  const {instance}=fact
  return fact.state!==industryDetachedState&&(instance.kind==='plugin'?instance.installationId!==null:instance.binding!==null)
 }).map(fact=>fact.instance)
 const deactivation=[...new Map([...historicalBound,...detach].map(item=>[holder(item),item])).values()]
 if([...facts.values()].some(fact=>fact.state==='installing'))throw conflict('关联扩展仍在安装，请等安装结束后再恢复。')
 for(const {instance:{source}} of facts.values())await verifyContent(source.contentId,source.contentHash)
 if(deactivation.length&&(await db.query(`
  select 1 from teloa_industry_load_items i join teloa_industry_loads l on l.id=i.load_id and l.owner_id=$1 and l.status='active'
  where coalesce(i.carried_from,i.instance_id)=any($2::uuid[]) and not(l.id=any($3::uuid[])) limit 1`,
 [owner,deactivation.map(item=>item.source.itemInstanceId),removedLoadIds])).rowCount)throw conflict('另一条有效加载仍采用待解除的资源实例。')
 return {detach:deactivation,registerAgain:[...registerAgain].sort(),preview:{
  detachInstanceIds:detach.map(item=>item.instanceId).sort(),
  needsPreparation:[...new Set(after.filter(item=>registerAgain.has(item.itemInstanceId)||facts.get(holder(item))!.state!=='active').map(item=>item.instanceId))].sort(),
  stateHash:teamConfigurationHash([...facts.entries()].sort(([a],[b])=>a.localeCompare(b))),
 }}
}

export async function applyPackageInstanceAdoptions(db:PoolClient,owner:string,plan:PreparedPackageInstanceAdoptions,now:string){
 for(const item of plan.detach){
  const table=teamConfigurationInstanceTables.find(entry=>entry.kind===item.kind)!.table
  await detachIndustryInstanceByItem(db,table,owner,item.source.itemInstanceId,now)
 }
}
