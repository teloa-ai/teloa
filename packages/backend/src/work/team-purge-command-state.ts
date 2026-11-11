import type {Pool,PoolClient} from 'pg'
import {WorkError} from '@teloa/contract'
import {initializeTeamPurgeManifests} from './team-purge-manifest-state.ts'
import {initializeTeamPurgeStepReceipts} from './team-purge-step-state.ts'

/** 新格式清除命令的持久边界；命令必须引用宿主准备器已保存的原清单。 */
export async function initializeTeamPurgeCommands(pool:Pool):Promise<void>{await initializeTeamPurgeManifests(pool);await pool.query(`
 select pg_advisory_xact_lock(hashtextextended('teloa/team-purge-command-schema',0));
 create table if not exists teloa_team_purge_commands(
  owner_id text not null,request_id uuid not null,scope text not null,archive_request_id uuid not null,
  impact_hash text not null check(impact_hash~'^[a-f0-9]{64}$'),manifest_hash text not null check(manifest_hash~'^[a-f0-9]{64}$'),
  created_at timestamptz not null,record_hash text not null check(record_hash~'^[a-f0-9]{64}$'),
  primary key(owner_id,request_id),unique(owner_id,scope,request_id),check(scope<>'general')
 );
 do $$ begin
  if not exists(select 1 from pg_constraint where conrelid='teloa_team_purge_commands'::regclass and conname='teloa_team_purge_command_manifest') then
   alter table teloa_team_purge_commands add constraint teloa_team_purge_command_manifest
    foreign key(owner_id,request_id,scope,archive_request_id,impact_hash,manifest_hash)
    references teloa_team_purge_manifests(owner_id,request_id,scope,archive_request_id,impact_hash,manifest_hash);
  end if;
 end $$;
 create table if not exists teloa_team_purge_command_phases(
  owner_id text not null,request_id uuid not null,kind text not null check(kind in ('started','cancelled')),
  created_at timestamptz not null,record_hash text not null check(record_hash~'^[a-f0-9]{64}$'),
  primary key(owner_id,request_id),foreign key(owner_id,request_id) references teloa_team_purge_commands(owner_id,request_id)
 );
 create table if not exists teloa_team_purge_fences(
  owner_id text not null,scope text not null,request_id uuid not null,
  primary key(owner_id,scope),unique(owner_id,request_id),
  foreign key(owner_id,scope,request_id) references teloa_team_purge_commands(owner_id,scope,request_id)
 );
 create or replace function teloa_keep_team_purge_command() returns trigger language plpgsql as $$ begin
  raise exception 'team purge command history is immutable';
 end $$;
 do $$ declare relation text; begin
  foreach relation in array array['teloa_team_purge_commands','teloa_team_purge_command_phases'] loop
   if not exists(select 1 from pg_trigger where tgrelid=relation::regclass and tgname='teloa_team_purge_immutable') then
    execute format('create trigger teloa_team_purge_immutable before update or delete on %I for each row execute function teloa_keep_team_purge_command()',relation);
   end if;
  end loop;
 end $$;
 create or replace function teloa_keep_team_purge_fence() returns trigger language plpgsql as $$ begin
  if TG_OP='UPDATE' or not exists(select 1 from teloa_team_purge_command_phases where owner_id=old.owner_id and request_id=old.request_id and kind='cancelled') then
   raise exception 'team purge fence requires a cancelled command';
  end if;
  return old;
 end $$;
 do $$ begin
  if not exists(select 1 from pg_trigger where tgrelid='teloa_team_purge_fences'::regclass and tgname='teloa_team_purge_fence_immutable') then
   create trigger teloa_team_purge_fence_immutable before update or delete on teloa_team_purge_fences for each row execute function teloa_keep_team_purge_fence();
  end if;
 end $$;
`);await initializeTeamPurgeStepReceipts(pool)}

/** 调用方先取得生命周期或配置事务锁；读回历史不使用此写入限制。 */
export async function assertTeamPurgeAbsent(db:PoolClient,owner:string,scopes:readonly string[]):Promise<void>{
 if(!scopes.length)return
 const row=(await db.query(`select f.scope,p.kind from teloa_team_purge_fences f left join teloa_team_purge_command_phases p using(owner_id,request_id)
  where f.owner_id=$1 and f.scope=any($2::text[]) order by f.scope limit 1`,[owner,scopes])).rows[0]
 if(!row)return
 refuseTeamPurge(row.scope,row.kind)
}
/** 生命周期批量查询复用同一判据，正常新工作不另做一次清除状态查询。 */
export function refuseTeamPurge(scope:string,phase:unknown):never{
 if(phase!==null&&phase!=='started')throw new WorkError('teloa/storage-corrupt','团队清除状态不完整。')
 throw new WorkError('teloa/conflict',phase==='started'?'团队清除已经开始，请沿原请求继续核对。':'团队已保留清除请求，请先取消该请求再修改或恢复。',{reason:phase==='started'?'team-purge-started':'team-purge-reserved',scope})
}
