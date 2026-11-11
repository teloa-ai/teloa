import type {Pool,PoolClient} from 'pg'
import {initializeTeamPurgeDatabaseAdmission,artifactPurgeDeleteAdmission} from './team-purge-database-admission.ts'
import {WorkError,nextScheduleOccurrence,isScheduledOccurrenceId,readPlanMissedWork,type PlanMissedWork,type ScheduleTrigger,type PlanWorkDefinition} from '@teloa/contract'

type RecoveryPlan={id:string;ownerId:string;version:number;configVersion:number;trigger:ScheduleTrigger;updatedAt:string;workDefinition?:Pick<PlanWorkDefinition,'triggers'>}
export type PlanRecoveryReason='plan-enable'|'host-recovery'|'control-resume'|'configuration-change'|'team-resume'
const corrupt=()=>new WorkError('teloa/storage-corrupt','计划恢复位置或遗漏范围损坏，已停止处理。')
const stamp=(value:unknown):string=>{if(!(value instanceof Date)||!Number.isFinite(value.getTime()))throw corrupt();return value.toISOString()}

/** 独立的接收顺序不取决于来源时间或事务提交顺序；默认 CACHE 1，事件与恢复共用。 */
export async function initializePlanRecoveryBoundaries(pool:Pool):Promise<void>{await initializeTeamPurgeDatabaseAdmission(pool);await pool.query(`
 create sequence if not exists teloa_work_event_sequence as bigint;
 create table if not exists teloa_plan_schedule_state(
  plan_id uuid primary key,owner_id text not null,plan_version integer not null check(plan_version>0),config_version integer not null check(config_version>0),
  next_at timestamptz not null,occurrence_id text not null check(length(occurrence_id) between 1 and 100),updated_at timestamptz not null,
  unique(plan_id,owner_id),foreign key(plan_id,owner_id) references teloa_plans(id,owner_id)
 );
 create table if not exists teloa_plan_recovery_boundaries(
  id uuid primary key default gen_random_uuid(),owner_id text not null,plan_id uuid not null,
  plan_version integer not null check(plan_version>0),config_version integer not null check(config_version>0),
  reason text not null check(reason in ('plan-enable','host-recovery','control-resume','configuration-change','team-resume')),
  recovered_at timestamptz not null,event_sequence bigint not null unique check(event_sequence>0),
  schedule_from timestamptz,schedule_trigger jsonb,
  check((schedule_from is null and schedule_trigger is null) or (schedule_from is not null and schedule_trigger is not null and schedule_from<=recovered_at and jsonb_typeof(schedule_trigger)='object')),
  foreign key(plan_id,owner_id) references teloa_plans(id,owner_id)
 );
 create index if not exists teloa_plan_recovery_current on teloa_plan_recovery_boundaries(owner_id,plan_id,config_version,event_sequence desc);
 create index if not exists teloa_plan_recovery_schedule on teloa_plan_recovery_boundaries(owner_id,plan_id,schedule_from) where schedule_from is not null;
 create or replace function teloa_plan_recovery_immutable() returns trigger language plpgsql as $$ begin ${artifactPurgeDeleteAdmission(['id'])} raise exception 'plan recovery boundary is immutable'; end $$;
 create or replace trigger teloa_plan_recovery_boundaries_immutable before update or delete on teloa_plan_recovery_boundaries for each row execute function teloa_plan_recovery_immutable();
`)}

/** 调用方先锁计划，再锁控制。只移动未领取日程和事件接收位置，不改原领取、任务或执行。 */
export async function recordPlanRecovery(db:PoolClient,plan:RecoveryPlan,input:{now:string;reason:PlanRecoveryReason;planVersion?:number}):Promise<{nextAt:string;occurrenceId:string}>{
 const {now,reason}=input
 if(!Number.isFinite(Date.parse(now))||new Date(now).toISOString()!==now)throw new WorkError('teloa/invalid-input','恢复时间格式不正确。')
 const old=(await db.query('select * from teloa_plan_schedule_state where owner_id=$1 and plan_id=$2 for update',[plan.ownerId,plan.id])).rows[0]
 let from=nextScheduleOccurrence(plan.trigger,plan.updatedAt).at,after=now<plan.updatedAt?plan.updatedAt:now
 if(old){
  const at=stamp(old.next_at)
  if(old.plan_id!==plan.id||old.owner_id!==plan.ownerId||!Number.isSafeInteger(old.plan_version)||old.plan_version<1||old.plan_version>plan.version||!Number.isSafeInteger(old.config_version)||old.config_version<1||old.config_version>plan.configVersion||!isScheduledOccurrenceId(old.occurrence_id))throw corrupt()
  // 墙钟回拨不把已经推进的位置退回去；事件仍按接收序号建立新的边界。
  if(stamp(old.updated_at)>after)after=stamp(old.updated_at)
  if(old.config_version===plan.configVersion){
   const expected=nextScheduleOccurrence(plan.trigger,new Date(Date.parse(at)-1).toISOString())
   if(expected.at!==at||expected.occurrenceId!==old.occurrence_id)throw corrupt()
   from=at
  }
 }
 const hasSchedule=!plan.workDefinition||plan.workDefinition.triggers.some(t=>t.kind==='schedule'),missed=hasSchedule&&from<=now,next=nextScheduleOccurrence(plan.trigger,after)
 // 取得序号前已接收的事件，即使稍后才提交，也只能列为历史，不能穿过恢复边界。
 await db.query(`insert into teloa_plan_recovery_boundaries(owner_id,plan_id,plan_version,config_version,reason,recovered_at,event_sequence,schedule_from,schedule_trigger)
  values($1,$2,$3,$4,$5,$6,nextval('teloa_work_event_sequence'),$7,$8)`,[plan.ownerId,plan.id,input.planVersion??plan.version,plan.configVersion,reason,now,missed?from:null,missed?JSON.stringify(plan.trigger):null])
 await db.query(`insert into teloa_plan_schedule_state(plan_id,owner_id,plan_version,config_version,next_at,occurrence_id,updated_at)
  values($1,$2,$3,$4,$5,$6,$7) on conflict(plan_id) do update set plan_version=excluded.plan_version,config_version=excluded.config_version,next_at=excluded.next_at,occurrence_id=excluded.occurrence_id,updated_at=excluded.updated_at`,[plan.id,plan.ownerId,input.planVersion??plan.version,plan.configVersion,next.at,next.occurrenceId,after])
 return {nextAt:next.at,occurrenceId:next.occurrenceId}
}

/** 没有恢复基线的旧定义先停派，待宿主建立位置；已领取回执走原身份读取，不经过此判断。 */
export async function eventAfterPlanRecovery(db:PoolClient,owner:string,planId:string,configVersion:number,eventId:string):Promise<boolean>{
 const row=(await db.query(`select e.event_sequence>(select max(b.event_sequence) from teloa_plan_recovery_boundaries b where b.owner_id=$1 and b.plan_id=$2 and b.config_version=$3) as eligible
  from teloa_work_events e where e.owner_id=$1 and e.id=$4`,[owner,planId,configVersion,eventId])).rows[0]
 if(!row)throw corrupt()
 return row.eligible===true
}

/** 摘要按真实未领取队列计算，能看到恢复时尚未提交的旧事件；不把事件数冒充任务数。 */
export async function readPlanMissedWorkInTransaction(db:PoolClient,owner:string,planId:string):Promise<PlanMissedWork>{
 const schedule=(await db.query(`select count(*) as n,min(schedule_from) as first,max(recovered_at) as last from teloa_plan_recovery_boundaries where owner_id=$1 and plan_id=$2 and schedule_from is not null`,[owner,planId])).rows[0]
 const hasEvents=(await db.query("select to_regclass('teloa_plan_work_events') as relation")).rows[0]?.relation
 const events=hasEvents?(await db.query(`select count(*) as n,min(e.created_at) as first,max(e.created_at) as last from teloa_plan_work_events q
  join teloa_work_events e on e.owner_id=q.owner_id and e.id=q.event_id
  where q.owner_id=$1 and q.plan_id=$2 and q.state='pending' and e.event_sequence<=(select max(b.event_sequence) from teloa_plan_recovery_boundaries b where b.owner_id=q.owner_id and b.plan_id=q.plan_id and b.config_version=q.definition_version)`,[owner,planId])).rows[0]:null
 try{return readPlanMissedWork({schedule:Number(schedule.n)?{fromAt:stamp(schedule.first),throughAt:stamp(schedule.last),windows:Number(schedule.n)}:null,events:events&&Number(events.n)?{fromAt:stamp(events.first),throughAt:stamp(events.last),count:Number(events.n)}:null})}catch{throw corrupt()}
}
