import {createHash} from 'node:crypto'
import type {PoolClient} from 'pg'
import {WorkError,isRecord,industryUpdateCanonical,type TeamConfigurationPlan} from '@teloa/contract'
import {readIndustryLoadRestorationInTransaction} from './industry-load-restorations.ts'
import {readIndustryPlanRecord,type IndustryPlanRecord} from './industry-plans.ts'
import {isStandaloneIndustryWork,readStandaloneWorkEmployee} from './standalone-industry-work.ts'
import {readIndustryDefinitionPins} from './industry-definition-artifact.ts'

type Selection=NonNullable<TeamConfigurationPlan['packageSource']>
const corrupt=()=>new WorkError('teloa/storage-corrupt','计划当前采用与固定包来源不一致。')
const uuid=(v:unknown)=>typeof v==='string'&&/^[a-f0-9]{8}-[a-f0-9]{4}-[1-8][a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i.test(v)
const digest=(row:Record<string,unknown>,value:Selection)=>createHash('sha256').update(industryUpdateCanonical([row.owner_id,row.id,row.source,value])).digest('hex')
export function storedPlanIndustrySelection(row:Record<string,unknown>,value:Selection){return {...value,digest:digest(row,value)}}
export function readPlanIndustrySelection(row:Record<string,unknown>):Selection|undefined{
 if(row.industry_selection==null)return
 const v=row.industry_selection
 if(!isRecord(v)||Object.keys(v).length!==4||!uuid(v.loadId)||!uuid(v.itemInstanceId)||typeof v.snapshotDigest!=='string'||!/^[a-f0-9]{64}$/.test(v.snapshotDigest)||!isRecord(row.source)||row.source.kind!=='market-content')throw corrupt()
 const selected={loadId:v.loadId as string,itemInstanceId:v.itemInstanceId as string,snapshotDigest:v.snapshotDigest}
 if(v.digest!==digest(row,selected))throw corrupt();return selected
}
export function planIndustrySource(row:Record<string,unknown>,source:Record<string,unknown>){return readIndustryPlanRecord({...source,plan_request_id:row.request_id,plan_request_spec:row.request_spec,plan_source:row.source,plan_current_definition:row.definition,plan_notification_policy:row.notification_policy,plan_config_version:row.config_version})}
export const planSelectedLoad=(plan='p',source='s')=>`coalesce(${plan}.industry_selection->>'loadId',${source}.source_snapshot->>'loadId')`

/** 每次准备复用已核验的恢复链；只允许同一固定包通过不可变恢复映射建立新的采用。 */
export class PlanIndustrySelectionVerifier{
 private readonly loads=new Map<string,Promise<{row:Record<string,any>;items:Record<string,any>[]}>>()
 readonly db:PoolClient;readonly owner:string
 constructor(db:PoolClient,owner:string){this.db=db;this.owner=owner}
 private load(id:string){let pending=this.loads.get(id);if(!pending){pending=(async()=>{
  const row=(await this.db.query('select l.*,exists(select 1 from teloa_industry_load_restorations r where r.load_id=l.id) has_restoration,r.mapping selection_mapping from teloa_industry_loads l left join teloa_industry_load_restorations r on r.load_id=l.id where l.owner_id=$1 and l.id=$2',[this.owner,id])).rows[0]
  if(!row)throw corrupt()
  const items=(await this.db.query('select * from teloa_industry_load_items where load_id=$1 order by local_id',[id])).rows
  await readIndustryLoadRestorationInTransaction(this.db,this.owner,row,items)
  return {row,items}
 })();this.loads.set(id,pending)}return pending}
 async verify(source:IndustryPlanRecord,sourceDigest:string,selected:Selection,runnable=false):Promise<void>{
  if(source.ownerId!==this.owner||sourceDigest!==selected.snapshotDigest)throw corrupt()
  let id=selected.loadId,itemId=selected.itemInstanceId;const seen=new Set<string>()
  while(true){
   if(seen.has(id)||seen.size>=1000)throw corrupt();seen.add(id)
   const {row,items}=await this.load(id),item=items.find(i=>i.instance_id===itemId)
   if(row.scope!==source.scope||!item||item.kind!=='plan'||item.local_id!==source.itemLocalId||item.version!==source.planVersion)throw corrupt()
   const pin=readIndustryDefinitionPins(row.source_snapshot).get(item.local_id)
   if((pin?.contentId??row.content_id)!==source.contentId||(pin?.contentHash??row.content_hash)!==source.contentHash||
    (pin?.resourceId??item.local_id)!==(source.resourceId??source.itemLocalId))throw corrupt()
   if(id===selected.loadId&&runnable){
    if(row.status!=='active'||item.status==='skipped')throw new WorkError('teloa/conflict','计划当前采用的业务包已停用或被替代，请先恢复需要的配置。')
    if(await isStandaloneIndustryWork(this.db,this.owner,source.scope,id,itemId)){
     await readStandaloneWorkEmployee(this.db,this.owner,source.scope,source.createdRole.roleId)
    }else{
     const linked=(await this.db.query(`select 1 from teloa_industry_loads l cross join lateral jsonb_array_elements(l.relations) link join teloa_industry_load_items i on i.load_id=l.id and i.instance_id=(link->>'from')::uuid and i.kind='role' join teloa_industry_role_instances r on r.owner_id=l.owner_id and r.item_instance_id=coalesce(i.carried_from,i.instance_id) where l.id=$1 and l.owner_id=$2 and link->>'kind'='role-work' and link->>'to'=$3 and r.role_id=$4`,[id,this.owner,itemId,source.createdRole.roleId])).rowCount
     if(!linked)throw new WorkError('teloa/forbidden','计划当前采用未关联原负责员工。')
    }
   }
   if(id===source.loadId){if(itemId!==source.itemInstanceId)throw corrupt();return}
   const mapping=row.selection_mapping?.items?.find((i:{itemInstanceId:string})=>i.itemInstanceId===itemId)
   if(!row.restores||!mapping)throw corrupt();id=row.restores;itemId=mapping.sourceItemId
  }
 }
}
