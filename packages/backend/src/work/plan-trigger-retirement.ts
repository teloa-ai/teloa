import {createHash} from 'node:crypto'
import {WorkError,isRecord,readPlanTriggerRetirement,type PlanTriggerRetirement} from '@teloa/contract'
import type {Pool} from 'pg'

const corrupt=()=>new WorkError('teloa/storage-corrupt','计划停止新触发的记录损坏。')
export const planTriggerRetirementDigest=(owner:string,planId:string,value:PlanTriggerRetirement)=>createHash('sha256').update(JSON.stringify([owner,planId,readPlanTriggerRetirement(value)])).digest('hex')
export function storedPlanTriggerRetirement(owner:string,planId:string,value:PlanTriggerRetirement){return {...readPlanTriggerRetirement(value),digest:planTriggerRetirementDigest(owner,planId,value)}}
export function readStoredPlanTriggerRetirement(row:Record<string,unknown>):PlanTriggerRetirement|undefined{
 if(row.trigger_retirement==null)return undefined
 try{
  if(!isRecord(row.trigger_retirement)||typeof row.id!=='string'||typeof row.owner_id!=='string')throw Error()
  const {digest,...raw}=row.trigger_retirement,value=readPlanTriggerRetirement(raw)
  if(digest!==planTriggerRetirementDigest(row.owner_id,row.id,value)||value.planVersion>Number(row.version)||value.configVersion!==row.config_version||!isRecord(row.source)||value.reason==='package-upgrade'&&row.source.kind!=='market-content'||row.owner_grant!=null)throw Error()
  return value
 }catch{throw corrupt()}
}
export function assertPlanAcceptsNewTriggers(plan:{triggerRetirement?:PlanTriggerRetirement}):void{
 if(plan.triggerRetirement)throw new WorkError('teloa/conflict',plan.triggerRetirement.reason==='configuration-restore'?'此计划已停止新触发，请核对恢复配置后重新启用。':'此计划已随业务包升级停止新触发，原工作继续使用已固定的版本。',{reason:'plan-triggers-retired',retirement:plan.triggerRetirement})
}
export async function initializePlanTriggerRetirements(pool:Pool){
 await pool.query("alter table teloa_plans add column if not exists trigger_retirement jsonb check(trigger_retirement is null or jsonb_typeof(trigger_retirement)='object')")
}
