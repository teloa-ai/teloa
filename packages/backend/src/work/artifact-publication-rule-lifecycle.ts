import type {Pool} from 'pg'

/** 规则 ID 由调用方提供；清除正文后仍需保留独立身份，阻止等待中的插入和旧请求重建规则。 */
export async function initializeArtifactPublicationRuleLifecycle(pool:Pool){await pool.query(`
 create table if not exists teloa_artifact_publication_rule_lifecycle(
  owner_id text not null,rule_id uuid not null,state text not null check(state in ('live','purged')),
  request_id uuid,manifest_hash text,row_hash text,primary key(owner_id,rule_id),
  check((state='live' and request_id is null and manifest_hash is null and row_hash is null)
   or (state='purged' and request_id is not null and manifest_hash is not null and manifest_hash~'^[a-f0-9]{64}$' and row_hash is not null and row_hash~'^[a-f0-9]{64}$'))
 );
 create or replace function teloa_guard_publication_rule_lifecycle() returns trigger language plpgsql set search_path=pg_catalog,public,pg_temp as $$
 declare head jsonb;begin
  if TG_OP='INSERT' then
   if new.state='live' then return new;end if;
  elsif TG_OP='UPDATE' and old.state='live' and new.state='purged' and new.owner_id=old.owner_id and new.rule_id=old.rule_id then
   select to_jsonb(h) into head from public.teloa_artifact_publication_rules h where h.owner_id=old.owner_id and h.rule_id=old.rule_id for update;
   if head is not null and new.request_id::text=current_setting('teloa.team_purge_request',true)
    and new.manifest_hash=current_setting('teloa.team_purge_manifest',true) and current_setting('teloa.team_purge_step',true)='publication-rules/v1'
    and new.row_hash=encode(sha256(convert_to(head::text,'UTF8')),'hex')
    and public.teloa_team_purge_row_admitted('teloa_artifact_publication_rules',head,jsonb_build_object('owner_id',old.owner_id,'rule_id',old.rule_id)) then return new;end if;
  end if;
  raise exception 'publication rule lifecycle is immutable outside the original purge command' using errcode='23514';
 end $$;
 drop trigger if exists teloa_publication_rule_lifecycle_guard on teloa_artifact_publication_rule_lifecycle;
 create trigger teloa_publication_rule_lifecycle_guard before insert or update or delete on teloa_artifact_publication_rule_lifecycle for each row execute function teloa_guard_publication_rule_lifecycle();
 create or replace function teloa_guard_publication_rule_storage() returns trigger language plpgsql set search_path=pg_catalog,public,pg_temp as $$
 declare identity uuid;rule_state text;begin
  if TG_TABLE_NAME='teloa_artifact_publication_rule_commands' then
   identity:=case new.input->>'kind' when 'save' then (new.result->>'id')::uuid when 'retry' then (new.result->>'ruleId')::uuid end;
  else
   identity:=new.rule_id;
   if TG_OP='UPDATE' and (old.owner_id is distinct from new.owner_id or old.rule_id is distinct from new.rule_id) then
    raise exception 'publication rule identity is immutable' using errcode='23514';
   end if;
  end if;
  if identity is null then raise exception 'publication rule identity is required' using errcode='23514';end if;
  insert into public.teloa_artifact_publication_rule_lifecycle(owner_id,rule_id,state) values(new.owner_id,identity,'live') on conflict(owner_id,rule_id) do nothing;
  select state into rule_state from public.teloa_artifact_publication_rule_lifecycle where owner_id=new.owner_id and rule_id=identity for key share;
  if rule_state is distinct from 'live' then raise exception 'publication rule was permanently purged' using errcode='23514',constraint='teloa_artifact_publication_rule_purged';end if;
  return new;
 end $$;
 ${['teloa_artifact_publication_rules','teloa_artifact_publication_rule_versions','teloa_artifact_publication_rule_commands'].map(table=>`
  drop trigger if exists teloa_publication_rule_storage_guard on ${table};
  create trigger teloa_publication_rule_storage_guard before insert or update on ${table} for each row execute function teloa_guard_publication_rule_storage();
 `).join('')}
`)}
