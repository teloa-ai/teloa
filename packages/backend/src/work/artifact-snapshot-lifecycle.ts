import type {Pool} from 'pg'
import {initializeTeamPurgeDatabaseAdmission} from './team-purge-database-admission.ts'

/** 仅这两个内部存储允许生成固定 SQL；客户端不能指定表、触发器或清除步骤。 */
export const artifactSnapshotStorage=Object.freeze({
 file:Object.freeze({table:'teloa_artifact_snapshots',lifecycle:'teloa_artifact_snapshot_lifecycle',index:'teloa_artifact_files',prefix:'snapshot',step:'artifact-snapshots/v1',purgedConstraint:'teloa_artifact_snapshot_purged'} as const),
 message:Object.freeze({table:'teloa_artifact_message_snapshots',lifecycle:'teloa_artifact_message_lifecycle',index:'teloa_artifact_messages',prefix:'message_snapshot',step:'artifact-messages/v1',purgedConstraint:'teloa_artifact_message_purged'} as const)
})
export type ArtifactSnapshotKind=keyof typeof artifactSnapshotStorage

/** 每个新快照独立登记生命周期；永久清除后只保留身份与原清单证据，不保留文件内容。 */
export async function initializeArtifactSnapshotLifecycle(pool:Pool,kind:ArtifactSnapshotKind='file'){
 const {table,lifecycle,prefix,step,purgedConstraint}=artifactSnapshotStorage[kind]
 await initializeTeamPurgeDatabaseAdmission(pool);await pool.query(`
 create table if not exists ${lifecycle}(
  owner_id text not null,snapshot_id text not null check(snapshot_id ~ '^[a-f0-9]{64}$'),
  state text not null check(state in ('live','purged')),request_id uuid,manifest_hash text,row_hash text,
  primary key(owner_id,snapshot_id),
  check((state='live' and request_id is null and manifest_hash is null and row_hash is null)
   or (state='purged' and request_id is not null and manifest_hash is not null and manifest_hash ~ '^[a-f0-9]{64}$' and row_hash is not null and row_hash ~ '^[a-f0-9]{64}$'))
 );
 create or replace function teloa_guard_${prefix}_lifecycle() returns trigger language plpgsql set search_path=pg_catalog,public,pg_temp as $$
 declare snapshot_row jsonb;begin
  if TG_OP='INSERT' then
   if new.state='live' then return new;end if;
  elsif TG_OP='UPDATE' and old.state='live' and new.state='purged' and new.owner_id=old.owner_id and new.snapshot_id=old.snapshot_id then
   select to_jsonb(s) into snapshot_row from public.${table} s where s.owner_id=old.owner_id and s.snapshot_id=old.snapshot_id for update;
   if snapshot_row is not null and new.request_id::text=current_setting('teloa.team_purge_request',true)
    and new.manifest_hash=current_setting('teloa.team_purge_manifest',true) and current_setting('teloa.team_purge_step',true)='${step}'
    and new.row_hash=encode(sha256(convert_to(snapshot_row::text,'UTF8')),'hex')
    and public.teloa_team_purge_row_admitted('${table}',snapshot_row,jsonb_build_object('owner_id',old.owner_id,'snapshot_id',old.snapshot_id)) then return new;end if;
  end if;
  raise exception 'artifact snapshot lifecycle is immutable outside the original purge command' using errcode='23514';
 end $$;
 drop trigger if exists teloa_${prefix}_lifecycle_guard on ${lifecycle};
 create trigger teloa_${prefix}_lifecycle_guard before insert or update or delete on ${lifecycle} for each row execute function teloa_guard_${prefix}_lifecycle();
 create or replace function teloa_guard_${prefix}_storage() returns trigger language plpgsql set search_path=pg_catalog,public,pg_temp as $$
 declare snapshot_state text;begin
  if TG_OP='UPDATE' and (old.owner_id is distinct from new.owner_id or old.snapshot_id is distinct from new.snapshot_id) then
   raise exception 'artifact snapshot identity is immutable' using errcode='23514';
  end if;
  insert into public.${lifecycle}(owner_id,snapshot_id,state) values(new.owner_id,new.snapshot_id,'live') on conflict(owner_id,snapshot_id) do nothing;
  select state into snapshot_state from public.${lifecycle} where owner_id=new.owner_id and snapshot_id=new.snapshot_id for key share;
  if snapshot_state is distinct from 'live' then raise exception 'artifact snapshot was permanently purged' using errcode='23514',constraint='${purgedConstraint}';end if;
  return new;
 end $$;
 drop trigger if exists teloa_${prefix}_storage_guard on ${table};
 create trigger teloa_${prefix}_storage_guard before insert or update on ${table} for each row execute function teloa_guard_${prefix}_storage();
`)}
