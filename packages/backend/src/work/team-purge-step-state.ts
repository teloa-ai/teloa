import type {Pool} from 'pg'

export async function initializeTeamPurgeStepReceipts(pool:Pool):Promise<void>{await pool.query(`
 create table if not exists teloa_team_purge_step_receipts(
  owner_id text not null,request_id uuid not null,step text not null,manifest_hash text not null,selection_hash text not null,
  deleted_count integer not null check(deleted_count>=0),completed_at timestamptz not null,record_hash text not null,
  primary key(owner_id,request_id,step),foreign key(owner_id,request_id) references teloa_team_purge_commands(owner_id,request_id),
  check(manifest_hash~'^[a-f0-9]{64}$' and selection_hash~'^[a-f0-9]{64}$' and record_hash~'^[a-f0-9]{64}$')
 );
 alter table teloa_team_purge_step_receipts drop constraint if exists teloa_team_purge_step_receipts_step_check;
 alter table teloa_team_purge_step_receipts add constraint teloa_team_purge_step_receipts_step_check check(step in ('artifact-records/v1','artifact-snapshots/v1','artifact-messages/v1','publication-rules/v1','task-records/v1','budget-records/v1','work-records/v1','run-records/v1','plan-records/v1','configuration-history/v1','native-sessions/v1','markdown-files/v1','team-scope/v1'));
 create or replace function teloa_keep_team_purge_step_receipt() returns trigger language plpgsql as $$ begin raise exception 'team purge step receipts are immutable';end $$;
 do $$ begin
  if not exists(select 1 from pg_trigger where tgrelid='teloa_team_purge_step_receipts'::regclass and tgname='teloa_team_purge_step_immutable') then
   create trigger teloa_team_purge_step_immutable before update or delete on teloa_team_purge_step_receipts for each row execute function teloa_keep_team_purge_step_receipt();
  end if;
 end $$;
`)}
