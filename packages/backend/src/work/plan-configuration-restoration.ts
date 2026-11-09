import {createHash} from 'node:crypto'
import {isDeepStrictEqual} from 'node:util'
import {WorkError,isRecord,industryUpdateCanonical,readPlanConfigurationRestoration,type PlanConfigurationRestoration} from '@teloa/contract'
import type {Pool} from 'pg'
import {readStoredPlanTriggerRetirement} from './plan-trigger-retirement.ts'
const corrupt=()=>new WorkError('teloa/storage-corrupt','计划恢复配置或所属记录损坏。')
const digest=(owner:string,id:string,value:PlanConfigurationRestoration)=>createHash('sha256').update(industryUpdateCanonical([owner,id,readPlanConfigurationRestoration(value)])).digest('hex')
export function storedPlanConfigurationRestoration(owner:string,id:string,value:PlanConfigurationRestoration){return {...readPlanConfigurationRestoration(value),digest:digest(owner,id,value)}}
export function readStoredPlanConfigurationRestoration(row:Record<string,unknown>):PlanConfigurationRestoration|undefined{
 try{
  const retirement=readStoredPlanTriggerRetirement(row)
  if(row.configuration_restoration==null){if(retirement?.reason==='configuration-restore')throw corrupt();return}
  if(!isRecord(row.configuration_restoration)||typeof row.owner_id!=='string'||typeof row.id!=='string'||row.owner_grant!=null)throw corrupt()
  const {digest:fixed,...raw}=row.configuration_restoration,value=readPlanConfigurationRestoration(raw),c=value.configuration
  if(fixed!==digest(row.owner_id,row.id,value)||!isDeepStrictEqual(retirement,value.retirement)||c&&(c.planId!==row.id||c.fields.scope!==row.scope||c.fields.roleId!==row.role_id||!isDeepStrictEqual(c.source,row.source)))throw corrupt()
  return value
 }catch{throw corrupt()}
}
export async function initializePlanConfigurationRestorations(pool:Pool){await pool.query("alter table teloa_plans add column if not exists configuration_restoration jsonb check(configuration_restoration is null or jsonb_typeof(configuration_restoration)='object')")}
