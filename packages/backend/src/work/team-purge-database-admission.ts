import type {Pool} from 'pg'
import {teamPurgeConfigurationAdapters} from './team-purge-configuration-adapters.ts'
import {teamPurgeEmployeeTableNames} from './team-purge-employees.ts'
import {teamPurgePackageHistoryTables} from './team-purge-package-records.ts'
import {teamPurgeBusinessTables} from './team-purge-business-records.ts'
import {teamPurgeImmutableGroupTables} from './team-purge-groups.ts'

/** 不可变记录只在已开始命令的固定行删除中开放；事务局部上下文不是客户端授权接口。 */
export async function initializeTeamPurgeDatabaseAdmission(pool:Pick<Pool,'query'>):Promise<void>{await pool.query(`
 create or replace function teloa_team_purge_row_admitted(relation_name text,previous_row jsonb,row_key jsonb) returns boolean language plpgsql set search_path=pg_catalog,public,pg_temp as $$
 declare request text;owner text;manifest text;purge_step text;row_owner text;begin
  request:=current_setting('teloa.team_purge_request',true);owner:=current_setting('teloa.team_purge_owner',true);manifest:=current_setting('teloa.team_purge_manifest',true);
  purge_step:=current_setting('teloa.team_purge_step',true);
  if request is null or request!~'^[a-f0-9]{8}-[a-f0-9]{4}-[1-8][a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$' or owner is null
   or manifest is null or manifest!~'^[a-f0-9]{64}$' or purge_step is null or purge_step not in ('artifact-records/v1','artifact-snapshots/v1','artifact-messages/v1','publication-rules/v1','budget-records/v1','work-records/v1','run-records/v1','plan-records/v1','configuration-history/v1','team-scope/v1','employee-records/v1','package-history/v1','task-records/v1','group-records/v1') then return false;end if;
  row_owner:=previous_row->>'owner_id';
  if relation_name='teloa_security_action_execution_receipts' then
   select e.owner_id into row_owner from teloa_security_action_executions e where e.operation_id=(previous_row->>'operation_id')::uuid;
  end if;
  if row_owner is distinct from owner then return false;end if;
  if (purge_step='artifact-snapshots/v1') is distinct from (relation_name='teloa_artifact_snapshots') then return false;end if;
  if (purge_step='artifact-messages/v1') is distinct from (relation_name='teloa_artifact_message_snapshots') then return false;end if;
  if (purge_step='publication-rules/v1') is distinct from (relation_name in ('teloa_artifact_publication_rules','teloa_artifact_publication_rule_versions','teloa_artifact_publication_rule_commands')) then return false;end if;
  if (purge_step='budget-records/v1') is distinct from (relation_name='teloa_work_budget_reservations') then return false;end if;
  if (purge_step='work-records/v1') is distinct from (relation_name='teloa_task_work_lineage') then return false;end if;
  if (purge_step='run-records/v1') is distinct from (relation_name in ('teloa_task_run_flow_waits','teloa_task_run_source_followups','teloa_task_run_web_access')) then return false;end if;
  if (purge_step='plan-records/v1') is distinct from (relation_name in ('teloa_plan_recovery_boundaries','teloa_plan_catchup_batches','teloa_plan_catchup_claims','teloa_work_plan_bindings')) then return false;end if;
  if (purge_step='configuration-history/v1') is distinct from (relation_name in (${teamPurgeConfigurationAdapters.map(a=>`'${a.table}'`).join(',')})) then return false;end if;
  if (purge_step='team-scope/v1') is distinct from (relation_name in ('teloa_team_work_resumptions','teloa_derived_resource_inputs')) then return false;end if;
  if (purge_step='employee-records/v1') is distinct from (relation_name in (${teamPurgeEmployeeTableNames.map(table=>`'${table}'`).join(',')})) then return false;end if;
  if (purge_step='package-history/v1') is distinct from (relation_name in (${teamPurgePackageHistoryTables.map(table=>`'${table}'`).join(',')})) then return false;end if;
  if (purge_step='task-records/v1') is distinct from (relation_name in (${teamPurgeBusinessTables.filter(item=>item.immutable).map(item=>`'${item.table}'`).join(',')})) then return false;end if;
  if (purge_step='group-records/v1') is distinct from (relation_name in (${teamPurgeImmutableGroupTables.map(table=>`'${table}'`).join(',')})) then return false;end if;
  if to_regclass('teloa_team_purge_step_receipts') is null then return false;end if;
  return exists(
   select 1 from teloa_team_purge_commands c join teloa_team_purge_command_phases p using(owner_id,request_id)
   join teloa_team_purge_fences f on f.owner_id=c.owner_id and f.scope=c.scope and f.request_id=c.request_id
   join teloa_team_purge_manifests m on m.owner_id=c.owner_id and m.request_id=c.request_id and m.manifest_hash=c.manifest_hash
   cross join lateral jsonb_array_elements(m.body->'database'->'rows') r
   where c.owner_id=owner and c.request_id=request::uuid and c.manifest_hash=manifest and p.kind='started'
    and not exists(select 1 from teloa_team_purge_step_receipts done where done.owner_id=c.owner_id and done.request_id=c.request_id and done.step=purge_step)
    and r->>'table'=relation_name and r->'key'=row_key and r->>'action'='purge'
    and r->>'rowHash'=encode(sha256(convert_to(previous_row::text,'UTF8')),'hex')
  );
 end $$;
`)}

/** 只有显式列出的固定主键参与核验，不能把任意 JSON 条件当作删除目标。 */
export const artifactPurgeDeleteAdmission=(keys:readonly string[])=>`if TG_OP='DELETE' and teloa_team_purge_row_admitted(TG_TABLE_NAME,to_jsonb(old),jsonb_build_object(${keys.map(key=>`'${key}',old.${key}`).join(',')})) then return old;end if;`
