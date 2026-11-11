import type {Pool} from 'pg'

/** 清单保存具体身份和摘要，不保存待删除的正文或密钥。没有旧格式转换或自动补全。 */
export async function initializeTeamPurgeManifests(pool:Pool):Promise<void>{await pool.query(`
 select pg_advisory_xact_lock(hashtextextended('teloa/team-purge-manifest-schema',0));
 create table if not exists teloa_team_purge_manifests(
  owner_id text not null,request_id uuid not null,scope text not null,archive_request_id uuid not null,
  impact_hash text not null check(impact_hash~'^[a-f0-9]{64}$'),manifest_hash text not null check(manifest_hash~'^[a-f0-9]{64}$'),
  body jsonb not null check(jsonb_typeof(body)='object'),created_at timestamptz not null,
  record_hash text not null check(record_hash~'^[a-f0-9]{64}$'),primary key(owner_id,request_id),
  unique(owner_id,request_id,scope,archive_request_id,impact_hash,manifest_hash),check(scope<>'general'),
  check(body->>'ownerId'=owner_id and body->>'requestId'=request_id::text and body->>'scope'=scope and body->>'archiveRequestId'=archive_request_id::text and body->>'impactHash'=impact_hash)
 );
 create or replace function teloa_keep_team_purge_manifest() returns trigger language plpgsql as $$ begin
  raise exception 'team purge manifest is immutable';
 end $$;
 do $$ begin
  if not exists(select 1 from pg_trigger where tgrelid='teloa_team_purge_manifests'::regclass and tgname='teloa_team_purge_manifest_immutable') then
   create trigger teloa_team_purge_manifest_immutable before update or delete on teloa_team_purge_manifests for each row execute function teloa_keep_team_purge_manifest();
  end if;
 end $$;
`)}
