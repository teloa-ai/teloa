import {planSelectedLoad,readPlanIndustrySelection} from './plan-industry-selection.ts'
import type {PoolClient} from 'pg'
import {isDeepStrictEqual} from 'node:util'
import {WorkError,isRecord,taskDefinition} from '@teloa/contract'
import {readStoredPlan} from './plans.ts'
import {readIndustryPlanRecord} from './industry-plans.ts'
import {readStoredPlanOccurrence} from './plan-occurrences.ts'
import {readStoredTaskRun} from './task-runs.ts'
import {taskRequestSpec} from './tasks.ts'
import {storedPlanTriggerRetirement} from './plan-trigger-retirement.ts'
import type {IndustryLoadUnloadBlocker} from './industry-loads.ts'

const corrupt=()=>new WorkError('teloa/storage-corrupt','升级所涉及的计划来源或固定执行不完整。')
const has=(tables:Set<string>,...names:string[])=>names.every(name=>tables.has(name))

export async function plansUsingIndustryLoad(db:PoolClient,owner:string,loadId:string,tables:Set<string>,lock:boolean){
 if(!has(tables,'teloa_plans','teloa_industry_plan_sources'))return []
 return (await db.query(`select p.id,p.version,p.config_version,p.state,p.trigger_retirement from teloa_plans p
  join teloa_industry_plan_sources s on s.plan_id=p.id and s.owner_id=p.owner_id
  where p.owner_id=$1 and ${planSelectedLoad()}=$2 and p.state<>'archived' order by p.id${lock?' for update of p':''}`,[owner,loadId])).rows
}

/** 已有任务只有在实际运行已经固定之后才能并存；尚未准备的领取继续等待，不隐式取消或补造执行。 */
export async function industryUpgradePlanBlockers(db:PoolClient,owner:string,loadId:string,tables:Set<string>):Promise<IndustryLoadUnloadBlocker[]>{
 if(!has(tables,'teloa_plan_occurrences','teloa_plans','teloa_industry_plan_sources','teloa_tasks'))return []
 const withRuns=has(tables,'teloa_task_runs','teloa_plan_task_links')
 const rows=(await db.query(`select o.*,t.id actual_task_id,t.owner_id actual_task_owner,t.request_spec actual_task_request,
  ${withRuns?'l.owner_id linked_owner,l.task_request_id linked_request,l.task_id linked_task,row_to_json(r) run_record,r.created_at run_created_at,r.stop_requested_at run_stop_requested_at':'null::json run_record'},s.snapshot_digest source_digest
  from teloa_plan_occurrences o join teloa_plans p on p.id=o.plan_id and p.owner_id=o.owner_id
  join teloa_industry_plan_sources s on s.plan_id=p.id and s.owner_id=p.owner_id
  left join teloa_tasks t on t.owner_id=o.owner_id and t.request_id=o.task_request_id
  ${withRuns?'left join teloa_plan_task_links l on l.claim_id=o.id left join teloa_task_runs r on r.owner_id=o.owner_id and r.request_id=o.id':''}
  where o.owner_id=$1 and ${planSelectedLoad()}=$2 and (
   (t.id is not null and t.state not in ('completed','cancelled')) or
   (t.id is null and p.state='active' and o.plan_version=p.version and o.config_version=p.config_version)
  ) order by o.id limit 1001`,[owner,loadId])).rows
 if(rows.length>1000)throw new WorkError('teloa/conflict','正在使用此包的计划工作过多，请等待部分工作结束后再升级。')
 const blockers:IndustryLoadUnloadBlocker[]=[]
 for(const row of rows){
  const block=()=>blockers.push({kind:'plan-occurrence',id:row.id})
  if(!row.actual_task_id||!row.run_record){block();continue}
  const claim=readStoredPlanOccurrence(row),raw=row.run_record
  if(row.actual_task_owner!==owner||row.linked_owner!==owner||row.linked_request!==claim.taskRequestId||row.linked_task!==row.actual_task_id||!isRecord(raw)||raw.owner_id!==owner||raw.request_id!==claim.id||raw.task_id!==row.actual_task_id)throw corrupt()
  if(!isDeepStrictEqual(row.actual_task_request,taskRequestSpec(taskDefinition(claim.taskRequest.fields),claim.taskRequest.assignee??null)))throw corrupt()
  if(!['prepared','submitting','accepted','active','ended'].includes(String(raw.state))||raw.input_text==null){block();continue}
  const run=readStoredTaskRun({...raw,created_at:row.run_created_at,stop_requested_at:row.run_stop_requested_at}),input=JSON.parse(run.inputText)
  if(run.state==='ended'&&(run.evidence?.state!=='ended'||!['completed','error'].includes(run.evidence.reason))){block();continue}
  if(!run.roleSnapshot||!run.lineage||!run.agentPresetId){block();continue}
  if(run.roleId!==claim.fields.roleId||run.roleVersion!==claim.roleVersion||run.taskVersion!==1||input.planContext?.occurrenceId!==claim.id||input.planContext?.work?.sourceDigest!==row.source_digest||run.lineage.definition?.planId!==claim.planId||run.lineage.definition.definitionVersion!==claim.configVersion)throw corrupt()
 }
 return blockers.slice(0,100)
}

/** 只关闭旧加载的触发入口，不改计划版本、工作控制或已有运行所依据的配置。 */
export async function retireIndustryUpgradePlanTriggers(db:PoolClient,owner:string,input:{loadId:string;successorLoadId:string;requestId:string;at:string},tables:Set<string>):Promise<void>{
 if(!has(tables,'teloa_plans','teloa_industry_plan_sources'))return
 const rows=(await db.query(`select p.*,s.plan_id source_plan_id,s.request_id source_request_id,s.request_spec source_request_spec,s.source_snapshot,s.snapshot_digest,s.created_at source_created_at
  from teloa_plans p join teloa_industry_plan_sources s on s.plan_id=p.id and s.owner_id=p.owner_id
  where p.owner_id=$1 and ${planSelectedLoad()}=$2 and p.state<>'archived' order by p.id for update of p`,[owner,input.loadId])).rows
 for(const row of rows){
  const plan=readStoredPlan(row),source=readIndustryPlanRecord({...row,plan_id:row.source_plan_id,request_id:row.source_request_id,request_spec:row.source_request_spec,created_at:row.source_created_at,plan_request_id:row.request_id,plan_request_spec:row.request_spec,plan_source:row.source,plan_current_definition:row.definition,plan_notification_policy:row.notification_policy,plan_config_version:row.config_version})
  const selected=readPlanIndustrySelection(row);if((selected?.loadId??source.loadId)!==input.loadId||selected&&selected.snapshotDigest!==row.snapshot_digest||source.planId!==plan.id||source.ownerId!==owner||source.createdRole.roleId!==plan.roleId)throw corrupt()
  if(plan.triggerRetirement)continue
  const value=storedPlanTriggerRetirement(owner,plan.id,{reason:'package-upgrade',...input,planVersion:plan.version,configVersion:plan.configVersion})
  await db.query('update teloa_plans set trigger_retirement=$3 where id=$1 and owner_id=$2',[plan.id,owner,JSON.stringify(value)])
 }
}
