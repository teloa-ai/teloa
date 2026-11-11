import type {Pool} from 'pg'
import {teamPurgeRunAdapters} from './team-purge-run-adapters.ts'

/** 全库初始化末尾安装；普通运行服务和迟到的宿主回执共用同一持久写入边界。 */
export async function initializeTeamPurgeRunAdmission(pool:Pool):Promise<void>{await pool.query(`
 create or replace function teloa_run_purge_write_guard() returns trigger language plpgsql set search_path=pg_catalog,public,pg_temp as $$
 declare value jsonb;new_value jsonb;old_value jsonb;identities jsonb;owner_key text;run_key uuid;task_key uuid;scope_key text;begin
  new_value:=to_jsonb(new);identities:=jsonb_build_array(new_value);
  if TG_OP='UPDATE' then
   old_value:=to_jsonb(old);
   if row(old_value->'owner_id',old_value->'id',old_value->'task_id',old_value->'run_id',old_value->'flow_id',old_value->'operation_id') is distinct from
      row(new_value->'owner_id',new_value->'id',new_value->'task_id',new_value->'run_id',new_value->'flow_id',new_value->'operation_id') then identities:=jsonb_build_array(old_value,new_value);end if;
  end if;
  -- 普通回执更新只核对一次；身份转移仍核对两端，来源续办还须核对原 Run。
  for value in select v from jsonb_array_elements(identities) v union all select v||jsonb_build_object('run_id',v->'original_run_id') from jsonb_array_elements(identities) v where v?'original_run_id' loop
   owner_key:=value->>'owner_id';run_key:=null;task_key:=null;scope_key:=null;
   if TG_TABLE_NAME='teloa_task_runs' then run_key:=(value->>'id')::uuid;task_key:=(value->>'task_id')::uuid;
   elsif value?'run_id' then run_key:=(value->>'run_id')::uuid;
   elsif value?'flow_id' then select run_id into run_key from teloa_task_run_flows where owner_id=owner_key and flow_id=(value->>'flow_id')::uuid;
   elsif value?'operation_id' then select run_id into run_key from teloa_work_retries where owner_id=owner_key and operation_id=value->>'operation_id';end if;
   if task_key is null and run_key is not null then
    select task_id into task_key from teloa_task_runs where owner_id=owner_key and id=run_key for key share;
   end if;
   if task_key is not null then
    select definition->>'scope' into scope_key from teloa_tasks where owner_id=owner_key and id=task_key for key share;
    if scope_key is null then raise exception 'run record has no task scope';end if;
    if not pg_try_advisory_xact_lock_shared(hashtextextended(format('["teloa/team-work-lifecycle",%s,%s]',to_json(owner_key)::text,to_json(scope_key)::text),0)) then raise exception 'run team lifecycle is changing' using errcode='55P03';end if;
    -- reserve 会更新此稳定身份行；旧 RR 快照不能靠看不到新 fence 继续写入。
    perform 1 from teloa_business_scopes where owner_id=owner_key and scope=scope_key for share nowait;
    if exists(select 1 from teloa_team_purge_fences where owner_id=owner_key and scope=scope_key) then raise exception 'team purge freezes run records';end if;
   elsif run_key is not null and exists(
    select 1 from teloa_team_purge_manifests m join teloa_team_purge_fences f on f.owner_id=m.owner_id and f.request_id=m.request_id
    where m.owner_id=owner_key and m.body->'database'->'rows' @> jsonb_build_array(jsonb_build_object('table','teloa_task_runs','key',jsonb_build_object('id',run_key),'action','purge'))
   ) then raise exception 'purged run identity cannot receive records';end if;
  end loop;
  return new;
 end $$;
 ${teamPurgeRunAdapters.map(a=>`create or replace trigger teloa_run_purge_write_guard before insert or update on public.${a.table} for each row execute function teloa_run_purge_write_guard();`).join('\n')}
`)}
