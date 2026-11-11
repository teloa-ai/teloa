import type {Pool} from 'pg'
import {teamPurgePlanAdapters} from './team-purge-plan-adapters.ts'
import {teamPurgeConfigurationAdapters} from './team-purge-configuration-adapters.ts'

/** 全库初始化末尾安装；计划实际写入和配置恢复点共享团队冻结与旧快照边界。 */
export async function initializeTeamPurgePlanAdmission(pool:Pool):Promise<void>{await pool.query(`
 create or replace function teloa_purge_assert_scope_write(owner_key text,scope_key text) returns void language plpgsql set search_path=pg_catalog,public,pg_temp as $$ begin
  if scope_key is null then raise exception 'plan record has no team scope';end if;
  if not pg_try_advisory_xact_lock_shared(hashtextextended(format('["teloa/team-work-lifecycle",%s,%s]',to_json(owner_key)::text,to_json(scope_key)::text),0)) then raise exception 'plan team lifecycle is changing' using errcode='55P03';end if;
  perform 1 from teloa_business_scopes where owner_id=owner_key and scope=scope_key for share nowait;
  if exists(select 1 from teloa_team_purge_fences where owner_id=owner_key and scope=scope_key) then raise exception 'team purge freezes plan and configuration records';end if;
 end $$;
 create or replace function teloa_configuration_purge_write_guard() returns trigger language plpgsql set search_path=pg_catalog,public,pg_temp as $$ begin
  if TG_OP='UPDATE' and row(old.owner_id,old.scope) is distinct from row(new.owner_id,new.scope) then perform teloa_purge_assert_scope_write(old.owner_id,old.scope);end if;
  perform teloa_purge_assert_scope_write(new.owner_id,new.scope);return new;
 end $$;
 create or replace function teloa_plan_purge_write_guard() returns trigger language plpgsql set search_path=pg_catalog,public,pg_temp as $$
 declare value jsonb;new_value jsonb;old_value jsonb;identities jsonb;owner_key text;scope_key text;field text;parent_key uuid;plan_key uuid;plan_keys uuid[];begin
  new_value:=to_jsonb(new);identities:=jsonb_build_array(new_value);
  if TG_OP='UPDATE' then
   old_value:=to_jsonb(old);
   if row(old_value->'owner_id',old_value->'id',old_value->'scope',old_value->'plan_id',old_value->'claim_id',old_value->'blocking_claim_id',old_value->'batch_id',old_value->'boundary_id') is distinct from
      row(new_value->'owner_id',new_value->'id',new_value->'scope',new_value->'plan_id',new_value->'claim_id',new_value->'blocking_claim_id',new_value->'batch_id',new_value->'boundary_id') then identities:=jsonb_build_array(old_value,new_value);end if;
  end if;
  for value in select v from jsonb_array_elements(identities) v loop
   owner_key:=value->>'owner_id';plan_keys:='{}';
   if TG_TABLE_NAME='teloa_plans' then
    plan_keys:=array[(value->>'id')::uuid];
    if TG_OP='INSERT' and exists(select 1 from teloa_team_purge_manifests m join teloa_team_purge_fences f on f.owner_id=m.owner_id and f.request_id=m.request_id where m.owner_id=owner_key and m.body->'database'->'rows' @> jsonb_build_array(jsonb_build_object('table','teloa_plans','key',jsonb_build_object('id',value->>'id'),'action','purge'))) then raise exception 'purged plan identity cannot receive records';end if;
   elsif value->>'plan_id' is not null then plan_keys:=array[(value->>'plan_id')::uuid];end if;
   foreach field in array array['claim_id','blocking_claim_id','batch_id','boundary_id'] loop
    parent_key:=(value->>field)::uuid;plan_key:=null;
    if parent_key is null then continue;end if;
    if field in ('claim_id','blocking_claim_id') then select plan_id into plan_key from teloa_plan_occurrences where owner_id=owner_key and id=parent_key for key share nowait;
    elsif field='batch_id' then select plan_id into plan_key from teloa_plan_catchup_batches where owner_id=owner_key and id=parent_key for key share nowait;
    else select plan_id into plan_key from teloa_plan_recovery_boundaries where owner_id=owner_key and id=parent_key for key share nowait;end if;
    if plan_key is null then raise exception 'plan record has no current parent';end if;
    plan_keys:=array_append(plan_keys,plan_key);
   end loop;
   for plan_key in select distinct p from unnest(plan_keys) p loop
    scope_key:=null;
    if TG_TABLE_NAME='teloa_plans' then scope_key:=value->>'scope';else select scope into scope_key from teloa_plans where owner_id=owner_key and id=plan_key for key share nowait;end if;
    perform teloa_purge_assert_scope_write(owner_key,scope_key);
   end loop;
  end loop;return new;
 end $$;
 ${teamPurgePlanAdapters.map(a=>`create or replace trigger teloa_plan_purge_write_guard before insert or update on public.${a.table} for each row execute function teloa_plan_purge_write_guard();`).join('\n')}
 ${teamPurgeConfigurationAdapters.map(a=>`create or replace trigger teloa_configuration_purge_write_guard before insert or update on public.${a.table} for each row execute function teloa_configuration_purge_write_guard();`).join('\n')}
`)}
