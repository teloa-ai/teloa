import type {Pool} from 'pg'
import {WorkError} from '@teloa/contract'
import {initializeTeamPurgeDatabaseAdmission} from './team-purge-database-admission.ts'

/** 清除详细回执后保留用量与去重身份，不保留提供方回执、模型请求名称或运行来源正文。 */
export async function initializeWorkBudgetRecordLifecycle(pool:Pool):Promise<void>{
 await initializeTeamPurgeDatabaseAdmission(pool)
 await pool.query(`
 create table if not exists teloa_work_budget_record_lifecycle(
  owner_id text not null,id uuid not null,model_hash text not null,budget_account_id uuid not null,
  provider_hash text,receipt_hash text,state text not null check(state in ('live','purged')),
  tokens bigint,rounds bigint,usage_started_at timestamptz,usage_ended_at timestamptz,catchup_batch_id uuid,
  request_id uuid,manifest_hash text,row_hash text,
  primary key(owner_id,id),unique(owner_id,model_hash),unique(owner_id,provider_hash),unique(owner_id,receipt_hash),
  check(model_hash~'^[a-f0-9]{64}$' and (provider_hash is null or provider_hash~'^[a-f0-9]{64}$') and (receipt_hash is null or receipt_hash~'^[a-f0-9]{64}$')),
  check((state='live' and tokens is null and rounds is null and usage_started_at is null and usage_ended_at is null and catchup_batch_id is null and request_id is null and manifest_hash is null and row_hash is null)
   or (state='purged' and tokens is not null and tokens>=0 and rounds is not null and rounds>=0 and request_id is not null and manifest_hash is not null and manifest_hash~'^[a-f0-9]{64}$' and row_hash is not null and row_hash~'^[a-f0-9]{64}$'
    and ((usage_started_at is null and usage_ended_at is null) or (usage_started_at is not null and usage_ended_at is not null and usage_ended_at>=usage_started_at))))
 );
 create index if not exists teloa_work_budget_record_usage on teloa_work_budget_record_lifecycle(owner_id,budget_account_id) where state='purged';
 create index if not exists teloa_work_budget_record_catchup on teloa_work_budget_record_lifecycle(owner_id,catchup_batch_id) where state='purged' and catchup_batch_id is not null;
 create or replace function teloa_work_budget_identity_hash(value jsonb) returns text language sql immutable strict as $$
  select encode(sha256(convert_to(value::text,'UTF8')),'hex')
 $$;
 -- 只在完整团队清除中调用；保留固定批次身份，后续移除任务关系也不能释放该批次累计用量。
 create or replace function teloa_work_budget_catchup_batch(record_owner text,round_id uuid) returns uuid language plpgsql stable set search_path=pg_catalog,public,pg_temp as $$
 begin return (select claim.batch_id from teloa_work_controls c
  join teloa_plan_task_links p on p.owner_id=c.owner_id and p.task_id=c.root_task_id
  join teloa_plan_catchup_claims claim on claim.owner_id=p.owner_id and claim.claim_id=p.claim_id
  where c.owner_id=record_owner and c.id=round_id and c.kind='round');end $$;
 create or replace function teloa_guard_work_budget_record_lifecycle() returns trigger language plpgsql set search_path=pg_catalog,public,pg_temp as $$
 declare r teloa_work_budget_reservations%rowtype;begin
  if TG_OP='DELETE' then raise exception 'budget record identities are permanent';end if;
  if TG_OP='UPDATE' and (old.state='purged' or (new.owner_id,new.id,new.model_hash,new.budget_account_id) is distinct from (old.owner_id,old.id,old.model_hash,old.budget_account_id)) then
   raise exception 'budget record identities are immutable';end if;
  if TG_OP='UPDATE' and (old.provider_hash is not null and new.provider_hash is distinct from old.provider_hash or old.receipt_hash is not null and new.receipt_hash is distinct from old.receipt_hash) then
   raise exception 'budget provider and receipt identities are immutable';end if;
  select * into r from teloa_work_budget_reservations where owner_id=new.owner_id and id=new.id;
  if not found or new.budget_account_id is distinct from r.budget_account_id
   or new.model_hash is distinct from teloa_work_budget_identity_hash(to_jsonb(r.model_request_id))
   or new.provider_hash is distinct from (case when r.provider is not null and r.provider_request_id is not null then teloa_work_budget_identity_hash(jsonb_build_array(r.provider,r.provider_request_id)) end)
   or new.receipt_hash is distinct from (case when r.receipt_id is not null then teloa_work_budget_identity_hash(to_jsonb(r.receipt_id)) end) then
   raise exception 'budget record identity requires its actual reservation';end if;
  if new.state='purged' then
   if TG_OP<>'UPDATE' or old.state<>'live' or r.state not in ('settled','released') or r.settled_at is null or r.state='settled' and r.actual_tokens is null
    or not teloa_team_purge_row_admitted('teloa_work_budget_reservations',to_jsonb(r),jsonb_build_object('id',r.id))
    or new.request_id::text is distinct from current_setting('teloa.team_purge_request',true)
    or new.manifest_hash is distinct from current_setting('teloa.team_purge_manifest',true)
    or new.row_hash is distinct from encode(sha256(convert_to(to_jsonb(r)::text,'UTF8')),'hex')
    or new.tokens is distinct from (case when r.state='released' then 0 else r.actual_tokens::bigint end)
    or new.rounds is distinct from (case when r.state='released' then 0 else r.reserved_rounds::bigint end)
    or new.usage_started_at is distinct from (case when r.state<>'released' and r.reserved_tokens>0 then r.created_at end)
    or new.usage_ended_at is distinct from (case when r.state<>'released' and r.reserved_tokens>0 then greatest(r.created_at,coalesce(r.elapsed_ended_at,r.settled_at)) end)
    or new.catchup_batch_id is distinct from teloa_work_budget_catchup_batch(r.owner_id,r.round_control_id)
   then raise exception 'budget usage retirement requires the original purge row';end if;
  end if;
  return new;
 end $$;
 drop trigger if exists teloa_work_budget_record_lifecycle_guard on teloa_work_budget_record_lifecycle;
 create trigger teloa_work_budget_record_lifecycle_guard before insert or update or delete on teloa_work_budget_record_lifecycle for each row execute function teloa_guard_work_budget_record_lifecycle();
 create or replace function teloa_sync_work_budget_record_identity() returns trigger language plpgsql set search_path=pg_catalog,public,pg_temp as $$
 declare identity teloa_work_budget_record_lifecycle%rowtype;begin
  if TG_OP='UPDATE' and (new.owner_id,new.id,new.model_request_id,new.budget_account_id) is distinct from (old.owner_id,old.id,old.model_request_id,old.budget_account_id) then
   raise exception 'budget reservation identity cannot change';end if;
  if TG_OP='INSERT' then
   insert into teloa_work_budget_record_lifecycle(owner_id,id,model_hash,budget_account_id,provider_hash,receipt_hash,state)
    values(new.owner_id,new.id,teloa_work_budget_identity_hash(to_jsonb(new.model_request_id)),new.budget_account_id,
     case when new.provider is not null and new.provider_request_id is not null then teloa_work_budget_identity_hash(jsonb_build_array(new.provider,new.provider_request_id)) end,
     case when new.receipt_id is not null then teloa_work_budget_identity_hash(to_jsonb(new.receipt_id)) end,'live') on conflict do nothing;
  end if;
  select * into identity from teloa_work_budget_record_lifecycle where owner_id=new.owner_id and id=new.id for update;
  if not found or identity.state<>'live' or identity.model_hash<>teloa_work_budget_identity_hash(to_jsonb(new.model_request_id)) or identity.budget_account_id<>new.budget_account_id then
   raise exception 'budget record was purged or its request is already registered' using errcode='23514',constraint='teloa_work_budget_record_purged';end if;
  update teloa_work_budget_record_lifecycle set
   provider_hash=case when new.provider is not null and new.provider_request_id is not null then teloa_work_budget_identity_hash(jsonb_build_array(new.provider,new.provider_request_id)) end,
   receipt_hash=case when new.receipt_id is not null then teloa_work_budget_identity_hash(to_jsonb(new.receipt_id)) end
   where owner_id=new.owner_id and id=new.id and (provider_hash,receipt_hash) is distinct from (
    case when new.provider is not null and new.provider_request_id is not null then teloa_work_budget_identity_hash(jsonb_build_array(new.provider,new.provider_request_id)) end,
    case when new.receipt_id is not null then teloa_work_budget_identity_hash(to_jsonb(new.receipt_id)) end);
  return new;
 end $$;
 drop trigger if exists teloa_work_budget_record_identity on teloa_work_budget_reservations;
 create trigger teloa_work_budget_record_identity after insert or update on teloa_work_budget_reservations for each row execute function teloa_sync_work_budget_record_identity();
 create or replace function teloa_retire_work_budget_record() returns trigger language plpgsql set search_path=pg_catalog,public,pg_temp as $$
 begin
  if old.state not in ('settled','released') or old.settled_at is null or old.state='settled' and old.actual_tokens is null
   or not teloa_team_purge_row_admitted(TG_TABLE_NAME,to_jsonb(old),jsonb_build_object('id',old.id)) then
   raise exception 'budget records require settled usage and an original purge request';end if;
  update teloa_work_budget_record_lifecycle set state='purged',tokens=case when old.state='released' then 0 else old.actual_tokens end,
   rounds=case when old.state='released' then 0 else old.reserved_rounds end,
   usage_started_at=case when old.state<>'released' and old.reserved_tokens>0 then old.created_at end,
   usage_ended_at=case when old.state<>'released' and old.reserved_tokens>0 then greatest(old.created_at,coalesce(old.elapsed_ended_at,old.settled_at)) end,
   catchup_batch_id=teloa_work_budget_catchup_batch(old.owner_id,old.round_control_id),
   request_id=current_setting('teloa.team_purge_request')::uuid,manifest_hash=current_setting('teloa.team_purge_manifest'),row_hash=encode(sha256(convert_to(to_jsonb(old)::text,'UTF8')),'hex')
   where owner_id=old.owner_id and id=old.id and state='live';
  if not found then raise exception 'budget record identity is missing or already purged';end if;
  return old;
 end $$;
 drop trigger if exists teloa_work_budget_record_delete on teloa_work_budget_reservations;
 create trigger teloa_work_budget_record_delete before delete on teloa_work_budget_reservations for each row execute function teloa_retire_work_budget_record();
 create or replace function teloa_check_work_budget_record_consistency() returns trigger language plpgsql set search_path=pg_catalog,public,pg_temp as $$
 declare current_state text;present boolean;begin
  select state into current_state from teloa_work_budget_record_lifecycle where owner_id=new.owner_id and id=new.id;
  select exists(select 1 from teloa_work_budget_reservations where owner_id=new.owner_id and id=new.id) into present;
  if current_state is null or (current_state='live') is distinct from present then raise exception 'budget usage and reservation must commit together';end if;
  return null;
 end $$;
 drop trigger if exists teloa_work_budget_record_consistent on teloa_work_budget_record_lifecycle;
 create constraint trigger teloa_work_budget_record_consistent after insert or update on teloa_work_budget_record_lifecycle deferrable initially deferred for each row execute function teloa_check_work_budget_record_consistency();
 `)
}

export function workBudgetRecordError(error:unknown):unknown{
 const constraint=(error as {constraint?:unknown})?.constraint
 if(constraint==='teloa_work_budget_record_purged'||typeof constraint==='string'&&constraint.startsWith('teloa_work_budget_record_lifecycle_'))return new WorkError('teloa/conflict','该模型请求或提供方回执已有固定记录，清除后不能重新创建或重复计入。',{reason:'budget-record-retired'})
 return error
}
