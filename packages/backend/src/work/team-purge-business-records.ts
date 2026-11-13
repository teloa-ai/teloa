import type {Pool,PoolClient} from 'pg'
import {WorkError} from '@teloa/contract'
import {teamPurgeManifestEvidenceHash as hash,type TeamPurgeDatabaseRow,type TeamPurgeManifest} from './team-purge-manifests.ts'

const object=['owner_id','scope_id','object_type','object_id']
const snapshot=[...object,'object_version']
const request=['owner_id','request_id']
const scope=['owner_id','scope_id']
const mapping=[...scope,'mapping_id']
const baseline=[...mapping,'generation']
const change=['owner_id','change_id','revision']
const runMapping=['owner_id','run_id','mapping_id']
const fromParent=(table:string,column:string,key:string,scope='p.scope_id')=>
 `(select ${scope} from public.${table} p where p.owner_id=t.owner_id and p.${key}=${column})`
const draftScope=(column:string)=>fromParent('teloa_business_configuration_drafts',column,'id')
const changeScope=fromParent('teloa_business_change_sets','t.change_id','id')
const workScope=(column:string)=>fromParent('teloa_business_object_work_links',column,'id')
const taskScope=`(select p.definition->>'scope' from public.teloa_tasks p where p.owner_id=t.owner_id and p.id=t.task_id)`
const bindingScope=`coalesce(t.scope_id,${draftScope('t.draft_id')})`
const pageDraftScope=fromParent('teloa_page_create_drafts','t.draft_id','id','coalesce(p.scope_id,p.management_scope)')
const securityActionScope=(column:string)=>fromParent('teloa_security_actions',column,'id')
const executionActions='public.teloa_security_action_executions e join public.teloa_security_actions a on a.owner_id=e.owner_id and a.id=e.action_id'
const securityExecutionScope=`(select a.scope_id from ${executionActions} where e.owner_id=t.owner_id and e.operation_id=t.operation_id)`
const securityReceiptOwner=`(select e.owner_id from public.teloa_security_action_executions e where e.operation_id=t.operation_id)`
const securityReceiptScope=`(select a.scope_id from ${executionActions} where e.operation_id=t.operation_id)`
const securityJournalScope=`case t.command when 'propose' then ${fromParent('teloa_tasks',"t.request_spec->>'taskId'",'id::text',"p.definition->>'scope'")}
 when 'observe' then (select a.scope_id from ${executionActions} where e.owner_id=t.owner_id and e.operation_id::text=t.request_spec->>'operationId')
 else ${fromParent('teloa_security_actions',"t.request_spec->>'actionId'",'id::text')} end`
const workEventScope=`coalesce(t.event#>>'{sourceRef,scope}',case when t.event->>'kind'='approval-result' then ${fromParent('teloa_security_actions',"t.event->>'sourceId'",'id::text')} end)`

export const teamPurgeRetainedMethodsSql=`
 select to_jsonb(r) evidence from teloa_method_reuse_requests r
 join teloa_page_create_drafts d on d.owner_id=r.owner_id and d.id=r.draft_id
 join teloa_artifact_versions v on v.owner_id=r.owner_id and v.artifact_id=r.artifact_id and v.number=r.artifact_version
 where r.owner_id=$1 and (coalesce(d.scope_id,d.management_scope) is not distinct from $2) is distinct from (v.source->>'scope' is not distinct from $2)
 union all select to_jsonb(p) from teloa_plans p join teloa_artifact_versions v on v.owner_id=p.owner_id and v.artifact_id::text=p.source->>'artifactId' and v.number::text=p.source->>'version'
 where p.owner_id=$1 and p.source->>'kind'='method-reuse' and p.scope<>$2 and v.source->>'scope'=$2`

type Table={table:string;keys:readonly string[];scope:string;immutable?:boolean;before?:'artifacts'|'runs';owner?:string;scopeFromLockedRow?:true}
const table=(name:string,keys:readonly string[],scope='t.scope_id',immutable=false):Table=>({table:name,keys,scope,immutable})

// Child rows precede the records they reference. Independent market content and published versions have their own lifetimes.
export const teamPurgeBusinessTables=[
 table('teloa_business_dashboard_preparations',request,`coalesce(${draftScope('t.draft_id')},t.source#>>'{pendingUpgrade,scope}')`),
 table('teloa_business_setup_requests',request,"coalesce(t.result->>'scope',t.result#>>'{configuration,scope}')"),
 table('teloa_business_setup_plans',['owner_id','draft_id'],draftScope('t.draft_id')),
 table('teloa_business_conversation_bindings',request,bindingScope),
 table('teloa_business_configuration_receipts',request,"t.result->>'scope'"),
 table('teloa_business_configuration_drafts',['owner_id','id']),
 table('teloa_business_configuration_restorations',[...scope,'version']),
 table('teloa_business_configuration_heads',scope),
 table('teloa_business_configuration_versions',[...scope,'version']),
 {...table('teloa_method_reuse_requests',request,pageDraftScope),before:'artifacts'},
 table('teloa_page_create_draft_revisions',request,pageDraftScope),
 table('teloa_page_create_drafts',['owner_id','id'],'coalesce(t.scope_id,t.management_scope)'),
 table('teloa_business_local_definition_heads',[...scope,'kind','local_id']),
 table('teloa_business_local_definitions',[...scope,'kind','local_id','version']),
 table('teloa_business_definition_drafts',['owner_id','id']),
 table('teloa_business_resource_drafts',['owner_id','scope','draft_id','revision'],'t.scope'),
 table('teloa_business_responsibility_requests',request),
 table('teloa_business_responsibilities',scope),
 table('teloa_business_runtime_requests',request,"t.request_spec->>'scope'"),
 table('teloa_business_runtime',scope),
 table('teloa_business_sync_rule_requests',request,"t.request_spec->>'scope'"),
 table('teloa_business_sync_rules',mapping),
 table('teloa_business_sync_recoveries',[...scope,'reason','request_id']),
 table('teloa_business_sync_baseline_objects',[...baseline,'object_type','object_id']),
 table('teloa_business_sync_baselines',baseline),
 table('teloa_business_sync_mapping_migrations',[...scope,'object_type','target_source_key','external_key','configuration_version']),
 table('teloa_business_sync_runs',[...mapping,'run_id']),
 table('teloa_business_sync_cursors',mapping),
 table('teloa_business_sync_object_ids',[...scope,'object_type','source_key','external_key']),
 table('teloa_business_dashboard_refreshes',request),
 table('teloa_business_widget_results',[...scope,'dashboard_id','widget_id','time_range','computed_at']),
 table('teloa_business_dashboard_data_revisions',[...scope,'dashboard_id','widget_id','time_range']),
 table('teloa_business_data_changes',scope),
 table('teloa_business_change_input_versions',['owner_id','session_id','change_id','revision','phase'],changeScope,true),
 table('teloa_business_change_input_sources',['owner_id','session_id','change_id','revision'],changeScope,true),
 table('teloa_business_change_source_snapshots',[...change,'phase'],changeScope,true),
 table('teloa_business_change_requests',request,"t.document->>'scope'"),
 table('teloa_business_change_sets',['owner_id','id']),
 table('teloa_business_record_import_source_keys',[...scope,'object_type','source_identity','key_hash']),
 table('teloa_business_record_import_receipts',request),
 table('teloa_business_record_import_drafts',['owner_id','id']),
 table('teloa_business_work_requests',request,`coalesce(t.document#>>'{reference,scope}',${workScope("t.document->>'workLinkId'")})`),
 table('teloa_business_work_results',['owner_id','work_link_id','slot','revision'],workScope('t.work_link_id')),
 table('teloa_business_object_work_links',['owner_id','id']),
 {...table('teloa_business_task_result_references',[...runMapping,'object_type','object_id','object_version']),before:'runs'},
 {...table('teloa_business_task_result_heads',[...mapping,'object_type','object_id']),before:'runs'},
 {...table('teloa_business_task_result_receipts',runMapping,"t.execution#>>'{reference,scope}'"),before:'runs'},
 table('teloa_business_task_source_updates',['id'],'t.scope_id',true),
 table('teloa_work_events',['owner_id','id'],workEventScope,true),
 table('teloa_security_action_observation_audit',request,securityExecutionScope,true),
 table('teloa_security_action_observation_requests',request,securityExecutionScope,true),
 table('teloa_security_action_execution_audit',['operation_id','revision'],securityExecutionScope,true),
 {...table('teloa_security_action_execution_receipts',['operation_id','kind'],securityReceiptScope,true),owner:securityReceiptOwner},
 table('teloa_security_action_execution_requests',request,securityExecutionScope,true),
 table('teloa_security_action_executions',['operation_id'],securityActionScope('t.action_id')),
 table('teloa_security_approval_requests',request,securityActionScope('t.result_action_id'),true),
 table('teloa_security_action_attention_acknowledgements',request,securityActionScope('t.action_id'),true),
 table('teloa_security_approvals',['id'],securityActionScope('t.action_id'),true),
 table('teloa_security_action_requests',request,securityActionScope('t.result_action_id')),
 table('teloa_security_action_audit',['owner_id','request_id','event'],securityActionScope('t.action_id')),
 // Observe requests derive scope from their executions. Their fixed key and row hash were locked before executions were removed.
 {...table('teloa_security_requests',request,securityJournalScope),scopeFromLockedRow:true},
 table('teloa_security_actions',['id']),
 table('teloa_business_task_action_sources',['task_id'],taskScope),
 table('teloa_business_task_sources',['task_id']),
 table('teloa_business_record_batches',request),
 table('teloa_business_record_receipts',request),
 table('teloa_business_record_input_sources',['owner_id','session_id','scope_id','object_type','object_id','object_version'],'t.scope_id',true),
 table('teloa_business_record_source_snapshots',snapshot,'t.scope_id',true),
 table('teloa_business_record_input_backfills',[...snapshot,'generation'],'t.scope_id',true),
 table('teloa_business_snapshot_references',['owner_id','scope_id','kind','reference_id','object_type','object_id','object_version']),
 table('teloa_business_record_heads',object),
 table('teloa_business_object_snapshots',snapshot),
] as const
const names=new Set(teamPurgeBusinessTables.map(row=>row.table))
const sqlHash="encode(sha256(convert_to(to_jsonb(t)::text,'UTF8')),'hex')"
const conflict=()=>new WorkError('teloa/version-conflict','业务记录、配置或其引用与原清单不一致。')
const crossScope=()=>new WorkError('teloa/dependency-unavailable','业务记录仍有保留范围的引用。',{reason:'team-purge-unsupported-areas',areas:['business-records']})
const ownerColumn=(item:Table)=>item.owner??'t.owner_id'
const where=(item:Table)=>`(${ownerColumn(item)})=$1 and (${item.scope})=$2`
const statement=(item:Table,lock=false)=>`select '${item.table}' table_name,jsonb_build_object(${item.keys.map(key=>`'${key}',t.${key}`).join(',')}) key,${sqlHash} row_hash
 from public.${item.table} t where ${where(item)} limit 10001${lock?' for update of t nowait':''}`

/** Freeze affected business scopes once per statement, including bulk synchronization and pruning. */
export async function initializeTeamPurgeBusinessWrites(pool:Pool){
 await pool.query(`
  create or replace function teloa_business_purge_write_guard() returns trigger language plpgsql set search_path=pg_catalog,public,pg_temp as $$
  declare current_scope record; read_scopes text;begin
   read_scopes:=case TG_OP
    when 'INSERT' then format('select %s owner_id,%s scope_id from written_rows t',TG_ARGV[1],TG_ARGV[0])
    when 'DELETE' then format('select %s owner_id,%s scope_id from previous_rows t',TG_ARGV[1],TG_ARGV[0])
    else format('select %1$s owner_id,%2$s scope_id from written_rows t union select %1$s owner_id,%2$s scope_id from previous_rows t',TG_ARGV[1],TG_ARGV[0]) end;
   for current_scope in execute 'select distinct owner_id,scope_id from ('||read_scopes||') affected where scope_id is not null order by owner_id,scope_id' loop
    if TG_OP='DELETE' and current_setting('teloa.team_purge_step',true)='task-records/v1' and exists(
     select 1 from teloa_team_purge_fences f join teloa_team_purge_commands c using(owner_id,scope,request_id)
     join teloa_team_purge_command_phases p using(owner_id,request_id)
     where f.owner_id=current_scope.owner_id and f.scope=current_scope.scope_id
      and f.owner_id=current_setting('teloa.team_purge_owner',true)
      and f.request_id::text=current_setting('teloa.team_purge_request',true)
      and c.manifest_hash=current_setting('teloa.team_purge_manifest',true) and p.kind='started'
    ) then continue;end if;
    perform teloa_purge_assert_scope_write(current_scope.owner_id,current_scope.scope_id);
   end loop;
   return null;
  end $$;
  ${teamPurgeBusinessTables.flatMap(item=>[
   ['insert','new table as written_rows'],
   ['update','old table as previous_rows new table as written_rows'],
   ['delete','old table as previous_rows'],
  ].map(([op,rows])=>`create or replace trigger teloa_business_purge_${op} after ${op} on public.${item.table} referencing ${rows} for each statement
   execute function teloa_business_purge_write_guard('${item.scope.replaceAll("'","''")}','${ownerColumn(item)}');`)).join('\n')}
  create or replace function teloa_security_request_purge_guard() returns trigger language plpgsql set search_path=pg_catalog,public,pg_temp as $$ begin
   if exists(select 1 from teloa_team_purge_fences f join teloa_team_purge_command_phases p using(owner_id,request_id)
    join teloa_team_purge_manifests m using(owner_id,request_id)
    where f.owner_id=new.owner_id and p.kind='started' and m.body->'database'->'rows' @> jsonb_build_array(jsonb_build_object(
     'table','teloa_security_requests','key',jsonb_build_object('owner_id',new.owner_id,'request_id',new.request_id),'action','purge')))
   then raise exception 'purged security request cannot be reused';end if;
   return new;
  end $$;
  create or replace trigger teloa_security_request_purge_guard before insert on teloa_security_requests for each row execute function teloa_security_request_purge_guard();
 `)
}

export function teamPurgeBusinessRows(manifest:TeamPurgeManifest){
 return manifest.body.database.rows.filter(row=>row.action==='purge'&&names.has(row.table))
}

export async function readTeamPurgeBusinessRecords(db:PoolClient,owner:string,scope:string){
 const rows=(await db.query(`select * from (${teamPurgeBusinessTables.map(item=>'('+statement(item)+')').join(' union all ')}) fixed
  order by table_name,key::text limit 10001`,[owner,scope])).rows
 if(rows.length>10000)throw new WorkError('teloa/dependency-unavailable','团队业务数据超过单次清除上限。')
 const referenceHash=hash({owner,scope})
 return rows.map(row=>({table:row.table_name,key:row.key,rowHash:row.row_hash,action:'purge' as const,referenceHash})) as TeamPurgeDatabaseRow[]
}

/** A reference from another team or a retained conversation cannot be deleted with the source. */
export async function assertTeamPurgeBusinessReferences(db:Pick<PoolClient,'query'>,owner:string,scope:string,native:TeamPurgeManifest['body']['native']){
 const logs=native.sessions.filter(row=>row.action==='purge').map(row=>row.sessionId)
 const foreignKey=await db.query(`select child.relname child,parent.relname parent from pg_constraint f join pg_class parent on parent.oid=f.confrelid
  join pg_namespace pn on pn.oid=parent.relnamespace join pg_class child on child.oid=f.conrelid join pg_namespace cn on cn.oid=child.relnamespace
  where f.contype='f' and pn.nspname='public' and parent.relname=any($1::text[])
   and (f.confdeltype<>'a' or cn.nspname<>'public' or not(child.relname=any($2::text[]))) limit 1`,
 [[...names,'teloa_business_scopes'],[...names,'teloa_plan_work_events','teloa_task_run_source_followups']])
 if(foreignKey.rowCount)throw new WorkError('teloa/dependency-unavailable','业务记录的外键尚未接入团队清除。',{reason:'team-purge-unsupported-areas',areas:['business-records'],relation:foreignKey.rows[0]})
 const retained=await db.query(`
  select 1 from teloa_business_record_input_sources where owner_id=$1 and scope_id=$2 and not(session_id=any($3::text[]))
  union all select 1 from teloa_business_change_input_versions i join teloa_business_change_sets c on c.owner_id=i.owner_id and c.id=i.change_id
   where i.owner_id=$1 and c.scope_id=$2 and not(i.session_id=any($3::text[]))
  union all select 1 from teloa_business_change_input_sources i join teloa_business_change_sets c on c.owner_id=i.owner_id and c.id=i.change_id
   where i.owner_id=$1 and c.scope_id=$2 and not(i.session_id=any($3::text[]))
  union all select 1 from teloa_business_task_sources s join teloa_tasks t on t.owner_id=s.owner_id and t.id=s.task_id
   where s.owner_id=$1 and (s.scope_id=$2) is distinct from (t.definition->>'scope'=$2)
  union all select 1 from teloa_business_task_source_updates s join teloa_tasks t on t.owner_id=s.owner_id and t.id=s.task_id
   where s.owner_id=$1 and (s.scope_id=$2) is distinct from (t.definition->>'scope'=$2)
  union all select 1 from teloa_business_task_result_references r join teloa_business_task_result_receipts s using(owner_id,run_id,mapping_id)
   where r.owner_id=$1 and (r.scope_id=$2) is distinct from (s.execution#>>'{reference,scope}'=$2)
  union all select 1 from teloa_business_task_result_receipts s join teloa_task_runs r on r.owner_id=s.owner_id and r.id=s.run_id
   join teloa_tasks t on t.owner_id=r.owner_id and t.id=r.task_id
   where s.owner_id=$1 and (s.execution#>>'{reference,scope}'=$2) is distinct from (t.definition->>'scope'=$2)
  union all select 1 from teloa_business_record_import_receipts r join teloa_business_record_import_receipts p on p.owner_id=r.owner_id and p.request_id=r.canonical_request_id
   where r.owner_id=$1 and (r.scope_id=$2) is distinct from (p.scope_id=$2)
  union all select 1 from teloa_plan_work_events p join teloa_work_events t on t.owner_id=p.owner_id and t.id=p.event_id join teloa_plans d on d.owner_id=p.owner_id and d.id=p.plan_id
   where p.owner_id=$1 and (${workEventScope})=$2 and d.scope<>$2
  union all select 1 from teloa_business_task_source_updates u join teloa_work_events e on e.owner_id=u.owner_id and e.id=u.event_id
   where u.owner_id=$1 and e.event#>>'{sourceRef,scope}'=$2 and u.scope_id<>$2
  union all select 1 from teloa_business_record_import_source_keys k join teloa_business_record_import_receipts r on r.owner_id=k.owner_id and r.request_id=k.canonical_request_id
   where k.owner_id=$1 and (k.scope_id=$2) is distinct from (r.scope_id=$2)
  union all select 1 from teloa_task_run_source_followups f join teloa_business_task_source_updates u on u.id=f.source_update_id
   join teloa_task_runs r on r.id=f.run_id and r.owner_id=f.owner_id join teloa_tasks t on t.id=r.task_id and t.owner_id=r.owner_id
   where u.owner_id=$1 and u.scope_id=$2 and (f.owner_id<>$1 or t.definition->>'scope'<>$2)
  union all select 1 from teloa_security_actions a join teloa_tasks t on t.id=a.task_id and t.owner_id=a.owner_id
   where a.owner_id=$1 and (a.scope_id=$2) is distinct from (t.definition->>'scope'=$2)
  union all select 1 from teloa_security_actions a join teloa_security_actions p on p.owner_id=a.owner_id and p.id=a.supersedes_action_id
   where a.owner_id=$1 and (a.scope_id=$2) is distinct from (p.scope_id=$2)
  limit 1`,[owner,scope,logs])
 if(retained.rowCount)throw crossScope()
}

export const teamPurgeSecurityReferencesSql=`
 with actions as materialized(select id from teloa_security_actions where owner_id=$1 and scope_id=$2),
 approvals as materialized(select id from teloa_security_approvals where owner_id=$1 and action_id in(select id from actions))
 select to_jsonb(l) evidence from teloa_role_daily_logs l join teloa_roles r on r.owner_id=l.owner_id and r.id=l.role_id
 where l.owner_id=$1 and (l.scope_ids is distinct from jsonb_build_array($2::text) or r.definition->'scopes' is distinct from jsonb_build_array($2::text))
  and exists(select 1 from jsonb_array_elements(l.evidence) e where e->>'kind'='approval' and e->>'id' in(select id::text from approvals))
 union all select to_jsonb(s) from teloa_role_memory_log_sources s join teloa_role_memories m on m.owner_id=s.owner_id and m.id=s.memory_id
 join teloa_roles r on r.owner_id=m.owner_id and r.id=m.role_id
 where s.owner_id=$1 and s.approval_ids && array(select id from approvals)
  and (m.visibility->'scopeIds' is distinct from jsonb_build_array($2::text) or r.definition->'scopes' is distinct from jsonb_build_array($2::text))
 union all select to_jsonb(p) from teloa_plans p where p.owner_id=$1 and p.scope<>$2 and exists(
  select 1 from jsonb_array_elements(p.work_definition->'triggers') t where t->>'eventKind'='approval-result' and t->>'sourceId' in(select id::text from actions))`

export const teamPurgeOpenSecurityActionsSql=`select a.* from teloa_security_actions a where a.owner_id=$1 and a.scope_id=$2 and a.state in ('executing','effect_unknown')`

async function verifyTeamPurgeSecurityRecords(db:PoolClient,owner:string,scope:string){
 if((await db.query(`select 1 from (${teamPurgeOpenSecurityActionsSql}) active limit 1`,[owner,scope])).rowCount)
  throw new WorkError('teloa/conflict','外部安全动作的效果仍待核对。',{reason:'team-purge-work-outstanding'})
 if((await db.query(`select 1 from (${teamPurgeSecurityReferencesSql}) retained limit 1`,[owner,scope])).rowCount)
  throw new WorkError('teloa/dependency-unavailable','其他范围仍引用安全处置历史。',{reason:'team-purge-unsupported-areas',areas:['security-references']})
}

/** Keep the original acceptance message whenever an independent draft or plan still needs it. */
export async function assertTeamPurgeMethodReferences(db:Pick<PoolClient,'query'>,owner:string,scope:string,native:TeamPurgeManifest['body']['native']){
 const logs=native.sessions.filter(row=>row.action==='purge').map(row=>row.sessionId)
 const retained=await db.query(`select 1 from (${teamPurgeRetainedMethodsSql}) methods
  union all select 1 from teloa_method_reuse_requests r join teloa_page_create_drafts d on d.owner_id=r.owner_id and d.id=r.draft_id
   where r.owner_id=$1 and coalesce(d.scope_id,d.management_scope) is distinct from $2
    and (r.request_spec#>>'{acceptedSource,sessionId}'=any($3::text[]) or r.acceptance#>>'{source,sessionId}'=any($3::text[]))
  union all select 1 from teloa_plans p where p.owner_id=$1 and p.scope<>$2 and p.source->>'kind'='method-reuse' and p.source#>>'{acceptedSource,sessionId}'=any($3::text[])
  limit 1`,[owner,scope,logs])
 if(retained.rowCount)throw new WorkError('teloa/dependency-unavailable','仍有其他范围的方法草稿或计划引用原成果或会话。',{reason:'team-purge-unsupported-areas',areas:['method-references']})
}

export async function verifyTeamPurgeBusinessRecords(db:PoolClient,manifest:TeamPurgeManifest){
 const {ownerId,scope,native}=manifest.body,rows=teamPurgeBusinessRows(manifest)
 const expected=new Set(rows.map(row=>hash(row))),actual=await readTeamPurgeBusinessRecords(db,ownerId,scope)
 if(actual.length!==expected.size||actual.some(row=>!expected.has(hash(row))))throw conflict()
 if(rows.length)await assertTeamPurgeBusinessReferences(db,ownerId,scope,native)
 await assertTeamPurgeMethodReferences(db,ownerId,scope,native)
 if(rows.some(row=>row.table==='teloa_security_actions'))await verifyTeamPurgeSecurityRecords(db,ownerId,scope)
 return rows
}

export async function lockTeamPurgeBusinessRecords(db:PoolClient,manifest:TeamPurgeManifest,check:()=>void){
 const {ownerId,scope,requestId}=manifest.body,rows=await verifyTeamPurgeBusinessRecords(db,manifest)
 const byTable=new Map<string,TeamPurgeDatabaseRow[]>()
 for(const row of rows){
  const group=byTable.get(row.table)??[]
  group.push(row)
  byTable.set(row.table,group)
 }
 for(const item of teamPurgeBusinessTables){
  const selected=byTable.get(item.table)
  if(!selected)continue
  const actual=(await db.query(statement(item,true),[ownerId,scope])).rows
  const fixed=new Map(selected.map(row=>[hash(row.key),row.rowHash]))
  check();if(actual.length!==selected.length||actual.some(row=>fixed.get(hash(row.key))!==row.row_hash))throw conflict()
 }
 const remove=async(validate:()=>void,before:Table['before'])=>{
  const selectedTables=teamPurgeBusinessTables.filter(item=>item.before===before&&byTable.has(item.table))
  if(!selectedTables.length)return
  await db.query("select set_config('teloa.team_purge_owner',$1,true),set_config('teloa.team_purge_request',$2,true),set_config('teloa.team_purge_manifest',$3,true),set_config('teloa.team_purge_step','task-records/v1',true)",[ownerId,requestId,manifest.manifestHash])
  for(const item of selectedTables){
   const selected=byTable.get(item.table)!
   const scopeCondition=item.scopeFromLockedRow?'t.owner_id=$1 and $2::text is not null':where(item)
   const result=await db.query(`delete from public.${item.table} t using jsonb_to_recordset($3::jsonb) input(key jsonb,hash text),
    lateral jsonb_populate_record(null::public.${item.table},input.key) fixed
    where ${scopeCondition} and ${item.keys.map(key=>`t.${key}=fixed.${key}`).join(' and ')} and ${sqlHash}=input.hash`,
   [ownerId,scope,JSON.stringify(selected.map(row=>({key:row.key,hash:row.rowHash})))])
   validate();if(result.rowCount!==selected.length)throw conflict()
  }
 }
 return {rows,removeArtifactReferences:(validate:()=>void)=>remove(validate,'artifacts'),removeRunReferences:(validate:()=>void)=>remove(validate,'runs'),remove:(validate:()=>void)=>remove(validate,undefined)}
}
