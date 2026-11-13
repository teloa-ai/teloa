import type {Pool,PoolClient} from 'pg'
import {lockBusinessConfiguration} from './business-configuration-lock.ts'
import {resumeTeamPlanBoundaries} from './team-plan-recovery.ts'
import {initializeBusinessSyncRecovery,recordBusinessSyncRecovery} from './business-sync-recovery.ts'
import {initializeTeamPurgeCommands,assertTeamPurgeAbsent,refuseTeamPurge} from './team-purge-command-state.ts'
import {WorkError,readIndustryUnloadProgress,readIndustryUnloadCancellation,type IndustryUnloadRequest,type IndustryUnloadCancellation,type IndustryUnloadBlocker,type IndustryUnloadProgress} from '@teloa/contract'

/** 生命周期不进入团队配置回滚；归档不撤销员工、凭据或已受理工作的授权。 */
export async function initializeTeamWorkLifecycle(pool:Pool):Promise<void>{await initializeTeamPurgeCommands(pool);await initializeBusinessSyncRecovery(pool);await pool.query(`
 select pg_advisory_xact_lock(hashtextextended('teloa/team-work-lifecycle-schema',0));
 create table if not exists teloa_team_work_gates(
  owner_id text not null,scope text not null,state text not null check(state in ('draining','archived')),
  load_id uuid not null,request_id uuid not null,mapping_hash text not null check(mapping_hash ~ '^[a-f0-9]{64}$'),
  started_at timestamptz not null,checked_at timestamptz not null,blockers jsonb not null check(jsonb_typeof(blockers)='array'),
  resume_after_unload boolean not null,
  primary key(owner_id,scope),unique(owner_id,request_id),unique(owner_id,load_id),check(checked_at>=started_at)
 );
 alter table teloa_team_work_gates add column if not exists stopped_at timestamptz;
 create table if not exists teloa_team_unload_cancellations(
  owner_id text not null,request_id uuid not null,load_id uuid not null,
  mapping_hash text not null check(mapping_hash ~ '^[a-f0-9]{64}$'),cancelled_at timestamptz not null,
  primary key(owner_id,request_id)
 );
 create table if not exists teloa_team_unload_checks(
  owner_id text not null,request_id uuid not null,next_check_at timestamptz not null,
  primary key(owner_id,request_id)
 );
 create table if not exists teloa_team_work_resumptions(
  owner_id text not null,request_id uuid not null,scope text not null,archive_request_id uuid not null,
  request_spec jsonb not null,receipt jsonb not null,receipt_hash text not null check(receipt_hash ~ '^[a-f0-9]{64}$'),created_at timestamptz not null,
  primary key(owner_id,request_id),unique(owner_id,archive_request_id)
 );
 create or replace function teloa_keep_team_work_resumption() returns trigger language plpgsql as $$ begin
 if TG_OP='DELETE' and teloa_team_purge_row_admitted(TG_TABLE_NAME,to_jsonb(old),jsonb_build_object('owner_id',old.owner_id,'request_id',old.request_id)) then return old;end if;
 raise exception 'team work resumptions are immutable';end $$;
 drop trigger if exists teloa_team_work_resumption_immutable on teloa_team_work_resumptions;
 create trigger teloa_team_work_resumption_immutable before update or delete on teloa_team_work_resumptions for each row execute function teloa_keep_team_work_resumption();
 `)}
const key=(owner:string,scope:string)=>JSON.stringify(['teloa/team-work-lifecycle',owner,scope])
const corrupt=()=>new WorkError('teloa/storage-corrupt','团队接收工作状态损坏。')

/** 取消待归档、移除部分包和确认恢复接单共用同一调度位置。 */
export async function resumeTeamSchedules(db:PoolClient,owner:string,scope:string,requestId:string,now:string):Promise<void>{
 const gate=(await db.query('select coalesce(stopped_at,started_at) as paused_at,greatest(checked_at,$4::timestamptz) as resumed_at from teloa_team_work_gates where owner_id=$1 and scope=$2 and request_id=$3',
  [owner,scope,requestId,now])).rows[0]
 if(!(gate?.paused_at instanceof Date)||!(gate.resumed_at instanceof Date))throw corrupt()
 const resumedAt=gate.resumed_at.toISOString()
 await resumeTeamPlanBoundaries(db,owner,scope,resumedAt)
 if(scope!=='general')await recordBusinessSyncRecovery(db,owner,scope,{requestId,reason:'team',pausedAt:gate.paused_at.toISOString(),resumedAt})
}

export async function lockTeamUnloadRequest(db:PoolClient,owner:string,requestId:string,wait=true):Promise<void>{
 const row=(await db.query(`select ${wait?'pg_advisory_xact_lock':'pg_try_advisory_xact_lock'}(hashtextextended($1,0)) as locked`,[JSON.stringify(['industry-load-unload-request',owner,requestId])])).rows[0]
 if(!wait&&row?.locked!==true)throw new WorkError('teloa/conflict','归档请求正在处理，请稍后核对。',{reason:'team-lifecycle-changing'})
}
export async function assertTeamUnloadNotCancelled(db:PoolClient,owner:string,requestId:string):Promise<void>{
 if((await db.query('select 1 from teloa_team_unload_cancellations where owner_id=$1 and request_id=$2',[owner,requestId])).rowCount)throw new WorkError('teloa/conflict','本次归档已经取消。如需归档，请重新发起。',{reason:'team-unload-cancelled'})
}

/** 与完成归档共用请求及团队锁；取消记录永久封闭原请求，迟到重试不能重新停止接单。 */
export async function cancelTeamUnload(db:PoolClient,owner:string,input:IndustryUnloadRequest,now:string):Promise<IndustryUnloadCancellation>{
 await lockTeamUnloadRequest(db,owner,input.requestId)
 const receipt=(row:Record<string,unknown>):IndustryUnloadCancellation=>{
  if(row.load_id!==input.loadId||row.mapping_hash!==input.expectedMappingHash)throw new WorkError('teloa/conflict','同一取消请求不能更换原归档目标。')
  try{return readIndustryUnloadCancellation({...input,cancelledAt:(row.cancelled_at as Date).toISOString()})}catch{throw corrupt()}
 }
 const prior=(await db.query('select * from teloa_team_unload_cancellations where owner_id=$1 and request_id=$2',[owner,input.requestId])).rows[0]
 if(prior)return receipt(prior)
 const scope=(await db.query('select scope from teloa_industry_loads where owner_id=$1 and id=$2',[owner,input.loadId])).rows[0]?.scope
 if(typeof scope!=='string')throw new WorkError('teloa/forbidden','加载不存在或不属于当前本人。')
 await lockTeamWorkLifecycle(db,owner,scope)
 await lockBusinessConfiguration(db,owner,scope)
 const load=(await db.query('select status,mapping_hash from teloa_industry_loads where owner_id=$1 and id=$2 for update',[owner,input.loadId])).rows[0]
 if(!load||load.status!=='active')throw new WorkError('teloa/conflict','归档已经结束，不能再取消等待。',{reason:'team-unload-finished'})
 if(load.mapping_hash!==input.expectedMappingHash)throw new WorkError('teloa/version-conflict','资源映射已经变化，请重新核对。')
 const gate=(await db.query('select * from teloa_team_work_gates where owner_id=$1 and scope=$2 for update',[owner,scope])).rows[0]
 if(!gate||gate.state!=='draining'||gate.load_id!==input.loadId||gate.request_id!==input.requestId||gate.mapping_hash!==input.expectedMappingHash)throw new WorkError('teloa/conflict','当前待归档请求已经变化，请重新核对。')
 if(typeof gate.resume_after_unload!=='boolean')throw corrupt()
 const row=(await db.query('insert into teloa_team_unload_cancellations values($1,$2,$3,$4,greatest($5::timestamptz,$6::timestamptz)) returning *',[owner,input.requestId,input.loadId,input.expectedMappingHash,now,gate.checked_at])).rows[0]
 if(gate.resume_after_unload){
  await resumeTeamSchedules(db,owner,scope,input.requestId,(row.cancelled_at as Date).toISOString())
  await db.query('delete from teloa_team_work_gates where owner_id=$1 and scope=$2',[owner,scope])
 }
 else await db.query("update teloa_team_work_gates set state='archived',blockers='[]'::jsonb,checked_at=$3 where owner_id=$1 and scope=$2",[owner,scope,row.cancelled_at])
 await db.query('delete from teloa_team_unload_checks where owner_id=$1 and request_id=$2',[owner,input.requestId])
 return receipt(row)
}

/** 新工作常已持有员工或计划锁，使用 try-lock 避免与持有生命周期锁的归档形成反向等待。 */
async function lockedTeamGates(db:Pick<PoolClient,'query'>,owner:string,scopes:readonly string[]):Promise<{scope:string;state:'draining'|'archived'}[]>{
 const unique=[...new Set(scopes)].sort();if(!unique.length)return []
 const locks=(await db.query('select scope,pg_try_advisory_xact_lock_shared(hashtextextended(lock_key,0)) as locked from unnest($1::text[],$2::text[]) as gates(scope,lock_key)',[unique,unique.map(scope=>key(owner,scope))])).rows
 if(locks.length!==unique.length)throw corrupt()
 for(const row of locks)if(row.locked!==true)throw new WorkError('teloa/conflict','团队状态正在切换，请稍后重试。',{reason:'team-lifecycle-changing',scope:row.scope})
 const rows=(await db.query(`select scope,state,false purging,null::text purge_phase from teloa_team_work_gates where owner_id=$1 and scope=any($2::text[])
  union all select f.scope,null,true,p.kind from teloa_team_purge_fences f left join teloa_team_purge_command_phases p using(owner_id,request_id)
  where f.owner_id=$1 and f.scope=any($2::text[]) order by scope`,[owner,unique])).rows
 const purge=rows.find(row=>row.purging);if(purge)refuseTeamPurge(purge.scope,purge.purge_phase)
 for(const row of rows)if(typeof row.scope!=='string'||!['draining','archived'].includes(row.state))throw corrupt()
 return rows
}
const teamGateRejection=(row:{scope:string;state:'draining'|'archived'})=>new WorkError('teloa/conflict',row.state==='draining'?'团队正在等待归档，已停止接收新工作。':'团队已归档，请先恢复并核对就绪状态。',{reason:'team-'+row.state,scope:row.scope})
async function assertTeamGate(db:Pick<PoolClient,'query'>,owner:string,scopes:readonly string[],allowed?:'archived'|'draining'|'history'):Promise<void>{
 for(const row of await lockedTeamGates(db,owner,scopes)){
  if(row.state===allowed||allowed==='history')continue
  throw teamGateRejection(row)
 }
}

/** 批量自动触发共用一次准入读取和事务锁；只返回归档拒绝，清除或锁冲突仍使整个事务失败。 */
export async function teamNewWorkRejections(db:PoolClient,owner:string,scopes:readonly string[]):Promise<ReadonlyMap<string,WorkError>>{
 return new Map((await lockedTeamGates(db,owner,scopes)).map(row=>[row.scope,teamGateRejection(row)]))
}

export async function assertTeamNewWork(db:PoolClient,owner:string,scopes:readonly string[]):Promise<void>{await assertTeamGate(db,owner,scopes)}
/** 调用方已核对真实待办；只允许原工作在等待阶段收尾，不授予创建新工作或归档后执行的权限。 */
export async function assertTeamExistingWork(db:PoolClient,owner:string,scopes:readonly string[]):Promise<void>{await assertTeamGate(db,owner,scopes,'draining')}
/** 保留内容的维护与来源引用不授予接单资格；仍与归档／清除串行，清除保留或开始后不可增加或修改引用。 */
export async function assertTeamHistoryChange(db:Pick<PoolClient,'query'>,owner:string,scopes:readonly string[]):Promise<void>{await assertTeamGate(db,owner,scopes,'history')}
/** 归档后的资源准备不等于恢复接收工作；待归档时不能再改变待移除的包组合。 */
export async function assertTeamLoadChange(db:PoolClient,owner:string,scope:string):Promise<void>{await assertTeamGate(db,owner,[scope],'archived')}

/** 必须先于加载、配置、员工和计划的行锁取得；新工作持共享锁到其受理事务提交。 */
export async function lockTeamWorkLifecycle(db:PoolClient,owner:string,scope:string,wait=true):Promise<void>{
 const row=(await db.query(`select ${wait?'pg_advisory_xact_lock':'pg_try_advisory_xact_lock'}(hashtextextended($1,0)) as locked`,[key(owner,scope)])).rows[0]
 if(!wait&&row?.locked!==true)throw new WorkError('teloa/conflict','团队状态正在切换，请稍后核对。',{reason:'team-lifecycle-changing',scope})
}

export async function beginTeamUnload(db:PoolClient,owner:string,input:{scope:string;loadId:string;requestId:string;mappingHash:string;now:string}):Promise<void>{
 await assertTeamPurgeAbsent(db,owner,[input.scope])
 const prior=(await db.query('select * from teloa_team_work_gates where owner_id=$1 and (scope=$2 or request_id=$3)',[owner,input.scope,input.requestId])).rows
 if(prior.length){
  // 已归档业务可以准备资源，再移除准备项；该清理不能顺带恢复业务接收工作。
  if(prior.length===1&&prior[0].scope===input.scope&&prior[0].state==='archived'){
   await db.query("update teloa_team_work_gates set state='draining',load_id=$3,request_id=$4,mapping_hash=$5,stopped_at=coalesce(stopped_at,started_at),started_at=greatest(checked_at,$6::timestamptz),checked_at=greatest(checked_at,$6::timestamptz),blockers='[]'::jsonb,resume_after_unload=false where owner_id=$1 and scope=$2",[owner,input.scope,input.loadId,input.requestId,input.mappingHash,input.now]);return
  }
  if(prior.length!==1||prior[0].scope!==input.scope||prior[0].state!=='draining'||prior[0].load_id!==input.loadId||prior[0].request_id!==input.requestId||prior[0].mapping_hash!==input.mappingHash)throw new WorkError('teloa/conflict','团队已有不同的归档请求，请核对当前进度。',{reason:'team-unload-pending',scope:input.scope})
  return
 }
 await db.query("insert into teloa_team_work_gates values($1,$2,'draining',$3,$4,$5,$6,$6,'[]'::jsonb,true,$6)",[owner,input.scope,input.loadId,input.requestId,input.mappingHash,input.now])
}

export async function recordTeamUnloadBlockers(db:PoolClient,owner:string,scope:string,now:string,blockers:IndustryUnloadBlocker[]):Promise<void>{
 await db.query("update teloa_team_work_gates set blockers=$3,checked_at=greatest(checked_at,$4) where owner_id=$1 and scope=$2 and state='draining'",[owner,scope,JSON.stringify(blockers),now])
 await db.query(`insert into teloa_team_unload_checks select owner_id,request_id,checked_at+interval '5 seconds' from teloa_team_work_gates where owner_id=$1 and scope=$2 and state='draining'
  on conflict(owner_id,request_id) do update set next_check_at=greatest(teloa_team_unload_checks.next_check_at,excluded.next_check_at)`,[owner,scope])
}

/** 只领取已受理的归档请求；领取是核对节流，不是工作结束证据或卸载授权。 */
export async function claimTeamUnloadChecks(pool:Pool,owner:string,now:string):Promise<IndustryUnloadRequest[]>{
 const rows=(await pool.query(`with candidates as (
  select g.owner_id,g.request_id,g.load_id,g.mapping_hash from teloa_team_work_gates g
  left join teloa_team_unload_checks c on c.owner_id=g.owner_id and c.request_id=g.request_id
  where g.owner_id=$1 and g.state='draining' and (c.next_check_at is null or c.next_check_at<=$2::timestamptz)
  order by coalesce(c.next_check_at,g.checked_at),g.request_id limit 16 for update of g skip locked
 ), claimed as (
  insert into teloa_team_unload_checks select owner_id,request_id,$2::timestamptz+interval '5 seconds' from candidates
  on conflict(owner_id,request_id) do update set next_check_at=excluded.next_check_at where teloa_team_unload_checks.next_check_at<=$2::timestamptz
  returning owner_id,request_id
 ) select c.* from candidates c join claimed using(owner_id,request_id)`,[owner,now])).rows
 return rows.map(row=>({requestId:row.request_id,loadId:row.load_id,expectedMappingHash:row.mapping_hash}))
}

export async function finishTeamUnload(db:PoolClient,owner:string,scope:string,now:string):Promise<void>{
 // 一个业务可采用多份资源包；移除其中一份后，仍有生效包的业务继续保有独立入口。
 const remaining=(await db.query("select 1 from teloa_industry_loads where owner_id=$1 and scope=$2 and status='active' limit 1",[owner,scope])).rowCount
 const gate=(await db.query('select request_id,resume_after_unload from teloa_team_work_gates where owner_id=$1 and scope=$2',[owner,scope])).rows[0]
 if(!gate||typeof gate.resume_after_unload!=='boolean')throw corrupt()
 // 通用是个人工作范围，不因移除通用范围的资源包而归档整个个人入口。
 if(scope==='general'||remaining&&gate.resume_after_unload){
  await resumeTeamSchedules(db,owner,scope,gate.request_id,now)
  await db.query('delete from teloa_team_work_gates where owner_id=$1 and scope=$2',[owner,scope])
 }
 else await db.query("update teloa_team_work_gates set state='archived',blockers='[]'::jsonb,resume_after_unload=false,checked_at=greatest(checked_at,$3) where owner_id=$1 and scope=$2",[owner,scope,now])
 await db.query('delete from teloa_team_unload_checks where owner_id=$1 and request_id=$2',[owner,gate.request_id])
}

/** 与加载记录一并读取，列表不为每份加载增加一次进度查询。 */
export function readTeamUnloadProgress(row:Record<string,unknown>):IndustryUnloadProgress|undefined{
 if(row.unload_request_id===null)return
 try{return readIndustryUnloadProgress({requestId:row.unload_request_id,startedAt:(row.unload_started_at as Date).toISOString(),checkedAt:(row.unload_checked_at as Date).toISOString(),blockers:row.unload_blockers})}catch{throw corrupt()}
}
