import {isDeepStrictEqual} from 'node:util'
import type {Pool,PoolClient} from 'pg'
import {WorkError,applicationOperationGrants,nextScheduleOccurrence,readScheduleTrigger,readPlanCatchupRequest,readPlanCatchupConfirm,readPlanCatchupPreview,readPlanCatchupReceiptItem,type PlanCatchupCandidate,type PlanCatchupRequest,type PlanCatchupPreview,type PlanCatchupConfirm,type PlanCatchupReceipt} from '@teloa/contract'
import {PlanOccurrenceService} from './plan-occurrences.ts'
import {catchupHash,catchupOriginKey,catchupCorrupt,readStoredCatchupBatch,readCatchupReceipt} from './plan-catchup-records.ts'
import {combineWorkAccessLeases,type WorkAccessLease} from './work-access.ts'
import {readPlanCatchupLookup,readPlanCatchupHistoryInput,readPlanCatchupHistory,readPlanCatchupProgress,readPlanCatchupAttempt,type PlanCatchupProgress,type PlanCatchupHistory} from '@teloa/contract'
import {readStoredTask} from './tasks.ts'
import {readStoredTaskRun} from './task-runs.ts'
import {MarketContentStore} from '../market/content-store.ts'
import {applicationTargetsForWork} from './application-targets.ts'
import {currentEmployeeApplicationRules,prepareRoleApplicationRules} from './role-application-readiness.ts'
import {selectOwnerWorkApplications} from './application-access.ts'

export type PlanCatchupAuthority={authorize:(owner:string,request:Readonly<PlanCatchupConfirm>)=>Promise<WorkAccessLease>}
type CurrentPlan=Awaited<ReturnType<PlanOccurrenceService['inspectCatchupInTransaction']>>
const ownerInput=(owner:string)=>{if(typeof owner!=='string'||!owner.trim()||owner.trim()!==owner||owner.length>128)throw new WorkError('teloa/forbidden','需要有效的本人身份。')}
const stamp=(v:unknown):string=>{if(!(v instanceof Date)||!Number.isFinite(v.getTime()))throw catchupCorrupt();return v.toISOString()}
const stale=()=>new WorkError('teloa/version-conflict','遗漏范围、来源或计划已变化，请重新预览后确认。')

/** 预览、确认与原领取共用事务；批次只附加上限，不另建额度账户或任务执行器。 */
export class PlanCatchupService{
 readonly pool:Pool;readonly identity:{id:()=>string;now:()=>string};readonly occurrences:PlanOccurrenceService;readonly authority:PlanCatchupAuthority|undefined
 constructor(pool:Pool,identity:{id:()=>string;now:()=>string},occurrences:PlanOccurrenceService,authority?:PlanCatchupAuthority){this.pool=pool;this.identity=identity;this.occurrences=occurrences;this.authority=authority}
 private async inspect(db:PoolClient,owner:string,planId:string){
  const plan=await this.occurrences.inspectCatchupInTransaction(db,owner,planId)
  if(plan.fields.roleId!==null){
   const rules=await currentEmployeeApplicationRules(db,owner,plan.fields.roleId)
   const applications=new Set(applicationOperationGrants(rules).map(grant=>grant.application))
   const targets=await applicationTargetsForWork(db,owner,{planId,groupId:plan.fields.groupId??null},applications)
   await prepareRoleApplicationRules(db,owner,plan.fields.roleId,rules,new MarketContentStore(this.pool,this.identity),targets)
  }else if(plan.ownerPlanPolicy)await selectOwnerWorkApplications(db,owner,{planId},plan.ownerPlanPolicy.argumentRules??[])
  return plan
 }
 private async previewInTransaction(db:PoolClient,owner:string,request:PlanCatchupRequest,plan:CurrentPlan):Promise<PlanCatchupPreview>{
  const now=this.identity.now()
  if(request.throughAt>now)throw new WorkError('teloa/invalid-input','补跑范围不能包含未来时间。')
  if(plan.workDefinition?.overlap!=='independent'&&request.limits.maxConcurrent!==1)throw new WorkError('teloa/invalid-input','当前计划不允许重叠执行，请将补跑并发上限设为 1。')
  const candidates=new Map<string,PlanCatchupCandidate>()
  const add=(boundaryId:string,configVersion:number,occurrenceId:string,scheduledAt:string,eventId:string|null)=>{
   const key=catchupOriginKey(owner,plan.id,configVersion,occurrenceId)
   if(!candidates.has(key))candidates.set(key,{key,boundaryId,configVersion,occurrenceId,scheduledAt,eventId,state:'available',claimId:null})
  }
  if(request.kind==='schedule'){
   const windows=(await db.query(`select * from teloa_plan_recovery_boundaries where owner_id=$1 and plan_id=$2 and schedule_from<=$4 and recovered_at>=$3
    order by greatest(schedule_from,$3::timestamptz),event_sequence limit 1001`,[owner,plan.id,request.fromAt,request.throughAt])).rows
   if(windows.length>1000)throw new WorkError('teloa/invalid-input','恢复范围过多，请缩小补跑时间范围。')
   for(const window of windows){
    const from=stamp(window.schedule_from)>request.fromAt?stamp(window.schedule_from):request.fromAt,through=stamp(window.recovered_at)<request.throughAt?stamp(window.recovered_at):request.throughAt
    const ordered=[...candidates.values()].sort((a,b)=>a.scheduledAt.localeCompare(b.scheduledAt)||a.key.localeCompare(b.key)),cutoff=ordered[request.limit]?.scheduledAt
    if(cutoff&&from>cutoff)break
    const trigger=readScheduleTrigger(window.schedule_trigger)
    let next=nextScheduleOccurrence(trigger,new Date(Date.parse(from)-1).toISOString())
    for(let count=0;count<=request.limit&&next.at<=through;count++){
     add(window.id,window.config_version,next.occurrenceId,next.at,null)
     next=nextScheduleOccurrence(trigger,next.at)
    }
   }
  }else{
   const present=(await db.query("select to_regclass('teloa_plan_work_events') as relation")).rows[0]?.relation
   if(present){
    const events=(await db.query(`select e.id,e.created_at,q.definition_version,b.id as boundary_id from teloa_plan_work_events q
     join teloa_work_events e on e.owner_id=q.owner_id and e.id=q.event_id
     join lateral(select id from teloa_plan_recovery_boundaries where owner_id=q.owner_id and plan_id=q.plan_id and config_version=q.definition_version and event_sequence>=e.event_sequence order by event_sequence limit 1) b on true
     where q.owner_id=$1 and q.plan_id=$2 and q.state in ('pending','claimed') and e.created_at between $3 and $4
     order by e.created_at,e.id,q.definition_version limit $5`,[owner,plan.id,request.fromAt,request.throughAt,request.limit+1])).rows
    for(const event of events)add(event.boundary_id,event.definition_version,'event:'+event.id,stamp(event.created_at),event.id)
   }
  }
  const ordered=[...candidates.values()].sort((a,b)=>a.scheduledAt.localeCompare(b.scheduledAt)||a.key.localeCompare(b.key)),items=ordered.slice(0,request.limit)
  // 一次取回原领取，旧任务始终展示原身份，不能被选入新批次。
  const prior=(await db.query('select id,config_version,occurrence_id from teloa_plan_occurrences where owner_id=$1 and plan_id=$2 and occurrence_id=any($3::text[])',[owner,plan.id,items.map(i=>i.occurrenceId)])).rows
  for(const item of items){
   const claim=prior.find(c=>c.config_version===item.configVersion&&c.occurrence_id===item.occurrenceId)
   if(claim){item.state='already-created';item.claimId=claim.id;continue}
   if(item.configVersion!==plan.configVersion){item.state='configuration-changed';continue}
   try{if(!await this.occurrences.catchupSourceAvailable(db,owner,plan,item,now))item.state='source-unavailable'}
   catch(error){if(error instanceof WorkError&&['teloa/forbidden','teloa/source-unavailable','teloa/version-conflict','teloa/conflict'].includes(error.code))item.state='source-unavailable';else throw error}
  }
  const preview={planId:plan.id,planTitle:plan.fields.title,planVersion:plan.version,configVersion:plan.configVersion,request,items,hasMore:ordered.length>request.limit}
  return readPlanCatchupPreview({...preview,previewHash:catchupHash([preview,plan.projectBasis])})
 }
 async preview(owner:string,input:unknown):Promise<PlanCatchupPreview>{
  ownerInput(owner);const request=readPlanCatchupRequest(input),db=await this.pool.connect()
  try{await db.query('begin');const plan=await this.inspect(db,owner,request.planId),result=await this.previewInTransaction(db,owner,request,plan);plan.assertCurrent();await db.query('commit');return result}
  catch(error){await db.query('rollback');throw error}finally{db.release()}
 }
 async confirm(owner:string,input:unknown):Promise<PlanCatchupReceipt>{
  ownerInput(owner);const request=readPlanCatchupConfirm(input)
  if(!this.authority)throw new WorkError('teloa/forbidden','补跑需要本人在页面明确确认。')
  const seal=await this.authority.authorize(owner,Object.freeze(request));seal.assertCurrent()
  const db=await this.pool.connect()
  try{
   await db.query('begin')
   // 同一确认请求包括跨计划重放也串行；不把未知响应转成新的确认。
   await db.query('select pg_advisory_xact_lock(hashtextextended($1,0))',[JSON.stringify(['plan-catchup',owner,request.requestId])])
   const previous=(await db.query('select * from teloa_plan_catchup_batches where owner_id=$1 and request_id=$2',[owner,request.requestId])).rows[0]
   if(previous){const batch=readStoredCatchupBatch(previous);if(!isDeepStrictEqual(batch.request,request))throw new WorkError('teloa/conflict','同一补跑确认不能更改范围或上限。');const receipt=await readCatchupReceipt(db,batch);seal.assertCurrent();await db.query('commit');return receipt}
   const plan=await this.inspect(db,owner,request.request.planId),preview=await this.previewInTransaction(db,owner,request.request,plan)
   if(preview.previewHash!==request.previewHash)throw stale()
   const selected=request.selectedKeys.map(key=>preview.items.find(item=>item.key===key))
   if(selected.some(item=>!item||item.state!=='available'))throw stale()
   const createdAt=this.identity.now(),id=this.identity.id(),row=(await db.query(`insert into teloa_plan_catchup_batches(id,owner_id,request_id,plan_id,plan_version,config_version,request_spec,request_hash,created_at,project_basis)
    values($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) returning *`,[id,owner,request.requestId,plan.id,plan.version,plan.configVersion,
    JSON.stringify(request),catchupHash([request,plan.projectBasis]),createdAt,JSON.stringify(plan.projectBasis)])).rows[0]
   const batch=readStoredCatchupBatch(row),leases:WorkAccessLease[]=[seal,plan]
   for(const candidate of selected){
    const claimed=await this.occurrences.claimCatchupInTransaction(db,owner,id,candidate!),{state:_state,...identity}=candidate!,origin=readPlanCatchupReceiptItem({...identity,claimId:claimed.occurrence.id})
    leases.push(claimed)
    await db.query('insert into teloa_plan_catchup_claims(owner_id,batch_id,boundary_id,origin_key,claim_id,origin,origin_hash) values($1,$2,$3,$4,$5,$6,$7)',[owner,id,origin.boundaryId,origin.key,origin.claimId,JSON.stringify(origin),catchupHash(origin)])
   }
   const receipt=await readCatchupReceipt(db,batch);combineWorkAccessLeases(leases).assertCurrent();await db.query('commit');return receipt
  }catch(error){await db.query('rollback');throw error}finally{db.release()}
 }
 async history(owner:string,input:unknown):Promise<PlanCatchupHistory>{
  ownerInput(owner);const request=readPlanCatchupHistoryInput(input),db=await this.pool.connect()
  try{
   await db.query('begin isolation level repeatable read read only')
   if(!(await db.query('select 1 from teloa_plans where owner_id=$1 and id=$2',[owner,request.planId])).rowCount)throw new WorkError('teloa/forbidden','计划不存在或不属于当前本人。')
   if(request.cursor){const row=(await db.query('select created_at from teloa_plan_catchup_batches where owner_id=$1 and plan_id=$2 and id=$3',[owner,request.planId,request.cursor.id])).rows[0];if(!row||stamp(row.created_at)!==request.cursor.createdAt)throw new WorkError('teloa/invalid-input','补跑历史位置不正确。')}
   const rows=(await db.query(`select * from teloa_plan_catchup_batches where owner_id=$1 and plan_id=$2 and ($3::timestamptz is null or (created_at,id)<($3::timestamptz,$4::uuid)) order by created_at desc,id desc limit 21`,[owner,request.planId,request.cursor?.createdAt??null,request.cursor?.id??null])).rows
   const items=rows.slice(0,20).map(row=>{const b=readStoredCatchupBatch(row);return {id:b.id,createdAt:b.createdAt,count:b.request.selectedKeys.length}}),last=items.at(-1)
   const result=readPlanCatchupHistory({items,cursor:rows.length>20&&last?{id:last.id,createdAt:last.createdAt}:null})
   await db.query('commit');return result
  }catch(error){await db.query('rollback');throw error}finally{db.release()}
 }
 async progress(owner:string,input:unknown):Promise<PlanCatchupProgress>{
  ownerInput(owner);const request=readPlanCatchupLookup(input),db=await this.pool.connect()
  try{
   await db.query('begin isolation level repeatable read read only')
   const row=(await db.query('select * from teloa_plan_catchup_batches where owner_id=$1 and plan_id=$2 and id=$3',[owner,request.planId,request.batchId])).rows[0]
   if(!row)throw new WorkError('teloa/forbidden','补跑批次不存在或不属于当前本人。')
   const batch=readStoredCatchupBatch(row),receipt=await readCatchupReceipt(db,batch)
   const records=(await db.query(`select o.id,o.task_request_id,l.task_id,l.task_request_id as linked_request,c.last_attempt,
    p.state as plan_state,p.version as plan_version,p.config_version,
    row_to_json(t) as task,t.created_at as task_created_at,t.updated_at as task_updated_at,
    row_to_json(r) as run,r.created_at as run_created_at,r.stop_requested_at as run_stop_requested_at
    from teloa_plan_catchup_claims c join teloa_plan_occurrences o on o.owner_id=c.owner_id and o.id=c.claim_id
    join teloa_plans p on p.owner_id=o.owner_id and p.id=o.plan_id
    left join teloa_plan_task_links l on l.owner_id=o.owner_id and l.claim_id=o.id
    left join teloa_tasks t on t.owner_id=l.owner_id and t.id=l.task_id
    left join lateral(select * from teloa_task_runs where owner_id=t.owner_id and task_id=t.id order by created_at desc,id desc limit 1) r on true
    where c.owner_id=$1 and c.batch_id=$2 order by c.origin_key`,[owner,batch.id])).rows
   const items=records.map(row=>{
    const task=row.task===null?null:readStoredTask({...row.task,created_at:row.task_created_at,updated_at:row.task_updated_at})
    const run=row.run===null?null:readStoredTaskRun({...row.run,created_at:row.run_created_at,stop_requested_at:row.run_stop_requested_at})
    if(task?(task.id!==row.task_id||task.ownerId!==owner||row.linked_request!==row.task_request_id||row.task.request_id!==row.task_request_id):row.task_id!==null)throw catchupCorrupt()
    if(run&&(!task||row.run.owner_id!==owner||run.taskId!==task.id))throw catchupCorrupt()
    const attempt=row.last_attempt===null?null:readPlanCatchupAttempt(row.last_attempt)
    const failure=attempt?.code&&(attempt.phase==='dispatch'?!task:task&&task.state!=='completed'&&task.state!=='cancelled')?attempt:null
    return {claimId:row.id,task:task?{id:task.id,state:task.state}:null,run:run?{id:run.id,state:run.state}:null,
     invalidated:!task&&(row.plan_state!=='active'||row.plan_version!==batch.planVersion||row.config_version!==batch.configVersion),failure}
   })
   const result=readPlanCatchupProgress({receipt,items});await db.query('commit');return result
  }catch(error){await db.query('rollback');throw error}finally{db.release()}
 }
}
