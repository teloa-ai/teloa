import {assertTeamExistingWork} from './team-work-lifecycle.ts'
import {initializeWorkBudgetRecordLifecycle,workBudgetRecordError} from './work-budget-record-lifecycle.ts'
import {assertTeamWorkRecordChange} from './team-work-record-admission.ts'
import {isDeepStrictEqual} from 'node:util'
import {readCatchupBudget,assertCatchupCapacity} from './plan-catchup-budget.ts'
import type {Pool,PoolClient} from 'pg'
import {WorkError,taskInput,readWorkBudgetPolicy,workBudgetElapsedWindowMs,type WorkBudgetPolicy,type BudgetReservation} from '@teloa/contract'
import {authorizeOwnerWork,type OwnerWorkAuthority} from './twin-execution-consents.ts'
import type {WorkAccessLease} from './work-access.ts'

const uuid=(v:unknown):v is string=>typeof v==='string'&&/^[a-f0-9]{8}-[a-f0-9]{4}-[1-8][a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i.test(v)
const integer=(v:unknown):v is number=>Number.isSafeInteger(v)&&Number(v)>=0
const identity=(v:unknown):v is string=>typeof v==='string'&&!!v.trim()&&v===v.trim()&&v.length<=256&&!/[\x00-\x1f]/.test(v)
const denied=()=>new WorkError('teloa/forbidden','工作额度不属于本人，或当前工作已暂停。')
const exhausted=(reason='unknown',scope:'work'|'owner'='work')=>new WorkError('teloa/budget-exhausted','本次请求超出可用工作额度，请调整额度后继续。',{reason,scope})
const invalid=()=>new WorkError('teloa/invalid-input','工作额度请求格式不正确。')
const epochs=new WeakMap<Pool,Map<string,number>>()
const reservationStates=new WeakMap<Pool,Map<string,{state:BudgetReservation['state'];epoch:number}>>()
/** 默认有限；本人可在工作设置确认新额度。闲置等待不消耗模型 token；耗时上限按滚动窗口计，不是终身累计。 */
export const defaultWorkBudgetPolicy:WorkBudgetPolicy=Object.freeze({maxGoalRounds:32,maxTokens:2_000_000,maxElapsedMs:21_600_000,maxConcurrent:4,maxRetries:3,stagnationRounds:3,money:null})
const ownerPolicy:WorkBudgetPolicy={...defaultWorkBudgetPolicy,maxTokens:8_000_000,maxConcurrent:8}
/** 只放宽资源和停止保护时，既有请求仍在原批准边界内；收紧必须撤销活动许可。 */
function preservesBudgetLease(before:WorkBudgetPolicy,after:WorkBudgetPolicy):boolean{
 return before.money===null&&after.money===null&&(['maxGoalRounds','maxTokens','maxElapsedMs','maxConcurrent'] as const).every(key=>after[key]===null||before[key]!==null&&after[key]>=before[key])&&after.maxRetries>=before.maxRetries&&after.stagnationRounds>=before.stagnationRounds
}
type ReserveInput={budgetAccountId:string;controlGeneration:number;modelRequestId:string;kind:BudgetReservation['kind'];tokens:number;rounds:number;roundControlId?:string}
type SettleInput={reservationId:string;modelRequestId:string;provider?:string|null;providerRequestId:string|null;tokens:number|null;moneyMinorUnits:number|null;currency:string|null;receiptId:string}
import {type AcceptedInboxFailureEvidence} from './task-run-evidence.ts'
export type RunBudgetTerminal={schema:'teloa.work-budget-terminal/v1';runId:string;sessionId:string;nativeRequestId:string;turn:number;messageSeq:number;endSeq:number;turnEndSeq:number;terminalKind:'turn/end'|'session/end-seed';endedAt:string;inputAnchor?:AcceptedInboxFailureEvidence['inputAnchor']}
/** 仅由恢复协调器持有的内部事务票据；逐模型请求与旧原生宿主的关联由 Journal 验证器证明。 */
export type PreviousHostBudgetRetirement={runId:string;taskId:string;sessionId:string;nativeRequestId:string;oldRuntimeId:string;oldHostGeneration:number;hostGeneration:number;controlGeneration:number;modelRequestIds:readonly string[];endedAt:string}
export type PreviousHostBudgetAuthority=(db:PoolClient,owner:string,input:Readonly<PreviousHostBudgetRetirement>)=>Promise<WorkAccessLease>
function reservation(row:Record<string,any>):BudgetReservation{
 if(!uuid(row.id)||!identity(row.owner_id)||!uuid(row.budget_account_id)||!identity(row.model_request_id)||!integer(row.control_generation)||row.control_generation<1||!integer(row.reserved_tokens)||!integer(row.reserved_rounds)||!['goal','team','routing','memory','retry'].includes(row.kind)||!['reserved','settled','unknown','released'].includes(row.state))throw new WorkError('teloa/storage-corrupt','工作额度回执损坏。')
 return {id:row.id,ownerId:row.owner_id,budgetAccountId:row.budget_account_id,controlGeneration:row.control_generation,modelRequestId:row.model_request_id,providerRequestId:row.provider_request_id,kind:row.kind,reservedTokens:row.reserved_tokens,reservedRounds:row.reserved_rounds,state:row.state}
}
export async function initializeWorkBudgets(pool:Pool):Promise<void>{await pool.query(`
 alter table teloa_work_budget_accounts add column if not exists policy jsonb;
 alter table teloa_work_budget_accounts add column if not exists version integer not null default 1 check(version>0);
 create table if not exists teloa_work_budget_reservations(
  id uuid primary key,owner_id text not null,budget_account_id uuid not null,control_generation integer not null check(control_generation>0),model_request_id text not null,
  kind text not null check(kind in ('goal','team','routing','memory','retry')),reserved_tokens integer not null check(reserved_tokens>=0),reserved_rounds integer not null check(reserved_rounds>=0),
  state text not null check(state in ('reserved','settled','unknown','released')),provider_request_id text,actual_tokens integer check(actual_tokens>=0),money_minor_units bigint,currency text,
  receipt_id text,receipt jsonb,created_at timestamptz not null,settled_at timestamptz,
  unique(owner_id,model_request_id),unique(owner_id,receipt_id),foreign key(owner_id,budget_account_id) references teloa_work_budget_accounts(owner_id,id)
 );
 create table if not exists teloa_work_budget_changes(owner_id text not null,request_id uuid not null,request jsonb not null,result jsonb not null,primary key(owner_id,request_id));
 alter table teloa_work_budget_reservations add column if not exists provider text;
 alter table teloa_work_budget_reservations add column if not exists elapsed_ended_at timestamptz;
 alter table teloa_work_budget_reservations add column if not exists elapsed_terminal jsonb;
 alter table teloa_work_budget_reservations add column if not exists round_control_id uuid;
 do $$ begin if not exists(select 1 from pg_constraint where conrelid='teloa_work_budget_reservations'::regclass and conname='teloa_work_budget_reservation_round') then
  alter table teloa_work_budget_reservations add constraint teloa_work_budget_reservation_round foreign key(owner_id,round_control_id) references teloa_work_controls(owner_id,id);
 end if; end $$;
 create index if not exists teloa_work_budget_reservation_round on teloa_work_budget_reservations(owner_id,round_control_id) where round_control_id is not null;
 alter table teloa_work_budget_reservations drop constraint if exists teloa_work_budget_reservations_kind_check;
 alter table teloa_work_budget_reservations add constraint teloa_work_budget_reservations_kind_check check(kind in ('goal','team','routing','memory','retry'));
 create unique index if not exists teloa_work_budget_provider_operation on teloa_work_budget_reservations(owner_id,provider,provider_request_id) where provider is not null and provider_request_id is not null;
 create table if not exists teloa_owner_work_budgets(owner_id text primary key,policy jsonb not null,version integer not null default 1 check(version>0));
 create table if not exists teloa_owner_routing_budget_accounts(owner_id text primary key,budget_account_id uuid not null,foreign key(owner_id,budget_account_id) references teloa_work_budget_accounts(owner_id,id));
`);await initializeWorkBudgetRecordLifecycle(pool)}
export class WorkBudgetService{
 readonly pool:Pool;readonly clock:{id:()=>string;now:()=>string};readonly authority:OwnerWorkAuthority|undefined;private readonly previousHostAuthority:PreviousHostBudgetAuthority|undefined
 constructor(pool:Pool,clock:{id:()=>string;now:()=>string},authority?:OwnerWorkAuthority,previousHostAuthority?:PreviousHostBudgetAuthority){this.pool=pool;this.clock=clock;this.authority=authority;this.previousHostAuthority=previousHostAuthority;if(!epochs.has(pool))epochs.set(pool,new Map());if(!reservationStates.has(pool))reservationStates.set(pool,new Map())}
 private epoch(owner:string,id:string){return epochs.get(this.pool)!.get(owner+'\0'+id)??0}
 private invalidate(owner:string,id:string){epochs.get(this.pool)!.set(owner+'\0'+id,this.epoch(owner,id)+1)}
 private remember(r:BudgetReservation,invalidate=false){const states=reservationStates.get(this.pool)!,key=r.ownerId+'\0'+r.id,prior=states.get(key);states.set(key,{state:r.state,epoch:(prior?.epoch??0)+(invalidate?1:0)});return r}
 private async ownerPolicy(db:PoolClient,owner:string){const row=(await db.query('select policy,version from teloa_owner_work_budgets where owner_id=$1',[owner])).rows[0];return {policy:row?readWorkBudgetPolicy(row.policy):ownerPolicy,version:row?.version??1}}
 private assertCapacity(stats:{tokens:number;rounds:number;concurrent:number;elapsed:number},policy:WorkBudgetPolicy,tokens=0,rounds=0,scope:'work'|'owner'='work'){if(policy.maxTokens!==null&&stats.tokens+tokens>policy.maxTokens)throw exhausted('tokens',scope);if(policy.maxGoalRounds!==null&&stats.rounds+rounds>policy.maxGoalRounds)throw exhausted('rounds',scope);if(policy.maxConcurrent!==null&&tokens>0&&stats.concurrent>=policy.maxConcurrent)throw exhausted('concurrent',scope);if(policy.maxElapsedMs!==null&&stats.elapsed>=policy.maxElapsedMs)throw exhausted('elapsed',scope)}
 private async lock(db:PoolClient,owner:string,id:string){
  if(!identity(owner)||!uuid(id))throw invalid()
  // 本人总额先锁，再锁职责账户；所有孩子和续轮同序，不能并行透支。
  await db.query('select pg_advisory_xact_lock(hashtextextended($1,0))',['teloa/work-budget/'+owner])
  const row=(await db.query('select * from teloa_work_budget_accounts where owner_id=$1 and id=$2 for update',[owner,id])).rows[0]
  if(!row)throw denied()
  return {row,policy:row.policy===null?defaultWorkBudgetPolicy:readWorkBudgetPolicy(row.policy)}
 }
 private async stats(db:PoolClient,owner:string,id:string|null){
  // 用量未知仍全额计入 token；只有活动请求占并发，已核验终态不能永久封住下一次工作。
  // 耗时只取滚动窗口内的模型调用区间：7×24 持续业务的旧耗时满窗口后自动释放；未封口调用仍按进行中计到当前。
  const row=(await db.query(`with usage as (
   select case when state='settled' then actual_tokens else reserved_tokens end::bigint tokens,reserved_rounds::bigint rounds,
    case when (state='reserved' or state='unknown' and elapsed_terminal is null) and reserved_tokens>0 then 1 else 0 end concurrent,
    case when reserved_tokens>0 then greatest(0,extract(epoch from(least(coalesce(elapsed_ended_at,settled_at,now()),now())-greatest(created_at,now()-$3::double precision*interval '1 millisecond')))*1000) else 0 end elapsed
   from teloa_work_budget_reservations where owner_id=$1 and ($2::uuid is null or budget_account_id=$2) and state<>'released'
   union all
   select tokens,rounds,0,case when usage_started_at is not null then greatest(0,extract(epoch from(least(usage_ended_at,now())-greatest(usage_started_at,now()-$3::double precision*interval '1 millisecond')))*1000) else 0 end
   from teloa_work_budget_record_lifecycle where owner_id=$1 and ($2::uuid is null or budget_account_id=$2) and state='purged'
  ) select coalesce(sum(tokens),0) tokens,coalesce(sum(rounds),0) rounds,coalesce(sum(concurrent),0) concurrent,coalesce(sum(elapsed),0) elapsed from usage`,[owner,id,workBudgetElapsedWindowMs])).rows[0]
  return {tokens:Number(row.tokens),rounds:Number(row.rounds),concurrent:Number(row.concurrent),elapsed:Math.round(Number(row.elapsed))}
 }
 async configure(owner:string,input:unknown){
  const a=taskInput(input,['requestId','budgetAccountId','expectedVersion','policy']),policy=readWorkBudgetPolicy(a.policy)
  if(!uuid(a.requestId)||!uuid(a.budgetAccountId)||!integer(a.expectedVersion)||a.expectedVersion<1)throw invalid()
  if(policy.money!==null)throw new WorkError('teloa/invalid-input','目前使用 token 和轮次额度；尚无可靠费用计价，不设置金额保证。')
  const db=await this.pool.connect();try{await db.query('begin');const {row,policy:previousPolicy}=await this.lock(db,owner,a.budgetAccountId)
   const prior=(await db.query('select * from teloa_work_budget_changes where owner_id=$1 and request_id=$2',[owner,a.requestId])).rows[0]
   if(prior){if(!isDeepStrictEqual(prior.request,a))throw new WorkError('teloa/conflict','原额度请求已保存其他设置。');await db.query('commit');return prior.result}
   await assertTeamWorkRecordChange(db,owner,{budgetAccountId:a.budgetAccountId})
   if(row.version!==a.expectedVersion)throw new WorkError('teloa/version-conflict','工作额度已变化，请核对新版本。')
   const lease=await authorizeOwnerWork(this.authority,owner,{requestId:a.requestId,roleId:a.budgetAccountId,operation:'confirm'});lease.assertCurrent()
   const result={budgetAccountId:a.budgetAccountId,version:row.version+1,policy}
   await db.query('update teloa_work_budget_accounts set policy=$3,version=version+1 where owner_id=$1 and id=$2',[owner,a.budgetAccountId,JSON.stringify(policy)])
   await db.query('insert into teloa_work_budget_changes values($1,$2,$3,$4)',[owner,a.requestId,JSON.stringify(a),JSON.stringify(result)])
   lease.assertCurrent();await db.query('commit');if(!preservesBudgetLease(previousPolicy,policy))this.invalidate(owner,a.budgetAccountId);return result
  }catch(e){await db.query('rollback');throw e}finally{db.release()}
 }
 /** 本人累计上限与职责上限分别可见、可配置，不把默认值变成隐藏终身门槛。 */
 async configureOwner(owner:string,input:unknown){
  const a=taskInput(input,['requestId','expectedVersion','policy']),policy=readWorkBudgetPolicy(a.policy)
  if(!identity(owner)||!uuid(a.requestId)||!integer(a.expectedVersion)||a.expectedVersion<1||policy.money!==null)throw invalid()
  const db=await this.pool.connect();try{await db.query('begin');await db.query('select pg_advisory_xact_lock(hashtextextended($1,0))',['teloa/work-budget/'+owner])
   const prior=(await db.query('select * from teloa_work_budget_changes where owner_id=$1 and request_id=$2',[owner,a.requestId])).rows[0]
   if(prior){if(!isDeepStrictEqual(prior.request,a))throw new WorkError('teloa/conflict','原额度请求已保存其他设置。');await db.query('commit');return prior.result}
   const current=await this.ownerPolicy(db,owner);if(current.version!==a.expectedVersion)throw new WorkError('teloa/version-conflict','本人累计额度已变化。')
   const lease=await authorizeOwnerWork(this.authority,owner,{requestId:a.requestId,roleId:a.requestId,operation:'confirm'}),result={version:current.version+1,policy}
   lease.assertCurrent();await db.query('insert into teloa_owner_work_budgets(owner_id,policy,version) values($1,$2,$3) on conflict(owner_id) do update set policy=excluded.policy,version=excluded.version',[owner,JSON.stringify(policy),result.version])
   await db.query('insert into teloa_work_budget_changes values($1,$2,$3,$4)',[owner,a.requestId,JSON.stringify(a),JSON.stringify(result)]);lease.assertCurrent();await db.query('commit');if(!preservesBudgetLease(current.policy,policy))this.invalidate(owner,'owner');return result
  }catch(e){await db.query('rollback');throw e}finally{db.release()}
 }
 async readOwner(owner:string){if(!identity(owner))throw invalid();const db=await this.pool.connect();try{await db.query('begin');await db.query('select pg_advisory_xact_lock(hashtextextended($1,0))',['teloa/work-budget/'+owner]);const policy=await this.ownerPolicy(db,owner),used=await this.stats(db,owner,null);await db.query('commit');return {...policy,usedTokens:used.tokens,usedRounds:used.rounds,concurrent:used.concurrent,usedElapsedMs:used.elapsed,moneyMinorUnits:null}}catch(e){await db.query('rollback');throw e}finally{db.release()}}
 /** 恢复事务复用原连接。此许可只核额度，不能自行激活控制或派发模型。 */
 async admissionInTransaction(db:PoolClient,owner:string,budgetAccountId:string,roundControlId?:string):Promise<WorkAccessLease>{
  const {policy}=await this.lock(db,owner,budgetAccountId),total=await this.ownerPolicy(db,owner)
  const accountStats=await this.stats(db,owner,budgetAccountId),ownerStats=await this.stats(db,owner,null)
  this.assertCapacity(accountStats,policy);this.assertCapacity(ownerStats,total.policy,0,0,'owner')
  assertCatchupCapacity(await readCatchupBudget(db,owner,budgetAccountId,roundControlId))
  const epoch=this.epoch(owner,budgetAccountId),ownerEpoch=this.epoch(owner,'owner')
  return Object.freeze({assertCurrent:()=>{if(this.epoch(owner,budgetAccountId)!==epoch||this.epoch(owner,'owner')!==ownerEpoch)throw exhausted()}})
 }
 /**
  * 派发前的原子并发准入：在与预留同序的本人总额→职责账户锁下，把账户内尚未终态的 Run（已准备/提交/受理/活动）与活动模型预留
  * 一并计入并发位；满额抛 `budget-exhausted(concurrent)`，调用方保留原任务与领取为未派发，下一周期再试。
  * 只核对、不建预留、不改预算、不扩额度；模型请求时的预算预留与控制许可照旧另行核验。
  */
 async admitRunStartInTransaction(db:PoolClient,owner:string,budgetAccountId:string,roundControlId?:string):Promise<void>{
  const {policy}=await this.lock(db,owner,budgetAccountId),total=await this.ownerPolicy(db,owner)
  const activeRuns=async(account:string|null)=>Number((await db.query(`select count(*) as n from teloa_task_runs r join teloa_task_work_lineage l on l.owner_id=r.owner_id and l.task_id=r.task_id
   where r.owner_id=$1 and ($2::uuid is null or l.budget_account_id=$2) and r.state not in ('ended','withdrawn','configuration_failed','submission_unknown')`,[owner,account])).rows[0]?.n)
  const accountStats=await this.stats(db,owner,budgetAccountId),ownerStats=await this.stats(db,owner,null)
  this.assertCapacity(accountStats,policy);this.assertCapacity(ownerStats,total.policy,0,0,'owner')
  if(policy.maxConcurrent!==null&&Math.max(accountStats.concurrent,await activeRuns(budgetAccountId))>=policy.maxConcurrent)throw exhausted('concurrent')
  if(total.policy.maxConcurrent!==null&&Math.max(ownerStats.concurrent,await activeRuns(null))>=total.policy.maxConcurrent)throw exhausted('concurrent','owner')
  assertCatchupCapacity(await readCatchupBudget(db,owner,budgetAccountId,roundControlId),0,0,true)
 }
 async admitRunStart(owner:string,budgetAccountId:string,roundControlId?:string):Promise<void>{
  const db=await this.pool.connect()
  try{await db.query('begin');await this.admitRunStartInTransaction(db,owner,budgetAccountId,roundControlId);await db.query('commit')}catch(error){await db.query('rollback');throw error}finally{db.release()}
 }
 async reserveInTransaction(db:PoolClient,owner:string,input:ReserveInput):Promise<BudgetReservation>{
  return this.reserveWithContext(db,owner,input,true)
 }
 private async reserveWithContext(db:PoolClient,owner:string,input:ReserveInput,requireControl:boolean):Promise<BudgetReservation>{
  const a=taskInput(input,['budgetAccountId','controlGeneration','modelRequestId','kind','tokens','rounds','roundControlId']) as ReserveInput
  if(!uuid(a.budgetAccountId)||!integer(a.controlGeneration)||a.controlGeneration<1||!identity(a.modelRequestId)||!['goal','team','routing','memory','retry'].includes(a.kind)||!integer(a.tokens)||!integer(a.rounds))throw invalid()
  const {policy}=await this.lock(db,owner,a.budgetAccountId)
  if(a.roundControlId!==undefined&&!uuid(a.roundControlId))throw invalid()
  const prior=(await db.query('select * from teloa_work_budget_reservations where owner_id=$1 and model_request_id=$2',[owner,a.modelRequestId])).rows[0]
  if(prior){const r=reservation(prior);if(r.budgetAccountId!==a.budgetAccountId||r.controlGeneration!==a.controlGeneration||r.kind!==a.kind||r.reservedTokens!==a.tokens||r.reservedRounds!==a.rounds||requireControl&&!uuid(prior.round_control_id)||a.roundControlId!==undefined&&prior.round_control_id!==a.roundControlId)throw new WorkError('teloa/conflict','原模型请求已有其他额度预留。');return this.remember(r)}
  // 控制许可另在最终发布点同步核验；这里不反向锁 control，避免恢复持 control→budget 时死锁。
  // 修改长期定义会沿用累计账户；历史已结束定义不能封住新版本，只核当前 round 的真实祖先。
  const admitted=requireControl?await db.query(`select distinct c.id,t.definition->>'scope' scope from teloa_work_controls c
   join teloa_tasks t on t.owner_id=c.owner_id and t.id=c.root_task_id
   join teloa_task_work_lineage l on l.owner_id=c.owner_id and l.round_control_id=c.id
   left join teloa_work_controls d on d.owner_id=l.owner_id and d.id=l.definition_control_id
   where c.owner_id=$1 and c.budget_account_id=$2 and c.kind='round' and c.state='active' and c.generation=$3
   and (l.definition_control_id is null or d.state='active') and ($4::uuid is null or c.id=$4) limit 2`,[owner,a.budgetAccountId,a.controlGeneration,a.roundControlId??null]):null
  if(requireControl&&admitted?.rowCount!==1)throw denied()
  const roundControlId=requireControl?admitted!.rows[0].id as string:undefined
  if(requireControl)await assertTeamExistingWork(db,owner,[admitted!.rows[0].scope])
  const catchup=requireControl?await readCatchupBudget(db,owner,a.budgetAccountId,roundControlId):null
  const [account,total]=await Promise.all([this.stats(db,owner,a.budgetAccountId),this.stats(db,owner,null)])
  if(requireControl)this.assertCapacity(account,policy,a.tokens,a.rounds)
  assertCatchupCapacity(catchup,a.tokens,a.rounds)
  // 本人消息的路由账户仅固定回执归属；它不引入额外、不可见的职责额度。
  this.assertCapacity(total,(await this.ownerPolicy(db,owner)).policy,a.tokens,a.rounds,'owner')
  return this.remember(reservation((await db.query(`insert into teloa_work_budget_reservations(id,owner_id,budget_account_id,control_generation,model_request_id,kind,reserved_tokens,reserved_rounds,state,created_at,round_control_id) values($1,$2,$3,$4,$5,$6,$7,$8,'reserved',$9,$10) returning *`,[this.clock.id(),owner,a.budgetAccountId,a.controlGeneration,a.modelRequestId,a.kind,a.tokens,a.rounds,this.clock.now(),roundControlId??null]).catch(error=>{throw workBudgetRecordError(error)})).rows[0]))
 }
 async reserve(owner:string,input:ReserveInput){const db=await this.pool.connect();try{await db.query('begin');const r=await this.reserveInTransaction(db,owner,input);await db.query('commit');return r}catch(e){await db.query('rollback');throw e}finally{db.release()}}
 /** 仅供已核验本人群消息的固定路由生产口；不伪造 Task/Run，仍与所有工作共享本人总额。 */
 async reserveOwnerRouting(owner:string,input:{modelRequestId:string;tokens:number}):Promise<BudgetReservation>{
  return this.reserveOwnerAuxiliary(owner,input,'routing')
 }
 /** 项目提炼沿已核验原消息许可使用原模型，不建立额外的隐藏额度。 */
 async reserveOwnerMemory(owner:string,input:{modelRequestId:string;tokens:number}):Promise<BudgetReservation>{
  return this.reserveOwnerAuxiliary(owner,input,'memory')
 }
 private async reserveOwnerAuxiliary(owner:string,input:{modelRequestId:string;tokens:number},kind:'routing'|'memory'):Promise<BudgetReservation>{
  const a=taskInput(input,['modelRequestId','tokens']);if(!identity(owner)||!identity(a.modelRequestId)||!integer(a.tokens))throw invalid()
  const db=await this.pool.connect();try{
   await db.query('begin');await db.query('select pg_advisory_xact_lock(hashtextextended($1,0))',['teloa/work-budget/'+owner])
   let account=(await db.query('select budget_account_id from teloa_owner_routing_budget_accounts where owner_id=$1',[owner])).rows[0]?.budget_account_id
   if(!account){account=this.clock.id();await db.query('insert into teloa_work_budget_accounts(id,owner_id,created_at) values($1,$2,$3)',[account,owner,this.clock.now()]);await db.query('insert into teloa_owner_routing_budget_accounts(owner_id,budget_account_id) values($1,$2)',[owner,account])}
   const r=await this.reserveWithContext(db,owner,{budgetAccountId:account,controlGeneration:1,modelRequestId:a.modelRequestId,kind,tokens:a.tokens,rounds:0},false)
   await db.query('commit');return r
  }catch(e){await db.query('rollback');throw e}finally{db.release()}
 }
 lease(owner:string,r:BudgetReservation):WorkAccessLease{
  const key=owner+'\0'+r.id,states=reservationStates.get(this.pool)!,state=states.get(key)
  if(r.ownerId!==owner||r.state!=='reserved'||state?.state!=='reserved')throw exhausted()
  const epoch=this.epoch(owner,r.budgetAccountId),ownerEpoch=this.epoch(owner,'owner'),reservationEpoch=state.epoch
  return Object.freeze({assertCurrent:()=>{const current=states.get(key);if(this.epoch(owner,r.budgetAccountId)!==epoch||this.epoch(owner,'owner')!==ownerEpoch||!current||current.epoch!==reservationEpoch||!['reserved','unknown'].includes(current.state))throw exhausted()}})
 }
 /** 只读真实模型预留的原批次，供在途调用持续核验；不从会话或客户端自报推断额度。 */
 async modelElapsedLimit(owner:string,input:{reservationId:string}):Promise<{remainingMs:number;maxConcurrent:number}|null>{
  const a=taskInput(input,['reservationId']);if(!identity(owner)||!uuid(a.reservationId))throw invalid()
  const db=await this.pool.connect()
  try{
   await db.query('begin')
   const original=(await db.query('select budget_account_id from teloa_work_budget_reservations where owner_id=$1 and id=$2',[owner,a.reservationId])).rows[0]
   if(!original)throw denied()
   await this.lock(db,owner,original.budget_account_id)
   const row=(await db.query('select * from teloa_work_budget_reservations where owner_id=$1 and id=$2',[owner,a.reservationId])).rows[0]
   if(!row)throw denied()
   const held=reservation(row)
   if(held.budgetAccountId!==original.budget_account_id||held.reservedTokens<1||!['reserved','unknown'].includes(held.state)||row.elapsed_ended_at!==null||row.elapsed_terminal!==null)throw denied()
   const scope=await readCatchupBudget(db,owner,held.budgetAccountId,row.round_control_id??undefined)
   await db.query('commit')
   return scope?{remainingMs:Math.max(0,scope.limits.maxElapsedMs-scope.elapsed),maxConcurrent:scope.limits.maxConcurrent}:null
  }catch(error){await db.query('rollback');throw error}finally{db.release()}
 }
 async read(owner:string,input:unknown){const a=taskInput(input,['budgetAccountId']);if(!uuid(a.budgetAccountId))throw invalid();const db=await this.pool.connect();try{await db.query('begin');const {row,policy}=await this.lock(db,owner,a.budgetAccountId),s=await this.stats(db,owner,a.budgetAccountId);await db.query('commit');return {budgetAccountId:a.budgetAccountId,version:row.version,policy,usedTokens:s.tokens,usedRounds:s.rounds,concurrent:s.concurrent,usedElapsedMs:s.elapsed,moneyMinorUnits:null}}catch(e){await db.query('rollback');throw e}finally{db.release()}}
 async markDispatched(owner:string,input:unknown){
  const a=taskInput(input,['reservationId','hostGeneration']);if(!uuid(a.reservationId)||a.hostGeneration!==undefined&&(!integer(a.hostGeneration)||a.hostGeneration<1))throw invalid()
  const db=await this.pool.connect()
  try{await db.query('begin')
   if(a.hostGeneration!==undefined){const host=(await db.query('select generation from teloa_work_control_hosts where owner_id=$1 for share',[owner])).rows[0];if(host?.generation!==a.hostGeneration)throw denied()}
   const result=await db.query("update teloa_work_budget_reservations set state='unknown' where owner_id=$1 and id=$2 and state='reserved' and elapsed_terminal is null returning *",[owner,a.reservationId])
   if(!result.rows[0])throw new WorkError('teloa/conflict','本次请求未持有可派发的额度。')
   await db.query('commit');return this.remember(reservation(result.rows[0]))
  }catch(error){await db.query('rollback');throw error}finally{db.release()}
 }
 async releaseUnaccepted(owner:string,input:unknown){const a=taskInput(input,['reservationId']);if(!uuid(a.reservationId))throw invalid();const rows=await this.pool.query("update teloa_work_budget_reservations set state='released',settled_at=$3 where owner_id=$1 and id=$2 and state in ('reserved','released') returning *",[owner,a.reservationId,this.clock.now()]);if(!rows.rows[0])throw new WorkError('teloa/conflict','请求已可能消耗额度，须核对真实回执，不能释放。');return this.remember(reservation(rows.rows[0]),true)}
 /** 不注册 RPC。调用方负责同一事务提交；没有可信 Journal 验证器时不可使用。 */
 async retirePreviousHostRequestsInTransaction(db:PoolClient,owner:string,input:PreviousHostBudgetRetirement):Promise<{closed:number}>{
  const a=structuredClone(input)
  if(!identity(owner)||!uuid(a.runId)||!uuid(a.taskId)||!identity(a.sessionId)||!uuid(a.nativeRequestId)||!uuid(a.oldRuntimeId)||![a.oldHostGeneration,a.hostGeneration,a.controlGeneration].every(n=>Number.isSafeInteger(n)&&n>0)||a.hostGeneration<=a.oldHostGeneration||!Array.isArray(a.modelRequestIds)||!a.modelRequestIds.length||a.modelRequestIds.length>1024||a.modelRequestIds.some(id=>!identity(id))||new Set(a.modelRequestIds).size!==a.modelRequestIds.length||!Number.isFinite(Date.parse(a.endedAt))||new Date(a.endedAt).toISOString()!==a.endedAt||a.endedAt>this.clock.now())throw invalid()
  if(!this.previousHostAuthority)throw denied()
  const proof=Object.freeze({...a,modelRequestIds:Object.freeze([...a.modelRequestIds])}),lease=await this.previousHostAuthority(db,owner,proof)
  lease.assertCurrent()
  await db.query('select pg_advisory_xact_lock(hashtextextended($1,0))',['teloa/work-budget/'+owner])
  const host=(await db.query('select generation from teloa_work_control_hosts where owner_id=$1 for share',[owner])).rows[0]
  const run=(await db.query('select r.*,l.budget_account_id from teloa_task_runs r join teloa_task_work_lineage l on l.owner_id=r.owner_id and l.task_id=r.task_id where r.owner_id=$1 and r.id=$2 for share of r,l',[owner,a.runId])).rows[0]
  if(host?.generation!==a.hostGeneration||!run||run.task_id!==a.taskId||run.session_id!==a.sessionId||run.native_request_id!==a.nativeRequestId||!(run.created_at instanceof Date)||a.endedAt<run.created_at.toISOString())throw denied()
  const rows=(await db.query(`select b.* from teloa_work_budget_reservations b where b.owner_id=$1 and b.budget_account_id=$2 and b.control_generation=$3 and b.model_request_id=any($4::text[]) and exists(select 1 from teloa_work_retry_claims c join teloa_work_retries r on r.owner_id=c.owner_id and r.operation_id=c.operation_id where c.owner_id=b.owner_id and c.model_request_id=b.model_request_id and r.run_id=$5 and r.budget_account_id=b.budget_account_id) for update`,[owner,run.budget_account_id,a.controlGeneration,a.modelRequestIds,a.runId])).rows
  if(rows.length!==a.modelRequestIds.length||rows.some(row=>!(row.created_at instanceof Date)||row.created_at.toISOString()>a.endedAt&&row.state!=='reserved'&&row.elapsed_terminal?.schema!=='teloa.previous-host-budget-terminal/v1'))throw denied()
  const terminal={schema:'teloa.previous-host-budget-terminal/v1',...proof}
  for(const row of rows)if(row.elapsed_terminal?.schema==='teloa.previous-host-budget-terminal/v1'&&!isDeepStrictEqual(row.elapsed_terminal,terminal))throw denied()
  lease.assertCurrent()
  const saved=await db.query(`update teloa_work_budget_reservations set state='unknown',elapsed_ended_at=greatest(created_at,least(coalesce(elapsed_ended_at,$3),$3)),elapsed_terminal=$4 where owner_id=$1 and id=any($2::uuid[]) and state in ('reserved','unknown') and elapsed_terminal is null returning *`,[owner,rows.map(row=>row.id),a.endedAt,JSON.stringify(terminal)])
  for(const row of saved.rows)this.remember(reservation(row),true)
  // 正式终态可能已封过时钟；同一旧host票据仍须撤销尚留在本进程的旧reservation许可。
  const changed=new Set(saved.rows.map(row=>row.id));for(const row of rows)if(!changed.has(row.id))this.remember(reservation(row),true)
  lease.assertCurrent();return {closed:saved.rowCount??0}
 }
 /** 宿主核对原生日志后的内部结算口，不注册本人/模型 RPC；结束耗时与未知用量分别保留。 */
 async recordRunTerminal(owner:string,input:RunBudgetTerminal):Promise<{closed:number}>{
  const a=taskInput(input,['schema','runId','sessionId','nativeRequestId','turn','messageSeq','endSeq','turnEndSeq','terminalKind','endedAt','inputAnchor'])
  const stamp=(value:unknown):value is string=>typeof value==='string'&&Number.isFinite(Date.parse(value))&&new Date(value).toISOString()===value
  if(!identity(owner)||a.schema!=='teloa.work-budget-terminal/v1'||!uuid(a.runId)||!identity(a.sessionId)||!uuid(a.nativeRequestId)||![a.turn,a.messageSeq,a.endSeq,a.turnEndSeq].every(integer)||Number(a.messageSeq)>=Number(a.turnEndSeq)||Number(a.turnEndSeq)>Number(a.endSeq)||!['turn/end','session/end-seed'].includes(String(a.terminalKind))||a.terminalKind==='turn/end'&&a.turnEndSeq!==a.endSeq||a.terminalKind==='session/end-seed'&&Number(a.turnEndSeq)+1!==a.endSeq||!stamp(a.endedAt)||a.endedAt>this.clock.now())throw invalid()
  const db=await this.pool.connect()
  try{
   await db.query('begin');await db.query('select pg_advisory_xact_lock(hashtextextended($1,0))',['teloa/work-budget/'+owner])
   const run=(await db.query('select r.*,l.budget_account_id from teloa_task_runs r join teloa_task_work_lineage l on l.owner_id=r.owner_id and l.task_id=r.task_id where r.owner_id=$1 and r.id=$2 for share of r,l',[owner,a.runId])).rows[0],evidence=run?.evidence
   if(!run||run.state!=='ended'||run.session_id!==a.sessionId||run.native_request_id!==a.nativeRequestId||evidence?.state!=='ended'||evidence.turn!==a.turn||evidence.messageSeq!==a.messageSeq||evidence.endSeq!==a.endSeq||!isDeepStrictEqual(evidence.inputAnchor,a.inputAnchor)||a.inputAnchor!==undefined&&(evidence.inputAnchor?.kind==='accepted-inbox-error'?evidence.reason!=='error':evidence.inputAnchor?.kind==='accepted-inbox-interrupted'?evidence.reason!=='interrupted'||evidence.inputAnchor.resumeSealSeq!==Number(a.endSeq)+1||a.terminalKind!=='turn/end'||a.turnEndSeq!==a.endSeq:true)||!(run.created_at instanceof Date)||a.endedAt<run.created_at.toISOString())throw denied()
   if(a.inputAnchor!==undefined){
    // 新输入锚点的零派发reserved额度已与Run原子结清，绝不把unknown用量当零。
    const unresolved=await db.query(`select 1 from teloa_work_budget_reservations b join teloa_work_retry_claims c on c.owner_id=b.owner_id and c.model_request_id=b.model_request_id join teloa_work_retries r on r.owner_id=c.owner_id and r.operation_id=c.operation_id where b.owner_id=$1 and r.run_id=$2 and b.state in ('reserved','unknown') limit 1`,[owner,a.runId])
    if(unresolved.rowCount)throw denied()
    await db.query('commit');return {closed:0}
   }
   // 子模型也沿用父Run预算身份；没有逐请求会话证明时，父终态不能截断任何子会话的未知消耗。
   if((await db.query('select 1 from teloa_task_run_subagents where owner_id=$1 and run_id=$2 and child_session_id is not null limit 1',[owner,a.runId])).rowCount){await db.query('commit');return {closed:0}}
   const closed=await db.query(`update teloa_work_budget_reservations b set elapsed_ended_at=least(coalesce(b.elapsed_ended_at,$4),$4),elapsed_terminal=$5 from teloa_work_retry_claims c join teloa_work_retries retry on retry.owner_id=c.owner_id and retry.operation_id=c.operation_id where b.owner_id=$1 and retry.run_id=$2 and b.budget_account_id=$3 and retry.budget_account_id=b.budget_account_id and c.owner_id=b.owner_id and c.model_request_id=b.model_request_id and b.state='unknown' and b.elapsed_terminal is null and b.created_at<=$4::timestamptz`,[owner,a.runId,run.budget_account_id,a.endedAt,JSON.stringify(a)])
   await db.query('commit');return {closed:closed.rowCount??0}
  }catch(error){await db.query('rollback');throw error}finally{db.release()}
 }
 async settle(owner:string,input:SettleInput){
  const parsed=taskInput(input,['reservationId','modelRequestId','provider','providerRequestId','tokens','moneyMinorUnits','currency','receiptId']) as SettleInput,a={...parsed,provider:parsed.provider??null}
  if(!uuid(a.reservationId)||!identity(a.modelRequestId)||!identity(a.receiptId)||a.provider!==null&&!identity(a.provider)||a.providerRequestId!==null&&(!identity(a.providerRequestId)||a.provider===null)||a.tokens!==null&&!integer(a.tokens)||a.moneyMinorUnits!==null&&!integer(a.moneyMinorUnits)||a.currency!==null&&!/^[A-Z]{3}$/.test(a.currency))throw invalid()
  const db=await this.pool.connect();try{await db.query('begin');const hint=(await db.query('select budget_account_id from teloa_work_budget_reservations where owner_id=$1 and id=$2',[owner,a.reservationId])).rows[0];if(!hint)throw denied();await this.lock(db,owner,hint.budget_account_id)
   const row=(await db.query('select * from teloa_work_budget_reservations where owner_id=$1 and id=$2 for update',[owner,a.reservationId])).rows[0],r=reservation(row)
   if(r.modelRequestId!==a.modelRequestId||r.state==='released')throw new WorkError('teloa/conflict','模型回执与原预留不一致。')
   if(row.receipt){
    const previous={...row.receipt,provider:row.receipt.provider??null}
    if(isDeepStrictEqual(previous,a)){await db.query('commit');return this.remember(r)}
    // 只补同一提供方操作的未知用量，不接受换身份、降低已知用量或改写终态。
    const filled={...previous,tokens:previous.tokens===null?a.tokens:previous.tokens,moneyMinorUnits:previous.moneyMinorUnits===null?a.moneyMinorUnits:previous.moneyMinorUnits,currency:previous.currency===null?a.currency:previous.currency}
    if(r.state!=='unknown'||a.tokens===null||!isDeepStrictEqual(filled,a))throw new WorkError('teloa/conflict','本次模型请求已有不同的消耗回执。')
   }
   if(a.providerRequestId!==null&&(await db.query('select id from teloa_work_budget_reservations where owner_id=$1 and provider=$2 and provider_request_id=$3 and id<>$4',[owner,a.provider,a.providerRequestId,r.id])).rowCount)throw new WorkError('teloa/conflict','同一提供方操作已计入原工作，不重复结算。')
   const saved=reservation((await db.query("update teloa_work_budget_reservations set state=$3,actual_tokens=$4,provider_request_id=$5,money_minor_units=$6,currency=$7,receipt_id=$8,receipt=$9,settled_at=$10,elapsed_ended_at=coalesce(elapsed_ended_at,settled_at,$10),provider=$11 where owner_id=$1 and id=$2 returning *",[owner,r.id,a.tokens===null?'unknown':'settled',a.tokens,a.providerRequestId,a.moneyMinorUnits,a.currency,a.receiptId,JSON.stringify(a),this.clock.now(),a.provider])).rows[0])
   await db.query('commit');if(a.tokens!==null&&a.tokens>r.reservedTokens)this.invalidate(owner,r.budgetAccountId);return this.remember(saved,true)
  }catch(e){await db.query('rollback');throw workBudgetRecordError(e)}finally{db.release()}
 }
}
