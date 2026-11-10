import type {Pool,PoolClient} from 'pg'
import {initializeTeamWorkLifecycle,assertTeamNewWork} from './team-work-lifecycle.ts'

/** 拉取跨越事务，单独保留已受理事实；断线、租约到期或宿主退出不自动宣布结束。 */
export async function initializeTeamDataWork(pool:Pool):Promise<void>{
 await initializeTeamWorkLifecycle(pool)
 await pool.query(`select pg_advisory_xact_lock(hashtextextended('teloa/team-data-work-schema',0));
 create table if not exists teloa_team_data_work(
  owner_id text not null,id uuid not null,scope text not null,mapping_id text not null,
  started_at timestamptz not null,finished_at timestamptz,primary key(owner_id,id),
  check(finished_at is null or finished_at>=started_at)
 );
 create index if not exists teloa_team_data_work_pending on teloa_team_data_work(owner_id,scope,id) where finished_at is null;`)
}
export async function beginTeamDataWork(db:PoolClient,owner:string,input:{id:string;scope:string;mappingId:string;now:string}):Promise<void>{
 await assertTeamNewWork(db,owner,[input.scope])
 await db.query('insert into teloa_team_data_work(owner_id,id,scope,mapping_id,started_at) values($1,$2,$3,$4,$5)',[owner,input.id,input.scope,input.mappingId,input.now])
}
/** 只在实际拉取及本地提交／回滚都已返回后调用；不会重放来源或改变同步结果。 */
export async function finishTeamDataWork(db:Pick<Pool,'query'>,owner:string,id:string,now:string):Promise<void>{
 await db.query('update teloa_team_data_work set finished_at=greatest(started_at,$3::timestamptz) where owner_id=$1 and id=$2 and finished_at is null',[owner,id,now])
}
export async function teamAcceptingDataWork(db:Pick<Pool,'query'>,owner:string,scope:string):Promise<boolean>{
 return !(await db.query('select 1 from teloa_team_work_gates where owner_id=$1 and scope=$2',[owner,scope])).rowCount
}
