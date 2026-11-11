import type {PoolClient} from 'pg'
import {WorkError,type PlanCatchupLimits} from '@teloa/contract'
import {readStoredCatchupBatch,readCatchupReceipt,catchupCorrupt} from './plan-catchup-records.ts'

type CatchupBudget={id:string;limits:PlanCatchupLimits;tokens:number;rounds:number;elapsed:number;concurrent:number;activeRuns:number;earlierPending:boolean}

/** 必须在原本人→工作账户预算锁内调用；读取控制关系，不反向锁控制行。 */
export async function readCatchupBudget(db:PoolClient,owner:string,account:string,roundControlId?:string):Promise<CatchupBudget|null>{
 const present=(await db.query("select to_regclass('teloa_plan_catchup_batches') as relation")).rows[0]?.relation
 if(!present)return null
 if(!roundControlId){
  const bounded=(await db.query(`select 1 from teloa_plan_catchup_batches b join teloa_work_plan_bindings p on p.owner_id=b.owner_id and p.plan_id=b.plan_id and p.config_version=b.config_version where b.owner_id=$1 and p.budget_account_id=$2 limit 1`,[owner,account])).rowCount
  if(bounded)throw new WorkError('teloa/forbidden','补跑所在账户需要固定工作轮次，不能绕过批次额度。')
  return null
 }
 const row=(await db.query(`select b.*,c.root_task_id,l.budget_account_id as round_account,l.round_control_id from teloa_work_controls c
  join teloa_task_work_lineage l on l.owner_id=c.owner_id and l.task_id=c.root_task_id and l.root_task_id=c.root_task_id
  left join teloa_plan_task_links p on p.owner_id=c.owner_id and p.task_id=c.root_task_id
  left join teloa_plan_catchup_claims claim on claim.owner_id=p.owner_id and claim.claim_id=p.claim_id
  left join teloa_plan_catchup_batches b on b.owner_id=claim.owner_id and b.id=claim.batch_id
  where c.owner_id=$1 and c.id=$2 and c.kind='round' and c.budget_account_id=$3`,[owner,roundControlId,account])).rows[0]
 if(!row||row.round_account!==account||row.round_control_id!==roundControlId)throw new WorkError('teloa/forbidden','工作额度与原轮次不匹配。')
 if(row.id===null)return null
 const batch=readStoredCatchupBatch(row),receipt=await readCatchupReceipt(db,batch)
 const stats=(await db.query(`with roots as materialized (
  select distinct l.round_control_id,l.root_task_id from teloa_plan_catchup_claims c
  join teloa_plan_task_links p on p.owner_id=c.owner_id and p.claim_id=c.claim_id
  join teloa_task_work_lineage l on l.owner_id=p.owner_id and l.task_id=p.task_id and l.root_task_id=l.task_id
  where c.owner_id=$1 and c.batch_id=$2
 ), measured as materialized (select clock_timestamp() as at), usage_rows as (
  select case when r.state='settled' then r.actual_tokens else r.reserved_tokens end::bigint as tokens,r.reserved_rounds::bigint as rounds,
   case when r.reserved_tokens>0 and (r.state='reserved' or r.state='unknown' and r.elapsed_terminal is null) then 1 else 0 end as concurrent,
   case when r.reserved_tokens>0 then greatest(0,extract(epoch from(least(coalesce(r.elapsed_ended_at,r.settled_at,measured.at),measured.at)-r.created_at))*1000) else 0 end as elapsed
  from teloa_work_budget_reservations r join roots x on x.round_control_id=r.round_control_id cross join measured where r.owner_id=$1 and r.state<>'released'
  union all
  select r.tokens,r.rounds,0,case when r.usage_started_at is not null then greatest(0,extract(epoch from(least(r.usage_ended_at,measured.at)-r.usage_started_at))*1000) else 0 end
  from teloa_work_budget_record_lifecycle r cross join measured where r.owner_id=$1 and r.catchup_batch_id=$2 and r.state='purged'
 ), usage as (
  select coalesce(sum(tokens),0) tokens,coalesce(sum(rounds),0) rounds,coalesce(sum(concurrent),0) concurrent,coalesce(sum(elapsed),0) elapsed from usage_rows
 ) select usage.*,
  (select count(*) from teloa_task_runs r join teloa_task_work_lineage l on l.owner_id=r.owner_id and l.task_id=r.task_id join roots x on x.root_task_id=l.root_task_id where r.owner_id=$1 and r.state not in ('ended','withdrawn','configuration_failed','submission_unknown')) as active_runs,
  exists(select 1 from teloa_plan_task_links mine join teloa_plan_occurrences current on current.owner_id=mine.owner_id and current.id=mine.claim_id
   join teloa_plan_catchup_claims own on own.owner_id=mine.owner_id and own.claim_id=mine.claim_id
   join teloa_plan_catchup_claims previous on previous.owner_id=own.owner_id and previous.batch_id=own.batch_id
   join teloa_plan_occurrences prior on prior.owner_id=previous.owner_id and prior.id=previous.claim_id
   left join teloa_tasks task on task.owner_id=prior.owner_id and task.request_id=prior.task_request_id
   where mine.owner_id=$1 and mine.task_id=$3 and coalesce(current.snapshot #>> '{workDefinition,overlap}','forbid')='forbid'
    and (prior.scheduled_at,previous.origin_key)<(current.scheduled_at,own.origin_key) and (task.id is null or task.state not in ('completed','cancelled'))) as earlier_pending
  from usage`,[owner,batch.id,row.root_task_id])).rows[0]
 const result={id:batch.id,limits:receipt.limits,tokens:Number(stats.tokens),rounds:Number(stats.rounds),elapsed:Math.round(Number(stats.elapsed)),concurrent:Number(stats.concurrent),activeRuns:Number(stats.active_runs),earlierPending:stats.earlier_pending===true}
 if([result.tokens,result.rounds,result.elapsed,result.concurrent,result.activeRuns].some(n=>!Number.isSafeInteger(n)||n<0))throw catchupCorrupt()
 return result
}

/** 批次额度累计至该批次结束，不借日程恢复或滚动耗时窗口重置。 */
export function assertCatchupCapacity(scope:CatchupBudget|null,tokens=0,rounds=0,startingRun=false):void{
 if(!scope)return
 const reason=scope.tokens+tokens>scope.limits.maxTokens||tokens===0&&scope.tokens>=scope.limits.maxTokens?'tokens':scope.rounds+rounds>scope.limits.maxGoalRounds?'rounds':scope.elapsed>=scope.limits.maxElapsedMs?'elapsed':(tokens>0&&scope.concurrent>=scope.limits.maxConcurrent||startingRun&&(scope.earlierPending||Math.max(scope.concurrent,scope.activeRuns)>=scope.limits.maxConcurrent))?'concurrent':null
 if(reason)throw new WorkError('teloa/budget-exhausted','本次补跑已达到明确选择的资源上限。',{reason,scope:'work'})
}
