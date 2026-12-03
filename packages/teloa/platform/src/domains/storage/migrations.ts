import { materialEmbeddingSchema } from './material-embeddings.ts'
import { businessChangesSchema } from './business-changes.ts'
import { extensionPermissionsSchema } from './extension-permissions.ts'
import { applicationOAuthSchema } from './application-oauth.ts'
import { employeeRecordEntrySchema } from './employee-record-entry.ts'
import { localBusinessRecordsSchema } from './local-business-records.ts'
import { conversationPlansSchema } from './conversation-plans.ts'
import { conversationAttachmentsSchema } from './conversation-attachments.ts'
import { groupMessageInteractionsSchema } from './group-message-interactions.ts'
import { dailyPrivateMemorySchema } from './daily-private-memory.ts'
import { groupTaskSourcesSchema } from './group-task-sources.ts'
import { groupPublicationSchema } from './group-publications.ts'
import {
  employeeScriptGrantsSchema,
  skillProgramArtifactsSchema,
} from './skill-program-artifacts.ts'
import { speechRecognitionSchema } from './speech-recognition.ts'
import { groupFilesSchema } from './group-files.ts'
import { dialogueMaterialSourceSchema } from './dialogue-material-sources.ts'
import { planHandoffSchema } from './plan-handoffs.ts'
import { taskResponsibilitySchema } from './task-responsibility.ts'
import { employeeLifecycleSchema, employeeRetirementSchema } from './employee-lifecycle.ts'
import { groupReplyDraftSchema } from './group-reply-drafts.ts'
import type { PoolClient } from 'pg'
import { externalWorkSchema } from './external-work.ts'
import { approvalDelegationSchema } from './approval-delegations.ts'
import { resourceDraftSchema } from './resource-drafts.ts'
import { materialLibrarySchema } from './material-library.ts'

import { employeeProfileSchema } from './employee-profiles.ts'

import { projectMaterialSearchSchema } from './project-material-search.ts'
import { projectMaterialAccessSchema } from './project-material-access.ts'
import { projectMaterialSchema } from './project-materials.ts'

const migrations = [
  `CREATE TABLE deployment_users (
     id uuid PRIMARY KEY, singleton boolean NOT NULL UNIQUE DEFAULT true CHECK (singleton),
     password_hash text NOT NULL
   );
   CREATE TABLE workspaces (
     id uuid PRIMARY KEY, owner_id uuid NOT NULL UNIQUE REFERENCES deployment_users
   );
   CREATE TABLE teams (
     id uuid PRIMARY KEY, workspace_id uuid NOT NULL REFERENCES workspaces,
     name text NOT NULL, is_general boolean NOT NULL DEFAULT false
   );
   CREATE UNIQUE INDEX general_team_per_workspace ON teams(workspace_id) WHERE is_general;
   CREATE TABLE setup_grants (
     singleton boolean PRIMARY KEY DEFAULT true CHECK (singleton),
     token_hash bytea NOT NULL, expires_at timestamptz NOT NULL
   );
   CREATE TABLE web_sessions (
     id uuid PRIMARY KEY, owner_id uuid NOT NULL REFERENCES deployment_users,
     token_hash bytea UNIQUE NOT NULL, created_at timestamptz NOT NULL DEFAULT now(),
     expires_at timestamptz NOT NULL
   );
   CREATE TABLE conversations (
     id uuid PRIMARY KEY, owner_id uuid NOT NULL REFERENCES deployment_users,
     workspace_id uuid NOT NULL REFERENCES workspaces, created_at timestamptz NOT NULL DEFAULT now()
   );
   CREATE TABLE conversation_messages (
     id uuid PRIMARY KEY, conversation_id uuid NOT NULL REFERENCES conversations,
     sequence bigint GENERATED ALWAYS AS IDENTITY, role text NOT NULL CHECK(role IN ('user','assistant')),
     body text NOT NULL, execution_id uuid, created_at timestamptz NOT NULL DEFAULT now()
   );
   CREATE INDEX conversation_message_order ON conversation_messages(conversation_id, sequence);`,
  `CREATE TABLE platform_node_identity (
     singleton boolean PRIMARY KEY DEFAULT true CHECK (singleton),
     platform_id uuid NOT NULL UNIQUE, public_key text NOT NULL
   );
   CREATE TABLE node_bindings (
     node_id uuid PRIMARY KEY, platform_id uuid NOT NULL REFERENCES platform_node_identity(platform_id),
     owner_id uuid NOT NULL REFERENCES deployment_users, workspace_id uuid NOT NULL REFERENCES workspaces,
     environment_id uuid NOT NULL UNIQUE, team_id uuid REFERENCES teams, public_key text NOT NULL,
     created_at timestamptz NOT NULL DEFAULT now(), revoked_at timestamptz
   );
   CREATE UNIQUE INDEX active_node_key ON node_bindings(public_key) WHERE revoked_at IS NULL;`,
  `CREATE TABLE executions (
     id uuid PRIMARY KEY, conversation_id uuid NOT NULL REFERENCES conversations, request_id uuid NOT NULL,
     node_id uuid NOT NULL REFERENCES node_bindings, requested_environment uuid,
     input_id uuid NOT NULL UNIQUE REFERENCES conversation_messages, reply_id uuid UNIQUE NOT NULL,
     state text NOT NULL DEFAULT 'queued', through_seq bigint NOT NULL DEFAULT 0, review_reason text,
     UNIQUE(conversation_id,request_id)
   );
   CREATE TABLE execution_commands (
     id uuid PRIMARY KEY, execution_id uuid NOT NULL REFERENCES executions, payload jsonb NOT NULL,
     first_dispatch timestamptz, receipt text
   );
   CREATE INDEX execution_command_owner ON execution_commands(execution_id);
   CREATE TABLE execution_events (
     execution_id uuid NOT NULL REFERENCES executions, seq bigint NOT NULL CHECK(seq>0),
     id uuid NOT NULL UNIQUE, payload jsonb NOT NULL, PRIMARY KEY(execution_id,seq)
   );
   CREATE INDEX node_executions ON executions(node_id,state);`,
  `CREATE TABLE workbench_heads (
     workspace_id uuid PRIMARY KEY REFERENCES workspaces, revision bigint NOT NULL
   );
   CREATE TABLE workbench_changes (
     workspace_id uuid NOT NULL, revision bigint NOT NULL, conversation_id uuid,
     change jsonb NOT NULL, PRIMARY KEY(workspace_id,revision)
   );
   CREATE TABLE workbench_subscriptions (
     id uuid PRIMARY KEY, session_id uuid NOT NULL REFERENCES web_sessions ON DELETE CASCADE,
     workspace_id uuid NOT NULL REFERENCES workspaces, topics uuid[] NOT NULL, expires_at timestamptz NOT NULL
   );
   CREATE INDEX workbench_subscription_expiry ON workbench_subscriptions(expires_at);
   CREATE TABLE attention_entries (
     id uuid PRIMARY KEY, owner_id uuid NOT NULL REFERENCES deployment_users, workspace_id uuid NOT NULL REFERENCES workspaces,
     source_kind text NOT NULL, source_id uuid NOT NULL, category text NOT NULL,
     title text NOT NULL, resolved_at timestamptz, UNIQUE(workspace_id,source_kind,source_id)
   );`,
  `ALTER TABLE conversations ADD COLUMN is_primary_assistant boolean NOT NULL DEFAULT false;
   CREATE UNIQUE INDEX primary_assistant_conversation ON conversations(owner_id,workspace_id) WHERE is_primary_assistant;`,
  `ALTER TABLE node_bindings ADD COLUMN deployment_default boolean NOT NULL DEFAULT false;
   CREATE UNIQUE INDEX one_deployment_default ON node_bindings(deployment_default) WHERE deployment_default;`,
  `CREATE TABLE tool_grants (
    id uuid PRIMARY KEY, owner_id uuid NOT NULL REFERENCES deployment_users, workspace_id uuid NOT NULL REFERENCES workspaces,
    environment_id uuid NOT NULL REFERENCES node_bindings(environment_id), tool text NOT NULL, action text NOT NULL,
    target text NOT NULL, account text NOT NULL, revoked_at timestamptz, created_at timestamptz NOT NULL DEFAULT now()
  );
  CREATE UNIQUE INDEX active_tool_grant ON tool_grants(owner_id,workspace_id,environment_id,tool,action,target,account) WHERE revoked_at IS NULL;
  CREATE TABLE work_tasks (
    id uuid PRIMARY KEY, team_id uuid NOT NULL REFERENCES teams, conversation_id uuid NOT NULL REFERENCES conversations,
    title text NOT NULL, state text NOT NULL, created_at timestamptz NOT NULL DEFAULT now()
  );
  ALTER TABLE executions ADD COLUMN task_id uuid REFERENCES work_tasks, ADD COLUMN workflow_id text UNIQUE, ADD COLUMN workflow_run_id uuid;
  CREATE TABLE work_operations (
    id uuid PRIMARY KEY, execution_id uuid UNIQUE NOT NULL REFERENCES executions,
    grant_id uuid NOT NULL REFERENCES tool_grants, environment_id uuid NOT NULL REFERENCES node_bindings(environment_id),
    identity jsonb NOT NULL, parameters jsonb NOT NULL, digest text NOT NULL, state text NOT NULL DEFAULT 'waiting',
    issued_at timestamptz, receipt text, reason text
  );
  CREATE TABLE work_approvals (
    id uuid PRIMARY KEY, operation_id uuid UNIQUE NOT NULL REFERENCES work_operations,
    owner_id uuid NOT NULL REFERENCES deployment_users, state text NOT NULL DEFAULT 'pending',
    expires_at timestamptz NOT NULL, decided_by uuid REFERENCES deployment_users,
    decided_at timestamptz, decision_digest text, note text
  );
  CREATE TABLE approval_decisions (
    id uuid PRIMARY KEY, approval_id uuid NOT NULL REFERENCES work_approvals, decision text NOT NULL,
    digest text NOT NULL, actor_id uuid NOT NULL REFERENCES deployment_users, note text NOT NULL,
    created_at timestamptz NOT NULL DEFAULT now(), UNIQUE(approval_id,decision)
  );
  CREATE TABLE workflow_notifications (
    id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY, execution_id uuid NOT NULL REFERENCES executions,
    kind text NOT NULL CHECK(kind IN ('start','refresh')), lease uuid, lease_until timestamptz, delivered_at timestamptz
  );
  CREATE INDEX workflow_pending ON workflow_notifications(id) WHERE delivered_at IS NULL;`,
  `CREATE TABLE execution_files (
    id uuid PRIMARY KEY, execution_id uuid NOT NULL REFERENCES executions, node_id uuid NOT NULL REFERENCES node_bindings,
    workspace_id uuid NOT NULL REFERENCES workspaces, purpose jsonb NOT NULL, bytes bigint NOT NULL CHECK(bytes>=0),
    digest text NOT NULL, complete boolean NOT NULL DEFAULT false, linked_at timestamptz, created_at timestamptz NOT NULL DEFAULT now(),
    staged boolean NOT NULL DEFAULT true,touched_at timestamptz NOT NULL DEFAULT now(),cleaned_at timestamptz
  );
  CREATE INDEX execution_file_owner ON execution_files(execution_id);
  CREATE UNIQUE INDEX execution_event_file ON execution_files(execution_id,(purpose->>'eventId')) WHERE purpose->>'kind'='event';
  CREATE TABLE execution_file_parts (
    file_id uuid NOT NULL REFERENCES execution_files ON DELETE CASCADE, number integer NOT NULL CHECK(number>=0),
    bytes integer NOT NULL CHECK(bytes>0), digest text NOT NULL, PRIMARY KEY(file_id,number)
  );
  CREATE TABLE execution_file_grants (
    token_hash text PRIMARY KEY,file_id uuid NOT NULL REFERENCES execution_files ON DELETE CASCADE,
    direction text NOT NULL CHECK(direction IN ('upload','download')),expires_at timestamptz NOT NULL
  );
  CREATE INDEX execution_file_expiry ON execution_file_grants(expires_at);`,
  `CREATE TABLE official_team_catalog (
    singleton boolean PRIMARY KEY CHECK(singleton),revision integer NOT NULL,digest text NOT NULL,document text NOT NULL
  );
  CREATE TABLE team_package_cache (digest text PRIMARY KEY,document text NOT NULL);
  CREATE TABLE team_versions (
    id uuid PRIMARY KEY, source text NOT NULL,kind text NOT NULL,resource_key text NOT NULL,version text NOT NULL,
    digest text NOT NULL,definition jsonb NOT NULL,UNIQUE(source,kind,resource_key,version)
  );
  CREATE TABLE team_preparations (
    id uuid PRIMARY KEY,workspace_id uuid NOT NULL REFERENCES workspaces,owner_id uuid NOT NULL REFERENCES deployment_users,
    request_id uuid NOT NULL, input_digest text NOT NULL,team_id uuid NOT NULL REFERENCES teams,
    source text NOT NULL,package_key text NOT NULL,version text NOT NULL,digest text NOT NULL,origin text NOT NULL,review text NOT NULL,
    mode text NOT NULL,created_at timestamptz NOT NULL DEFAULT now(),UNIQUE(workspace_id,request_id)
  );
  CREATE TABLE team_resources (
    id uuid PRIMARY KEY,team_id uuid NOT NULL REFERENCES teams,version_id uuid NOT NULL REFERENCES team_versions,
    preparation_id uuid NOT NULL REFERENCES team_preparations,source text NOT NULL,kind text NOT NULL,resource_key text NOT NULL,
    enabled boolean NOT NULL DEFAULT false,settings jsonb NOT NULL DEFAULT '{}',UNIQUE(team_id,source,kind,resource_key)
  );
  CREATE TABLE team_environments (
    team_id uuid PRIMARY KEY REFERENCES teams,environment_id uuid NOT NULL UNIQUE,created_at timestamptz NOT NULL DEFAULT now()
  );
  CREATE TABLE team_employees (
    id uuid PRIMARY KEY,team_id uuid NOT NULL REFERENCES teams,resource_id uuid NOT NULL UNIQUE REFERENCES team_resources,
    identity_id uuid NOT NULL UNIQUE,name text NOT NULL,status text NOT NULL DEFAULT 'paused'
  );
  CREATE TABLE team_accounts (
    id uuid PRIMARY KEY,workspace_id uuid NOT NULL REFERENCES workspaces,team_id uuid REFERENCES teams,
    kind text NOT NULL,name text NOT NULL,settings jsonb NOT NULL,CHECK(kind IN ('model','account','connection','collector','program'))
  );
  CREATE TABLE platform_credentials (
    id uuid PRIMARY KEY,workspace_id uuid NOT NULL REFERENCES workspaces,team_id uuid REFERENCES teams,
    name text NOT NULL,encrypted bytea NOT NULL,version integer NOT NULL DEFAULT 1,revoked_at timestamptz,
    updated_at timestamptz NOT NULL DEFAULT now(),created_at timestamptz NOT NULL DEFAULT now()
  );
  CREATE TABLE team_resource_bindings (
    resource_id uuid NOT NULL REFERENCES team_resources,kind text NOT NULL,account_id uuid NOT NULL REFERENCES team_accounts,
    PRIMARY KEY(resource_id,kind)
  );
  CREATE TABLE employee_tool_grants (
    id uuid PRIMARY KEY,employee_id uuid NOT NULL REFERENCES team_employees,application_id uuid NOT NULL REFERENCES team_resources,
    account_id uuid NOT NULL REFERENCES team_accounts,tool text NOT NULL,revoked_at timestamptz
  );
  CREATE UNIQUE INDEX employee_active_tool ON employee_tool_grants(employee_id,application_id,account_id,tool) WHERE revoked_at IS NULL;`,
  `CREATE TABLE business_sources (
    id uuid PRIMARY KEY,team_id uuid NOT NULL REFERENCES teams,name text NOT NULL,request_id uuid NOT NULL,
    input_digest text NOT NULL,connection_id uuid NOT NULL REFERENCES team_accounts,collector_id uuid NOT NULL REFERENCES team_accounts,
    node_id uuid REFERENCES node_bindings,effective_at timestamptz NOT NULL DEFAULT now(), UNIQUE(team_id,request_id)
  );
  CREATE TABLE business_sync_rules (
    id uuid PRIMARY KEY,source_id uuid NOT NULL REFERENCES business_sources,definition_id uuid NOT NULL REFERENCES team_resources,
    definition_version uuid NOT NULL REFERENCES team_versions,record_type_id uuid NOT NULL REFERENCES team_resources,
    record_type_version uuid NOT NULL REFERENCES team_versions,cursor_value text,last_success timestamptz,last_error text,
    UNIQUE(source_id,definition_id)
  );
  CREATE TABLE business_record_index (
    id uuid PRIMARY KEY,team_id uuid NOT NULL REFERENCES teams,record_type_id uuid NOT NULL REFERENCES team_resources,
    source_id uuid NOT NULL REFERENCES business_sources,external_key text NOT NULL,current_fact_id uuid,
    UNIQUE(team_id,record_type_id,source_id,external_key)
  );
  CREATE TABLE business_fact_positions (team_id uuid PRIMARY KEY REFERENCES teams,last_position bigint NOT NULL DEFAULT 0);
  CREATE TABLE business_record_versions (
    id uuid PRIMARY KEY,record_id uuid NOT NULL REFERENCES business_record_index,
    record_type_version uuid NOT NULL REFERENCES team_versions,source_version uuid NOT NULL REFERENCES team_versions,
    version integer NOT NULL,body_digest text NOT NULL,withdrawn boolean NOT NULL,fields jsonb NOT NULL,UNIQUE(record_id,version)
  );
  CREATE TABLE business_source_facts (
    id uuid PRIMARY KEY,team_id uuid NOT NULL REFERENCES teams,position bigint NOT NULL,
    rule_id uuid NOT NULL REFERENCES business_sync_rules,record_id uuid NOT NULL REFERENCES business_record_index,
    version_id uuid NOT NULL REFERENCES business_record_versions,source_revision text NOT NULL,payload_digest text NOT NULL,
    source_order numeric(30,0),occurred_at timestamptz,observed_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    disposition text NOT NULL CHECK(disposition IN ('current-at-ingest','historical','order-unknown')),
    UNIQUE(record_id,source_revision),UNIQUE(team_id,position)
  );
  ALTER TABLE business_record_index ADD FOREIGN KEY(current_fact_id) REFERENCES business_source_facts;
  CREATE TABLE business_source_events (
    rule_id uuid NOT NULL REFERENCES business_sync_rules,external_key text NOT NULL,event_key text NOT NULL,
    fact_id uuid NOT NULL REFERENCES business_source_facts,payload_digest text NOT NULL,PRIMARY KEY(rule_id,external_key,event_key)
  );
  CREATE TABLE business_sync_batches (
    id uuid PRIMARY KEY,rule_id uuid NOT NULL REFERENCES business_sync_rules,batch_key text NOT NULL,input_digest text NOT NULL,
    from_cursor text,next_cursor text,coverage jsonb,gaps jsonb NOT NULL,fact_ids uuid[] NOT NULL,
    observed_at timestamptz NOT NULL DEFAULT clock_timestamp(),UNIQUE(rule_id,batch_key)
  );`,
  `ALTER TABLE business_sources ADD COLUMN created_position bigint NOT NULL DEFAULT 0;
  ALTER TABLE business_sync_batches ADD COLUMN closed_position bigint;
  UPDATE business_sync_batches b SET closed_position=COALESCE(p.last_position,0)
    FROM business_sync_rules r JOIN business_sources s ON s.id=r.source_id LEFT JOIN business_fact_positions p ON p.team_id=s.team_id WHERE r.id=b.rule_id;
  ALTER TABLE business_sync_batches ALTER COLUMN closed_position SET NOT NULL;
  CREATE INDEX business_batch_coverage ON business_sync_batches(rule_id,closed_position);
  CREATE TABLE business_record_grants (
    id uuid PRIMARY KEY,team_id uuid NOT NULL REFERENCES teams,employee_id uuid NOT NULL REFERENCES team_employees,
    record_type_id uuid NOT NULL REFERENCES team_resources,source_id uuid REFERENCES business_sources,evidence boolean NOT NULL,
    created_at timestamptz NOT NULL DEFAULT now(),revoked_at timestamptz
  );
  CREATE UNIQUE INDEX business_record_grant_active ON business_record_grants(employee_id,record_type_id,source_id) NULLS NOT DISTINCT WHERE revoked_at IS NULL;
  CREATE TABLE business_evidence (
    id uuid PRIMARY KEY,team_id uuid NOT NULL REFERENCES teams,record_id uuid NOT NULL REFERENCES business_record_index,
    record_version_id uuid NOT NULL REFERENCES business_record_versions,owner_id uuid NOT NULL REFERENCES deployment_users,
    request_id uuid NOT NULL,input_digest text NOT NULL,title text NOT NULL,stored_id uuid NOT NULL,
    attachment_id uuid REFERENCES execution_files,bytes bigint NOT NULL,digest text NOT NULL,complete boolean NOT NULL DEFAULT false,created_at timestamptz NOT NULL DEFAULT now(),
    UNIQUE(team_id,request_id)
  );`,
  `CREATE TABLE business_collection_jobs (
    id uuid PRIMARY KEY,rule_id uuid NOT NULL REFERENCES business_sync_rules,node_id uuid NOT NULL REFERENCES node_bindings,
    from_cursor text,state text NOT NULL DEFAULT 'waiting' CHECK(state IN ('waiting','complete','failed')),
    lease_digest text,lease_until timestamptz,body_lease text,body_digest text,body_bytes integer,receipt jsonb,failure text,
    created_at timestamptz NOT NULL DEFAULT clock_timestamp(),finished_at timestamptz,cleaned_at timestamptz
  );
  CREATE UNIQUE INDEX business_active_collection ON business_collection_jobs(rule_id) WHERE state='waiting';
  CREATE INDEX business_collection_dispatch ON business_collection_jobs(node_id,lease_until) WHERE state='waiting';
  CREATE TABLE business_collection_parts(job_id uuid NOT NULL REFERENCES business_collection_jobs,part integer NOT NULL,
    bytes integer NOT NULL,digest text NOT NULL,PRIMARY KEY(job_id,part));`,
  `ALTER TABLE business_collection_jobs ADD COLUMN manual_request boolean NOT NULL DEFAULT true, ADD COLUMN input_issued_at timestamptz;
  CREATE TABLE business_collection_schedules(
    rule_id uuid PRIMARY KEY REFERENCES business_sync_rules,enabled boolean NOT NULL,every_seconds integer NOT NULL CHECK(every_seconds>0),
    revision integer NOT NULL,applied_revision integer NOT NULL DEFAULT 0,lease_id uuid,lease_until timestamptz,
    effective_at timestamptz NOT NULL DEFAULT clock_timestamp()
  );
  CREATE TABLE business_collection_ticks(
    workflow_id text PRIMARY KEY,run_id text NOT NULL,rule_id uuid NOT NULL REFERENCES business_collection_schedules,
    revision integer NOT NULL,state text NOT NULL CHECK(state IN ('queued','reading','delegated','complete','skipped','failed')),
    from_cursor text,lease_id uuid,lease_until timestamptz,node_job uuid REFERENCES business_collection_jobs,
    receipt jsonb,reason text,created_at timestamptz NOT NULL DEFAULT clock_timestamp(),finished_at timestamptz
  );
  CREATE INDEX collection_tick_work ON business_collection_ticks(state,lease_until) WHERE state IN ('queued','reading');
  CREATE INDEX collection_tick_origin ON business_collection_ticks(rule_id,created_at DESC);`,
  `CREATE TABLE team_resource_enabled_periods(
    id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,resource_id uuid NOT NULL REFERENCES team_resources,
    opened_at timestamptz NOT NULL DEFAULT clock_timestamp(),closed_at timestamptz);
  CREATE UNIQUE INDEX one_open_resource_period ON team_resource_enabled_periods(resource_id) WHERE closed_at IS NULL;
  INSERT INTO team_resource_enabled_periods(resource_id) SELECT id FROM team_resources WHERE enabled;
  CREATE TABLE work_plan_cursors(plan_id uuid PRIMARY KEY REFERENCES team_resources,position bigint NOT NULL DEFAULT 0);
  INSERT INTO work_plan_cursors(plan_id) SELECT id FROM team_resources WHERE kind='plan';
  CREATE TABLE work_assignments(
    task_id uuid PRIMARY KEY REFERENCES work_tasks,team_id uuid NOT NULL REFERENCES teams,plan_id uuid NOT NULL REFERENCES team_resources,
    template_id uuid NOT NULL REFERENCES team_resources,template_version_id uuid NOT NULL REFERENCES team_versions,employee_id uuid NOT NULL REFERENCES team_employees,
    record_id uuid NOT NULL REFERENCES business_record_index,first_fact uuid NOT NULL REFERENCES business_source_facts,round integer NOT NULL,
    previous_task uuid REFERENCES work_assignments,reviewer jsonb NOT NULL,owner_assigned boolean NOT NULL DEFAULT false,
    UNIQUE(team_id,plan_id,record_id,round));
  CREATE TABLE work_assignment_facts(task_id uuid NOT NULL REFERENCES work_assignments,fact_id uuid NOT NULL REFERENCES business_source_facts,
    PRIMARY KEY(task_id,fact_id));
  CREATE TABLE work_assignment_requests(team_id uuid NOT NULL REFERENCES teams,request_id uuid NOT NULL,input_digest text NOT NULL,task_id uuid NOT NULL REFERENCES work_assignments,
    goal text,action_version uuid REFERENCES team_versions,created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    PRIMARY KEY(team_id,request_id));
  CREATE TABLE work_plan_inputs(plan_id uuid NOT NULL REFERENCES team_resources,fact_id uuid NOT NULL REFERENCES business_source_facts,
    outcome text NOT NULL,reason text,task_id uuid REFERENCES work_assignments,created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    PRIMARY KEY(plan_id,fact_id));
  CREATE INDEX work_plan_pending_inputs ON work_plan_inputs(plan_id,created_at DESC) WHERE outcome='optional';`,
  `ALTER TABLE work_assignments ADD COLUMN owner_handles boolean NOT NULL DEFAULT false;
  CREATE TABLE work_report_versions(
    id uuid PRIMARY KEY,task_id uuid NOT NULL REFERENCES work_assignments,version integer NOT NULL CHECK(version>0),
    title text NOT NULL,body text NOT NULL,basis uuid NOT NULL REFERENCES business_source_facts,
    author jsonb NOT NULL,gaps jsonb NOT NULL,status text NOT NULL CHECK(status IN ('submitted','returned','accepted')),
    created_at timestamptz NOT NULL DEFAULT clock_timestamp(),UNIQUE(task_id,version));
  CREATE UNIQUE INDEX one_pending_report_per_task ON work_report_versions(task_id) WHERE status='submitted';
  CREATE TABLE work_report_evidence(
    report_id uuid NOT NULL REFERENCES work_report_versions,ordinal integer NOT NULL,evidence_id uuid NOT NULL REFERENCES business_evidence,
    record_version uuid NOT NULL REFERENCES business_record_versions,digest text NOT NULL,PRIMARY KEY(report_id,evidence_id),UNIQUE(report_id,ordinal));
  CREATE TABLE work_report_decisions(
    id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,report_id uuid NOT NULL REFERENCES work_report_versions,
    decision text NOT NULL CHECK(decision IN ('accept','return','withdraw-review')),actor jsonb NOT NULL,reason text NOT NULL,created_at timestamptz NOT NULL DEFAULT clock_timestamp());
  CREATE INDEX report_decision_history ON work_report_decisions(report_id,id);
  CREATE TABLE work_delivery_requests(team_id uuid NOT NULL REFERENCES teams,request_id uuid NOT NULL,task_id uuid NOT NULL REFERENCES work_assignments,
    command text NOT NULL,actor jsonb NOT NULL,input_digest text NOT NULL,receipt jsonb NOT NULL,note text,created_at timestamptz NOT NULL DEFAULT clock_timestamp(),PRIMARY KEY(team_id,request_id));`,
  `ALTER TABLE work_report_decisions DROP CONSTRAINT work_report_decisions_decision_check;
  ALTER TABLE work_report_decisions ADD CHECK(decision IN('accept','return','refer','withdraw-review'));
  CREATE TABLE work_capacity(workspace_id uuid PRIMARY KEY REFERENCES workspaces,total_rounds integer CHECK(total_rounds>=0),concurrent integer NOT NULL DEFAULT 2 CHECK(concurrent>0),
    per_node integer NOT NULL DEFAULT 1 CHECK(per_node>0),queue_limit integer NOT NULL DEFAULT 256 CHECK(queue_limit>0),version integer NOT NULL DEFAULT 1);
  CREATE TABLE work_budgets(task_id uuid PRIMARY KEY REFERENCES work_assignments,rounds integer DEFAULT 4 CHECK(rounds>=0),auto_ceiling integer CHECK(auto_ceiling>=0),version integer NOT NULL DEFAULT 1);
  CREATE TABLE work_turns(id uuid PRIMARY KEY,workspace_id uuid NOT NULL REFERENCES workspaces,team_id uuid NOT NULL REFERENCES teams,task_id uuid NOT NULL REFERENCES work_assignments,
    employee_id uuid NOT NULL REFERENCES team_employees,purpose text NOT NULL CHECK(purpose IN ('submit','review')),base_version integer NOT NULL,report_id uuid REFERENCES work_report_versions,
    origin text NOT NULL,execution_id uuid UNIQUE REFERENCES executions,node_id uuid REFERENCES node_bindings,model_id uuid REFERENCES team_accounts,account_id uuid REFERENCES team_accounts,
    status text NOT NULL DEFAULT 'pending' CHECK(status IN ('pending','queued','ready','running','received','done','blocked','cancelled')),
    reason text,issued_at timestamptz,claim_digest text,input_digest text,answer jsonb,usage jsonb,decided_at timestamptz,finished_at timestamptz,
    node_online boolean NOT NULL DEFAULT true,next_check timestamptz,
    created_at timestamptz NOT NULL DEFAULT clock_timestamp(),UNIQUE(task_id,origin));
  CREATE INDEX work_queue_admission ON work_turns(workspace_id,status,created_at,id);
  CREATE INDEX work_turn_report ON work_turns(task_id,base_version,purpose);
  CREATE TABLE work_budget_decisions(id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,task_id uuid REFERENCES work_assignments,
    workspace_id uuid NOT NULL REFERENCES workspaces,turn_id uuid REFERENCES work_turns,kind text NOT NULL,previous_value integer,next_value integer,
    actor uuid REFERENCES deployment_users,created_at timestamptz NOT NULL DEFAULT clock_timestamp());`,
  `ALTER TABLE work_operations ALTER COLUMN grant_id DROP NOT NULL,
     ADD COLUMN employee_grant_id uuid REFERENCES employee_tool_grants,
     ADD CONSTRAINT one_operation_grant CHECK(num_nonnulls(grant_id,employee_grant_id)=1);
  CREATE TABLE work_action_calls(
    operation_id uuid PRIMARY KEY REFERENCES work_operations,task_id uuid NOT NULL REFERENCES work_assignments,team_id uuid NOT NULL REFERENCES teams,
    employee_id uuid NOT NULL REFERENCES team_employees,action_id uuid NOT NULL REFERENCES team_resources,action_version uuid NOT NULL REFERENCES team_versions,
    application_id uuid NOT NULL REFERENCES team_resources,application_version uuid NOT NULL REFERENCES team_versions,
    connection_id uuid NOT NULL REFERENCES team_accounts,account_id uuid NOT NULL REFERENCES team_accounts,
    lookup_tool text NOT NULL,title text NOT NULL,origin jsonb NOT NULL,source jsonb NOT NULL,request_id uuid NOT NULL,input_digest text NOT NULL,write_claim text,
    created_at timestamptz NOT NULL DEFAULT clock_timestamp(),UNIQUE(team_id,request_id));
  CREATE INDEX work_action_history ON work_action_calls(task_id,action_id,created_at);
  CREATE VIEW work_action_rights AS
    SELECT b.operation_id,
      (t.state NOT IN ('cancelled','paused') AND NOT a.owner_handles AND p.status='active' AND access.record_readable AND g.revoked_at IS NULL
       AND b.employee_id=a.employee_id AND EXISTS(SELECT 1 FROM team_resource_bindings rb WHERE rb.resource_id=b.application_id AND rb.kind='connection' AND rb.account_id=b.connection_id)
       AND EXISTS(SELECT 1 FROM team_resource_bindings rb WHERE rb.resource_id=p.resource_id AND rb.kind='account' AND rb.account_id=b.account_id)) AS may_write,
      (p.status='active' AND access.record_readable AND EXISTS(SELECT 1 FROM employee_tool_grants q WHERE q.employee_id=b.employee_id AND q.application_id=b.application_id
       AND q.account_id=b.account_id AND q.tool=b.lookup_tool AND q.revoked_at IS NULL)) AS may_inspect
    FROM work_action_calls b JOIN work_operations o ON o.id=b.operation_id JOIN employee_tool_grants g ON g.id=o.employee_grant_id
    JOIN work_assignments a ON a.task_id=b.task_id JOIN work_tasks t ON t.id=b.task_id
    JOIN team_employees p ON p.id=b.employee_id AND p.team_id=b.team_id JOIN business_record_index r ON a.record_id=r.id AND r.team_id=b.team_id
    CROSS JOIN LATERAL(SELECT EXISTS(SELECT 1 FROM business_record_grants rg WHERE rg.team_id=b.team_id AND rg.employee_id=p.id
      AND rg.record_type_id=r.record_type_id AND (rg.source_id IS NULL OR rg.source_id=r.source_id) AND rg.revoked_at IS NULL) AS record_readable) access;`,
  `ALTER TABLE workspaces ADD COLUMN background_paused boolean NOT NULL DEFAULT false, ADD COLUMN background_version integer NOT NULL DEFAULT 1, ADD COLUMN background_changed_at timestamptz;
   CREATE TABLE background_pauses(id uuid PRIMARY KEY,workspace_id uuid NOT NULL REFERENCES workspaces,started_at timestamptz NOT NULL,ended_at timestamptz);
   CREATE UNIQUE INDEX active_background_pause ON background_pauses(workspace_id) WHERE ended_at IS NULL;
   CREATE INDEX background_pause_periods ON background_pauses(workspace_id,started_at,ended_at);
   CREATE TABLE background_decisions(workspace_id uuid NOT NULL REFERENCES workspaces,request_id uuid NOT NULL,digest text NOT NULL,action text NOT NULL,actor uuid NOT NULL REFERENCES deployment_users,reason text NOT NULL,receipt jsonb NOT NULL,created_at timestamptz NOT NULL DEFAULT clock_timestamp(),PRIMARY KEY(workspace_id,request_id));
   ALTER TABLE work_turns ADD COLUMN stop_requested_at timestamptz, ADD COLUMN stop_check_at timestamptz;
   ALTER TABLE work_operations ADD COLUMN held_by_pause boolean NOT NULL DEFAULT false;`,
  `CREATE TABLE work_plan_budgets(plan_id uuid PRIMARY KEY REFERENCES team_resources,rounds integer CHECK(rounds>=0),auto_ceiling integer CHECK(auto_ceiling>=rounds),
    assignment jsonb NOT NULL DEFAULT '{"rounds":4,"autoCeiling":null}',version integer NOT NULL DEFAULT 1);
   INSERT INTO work_plan_budgets(plan_id) SELECT DISTINCT plan_id FROM work_assignments;
   ALTER TABLE work_budget_decisions ADD COLUMN plan_id uuid REFERENCES team_resources, ADD COLUMN policy jsonb;
   ALTER TABLE work_turns ADD COLUMN admitted_versions integer[], ADD COLUMN quota_scope text;
   CREATE INDEX work_assignment_plan ON work_assignments(plan_id,task_id);`,
  `ALTER TABLE work_tasks ADD COLUMN updated_at timestamptz;
   UPDATE work_tasks t SET updated_at=GREATEST(t.created_at,
     (SELECT max(u.decided_at) FROM work_turns u WHERE u.task_id=t.id),
     (SELECT max(rv.created_at) FROM work_report_versions rv WHERE rv.task_id=t.id),
     (SELECT max(q.created_at) FROM work_delivery_requests q WHERE q.task_id=t.id));
   ALTER TABLE work_tasks ALTER COLUMN updated_at SET NOT NULL, ALTER COLUMN updated_at SET DEFAULT clock_timestamp();
   CREATE FUNCTION touch_work_task() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN NEW.updated_at=clock_timestamp(); RETURN NEW; END $$;
   CREATE TRIGGER work_task_change BEFORE UPDATE OF state,title ON work_tasks FOR EACH ROW
     WHEN (OLD.state IS DISTINCT FROM NEW.state OR OLD.title IS DISTINCT FROM NEW.title) EXECUTE FUNCTION touch_work_task();
   CREATE INDEX task_directory_team ON work_tasks(team_id,updated_at DESC,id);
   CREATE INDEX execution_task_lookup ON executions(task_id) WHERE task_id IS NOT NULL;`,
  `ALTER TABLE work_capacity ADD COLUMN resources jsonb NOT NULL DEFAULT '{"maxTokens":null,"maxElapsedMs":null,"maxConcurrent":null,"money":null}';
   ALTER TABLE work_plan_budgets ADD COLUMN resources jsonb NOT NULL DEFAULT '{"maxTokens":null,"maxElapsedMs":null,"maxConcurrent":null,"money":null}';
   ALTER TABLE work_budgets ADD COLUMN resources jsonb NOT NULL DEFAULT '{"maxTokens":null,"maxElapsedMs":null,"maxConcurrent":null,"money":null}';
   ALTER TABLE work_turns ADD COLUMN input_estimate integer, ADD COLUMN price jsonb, ADD COLUMN reservation jsonb, ADD COLUMN elapsed_ms bigint CHECK(elapsed_ms>=0), ADD COLUMN billed jsonb, ADD COLUMN quota_measure text;
   CREATE VIEW work_model_meter AS
    SELECT u.id,u.workspace_id,a.plan_id,u.task_id,u.issued_at,u.finished_at,u.status,u.usage,u.price,u.reservation,u.billed,
     u.status='ready' OR (u.issued_at IS NOT NULL AND u.finished_at IS NULL AND u.status IN('running','cancelled','blocked')) AS active,
     CASE WHEN u.issued_at IS NULL THEN 0 ELSE greatest(0, trunc(extract(epoch FROM
       least(statement_timestamp(),coalesce(u.issued_at+u.elapsed_ms*interval '1 millisecond',u.finished_at,statement_timestamp())) -
       greatest(u.issued_at,statement_timestamp()-interval '24 hours'))*1000)) END AS elapsed,
     CASE WHEN u.usage IS NOT NULL AND u.price IS NOT NULL THEN
       ceil(((u.usage->>'input')::numeric*(u.price->>'inputMicrosPerMillion')::numeric +
       (u.usage->>'output')::numeric*(u.price->>'outputMicrosPerMillion')::numeric)/1000000) END AS estimated_cost
    FROM work_turns u JOIN work_assignments a ON a.task_id=u.task_id
    WHERE u.issued_at IS NOT NULL OR u.status='ready';
   CREATE INDEX work_turn_accounting ON work_turns(workspace_id,task_id,issued_at) WHERE issued_at IS NOT NULL OR status='ready';`,
  `ALTER TABLE work_assignments DROP CONSTRAINT work_assignments_team_id_plan_id_record_id_round_key,
     ADD COLUMN parent_task uuid REFERENCES work_assignments;
   CREATE UNIQUE INDEX work_primary_round ON work_assignments(team_id,plan_id,record_id,round) WHERE parent_task IS NULL;
   CREATE UNIQUE INDEX work_follow_up_per_round ON work_assignments(parent_task) WHERE parent_task IS NOT NULL;
   ALTER TABLE work_report_versions ADD COLUMN resolutions jsonb;
   CREATE TABLE work_report_gaps(id uuid PRIMARY KEY,child_task uuid NOT NULL REFERENCES work_assignments,origin_report uuid NOT NULL REFERENCES work_report_versions,
     key text NOT NULL,title text NOT NULL,declared_at timestamptz NOT NULL DEFAULT clock_timestamp(),UNIQUE(origin_report,key));
   CREATE TABLE work_gap_decisions(id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,gap_id uuid NOT NULL REFERENCES work_report_gaps,decision text NOT NULL CHECK(decision IN('verified','ended','reopened')),
     report_id uuid REFERENCES work_report_versions,evidence uuid[] NOT NULL DEFAULT '{}',actor jsonb NOT NULL,reason text NOT NULL,created_at timestamptz NOT NULL DEFAULT clock_timestamp());
   CREATE INDEX work_gap_decision_lookup ON work_gap_decisions(gap_id,id DESC);
   CREATE TABLE work_gap_requests(workspace_id uuid NOT NULL REFERENCES workspaces,request_id uuid NOT NULL,digest text NOT NULL,receipt jsonb NOT NULL,PRIMARY KEY(workspace_id,request_id));
   CREATE VIEW work_current_gaps AS SELECT g.*,r.status='accepted' AS origin_accepted,decision.id AS decision_id,decision.decision,decision.report_id AS accepted_report,decision.evidence,decision.actor,decision.reason,decision.created_at AS decided_at
     FROM work_report_gaps g JOIN work_report_versions r ON r.id=g.origin_report LEFT JOIN LATERAL (SELECT * FROM work_gap_decisions d WHERE d.gap_id=g.id ORDER BY d.id DESC LIMIT 1) decision ON true;
   CREATE TABLE business_work_rounds(team_id uuid NOT NULL REFERENCES teams,position bigint NOT NULL,record_id uuid NOT NULL REFERENCES business_record_index,
     plan_id uuid NOT NULL REFERENCES team_resources,task_id uuid NOT NULL REFERENCES work_assignments,round integer NOT NULL,
     report_id uuid REFERENCES work_report_versions,report_version integer,child_task uuid REFERENCES work_assignments,open_gaps integer NOT NULL,PRIMARY KEY(team_id,position));
   CREATE INDEX business_work_round_lookup ON business_work_rounds(team_id,record_id,plan_id,task_id,position DESC);
   CREATE TABLE work_gap_history(gap_id uuid NOT NULL REFERENCES work_report_gaps,position bigint NOT NULL,
     origin_accepted boolean NOT NULL,decision_id bigint REFERENCES work_gap_decisions,PRIMARY KEY(gap_id,position));
   ALTER TABLE work_report_versions DROP CONSTRAINT work_report_versions_status_check,
     ADD CHECK(status IN('submitted','returned','accepted','superseded'));
   ALTER TABLE work_report_decisions DROP CONSTRAINT work_report_decisions_decision_check,
     ADD CHECK(decision IN('accept','return','refer','withdraw-review','end-follow-up'));
   INSERT INTO business_work_rounds(team_id,position,record_id,plan_id,task_id,round,report_id,report_version,open_gaps)
     SELECT a.team_id,p.last_position+row_number() OVER(PARTITION BY a.team_id ORDER BY a.round,a.task_id),a.record_id,a.plan_id,a.task_id,a.round,v.id,v.version,0
     FROM work_assignments a JOIN business_fact_positions p ON p.team_id=a.team_id LEFT JOIN LATERAL (
       SELECT r.id,r.version FROM work_report_versions r WHERE r.task_id=a.task_id AND r.status='accepted' ORDER BY r.version DESC LIMIT 1) v ON true;
   UPDATE business_fact_positions p SET last_position=b.last_position FROM(SELECT team_id,max(position) AS last_position FROM business_work_rounds GROUP BY team_id)b WHERE b.team_id=p.team_id;`,
  `ALTER TABLE teams ADD COLUMN is_example boolean NOT NULL DEFAULT false, ADD COLUMN removed_at timestamptz,
     ADD CHECK(NOT (is_general AND is_example)),ADD CHECK(removed_at IS NULL OR is_example);
   CREATE VIEW visible_teams AS SELECT * FROM teams WHERE removed_at IS NULL;
   CREATE TABLE team_examples(team_id uuid PRIMARY KEY REFERENCES teams,workspace_id uuid NOT NULL REFERENCES workspaces,
     package_source text NOT NULL,package_key text NOT NULL,version text NOT NULL,package_digest text NOT NULL,
     example_digest text NOT NULL,dashboard_id uuid NOT NULL REFERENCES team_resources,removed_at timestamptz);
   CREATE UNIQUE INDEX open_example_per_package ON team_examples(workspace_id,package_digest) WHERE removed_at IS NULL;
   CREATE TABLE team_example_requests(workspace_id uuid NOT NULL REFERENCES workspaces,request_id uuid NOT NULL,
     input_digest text NOT NULL,team_id uuid NOT NULL REFERENCES team_examples,PRIMARY KEY(workspace_id,request_id));
   ALTER TABLE business_sources ALTER COLUMN connection_id DROP NOT NULL,ALTER COLUMN collector_id DROP NOT NULL,
     ADD COLUMN is_example boolean NOT NULL DEFAULT false,ADD CHECK(
       (is_example AND connection_id IS NULL AND collector_id IS NULL AND node_id IS NULL) OR
       (NOT is_example AND connection_id IS NOT NULL AND collector_id IS NOT NULL));`,
  `CREATE TABLE work_plan_schedules(
     plan_id uuid PRIMARY KEY REFERENCES team_resources,expression text NOT NULL,timezone text NOT NULL,
     enabled boolean NOT NULL,revision integer NOT NULL,applied_revision integer NOT NULL DEFAULT 0,
     effective_at timestamptz NOT NULL DEFAULT clock_timestamp(),lease_id uuid,lease_until timestamptz,problem text);
   CREATE TABLE work_plan_occurrences(
     id uuid PRIMARY KEY,plan_id uuid NOT NULL REFERENCES work_plan_schedules,revision integer NOT NULL,
     timezone text NOT NULL,local_slot text NOT NULL,scheduled_at timestamptz NOT NULL,
     workflow_id text NOT NULL UNIQUE,run_id text NOT NULL,state text NOT NULL CHECK(state IN('queued','assigned','skipped')),
     reason text,created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
     UNIQUE(plan_id,timezone,local_slot),UNIQUE(plan_id,id));
   CREATE UNIQUE INDEX one_pending_plan_occurrence ON work_plan_occurrences(plan_id) WHERE state='queued';
   ALTER TABLE work_assignments ALTER COLUMN record_id DROP NOT NULL,ALTER COLUMN first_fact DROP NOT NULL,
     ADD COLUMN occurrence_id uuid,ADD FOREIGN KEY(plan_id,occurrence_id) REFERENCES work_plan_occurrences(plan_id,id),
     ADD CHECK((record_id IS NOT NULL AND first_fact IS NOT NULL AND occurrence_id IS NULL) OR
               (record_id IS NULL AND first_fact IS NULL AND occurrence_id IS NOT NULL));
   CREATE UNIQUE INDEX primary_scheduled_task ON work_assignments(occurrence_id) WHERE parent_task IS NULL;
   ALTER TABLE work_report_versions ALTER COLUMN basis DROP NOT NULL,ADD COLUMN occurrence_id uuid REFERENCES work_plan_occurrences,
     ADD CHECK(num_nonnulls(basis,occurrence_id)=1);
   INSERT INTO work_plan_schedules(plan_id,expression,timezone,enabled,revision)
     SELECT r.id,v.definition->'definition'->>'schedule','UTC',r.enabled,1 FROM team_resources r JOIN team_versions v ON v.id=r.version_id
     WHERE r.kind='plan' AND v.definition->'definition'->>'trigger'='schedule' AND r.enabled;`,
  `ALTER TABLE work_plan_schedules ADD COLUMN clock_checked_at timestamptz;
   ALTER TABLE work_plan_occurrences ALTER COLUMN workflow_id DROP NOT NULL,ALTER COLUMN run_id DROP NOT NULL,
     ADD COLUMN missed_count integer NOT NULL DEFAULT 0,
     ADD CHECK((missed_count=0 AND workflow_id IS NOT NULL AND run_id IS NOT NULL) OR
               (missed_count>0 AND workflow_id IS NULL AND run_id IS NULL));
   CREATE INDEX plan_clock_check ON work_plan_schedules((GREATEST(effective_at,clock_checked_at))) WHERE enabled AND problem IS NULL;`,
  `ALTER TABLE work_turns ADD COLUMN wait_gaps uuid[], ADD CHECK(wait_gaps IS NULL OR
     (purpose='submit' AND issued_at IS NOT NULL AND cardinality(wait_gaps)>0));`,
  `CREATE TABLE official_market_directory(singleton boolean PRIMARY KEY CHECK(singleton),directory jsonb NOT NULL);`,
  `CREATE TABLE material_documents(id uuid PRIMARY KEY,workspace_id uuid NOT NULL REFERENCES workspaces,owner_id uuid NOT NULL REFERENCES deployment_users,
     public_key uuid NOT NULL UNIQUE,source jsonb NOT NULL,head integer NOT NULL CHECK(head>0),UNIQUE(workspace_id,id));
   CREATE TABLE material_versions(document_id uuid NOT NULL REFERENCES material_documents,version integer NOT NULL CHECK(version>0),
     title text NOT NULL,format text NOT NULL CHECK(format IN('markdown','text')),file_id uuid NOT NULL UNIQUE,
     digest text NOT NULL,bytes integer NOT NULL CHECK(bytes>0),created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
     distributable boolean NOT NULL DEFAULT false,distribution_revision integer NOT NULL DEFAULT 0,PRIMARY KEY(document_id,version));
   ALTER TABLE material_documents ADD FOREIGN KEY(id,head) REFERENCES material_versions(document_id,version) DEFERRABLE INITIALLY DEFERRED;
   CREATE TABLE material_write_requests(workspace_id uuid NOT NULL REFERENCES workspaces,request_id uuid NOT NULL,input_digest text NOT NULL,
     document_id uuid NOT NULL,file_id uuid NOT NULL UNIQUE,version integer,PRIMARY KEY(workspace_id,request_id),
     FOREIGN KEY(document_id,version) REFERENCES material_versions(document_id,version));
   CREATE TABLE material_team_uses(document_id uuid NOT NULL REFERENCES material_documents,team_id uuid NOT NULL REFERENCES teams,
     version integer,active boolean NOT NULL,searchable boolean NOT NULL,revision integer NOT NULL CHECK(revision>0),
     PRIMARY KEY(document_id,team_id),FOREIGN KEY(document_id,version) REFERENCES material_versions(document_id,version));
   CREATE INDEX materials_by_team ON material_team_uses(team_id,document_id) WHERE active;
   CREATE TABLE material_search_passages(document_id uuid NOT NULL, version integer NOT NULL, ordinal integer NOT NULL,
     passage text NOT NULL, PRIMARY KEY(document_id,version,ordinal), FOREIGN KEY(document_id,version) REFERENCES material_versions);`,
  `ALTER TABLE teams ADD COLUMN export_key uuid NOT NULL UNIQUE DEFAULT gen_random_uuid();`,
  `CREATE TABLE discussion_groups (
     id uuid PRIMARY KEY, workspace_id uuid NOT NULL REFERENCES workspaces, owner_id uuid NOT NULL REFERENCES deployment_users,
     name text NOT NULL, history_visible boolean NOT NULL DEFAULT false, coordinator_id uuid REFERENCES team_employees,
     revision integer NOT NULL DEFAULT 0, last_position bigint NOT NULL DEFAULT 0,
     request_id uuid NOT NULL, input_digest text NOT NULL, UNIQUE(workspace_id,request_id)
   );
   CREATE TABLE discussion_members (
     group_id uuid NOT NULL REFERENCES discussion_groups, employee_id uuid NOT NULL REFERENCES team_employees,
     joined_after bigint NOT NULL, active boolean NOT NULL, PRIMARY KEY(group_id,employee_id)
   );
   CREATE TABLE discussion_changes (
     group_id uuid NOT NULL REFERENCES discussion_groups,request_id uuid NOT NULL,input_digest text NOT NULL,
     revision integer NOT NULL, PRIMARY KEY(group_id,request_id)
   );
   CREATE TABLE discussion_messages (
     id uuid PRIMARY KEY, group_id uuid NOT NULL REFERENCES discussion_groups, position bigint NOT NULL,
     author_id uuid NOT NULL, employee_id uuid REFERENCES team_employees, body text NOT NULL,
     request_id uuid NOT NULL,input_digest text NOT NULL,created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
     UNIQUE(group_id,position), UNIQUE(group_id,request_id), UNIQUE(group_id,id),
     CHECK(employee_id IS NULL OR employee_id=author_id)
   );
   CREATE TABLE discussion_attachments (
     id uuid PRIMARY KEY,message_id uuid NOT NULL REFERENCES discussion_messages,document_id uuid NOT NULL,version integer NOT NULL,
     active boolean NOT NULL DEFAULT true,UNIQUE(message_id,document_id,version),FOREIGN KEY(document_id,version) REFERENCES material_versions
   );
   CREATE TABLE discussion_task_references (
     task_id uuid NOT NULL REFERENCES work_assignments,group_id uuid NOT NULL,message_id uuid NOT NULL,
     active boolean NOT NULL DEFAULT true,PRIMARY KEY(task_id,message_id),
     FOREIGN KEY(group_id,message_id) REFERENCES discussion_messages(group_id,id)
   );
   CREATE TABLE discussion_task_requests (
     group_id uuid NOT NULL,request_id uuid NOT NULL,task_id uuid NOT NULL,message_id uuid NOT NULL,
     PRIMARY KEY(group_id,request_id),FOREIGN KEY(task_id,message_id) REFERENCES discussion_task_references,
     FOREIGN KEY(group_id,message_id) REFERENCES discussion_messages(group_id,id)
   );`,
  `CREATE TABLE projects (
    id uuid PRIMARY KEY,workspace_id uuid NOT NULL REFERENCES workspaces,owner_id uuid NOT NULL REFERENCES deployment_users,
    title text NOT NULL,goal text NOT NULL,scope text NOT NULL,acceptance text NOT NULL,due_date date,
    state text NOT NULL DEFAULT 'planning' CHECK(state IN ('planning','running','review','completed','archived')),
    archived_from text,leader_id uuid REFERENCES team_employees,needs_leader boolean NOT NULL DEFAULT false,revision integer NOT NULL DEFAULT 0,
    created_at timestamptz NOT NULL DEFAULT now(),updated_at timestamptz NOT NULL DEFAULT now(),CHECK(NOT needs_leader OR leader_id IS NULL)
  );
  CREATE INDEX projects_workspace ON projects(workspace_id,owner_id,id);
  CREATE INDEX projects_leader ON projects(leader_id) WHERE leader_id IS NOT NULL;
  CREATE TABLE project_members(project_id uuid NOT NULL REFERENCES projects,employee_id uuid NOT NULL REFERENCES team_employees,PRIMARY KEY(project_id,employee_id));
  CREATE TABLE project_requests(workspace_id uuid NOT NULL REFERENCES workspaces,request_id uuid NOT NULL,project_id uuid NOT NULL REFERENCES projects,digest text NOT NULL,receipt jsonb NOT NULL,PRIMARY KEY(workspace_id,request_id));
  CREATE TABLE project_changes(id uuid PRIMARY KEY,project_id uuid NOT NULL REFERENCES projects,revision integer NOT NULL,
    kind text NOT NULL,summary text NOT NULL,created_at timestamptz NOT NULL DEFAULT now(),UNIQUE(project_id,revision));`,
  `CREATE TABLE work_briefs(
     id uuid PRIMARY KEY,team_id uuid NOT NULL REFERENCES teams,kind text NOT NULL CHECK(kind='project'),
     project_id uuid NOT NULL REFERENCES projects,goal text NOT NULL,criteria text NOT NULL,created_at timestamptz NOT NULL DEFAULT now(),
     UNIQUE(team_id,id));
   ALTER TABLE work_assignments DROP CONSTRAINT work_assignments_check,ALTER COLUMN plan_id DROP NOT NULL,
     ALTER COLUMN template_id DROP NOT NULL,ALTER COLUMN template_version_id DROP NOT NULL,ADD COLUMN brief_id uuid UNIQUE,
     ADD FOREIGN KEY(team_id,brief_id) REFERENCES work_briefs(team_id,id),ADD UNIQUE(task_id,brief_id),
     ADD CONSTRAINT work_assignment_origin CHECK(
       (brief_id IS NULL AND plan_id IS NOT NULL AND template_id IS NOT NULL AND template_version_id IS NOT NULL AND
         ((record_id IS NOT NULL AND first_fact IS NOT NULL AND occurrence_id IS NULL) OR (record_id IS NULL AND first_fact IS NULL AND occurrence_id IS NOT NULL)))
       OR (brief_id IS NOT NULL AND plan_id IS NULL AND record_id IS NULL AND first_fact IS NULL AND occurrence_id IS NULL AND template_id IS NULL AND template_version_id IS NULL));
   ALTER TABLE work_report_versions DROP CONSTRAINT work_report_versions_check,ADD COLUMN brief_id uuid REFERENCES work_briefs,
     ADD CONSTRAINT work_report_origin CHECK(num_nonnulls(basis,occurrence_id,brief_id)=1),
     ADD FOREIGN KEY(task_id,brief_id) REFERENCES work_assignments(task_id,brief_id);
   CREATE INDEX work_brief_project ON work_briefs(project_id);`,
  `ALTER TABLE work_briefs DROP CONSTRAINT work_briefs_kind_check,ALTER COLUMN project_id DROP NOT NULL,
     ADD CONSTRAINT work_brief_kind CHECK((kind='project' AND project_id IS NOT NULL) OR kind='handoff');
   CREATE TABLE work_handoffs(
     id uuid PRIMARY KEY REFERENCES work_briefs,workspace_id uuid NOT NULL REFERENCES workspaces,
     source_task uuid NOT NULL REFERENCES work_assignments,child_task uuid NOT NULL UNIQUE REFERENCES work_assignments,
     sender_employee uuid REFERENCES team_employees,revision integer NOT NULL DEFAULT 1,settled_at timestamptz,
     CHECK(source_task<>child_task));
   CREATE INDEX work_handoffs_source ON work_handoffs(source_task,child_task);
   CREATE TABLE work_handoff_holds(source_task uuid PRIMARY KEY REFERENCES work_assignments,previous_state text NOT NULL,
     suspended_report uuid REFERENCES work_report_versions);
   CREATE TABLE work_handoff_editions(id uuid PRIMARY KEY,handoff_id uuid NOT NULL REFERENCES work_handoffs,number integer NOT NULL,
     fact_id uuid REFERENCES business_source_facts,field_names text[] NOT NULL,report_id uuid REFERENCES work_report_versions,
     include_body boolean NOT NULL,active boolean NOT NULL DEFAULT true,UNIQUE(handoff_id,number));
   CREATE TABLE work_handoff_files(edition_id uuid NOT NULL REFERENCES work_handoff_editions,evidence_id uuid NOT NULL REFERENCES business_evidence,
     record_version uuid NOT NULL REFERENCES business_record_versions,digest text NOT NULL,active boolean NOT NULL DEFAULT true,
     PRIMARY KEY(edition_id,evidence_id));
   CREATE TABLE work_handoff_requests(workspace_id uuid NOT NULL REFERENCES workspaces,request_id uuid NOT NULL,digest text NOT NULL,
     receipt jsonb NOT NULL,PRIMARY KEY(workspace_id,request_id));
   CREATE TABLE work_handoff_events(id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,handoff_id uuid NOT NULL REFERENCES work_handoffs,
     kind text NOT NULL,reason text NOT NULL,report_id uuid REFERENCES work_report_versions,actor jsonb NOT NULL,
     created_at timestamptz NOT NULL DEFAULT clock_timestamp());
   CREATE INDEX work_handoff_events_history ON work_handoff_events(handoff_id,id);
   ALTER TABLE work_turns ADD COLUMN handoff_files jsonb;`,
  `ALTER TABLE work_turns ADD COLUMN material_handoff uuid REFERENCES work_handoffs, ADD COLUMN material_edition integer;
   CREATE TABLE work_handoff_material_waits(handoff_id uuid PRIMARY KEY REFERENCES work_handoffs,turn_id uuid UNIQUE REFERENCES work_turns,
     reason text NOT NULL,created_at timestamptz NOT NULL DEFAULT clock_timestamp());
   ALTER TABLE work_handoff_editions ADD COLUMN created_at timestamptz NOT NULL DEFAULT clock_timestamp();
   CREATE TABLE work_handoff_source_updates(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),handoff_id uuid NOT NULL REFERENCES work_handoffs,
     fact_id uuid NOT NULL REFERENCES business_source_facts,created_at timestamptz NOT NULL DEFAULT clock_timestamp(),decision text,
     reason text,edition_id uuid REFERENCES work_handoff_editions,resolved_at timestamptz,UNIQUE(handoff_id,fact_id));`,
  `CREATE TABLE team_handoff_rules(team_id uuid NOT NULL REFERENCES teams,rule_key text NOT NULL,definition jsonb NOT NULL,
    revision integer NOT NULL DEFAULT 1,employee_id uuid REFERENCES team_employees,PRIMARY KEY(team_id,rule_key));`,
  `ALTER TABLE work_turns ADD COLUMN delegation_rules jsonb;
   CREATE TABLE work_handoff_intents (
     turn_id uuid PRIMARY KEY REFERENCES work_turns,source_task uuid NOT NULL REFERENCES work_assignments,
     workspace_id uuid NOT NULL REFERENCES workspaces,sender uuid NOT NULL REFERENCES team_employees,
     proposal jsonb NOT NULL,brief jsonb NOT NULL,reviewer text NOT NULL CHECK(reviewer IN ('sender','recipient')),
     reason text NOT NULL,status text NOT NULL CHECK(status IN ('pending','assigned','declined','taken-over','cancelled')),
     handoff_id uuid UNIQUE REFERENCES work_handoffs,decision_reason text,created_at timestamptz NOT NULL DEFAULT clock_timestamp(),decided_at timestamptz);
   CREATE INDEX work_intents_source ON work_handoff_intents(source_task,created_at);
   ALTER TABLE work_handoff_holds ADD COLUMN resume_turn uuid REFERENCES work_turns;`,
  `ALTER TABLE material_versions ALTER COLUMN file_id DROP NOT NULL,ADD COLUMN package_version_id uuid REFERENCES team_versions,
     ADD CHECK(num_nonnulls(file_id,package_version_id)=1),ADD UNIQUE(document_id,package_version_id);
   CREATE TABLE material_package_sources(workspace_id uuid NOT NULL REFERENCES workspaces,source text NOT NULL,resource_key text NOT NULL,
     document_id uuid NOT NULL UNIQUE REFERENCES material_documents,PRIMARY KEY(workspace_id,source,resource_key));
   CREATE TABLE material_package_uses(resource_id uuid PRIMARY KEY REFERENCES team_resources,document_id uuid NOT NULL,version integer NOT NULL,
     FOREIGN KEY(document_id,version) REFERENCES material_versions);
   ALTER TABLE work_turns ADD COLUMN material_tools boolean NOT NULL DEFAULT false,ADD COLUMN material_edit boolean NOT NULL DEFAULT false;
   ALTER TABLE material_versions ADD COLUMN author jsonb,ADD COLUMN team_id uuid REFERENCES teams,ADD COLUMN base_version integer,
     ADD FOREIGN KEY(document_id,base_version) REFERENCES material_versions;
   ALTER TABLE material_team_uses ADD COLUMN local_version integer,ADD COLUMN base_version integer,
     ADD FOREIGN KEY(document_id,local_version) REFERENCES material_versions,
     ADD FOREIGN KEY(document_id,base_version) REFERENCES material_versions;
   CREATE TABLE material_employee_grants(team_id uuid NOT NULL,document_id uuid NOT NULL,employee_id uuid NOT NULL REFERENCES team_employees,
     access text NOT NULL CHECK(access IN ('none','read','edit')),revision integer NOT NULL DEFAULT 1,PRIMARY KEY(team_id,document_id,employee_id),
     FOREIGN KEY(document_id,team_id) REFERENCES material_team_uses);
   CREATE TABLE work_material_reads(turn_id uuid NOT NULL REFERENCES work_turns,task_id uuid NOT NULL REFERENCES work_assignments,document_id uuid NOT NULL,version integer NOT NULL,passage_offset integer NOT NULL CHECK(passage_offset>=0),PRIMARY KEY(turn_id,document_id,version,passage_offset),FOREIGN KEY(document_id,version) REFERENCES material_versions);
   CREATE TABLE work_material_references(task_id uuid NOT NULL REFERENCES work_assignments,document_id uuid NOT NULL,version integer NOT NULL,active boolean NOT NULL DEFAULT true,revision integer NOT NULL DEFAULT 1,created_at timestamptz NOT NULL DEFAULT now(),
     PRIMARY KEY(task_id,document_id,version),FOREIGN KEY(document_id,version) REFERENCES material_versions);`,
  `CREATE TABLE memory_entries(id uuid PRIMARY KEY,position bigint GENERATED ALWAYS AS IDENTITY UNIQUE,workspace_id uuid NOT NULL REFERENCES workspaces,owner_id uuid NOT NULL,kind text NOT NULL CHECK(kind IN ('private','employee','project')),
     subject_id uuid NOT NULL,contributor_id uuid REFERENCES team_employees,head integer NOT NULL CHECK(head>0),withdrawn boolean NOT NULL DEFAULT false,created_at timestamptz NOT NULL DEFAULT now());
   CREATE INDEX memory_subject ON memory_entries(workspace_id,kind,subject_id,position DESC);
   CREATE TABLE memory_versions(entry_id uuid NOT NULL REFERENCES memory_entries,version integer NOT NULL CHECK(version>0),title text NOT NULL,body text NOT NULL,evidence jsonb NOT NULL,
     origin text NOT NULL CHECK(origin IN ('owner','extracted')),created_at timestamptz NOT NULL DEFAULT now(),PRIMARY KEY(entry_id,version));
   CREATE TABLE memory_requests(workspace_id uuid NOT NULL REFERENCES workspaces,id uuid NOT NULL,digest text NOT NULL,receipt jsonb NOT NULL,PRIMARY KEY(workspace_id,id));`,
  `CREATE TABLE workspace_model_settings(workspace_id uuid PRIMARY KEY REFERENCES workspaces,revision integer NOT NULL,preferences jsonb NOT NULL);
   CREATE TABLE auxiliary_jobs(id uuid PRIMARY KEY,workspace_id uuid NOT NULL REFERENCES workspaces,owner_id uuid NOT NULL REFERENCES deployment_users,
     purpose text NOT NULL CHECK(purpose IN ('title','suggestions','memory','briefing')),subject jsonb NOT NULL,subject_key text NOT NULL,model_id uuid NOT NULL REFERENCES team_accounts,
     status text NOT NULL DEFAULT 'queued' CHECK(status IN('queued','running','waiting','completed','failed','needs-review')),reason text,attempts integer NOT NULL DEFAULT 0,
     due_at timestamptz NOT NULL DEFAULT clock_timestamp(),expires_at timestamptz,created_at timestamptz NOT NULL DEFAULT clock_timestamp());
   CREATE UNIQUE INDEX auxiliary_stable_subject ON auxiliary_jobs(workspace_id,purpose,subject_key) WHERE status<>'failed';
   CREATE INDEX auxiliary_ready ON auxiliary_jobs(due_at,id) WHERE status IN('queued','waiting');
   CREATE INDEX auxiliary_unsettled ON auxiliary_jobs(expires_at) WHERE status='running';
   CREATE TABLE auxiliary_requests(workspace_id uuid NOT NULL REFERENCES workspaces,request_id uuid NOT NULL,job_id uuid NOT NULL REFERENCES auxiliary_jobs,signature text NOT NULL,PRIMARY KEY(workspace_id,request_id));
   CREATE TABLE auxiliary_attempts(id uuid PRIMARY KEY,job_id uuid NOT NULL REFERENCES auxiliary_jobs,ordinal integer NOT NULL,workspace_id uuid NOT NULL REFERENCES workspaces,
     conversation_id uuid REFERENCES conversations,team_id uuid REFERENCES teams,task_id uuid REFERENCES work_tasks,plan_id uuid REFERENCES team_resources,
     source_digest text NOT NULL,model_id uuid NOT NULL REFERENCES team_accounts,requested_model text NOT NULL,actual_model text,price jsonb,reservation jsonb,usage jsonb,billed jsonb,
     status text NOT NULL DEFAULT 'running',receipt text,issued_at timestamptz NOT NULL DEFAULT clock_timestamp(),finished_at timestamptz,UNIQUE(job_id,ordinal));
   CREATE INDEX auxiliary_by_conversation ON auxiliary_attempts(conversation_id,issued_at DESC,id);
   ALTER VIEW work_model_meter RENAME TO work_node_meter;
   CREATE VIEW work_model_meter AS SELECT * FROM work_node_meter UNION ALL
   SELECT id,workspace_id,plan_id,task_id,issued_at,finished_at,status,usage,price,reservation,billed,status='running',
     greatest(0,trunc(extract(epoch FROM least(statement_timestamp(),coalesce(finished_at,statement_timestamp()))-greatest(issued_at,statement_timestamp()-interval '24 hours'))*1000)),
     CASE WHEN usage IS NOT NULL AND price IS NOT NULL THEN ceil(((usage->>'input')::numeric*(price->>'inputMicrosPerMillion')::numeric+
        (usage->>'output')::numeric*(price->>'outputMicrosPerMillion')::numeric)/1000000) END FROM auxiliary_attempts;
   CREATE TABLE conversation_assistance(conversation_id uuid NOT NULL REFERENCES conversations,purpose text NOT NULL CHECK(purpose IN('title','suggestions')),
     anchor uuid NOT NULL REFERENCES conversation_messages,job_id uuid NOT NULL UNIQUE REFERENCES auxiliary_jobs,content jsonb NOT NULL,PRIMARY KEY(conversation_id,purpose));
   CREATE TABLE conversation_model_triggers(message_id uuid PRIMARY KEY REFERENCES conversation_messages,position bigint GENERATED ALWAYS AS IDENTITY UNIQUE);
   CREATE FUNCTION enqueue_conversation_model()RETURNS trigger LANGUAGE plpgsql AS $$
   BEGIN
     IF EXISTS(SELECT 1 FROM conversations c JOIN workspace_model_settings s ON s.workspace_id=c.workspace_id WHERE c.id=NEW.conversation_id AND coalesce(s.preferences->>'auxiliaryId',s.preferences->>'primaryId') IS NOT NULL
       AND (NEW.role='user' OR coalesce((s.preferences->>'suggestions')::boolean,false)))THEN
       INSERT INTO conversation_model_triggers(message_id)VALUES(NEW.id)ON CONFLICT DO NOTHING;
     END IF;
     RETURN NEW;
   END $$;
   CREATE TRIGGER conversation_auxiliary_after_message AFTER INSERT ON conversation_messages FOR EACH ROW EXECUTE FUNCTION enqueue_conversation_model();
   CREATE TABLE report_memory_triggers(report_id uuid PRIMARY KEY REFERENCES work_report_versions,position bigint GENERATED ALWAYS AS IDENTITY UNIQUE);
   CREATE FUNCTION enqueue_report_memory()RETURNS trigger LANGUAGE plpgsql AS $$
   BEGIN
     IF NEW.status='accepted' AND NEW.author->>'kind'='employee' AND OLD.status IS DISTINCT FROM NEW.status AND EXISTS(SELECT 1 FROM work_assignments a JOIN teams t ON t.id=a.team_id JOIN workspace_model_settings s ON s.workspace_id=t.workspace_id
       WHERE a.task_id=NEW.task_id AND a.employee_id::text=NEW.author->>'id' AND coalesce(s.preferences->>'auxiliaryId',s.preferences->>'primaryId') IS NOT NULL) THEN
       INSERT INTO report_memory_triggers(report_id)VALUES(NEW.id)ON CONFLICT DO NOTHING;
     END IF;
     RETURN NEW;
   END $$;
   CREATE TRIGGER report_auxiliary_after_accept AFTER UPDATE OF status ON work_report_versions FOR EACH ROW EXECUTE FUNCTION enqueue_report_memory();
   CREATE TABLE briefing_settings(workspace_id uuid PRIMARY KEY REFERENCES workspaces,revision integer NOT NULL,plan_id uuid REFERENCES team_resources,team_ids uuid[] NOT NULL,effective_at timestamptz NOT NULL DEFAULT clock_timestamp());
   CREATE TABLE briefing_runs(id uuid PRIMARY KEY REFERENCES work_plan_occurrences,workspace_id uuid NOT NULL REFERENCES workspaces,owner_id uuid NOT NULL REFERENCES deployment_users,
     plan_id uuid NOT NULL REFERENCES team_resources,task_id uuid NOT NULL REFERENCES work_assignments,selected_teams uuid[] NOT NULL,local_day date NOT NULL,opened_at timestamptz NOT NULL DEFAULT clock_timestamp(),
     UNIQUE(workspace_id,local_day));
   CREATE TABLE briefing_deliveries(id uuid PRIMARY KEY,run_id uuid NOT NULL UNIQUE REFERENCES briefing_runs,job_id uuid NOT NULL UNIQUE REFERENCES auxiliary_jobs,
     team_ids uuid[] NOT NULL,body text NOT NULL,created_at timestamptz NOT NULL DEFAULT clock_timestamp());`,
  `ALTER TABLE executions ADD COLUMN model_account_id uuid REFERENCES team_accounts;`,
  `ALTER TABLE executions ADD COLUMN engine_session_id text, ADD COLUMN model_price jsonb;
    CREATE TABLE agent_model_attempts(
      id uuid PRIMARY KEY,execution_id uuid NOT NULL REFERENCES executions,node_receipt_id uuid NOT NULL,ordinal integer NOT NULL CHECK(ordinal>0),
      provider text NOT NULL,requested_model text NOT NULL,start_digest text NOT NULL,issued_at timestamptz NOT NULL,
      status text NOT NULL DEFAULT 'running',actual_model text,usage jsonb,billed jsonb,finished_at timestamptz,receipt text,
      retry_delay_ms integer,retry_at timestamptz,retry_digest text,UNIQUE(execution_id,ordinal),UNIQUE(execution_id,node_receipt_id));
    CREATE VIEW agent_attempt_details AS SELECT a.*,c.owner_id,c.workspace_id,c.id AS conversation_id,n.node_id,n.environment_id,n.team_id,
      e.task_id,assignment.plan_id,CASE WHEN u.id IS NULL THEN e.model_price ELSE u.price END AS price,
      e.state AS execution_state,e.review_reason,u.employee_id
      FROM agent_model_attempts a JOIN executions e ON e.id=a.execution_id JOIN conversations c ON c.id=e.conversation_id
      JOIN node_bindings n ON n.node_id=e.node_id LEFT JOIN work_turns u ON u.execution_id=e.id
      LEFT JOIN work_assignments assignment ON assignment.task_id=e.task_id;
    ALTER VIEW work_model_meter RENAME TO work_turn_and_aux_meter;
    CREATE VIEW work_model_meter AS SELECT p.* FROM work_turn_and_aux_meter p WHERE NOT EXISTS(SELECT 1 FROM agent_model_attempts a WHERE a.execution_id=p.id)
      UNION ALL SELECT d.id,d.workspace_id,d.plan_id,d.task_id,d.issued_at,d.finished_at,d.status,d.usage,d.price,t.reservation,d.billed,
        CASE WHEN t.id IS NULL THEN d.status='running' AND d.execution_state IN ('accepted','running')
             ELSE d.ordinal=1 AND t.active END AS active,
        CASE WHEN t.id IS NULL THEN greatest(0,trunc(extract(epoch FROM least(statement_timestamp(),coalesce(d.finished_at,statement_timestamp()))-
          greatest(d.issued_at,statement_timestamp()-interval '24 hours'))*1000)) WHEN d.ordinal=1 THEN t.elapsed ELSE 0 END AS elapsed,
        CASE WHEN d.usage IS NOT NULL AND d.price IS NOT NULL THEN ceil(((d.usage->>'input')::numeric*(d.price->>'inputMicrosPerMillion')::numeric+
          (d.usage->>'output')::numeric*(d.price->>'outputMicrosPerMillion')::numeric)/1000000) END AS estimated_cost
      FROM agent_attempt_details d LEFT JOIN work_node_meter t ON t.id=d.execution_id;
    -- Keep the live turn's reservation until its final receipt. Prior attempts add their own consumption.
    CREATE VIEW work_budget_meter AS SELECT p.* FROM work_turn_and_aux_meter p WHERE p.active OR NOT EXISTS(
      SELECT 1 FROM agent_model_attempts a WHERE a.execution_id=p.id)
      UNION ALL SELECT m.id,m.workspace_id,m.plan_id,m.task_id,m.issued_at,m.finished_at,m.status,m.usage,m.price,m.reservation,m.billed,
        false AS active,CASE WHEN t.active THEN 0 ELSE m.elapsed END AS elapsed,m.estimated_cost
      FROM agent_model_attempts a JOIN work_model_meter m ON m.id=a.id JOIN work_node_meter t ON t.id=a.execution_id
      WHERE NOT t.active OR EXISTS(SELECT 1 FROM agent_model_attempts newer WHERE newer.execution_id=a.execution_id AND newer.ordinal>a.ordinal);
    CREATE VIEW conversation_model_attempts AS SELECT a.id,a.workspace_id,j.owner_id,a.conversation_id,NULL::uuid AS execution_id,NULL::uuid AS node_id,
      j.purpose,a.ordinal,NULL::text AS provider,a.requested_model,a.actual_model,a.status,a.issued_at,a.usage,a.price,a.billed,NULL::integer AS retry_delay_ms,NULL::timestamptz AS retry_at
      FROM auxiliary_attempts a JOIN auxiliary_jobs j ON j.id=a.job_id
      UNION ALL SELECT d.id,d.workspace_id,d.owner_id,d.conversation_id,d.execution_id,d.node_id,
      CASE WHEN d.team_id IS NULL THEN 'assistant' ELSE 'employee' END,d.ordinal,d.provider,d.requested_model,d.actual_model,
      CASE WHEN d.status='running' AND d.execution_state IN('needs-review','failed','cancelled','completed') THEN 'uncertain' ELSE d.status END,
      d.issued_at,d.usage,d.price,d.billed,d.retry_delay_ms,d.retry_at FROM agent_attempt_details d;`,
  `CREATE TABLE artifact_publications(
    id uuid PRIMARY KEY, workspace_id uuid NOT NULL REFERENCES workspaces,owner_id uuid NOT NULL REFERENCES deployment_users,
    request_id uuid NOT NULL,signature text NOT NULL,source jsonb NOT NULL,source_key uuid NOT NULL,version integer NOT NULL,title text NOT NULL,
    team_id uuid REFERENCES teams,project_id uuid REFERENCES projects,target_name text NOT NULL,
    digest text NOT NULL,body text,fields jsonb NOT NULL,published_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    withdrawn_at timestamptz,withdrawal_reason text,CHECK(num_nonnulls(team_id,project_id)=1),UNIQUE(workspace_id,request_id));
   CREATE INDEX publications_directory ON artifact_publications(workspace_id,published_at DESC,id);
   CREATE INDEX publications_origin ON artifact_publications(workspace_id,source_key);
   CREATE TABLE artifact_publication_files(id uuid PRIMARY KEY,publication_id uuid NOT NULL REFERENCES artifact_publications,ordinal integer NOT NULL,
    stored_id uuid NOT NULL,title text NOT NULL,bytes bigint NOT NULL,digest text NOT NULL,UNIQUE(publication_id,ordinal));
   CREATE INDEX publication_file_retention ON artifact_publication_files(stored_id);
   CREATE INDEX execution_linked_attachments ON execution_files(execution_id,linked_at DESC,id) WHERE complete AND linked_at IS NOT NULL AND purpose->>'kind'='attachment';
   CREATE TABLE artifact_withdrawals(workspace_id uuid NOT NULL REFERENCES workspaces,request_id uuid NOT NULL,id uuid NOT NULL REFERENCES artifact_publications,
    signature text NOT NULL,PRIMARY KEY(workspace_id,request_id));`,
  `ALTER TABLE node_bindings ADD COLUMN profile jsonb;
   CREATE TABLE conversation_places(conversation_id uuid PRIMARY KEY REFERENCES conversations, revision integer NOT NULL DEFAULT 0,
     team_id uuid REFERENCES teams,environment_id uuid REFERENCES node_bindings(environment_id));
   CREATE TABLE conversation_directories(conversation_id uuid NOT NULL REFERENCES conversations, environment_id uuid NOT NULL REFERENCES node_bindings(environment_id),
     path text NOT NULL,PRIMARY KEY(conversation_id,environment_id));
   CREATE TABLE conversation_place_requests(conversation_id uuid NOT NULL REFERENCES conversations,request_id uuid NOT NULL,proof text NOT NULL,revision integer NOT NULL,
     PRIMARY KEY(conversation_id,request_id));
   ALTER TABLE executions ADD COLUMN requested_context_revision integer,ADD COLUMN place jsonb;
   CREATE INDEX work_task_conversation ON work_tasks(conversation_id);
   CREATE VIEW employee_conversation_targets AS SELECT t.conversation_id,t.team_id,e.environment_id
     FROM work_tasks t JOIN work_assignments a ON a.task_id=t.id LEFT JOIN team_environments e ON e.team_id=t.team_id;
   CREATE TABLE assistant_context_sources(execution_id uuid PRIMARY KEY REFERENCES executions, source_keys text[] NOT NULL,privacy_revision bigint NOT NULL);
   CREATE INDEX memory_version_evidence ON memory_versions USING gin(evidence jsonb_path_ops);`,
  `ALTER TABLE node_bindings ADD COLUMN control_endpoint text;`,
  `CREATE TABLE material_file_sources(
    document_id uuid PRIMARY KEY REFERENCES material_documents, workspace_id uuid NOT NULL REFERENCES workspaces,
    environment_id uuid NOT NULL REFERENCES node_bindings(environment_id), path text NOT NULL, active boolean NOT NULL DEFAULT true,
    request_id uuid NOT NULL, registration_proof text NOT NULL, first_digest text NOT NULL, observed_version text NOT NULL,
    status text NOT NULL CHECK(status IN ('current','offline','unavailable','changed','stopped')),
    checked_at timestamptz NOT NULL DEFAULT clock_timestamp(), next_check timestamptz NOT NULL DEFAULT clock_timestamp()+interval '1 minute',
    UNIQUE(workspace_id,request_id));
   CREATE UNIQUE INDEX material_file_registration ON material_file_sources(workspace_id,environment_id,path) WHERE active;
   CREATE INDEX due_material_file_sources ON material_file_sources(next_check) WHERE active;`,
  `ALTER TABLE conversations ADD COLUMN is_side boolean NOT NULL DEFAULT false;
   CREATE VIEW main_conversations AS SELECT * FROM conversations WHERE NOT is_side;
   CREATE TABLE side_chats(id uuid PRIMARY KEY REFERENCES conversations,parent_id uuid NOT NULL REFERENCES conversations,
     request_id uuid NOT NULL,proof text NOT NULL,origin jsonb NOT NULL,quote text NOT NULL,
     environment_id uuid NOT NULL REFERENCES node_bindings(environment_id),team_id uuid REFERENCES teams,employee_id uuid REFERENCES team_employees,
     position bigint GENERATED ALWAYS AS IDENTITY UNIQUE,created_at timestamptz NOT NULL DEFAULT clock_timestamp(), UNIQUE(parent_id,request_id));
   CREATE INDEX parent_side_chats ON side_chats(parent_id,position);
   CREATE TABLE side_returns(parent_id uuid NOT NULL REFERENCES conversations,request_id uuid NOT NULL,side_id uuid NOT NULL REFERENCES side_chats,
     proof text NOT NULL,message_id uuid NOT NULL UNIQUE REFERENCES conversation_messages,PRIMARY KEY(parent_id,request_id));
   CREATE OR REPLACE VIEW agent_attempt_details AS SELECT a.*,c.owner_id,c.workspace_id,c.id AS conversation_id,n.node_id,n.environment_id,n.team_id,
     e.task_id,assignment.plan_id,CASE WHEN u.id IS NULL THEN e.model_price ELSE u.price END AS price,
     e.state AS execution_state,e.review_reason,coalesce(u.employee_id,s.employee_id) AS employee_id
     FROM agent_model_attempts a JOIN executions e ON e.id=a.execution_id JOIN conversations c ON c.id=e.conversation_id
     JOIN node_bindings n ON n.node_id=e.node_id LEFT JOIN work_turns u ON u.execution_id=e.id
     LEFT JOIN work_assignments assignment ON assignment.task_id=e.task_id LEFT JOIN side_chats s ON s.id=c.id;
   CREATE OR REPLACE FUNCTION enqueue_conversation_model()RETURNS trigger LANGUAGE plpgsql AS $$
   BEGIN
     IF EXISTS(SELECT 1 FROM main_conversations c JOIN workspace_model_settings s ON s.workspace_id=c.workspace_id WHERE c.id=NEW.conversation_id AND coalesce(s.preferences->>'auxiliaryId',s.preferences->>'primaryId') IS NOT NULL
       AND (NEW.role='user' OR coalesce((s.preferences->>'suggestions')::boolean,false)))THEN
       INSERT INTO conversation_model_triggers(message_id)VALUES(NEW.id)ON CONFLICT DO NOTHING;
     END IF;
     RETURN NEW;
   END $$;
  `,
  `CREATE TABLE workbench_terminals(
     id uuid PRIMARY KEY,conversation_id uuid NOT NULL REFERENCES conversations,request_id uuid NOT NULL,proof text NOT NULL,
     node_id uuid NOT NULL REFERENCES node_bindings,environment_id uuid NOT NULL REFERENCES node_bindings(environment_id),
     directory text NOT NULL,shell text,title text,cols integer NOT NULL,rows integer NOT NULL,
     state text NOT NULL DEFAULT 'new' CHECK(state IN ('new','opened','closed')),created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
     UNIQUE(conversation_id,request_id));
   CREATE INDEX workbench_terminal_parent ON workbench_terminals(conversation_id,created_at) WHERE state<>'closed';`,
  `CREATE TABLE personal_node_enrollments(
    owner_id uuid NOT NULL REFERENCES deployment_users(id), workspace_id uuid NOT NULL REFERENCES workspaces(id),
    digest text NOT NULL, node_id uuid NOT NULL REFERENCES node_bindings(node_id), machine text NOT NULL,
    reviewed_at timestamptz NOT NULL DEFAULT clock_timestamp(), PRIMARY KEY(owner_id,workspace_id,digest));
   CREATE INDEX personal_node_reviews ON personal_node_enrollments(node_id,reviewed_at DESC);`,
  `ALTER TABLE work_handoffs ADD COLUMN final_report_id uuid REFERENCES work_report_versions;`,
  `ALTER TABLE side_chats ALTER COLUMN parent_id DROP NOT NULL,
    ADD COLUMN group_id uuid REFERENCES discussion_groups,
    ADD UNIQUE(group_id,request_id),
    ADD CHECK(num_nonnulls(parent_id,group_id)=1 AND (group_id IS NULL OR (team_id IS NULL AND employee_id IS NULL AND origin->>'kind'='message')));
   CREATE INDEX group_side_chats ON side_chats(group_id,position) WHERE group_id IS NOT NULL;
   CREATE TABLE group_side_returns(group_id uuid NOT NULL REFERENCES discussion_groups,request_id uuid NOT NULL,
     side_id uuid NOT NULL REFERENCES side_chats,proof text NOT NULL,message_id uuid NOT NULL UNIQUE,
     PRIMARY KEY(group_id,request_id),FOREIGN KEY(group_id,message_id) REFERENCES discussion_messages(group_id,id));`,
  `CREATE TABLE project_publication_rules(id uuid PRIMARY KEY,workspace_id uuid NOT NULL REFERENCES workspaces,owner_id uuid NOT NULL REFERENCES deployment_users,
     revision integer NOT NULL,project_id uuid NOT NULL REFERENCES projects,enabled boolean NOT NULL,definition jsonb NOT NULL);
   CREATE UNIQUE INDEX enabled_project_publication_target ON project_publication_rules(project_id,(definition->'target'->>'kind'),(definition->'target'->>'id')) WHERE enabled;
   CREATE TABLE project_publication_rule_versions(rule_id uuid NOT NULL REFERENCES project_publication_rules,revision integer NOT NULL,definition jsonb NOT NULL,PRIMARY KEY(rule_id,revision));
   CREATE TABLE project_publication_requests(workspace_id uuid NOT NULL REFERENCES workspaces,request_id uuid NOT NULL,signature text NOT NULL,receipt jsonb NOT NULL,PRIMARY KEY(workspace_id,request_id));
   CREATE TABLE project_publication_jobs(id uuid PRIMARY KEY DEFAULT gen_random_uuid(),rule_id uuid NOT NULL,revision integer NOT NULL,
     report_id uuid NOT NULL REFERENCES work_report_versions,state text NOT NULL DEFAULT 'pending' CHECK(state IN ('pending','failed','cancelled','completed')),
     attempts integer NOT NULL DEFAULT 0,reason text,publication_id uuid UNIQUE REFERENCES artifact_publications,updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
     created_at timestamptz NOT NULL DEFAULT clock_timestamp(),FOREIGN KEY(rule_id,revision) REFERENCES project_publication_rule_versions,UNIQUE(rule_id,report_id));
   CREATE INDEX pending_project_publications ON project_publication_jobs(created_at,id) WHERE state='pending';
   CREATE FUNCTION queue_accepted_project_publication() RETURNS trigger LANGUAGE plpgsql AS $$
   BEGIN
     INSERT INTO project_publication_jobs(rule_id,revision,report_id)
     SELECT r.id,r.revision,NEW.report_id FROM work_report_versions v JOIN work_briefs b ON b.id=v.brief_id
       JOIN project_publication_rules r ON r.project_id=b.project_id AND r.enabled
       WHERE v.id=NEW.report_id ON CONFLICT(rule_id,report_id) DO NOTHING;
     RETURN NEW;
   END $$;
   CREATE TRIGGER accepted_project_publication AFTER INSERT ON work_report_decisions FOR EACH ROW
     WHEN (NEW.decision='accept') EXECUTE FUNCTION queue_accepted_project_publication();`,
  `ALTER TABLE teams ADD COLUMN archived_at timestamptz, ADD COLUMN lifecycle_revision integer NOT NULL DEFAULT 0;
   CREATE OR REPLACE VIEW visible_teams AS SELECT * FROM teams WHERE removed_at IS NULL;
   CREATE TABLE team_archives(team_id uuid NOT NULL REFERENCES teams,revision integer NOT NULL,started_at timestamptz NOT NULL,ended_at timestamptz,
     PRIMARY KEY(team_id,revision),CHECK(ended_at IS NULL OR ended_at>=started_at));
   CREATE UNIQUE INDEX open_team_archive ON team_archives(team_id) WHERE ended_at IS NULL;
   CREATE TABLE team_lifecycle_requests(team_id uuid NOT NULL REFERENCES teams,request_id uuid NOT NULL,actor uuid NOT NULL REFERENCES deployment_users,
     signature text NOT NULL,receipt jsonb NOT NULL,created_at timestamptz NOT NULL DEFAULT clock_timestamp(),PRIMARY KEY(team_id,request_id));`,
  `ALTER TABLE platform_credentials ADD COLUMN purpose text NOT NULL DEFAULT 'binding' CHECK(purpose IN ('binding','caller-webhook'));
   CREATE VIEW bindable_credentials AS SELECT * FROM platform_credentials WHERE purpose='binding';
   CREATE TABLE employee_api_callers(
     id uuid PRIMARY KEY,workspace_id uuid NOT NULL REFERENCES workspaces,request_id uuid NOT NULL,input_digest text NOT NULL,
     name text NOT NULL,token_hash text NOT NULL UNIQUE,permissions text[] NOT NULL,
     delivery text NOT NULL CHECK(delivery IN ('direct','owner')),max_concurrent integer NOT NULL CHECK(max_concurrent BETWEEN 1 AND 4),
     webhook_url text,signing_credential uuid UNIQUE REFERENCES platform_credentials,expires_at timestamptz NOT NULL,
     revoked_at timestamptz,revision integer NOT NULL DEFAULT 1,created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
     UNIQUE(workspace_id,request_id),CHECK((webhook_url IS NULL)=(signing_credential IS NULL)));
   CREATE TABLE employee_api_grants(
     caller_id uuid NOT NULL REFERENCES employee_api_callers,employee_id uuid NOT NULL REFERENCES team_employees,
     version_id uuid NOT NULL REFERENCES team_versions,PRIMARY KEY(caller_id,employee_id));
   CREATE INDEX employee_api_workspace ON employee_api_callers(workspace_id,created_at);`,
  externalWorkSchema,
  approvalDelegationSchema,
  resourceDraftSchema,
  `CREATE TABLE workspace_owner_profiles(
    workspace_id uuid PRIMARY KEY REFERENCES workspaces,revision integer NOT NULL,basics jsonb NOT NULL);
   CREATE TABLE owner_profile_changes(
    workspace_id uuid NOT NULL REFERENCES workspaces,request_id uuid NOT NULL,signature text NOT NULL,revision integer NOT NULL,
    PRIMARY KEY(workspace_id,request_id));
   ALTER TABLE work_turns ADD COLUMN owner_basics jsonb;`,
  `CREATE TABLE team_resource_presentations(
    resource_id uuid NOT NULL REFERENCES team_resources,revision integer NOT NULL CHECK(revision>0),
    settings jsonb,created_at timestamptz NOT NULL DEFAULT clock_timestamp(),PRIMARY KEY(resource_id,revision));
   CREATE TABLE team_presentation_receipts(
    resource_id uuid NOT NULL REFERENCES team_resources,request_id uuid NOT NULL,signature text NOT NULL,revision integer NOT NULL,
    PRIMARY KEY(resource_id,request_id));`,
  `CREATE TABLE workspace_display_preferences(
    workspace_id uuid PRIMARY KEY REFERENCES workspaces, revision integer NOT NULL, preferences jsonb NOT NULL);
   CREATE TABLE display_preference_changes(
    workspace_id uuid NOT NULL REFERENCES workspaces, request_id uuid NOT NULL, signature text NOT NULL, revision integer NOT NULL,
    PRIMARY KEY(workspace_id,request_id));`,
  `ALTER TABLE conversations ADD COLUMN creation_request uuid;
   CREATE UNIQUE INDEX conversation_creation_request ON conversations(owner_id,workspace_id,creation_request) WHERE creation_request IS NOT NULL;
   CREATE VIEW directory_conversations AS SELECT c.* FROM main_conversations c WHERE NOT EXISTS(
    SELECT 1 FROM work_tasks t JOIN work_assignments a ON a.task_id=t.id WHERE t.conversation_id=c.id);`,
  `ALTER TABLE project_members ADD COLUMN membership_id uuid NOT NULL DEFAULT gen_random_uuid();
   ALTER TABLE side_returns ADD COLUMN employee_context text;
   CREATE TABLE employee_dialogues(conversation_id uuid PRIMARY KEY REFERENCES conversations,employee_id uuid NOT NULL REFERENCES team_employees,
    project_id uuid REFERENCES projects);
   CREATE INDEX employee_dialogues_by_member ON employee_dialogues(employee_id,project_id);
   CREATE TABLE employee_dialogue_requests(workspace_id uuid NOT NULL REFERENCES workspaces,request_id uuid NOT NULL,digest text NOT NULL,
    conversation_id uuid NOT NULL REFERENCES employee_dialogues,PRIMARY KEY(workspace_id,request_id));
   CREATE OR REPLACE VIEW employee_conversation_targets AS SELECT t.conversation_id,t.team_id,e.environment_id
    FROM work_tasks t JOIN work_assignments a ON a.task_id=t.id LEFT JOIN team_environments e ON e.team_id=t.team_id
    UNION ALL SELECT d.conversation_id,p.team_id,n.environment_id FROM employee_dialogues d JOIN team_employees p ON p.id=d.employee_id
    LEFT JOIN team_environments n ON n.team_id=p.team_id;
   CREATE VIEW active_employee_dialogues AS SELECT d.conversation_id FROM employee_dialogues d
    JOIN team_employees member ON member.id=d.employee_id AND member.status='active'
    JOIN visible_teams t ON t.id=member.team_id AND t.archived_at IS NULL AND NOT t.is_example
    WHERE d.project_id IS NULL OR EXISTS(SELECT 1 FROM project_members m JOIN projects p ON p.id=m.project_id
      WHERE m.employee_id=member.id AND m.project_id=d.project_id AND p.state<>'archived' AND p.workspace_id=t.workspace_id);
   CREATE TABLE employee_dialogue_inputs(execution_id uuid PRIMARY KEY REFERENCES executions,context_digest text NOT NULL,material_edit boolean NOT NULL);`,
  `ALTER TABLE work_briefs DROP CONSTRAINT work_brief_kind,
    ADD CONSTRAINT work_brief_kind CHECK((kind='project' AND project_id IS NOT NULL) OR kind='handoff' OR
      (kind IN ('external','conversation') AND project_id IS NULL));
    CREATE TABLE conversation_task_sources(
      task_id uuid PRIMARY KEY REFERENCES work_tasks,
      workspace_id uuid NOT NULL REFERENCES workspaces, request_id uuid NOT NULL,
      digest text NOT NULL, message_id uuid NOT NULL REFERENCES conversation_messages,
      UNIQUE(workspace_id,request_id));
    CREATE INDEX conversation_tasks_by_message ON conversation_task_sources(message_id,task_id);`,
  `CREATE TABLE dialogue_directory_revisions(workspace_id uuid PRIMARY KEY REFERENCES workspaces,revision integer NOT NULL DEFAULT 0);
    CREATE TABLE dialogue_folders(id uuid PRIMARY KEY,workspace_id uuid NOT NULL REFERENCES workspaces,name text NOT NULL,
      collapsed boolean NOT NULL DEFAULT false,created_at timestamptz NOT NULL DEFAULT clock_timestamp(),UNIQUE(workspace_id,name));
    CREATE TABLE dialogue_folder_entries(folder_id uuid NOT NULL REFERENCES dialogue_folders ON DELETE CASCADE,
      conversation_id uuid UNIQUE REFERENCES conversations,group_id uuid UNIQUE REFERENCES discussion_groups,CHECK(num_nonnulls(conversation_id,group_id)=1));
    CREATE INDEX dialogue_folder_members ON dialogue_folder_entries(folder_id);
    CREATE TABLE dialogue_folder_requests(workspace_id uuid NOT NULL REFERENCES workspaces,request_id uuid NOT NULL,digest text NOT NULL,
      receipt jsonb NOT NULL,PRIMARY KEY(workspace_id,request_id));`,
  `ALTER TABLE conversations ADD COLUMN owner_title text, ADD COLUMN archived_at timestamptz,
       ADD COLUMN management_revision integer NOT NULL DEFAULT 0;
    CREATE TABLE conversation_management_requests(conversation_id uuid NOT NULL REFERENCES conversations,
       request_id uuid NOT NULL,digest text NOT NULL,receipt jsonb NOT NULL,PRIMARY KEY(conversation_id,request_id));
    CREATE VIEW conversation_directory_titles AS SELECT d.id,d.owner_id,d.workspace_id,d.created_at,d.is_primary_assistant,
       v.archived_at,v.management_revision,coalesce(v.owner_title,a.content#>>'{}',first.title) AS title
       FROM directory_conversations d JOIN conversations v ON v.id=d.id
       LEFT JOIN conversation_assistance a ON a.conversation_id=d.id AND a.purpose='title'
       LEFT JOIN LATERAL(SELECT left(m.body,80) AS title FROM conversation_messages m WHERE m.conversation_id=d.id AND m.role='user' ORDER BY m.sequence LIMIT 1) first ON true;`,
  groupReplyDraftSchema,
  `CREATE TABLE workspace_market_categories(workspace_id uuid PRIMARY KEY REFERENCES workspaces,configuration jsonb NOT NULL);
    CREATE TABLE market_category_changes(workspace_id uuid NOT NULL REFERENCES workspaces,request_id uuid NOT NULL,
      signature text NOT NULL,revision integer NOT NULL,PRIMARY KEY(workspace_id,request_id));`,
  `CREATE TABLE node_component_reports(node_id uuid PRIMARY KEY REFERENCES node_bindings,
    observation_id uuid NOT NULL,received_at timestamptz NOT NULL,components jsonb NOT NULL);`,
  `ALTER TABLE work_turns ADD COLUMN skill_resources uuid[];`,
  `CREATE TABLE local_skill_editions(
     id uuid PRIMARY KEY, workspace_id uuid NOT NULL REFERENCES workspaces(id), identity_key text NOT NULL,
     version text NOT NULL, metadata jsonb NOT NULL, files jsonb NOT NULL, digest text NOT NULL,
     bytes integer NOT NULL, content_digest text, saved_at timestamptz,
     UNIQUE(workspace_id,digest), UNIQUE(workspace_id,id)
   );
   CREATE UNIQUE INDEX local_skill_identity ON local_skill_editions(workspace_id,identity_key,version) WHERE saved_at IS NOT NULL;
   CREATE TABLE local_skill_import_requests(
     workspace_id uuid NOT NULL, request_id uuid NOT NULL, edition_id uuid NOT NULL,
     PRIMARY KEY(workspace_id,request_id),
     FOREIGN KEY(workspace_id,edition_id) REFERENCES local_skill_editions(workspace_id,id)
   );`,
  `CREATE TABLE team_skill_directories(resource_id uuid PRIMARY KEY REFERENCES team_resources(id),
      edition_id uuid NOT NULL REFERENCES local_skill_editions(id));
    CREATE VIEW bound_team_skill_directories AS
      SELECT r.id AS resource_id,r.team_id,e.id AS edition_id,e.workspace_id,e.digest,e.files
      FROM team_skill_directories b JOIN team_resources r ON r.id=b.resource_id AND r.kind='skill'
      JOIN teams t ON t.id=r.team_id JOIN team_versions v ON v.id=r.version_id
      JOIN local_skill_editions e ON e.id=b.edition_id AND e.workspace_id=t.workspace_id
        AND e.saved_at IS NOT NULL AND e.digest=v.definition#>>'{definition,directory,digest}';`,
  `CREATE TABLE team_mcp_checks (
     id uuid PRIMARY KEY,sequence bigint GENERATED ALWAYS AS IDENTITY UNIQUE,workspace_id uuid NOT NULL REFERENCES workspaces,
     owner_id uuid NOT NULL,team_id uuid NOT NULL REFERENCES teams,application_id uuid NOT NULL REFERENCES team_resources,
     connection_id uuid NOT NULL REFERENCES team_accounts,node_id uuid NOT NULL REFERENCES node_bindings,
     request_id uuid NOT NULL,expires_at timestamptz NOT NULL,finished_at timestamptz,reason text,
     result_digest text,UNIQUE(workspace_id,request_id));
   CREATE INDEX team_mcp_latest ON team_mcp_checks(application_id,connection_id,node_id,sequence DESC);
   CREATE TABLE team_mcp_catalogs(
     application_id uuid PRIMARY KEY REFERENCES team_resources,connection_id uuid NOT NULL REFERENCES team_accounts,
     node_id uuid NOT NULL REFERENCES node_bindings,verified_at timestamptz NOT NULL,tools jsonb NOT NULL,changes jsonb NOT NULL);
   ALTER TABLE employee_tool_grants ADD COLUMN mcp_connection_id uuid REFERENCES team_accounts,
     ADD COLUMN mcp_node_id uuid REFERENCES node_bindings,ADD COLUMN mcp_tool_digest text;`,
  `ALTER TABLE work_action_calls ADD COLUMN mcp_lookup_grant_id uuid REFERENCES employee_tool_grants;
   CREATE OR REPLACE VIEW work_action_rights AS
    SELECT b.operation_id,
      (t.state NOT IN ('cancelled','paused') AND NOT a.owner_handles AND p.status='active' AND access.record_readable AND g.revoked_at IS NULL
       AND b.employee_id=a.employee_id AND EXISTS(SELECT 1 FROM team_resource_bindings rb WHERE rb.resource_id=b.application_id AND rb.kind='connection' AND rb.account_id=b.connection_id)
       AND EXISTS(SELECT 1 FROM team_resource_bindings rb WHERE rb.resource_id=p.resource_id AND rb.kind='account' AND rb.account_id=b.account_id)) AS may_write,
      (p.status='active' AND access.record_readable AND EXISTS(SELECT 1 FROM employee_tool_grants q WHERE q.employee_id=b.employee_id AND q.application_id=b.application_id
       AND q.account_id=b.account_id AND q.tool=b.lookup_tool AND q.revoked_at IS NULL
       AND (b.mcp_lookup_grant_id IS NULL OR (q.mcp_connection_id=b.connection_id AND q.mcp_node_id=pinned.mcp_node_id
         AND q.mcp_tool_digest=pinned.mcp_tool_digest)))) AS may_inspect
    FROM work_action_calls b JOIN work_operations o ON o.id=b.operation_id JOIN employee_tool_grants g ON g.id=o.employee_grant_id
    LEFT JOIN employee_tool_grants pinned ON pinned.id=b.mcp_lookup_grant_id
    JOIN work_assignments a ON a.task_id=b.task_id JOIN work_tasks t ON t.id=b.task_id
    JOIN team_employees p ON p.id=b.employee_id AND p.team_id=b.team_id JOIN business_record_index r ON a.record_id=r.id AND r.team_id=b.team_id
    CROSS JOIN LATERAL(SELECT EXISTS(SELECT 1 FROM business_record_grants rg WHERE rg.team_id=b.team_id AND rg.employee_id=p.id
      AND rg.record_type_id=r.record_type_id AND (rg.source_id IS NULL OR rg.source_id=r.source_id) AND rg.revoked_at IS NULL) AS record_readable) access;`,
  `CREATE TABLE team_mcp_connection_requests (
      application_id uuid NOT NULL REFERENCES team_resources,request_id uuid NOT NULL,owner_id uuid NOT NULL REFERENCES deployment_users,
      input_digest text NOT NULL,connection_id uuid REFERENCES team_accounts,PRIMARY KEY(application_id,request_id));`,
  materialLibrarySchema,
  `ALTER TABLE work_assignments ALTER COLUMN employee_id DROP NOT NULL,
     ADD COLUMN assistant_environment uuid REFERENCES node_bindings(environment_id),
     ADD COLUMN assistant_directory text,
     ADD CONSTRAINT work_assignment_handler CHECK(
       (employee_id IS NOT NULL AND assistant_environment IS NULL AND assistant_directory IS NULL) OR
       (employee_id IS NULL AND assistant_environment IS NOT NULL AND assistant_directory IS NOT NULL AND length(assistant_directory)>0
         AND brief_id IS NOT NULL AND reviewer='{"kind":"owner"}'::jsonb));
   ALTER TABLE work_turns ALTER COLUMN employee_id DROP NOT NULL,
     ADD CHECK(employee_id IS NOT NULL OR purpose='submit');
   CREATE OR REPLACE VIEW employee_conversation_targets AS
     SELECT t.conversation_id,t.team_id,e.environment_id FROM work_tasks t JOIN work_assignments a ON a.task_id=t.id
       LEFT JOIN team_environments e ON e.team_id=t.team_id WHERE a.employee_id IS NOT NULL
     UNION ALL SELECT d.conversation_id,p.team_id,n.environment_id FROM employee_dialogues d JOIN team_employees p ON p.id=d.employee_id
       LEFT JOIN team_environments n ON n.team_id=p.team_id;`,
  `ALTER TABLE work_plan_schedules ADD COLUMN forecast_due_at timestamptz NOT NULL DEFAULT 'epoch',
     ADD COLUMN forecast_claim uuid, ADD COLUMN forecast_checked_at timestamptz, ADD COLUMN forecast_times timestamptz[];
   CREATE INDEX work_plan_forecast_due ON work_plan_schedules(forecast_due_at,plan_id) WHERE enabled AND problem IS NULL;
   CREATE INDEX work_plan_latest_occurrence ON work_plan_occurrences(plan_id,scheduled_at DESC,id DESC);
   CREATE INDEX work_plan_latest_skip ON work_plan_occurrences(plan_id,scheduled_at DESC,id DESC) WHERE state='skipped';`,
  employeeProfileSchema,
  planHandoffSchema,
  employeeLifecycleSchema,
  employeeRetirementSchema,
  taskResponsibilitySchema,
  dialogueMaterialSourceSchema,
  `ALTER TABLE node_bindings ADD COLUMN local_model_origin text,
     ADD COLUMN local_model_revision integer NOT NULL DEFAULT 0 CHECK (local_model_revision >= 0);`,
  conversationAttachmentsSchema,
  conversationPlansSchema,
  localBusinessRecordsSchema,
  employeeRecordEntrySchema,
  businessChangesSchema,
  `CREATE INDEX material_usage_dialogue ON dialogue_material_sources(document_id,version,execution_id);
   CREATE INDEX material_usage_group ON discussion_attachments(document_id,version,message_id) WHERE active;
   CREATE INDEX material_usage_task ON work_material_references(document_id,version,task_id) WHERE active;
   CREATE INDEX material_usage_employee ON material_employee_grants(document_id,team_id,employee_id) WHERE access IN ('read','edit');`,
  projectMaterialSchema,
  projectMaterialAccessSchema,
  projectMaterialSearchSchema,
  `ALTER TABLE employee_dialogues ADD COLUMN include_project_memory boolean NOT NULL DEFAULT true;`,
  `ALTER TABLE executions ADD COLUMN stop_command_id uuid UNIQUE, ADD COLUMN stop_requested_at timestamptz,
     ADD COLUMN stop_receipt text, ADD COLUMN stop_next_check timestamptz;
   CREATE INDEX dialogue_stop_due ON executions(node_id,stop_next_check)
     WHERE stop_command_id IS NOT NULL AND state IN ('queued','accepted','running');`,
  groupFilesSchema,
  groupMessageInteractionsSchema,
  groupTaskSourcesSchema,
  skillProgramArtifactsSchema,
  speechRecognitionSchema,
  applicationOAuthSchema,
  employeeScriptGrantsSchema,
  groupPublicationSchema,
  'ALTER TABLE team_skill_program_artifacts RENAME TO team_resource_artifacts',
  `CREATE TABLE record_conversation_requests (
    workspace_id uuid NOT NULL REFERENCES workspaces(id), owner_id uuid NOT NULL,
    request_id uuid NOT NULL, digest text NOT NULL,
    conversation_id uuid NOT NULL REFERENCES conversations(id), PRIMARY KEY(workspace_id,owner_id,request_id)
   );`,
  extensionPermissionsSchema,
  `ALTER TABLE team_preparations ADD COLUMN resource_receipt jsonb CHECK (jsonb_typeof(resource_receipt)='array');
   CREATE INDEX team_preparation_history ON team_preparations(team_id,created_at DESC,id);`,
  `CREATE TABLE team_responsibility_choices (
    team_id uuid NOT NULL REFERENCES teams, revision integer NOT NULL CHECK(revision>0),
    request_id uuid NOT NULL, owner_id uuid NOT NULL REFERENCES deployment_users, signature text NOT NULL,
    employee_id uuid REFERENCES team_employees, employee_name text, profile_revision integer, lifecycle_revision integer,
    created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    CHECK (num_nonnulls(employee_id,employee_name,profile_revision,lifecycle_revision) IN (0,4)),
    PRIMARY KEY(team_id,revision), UNIQUE(team_id,request_id)
  );`,
  `CREATE TABLE team_name_changes (
     team_id uuid NOT NULL REFERENCES teams, revision integer NOT NULL CHECK(revision>0),
     request_id uuid NOT NULL, name text NOT NULL, owner_id uuid NOT NULL REFERENCES deployment_users,
     created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
     PRIMARY KEY(team_id,revision), UNIQUE(team_id,request_id)
   );`,
  `CREATE TABLE project_background_versions (
    project_id uuid NOT NULL REFERENCES projects, version integer NOT NULL CHECK(version>0),
    request_id uuid NOT NULL, author_id uuid NOT NULL REFERENCES deployment_users,
    body text NOT NULL, created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    PRIMARY KEY(project_id,version), UNIQUE(project_id,request_id)
  );`,
  `CREATE TABLE project_rules (
     id uuid PRIMARY KEY, project_id uuid NOT NULL REFERENCES projects,
     topic text NOT NULL, topic_key text NOT NULL, version integer NOT NULL CHECK(version>0), active boolean NOT NULL
   );
   CREATE UNIQUE INDEX project_rules_active_topic ON project_rules(project_id,topic_key) WHERE active;
   CREATE INDEX project_rules_directory ON project_rules(project_id,topic_key,id);
   CREATE TABLE project_rule_versions (
     rule_id uuid NOT NULL REFERENCES project_rules, version integer NOT NULL CHECK(version>0), body text,
     author_id uuid NOT NULL REFERENCES deployment_users, request_id uuid NOT NULL,
     created_at timestamptz NOT NULL DEFAULT now(), PRIMARY KEY(rule_id,version)
   );`,
  `CREATE INDEX business_rule_latest_fact ON business_source_facts(rule_id,position DESC)
     INCLUDE (observed_at) WHERE rule_id IS NOT NULL;`,
  `ALTER TABLE conversations ADD COLUMN assistant_mode text NOT NULL DEFAULT 'standard' CHECK (assistant_mode IN ('standard','creator')),
     ADD COLUMN initial_assistant_mode text NOT NULL DEFAULT 'standard' CHECK (initial_assistant_mode IN ('standard','creator')),
     ADD COLUMN assistant_mode_revision integer NOT NULL DEFAULT 0 CHECK (assistant_mode_revision>=0);`,
  `ALTER TABLE workspaces ADD COLUMN private_assistant_default_mode text NOT NULL DEFAULT 'standard' CHECK(private_assistant_default_mode IN ('standard','creator')),
     ADD COLUMN private_assistant_default_revision integer NOT NULL DEFAULT 0 CHECK(private_assistant_default_revision>=0);`,
  `ALTER TABLE node_bindings ADD COLUMN project_folder_revision integer NOT NULL DEFAULT 0 CHECK(project_folder_revision>=0);
   CREATE TABLE environment_project_folders(
     id uuid PRIMARY KEY, environment_id uuid NOT NULL REFERENCES node_bindings(environment_id),
     path text NOT NULL, path_digest text NOT NULL, title text NOT NULL, position bigint NOT NULL,
     UNIQUE(environment_id,path_digest));
   CREATE INDEX environment_project_folder_order ON environment_project_folders(environment_id,position,id);
   CREATE INDEX conversation_directory_environment ON conversation_directories(environment_id);
   CREATE TABLE project_folder_requests(environment_id uuid NOT NULL REFERENCES node_bindings(environment_id),
     request_id uuid NOT NULL, digest text NOT NULL, receipt jsonb NOT NULL, PRIMARY KEY(environment_id,request_id));`,
  `CREATE INDEX memory_extraction_history ON auxiliary_jobs(workspace_id,owner_id,created_at,id) WHERE purpose='memory';`,
  `ALTER TABLE discussion_groups
     ADD COLUMN purpose text NOT NULL DEFAULT '' CHECK (char_length(purpose) <= 240),
     ADD COLUMN announcement text NOT NULL DEFAULT '' CHECK (char_length(announcement) <= 4000);`,
  `ALTER TABLE conversation_messages ADD COLUMN working_files text[]
     CHECK (working_files IS NULL OR (role='assistant' AND execution_id IS NOT NULL AND cardinality(working_files)>0));`,
  `CREATE TABLE project_memory_shares (
     id uuid PRIMARY KEY, position bigint GENERATED ALWAYS AS IDENTITY UNIQUE,
     entry_id uuid NOT NULL, version integer NOT NULL, target_id uuid NOT NULL REFERENCES projects,
     updated_at timestamptz NOT NULL DEFAULT clock_timestamp(), revoked_at timestamptz,
     FOREIGN KEY (entry_id,version) REFERENCES memory_versions(entry_id,version)
   );
   CREATE UNIQUE INDEX project_memory_active_target ON project_memory_shares(entry_id,target_id) WHERE revoked_at IS NULL;
   CREATE INDEX project_memory_incoming ON project_memory_shares(target_id,position DESC);
   CREATE INDEX project_memory_outgoing ON project_memory_shares(entry_id,position DESC);`,
  `ALTER TABLE executions ADD COLUMN team_snapshot jsonb;`,
  dailyPrivateMemorySchema,
  `ALTER TABLE daily_memory_settings ADD COLUMN applied_revision integer NOT NULL DEFAULT 0,
      ADD COLUMN effective_at timestamptz NOT NULL DEFAULT clock_timestamp();
    ALTER TABLE daily_memory_choices ADD COLUMN pending_before timestamptz;
    CREATE INDEX daily_memory_pending ON daily_memory_choices(pending_before,conversation_id) WHERE pending_before IS NOT NULL;
    CREATE TABLE daily_memory_ticks(workspace_id uuid NOT NULL REFERENCES workspaces,local_day date NOT NULL,
      scheduled_at timestamptz NOT NULL,workflow_id text NOT NULL UNIQUE,run_id uuid NOT NULL,PRIMARY KEY(workspace_id,local_day));
    CREATE TABLE daily_memory_job_messages(grant_id uuid NOT NULL,message_id uuid NOT NULL REFERENCES conversation_messages,
      job_id uuid NOT NULL REFERENCES auxiliary_jobs,PRIMARY KEY(grant_id,message_id));`,
  `CREATE TABLE skill_host_identities(public_key text PRIMARY KEY);
   CREATE TABLE team_skill_hosts(
    node_id uuid PRIMARY KEY REFERENCES node_bindings, executor_key text REFERENCES skill_host_identities, revision integer NOT NULL CHECK(revision>0),
    updated_at timestamptz NOT NULL DEFAULT clock_timestamp());`,
  `CREATE TABLE team_skill_invocations(
     id uuid PRIMARY KEY, execution_id uuid NOT NULL REFERENCES executions,
     node_id uuid NOT NULL REFERENCES node_bindings, host_revision integer NOT NULL CHECK(host_revision>0),
     request_digest text NOT NULL, permit_digest text NOT NULL, claim jsonb NOT NULL,
     result_digest text, receipt_signature text, confirmed_at timestamptz,
     CHECK((result_digest IS NULL)=(receipt_signature IS NULL) AND (result_digest IS NULL)=(confirmed_at IS NULL)),
     created_at timestamptz NOT NULL DEFAULT clock_timestamp());
   CREATE INDEX team_skill_invocation_turn ON team_skill_invocations(execution_id,node_id);`,
  `ALTER TABLE team_skill_invocations ADD COLUMN source_artifact_id uuid;
   UPDATE team_skill_invocations SET source_artifact_id=(claim->'artifact'->>'id')::uuid;
   ALTER TABLE team_skill_invocations ALTER COLUMN source_artifact_id SET NOT NULL;`,
  `CREATE VIEW assigned_task_processes AS
     SELECT t.id AS task_id,t.conversation_id FROM work_tasks t JOIN work_assignments a ON a.task_id=t.id;
   CREATE OR REPLACE VIEW directory_conversations AS SELECT c.* FROM main_conversations c
     WHERE NOT EXISTS(SELECT 1 FROM assigned_task_processes p WHERE p.conversation_id=c.id);
   CREATE OR REPLACE VIEW daily_memory_candidates AS
     SELECT c.id,c.workspace_id,c.owner_id,c.title,c.is_primary_assistant AS primary_chat,c.archived_at IS NOT NULL AS archived
     FROM conversation_directory_titles c WHERE NOT EXISTS(SELECT 1 FROM employee_dialogues e WHERE e.conversation_id=c.id);
   CREATE OR REPLACE FUNCTION enqueue_conversation_model() RETURNS trigger LANGUAGE plpgsql AS $$
   BEGIN
     IF EXISTS(SELECT 1 FROM directory_conversations c JOIN workspace_model_settings s ON s.workspace_id=c.workspace_id
       WHERE c.id=NEW.conversation_id AND coalesce(s.preferences->>'auxiliaryId',s.preferences->>'primaryId') IS NOT NULL
       AND (NEW.role='user' OR coalesce((s.preferences->>'suggestions')::boolean,false))) THEN
       INSERT INTO conversation_model_triggers(message_id) VALUES(NEW.id) ON CONFLICT DO NOTHING;
     END IF;
     RETURN NEW;
   END $$;
   DELETE FROM conversation_model_triggers q USING conversation_messages m WHERE q.message_id=m.id
     AND NOT EXISTS(SELECT 1 FROM directory_conversations d WHERE d.id=m.conversation_id);`,
  `CREATE INDEX team_skill_receipts_by_installation
     ON team_skill_invocations(source_artifact_id,node_id,host_revision,confirmed_at DESC) WHERE confirmed_at IS NOT NULL;`,
  `ALTER TABLE team_application_oauth ADD COLUMN login_hint text
     CHECK (login_hint IS NULL OR (state='login-required' AND login_hint='oauth_short_token_required'));`,
  `ALTER TABLE work_turns ADD COLUMN public_settings jsonb;`,
  `ALTER TABLE team_extension_permissions RENAME TO team_environment_program_permissions;
   ALTER TABLE team_environment_program_permissions RENAME COLUMN artifact_digest TO digest;`,
  `CREATE TABLE conversation_tool_calls (
     cursor bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
     execution_id uuid NOT NULL REFERENCES executions(id) ON DELETE CASCADE,
     position integer NOT NULL CHECK (position > 0),
     group_start integer NOT NULL CHECK (group_start BETWEEN 1 AND position),
     parent_position integer CHECK (parent_position >= group_start AND parent_position < position),
     tool_name text NOT NULL, category text NOT NULL,
     state text NOT NULL CHECK (state IN ('started','succeeded','failed','unconfirmed')),
     UNIQUE (execution_id,position),
     FOREIGN KEY (execution_id,parent_position) REFERENCES conversation_tool_calls(execution_id,position)
   );`,
  `ALTER TABLE conversation_tool_calls ADD COLUMN capability_observation jsonb,
    ADD CHECK (capability_observation IS NULL OR
      (state='succeeded' AND parent_position IS NULL AND category='tools' AND tool_name='teloa_capabilities'));`,
  `CREATE TABLE team_local_mcp_checks(
     id uuid PRIMARY KEY, sequence bigint GENERATED ALWAYS AS IDENTITY UNIQUE,
     workspace_id uuid NOT NULL REFERENCES workspaces, owner_id uuid NOT NULL, team_id uuid NOT NULL REFERENCES teams,
     resource_id uuid NOT NULL REFERENCES team_resources, version_id uuid NOT NULL REFERENCES team_versions,
     node_id uuid NOT NULL REFERENCES node_bindings, host_revision integer NOT NULL, installation_id uuid NOT NULL,
     request_id uuid NOT NULL, permit jsonb NOT NULL, expires_at timestamptz NOT NULL,
     finished_at timestamptz, reason text, receipt jsonb, changes jsonb,
     UNIQUE(workspace_id,request_id),
     CHECK(receipt IS NULL OR (finished_at IS NOT NULL AND reason IS NULL AND changes IS NOT NULL)));
   CREATE INDEX team_local_mcp_edition ON team_local_mcp_checks
     (resource_id,version_id,node_id,host_revision,installation_id,sequence DESC);
   ALTER TABLE employee_tool_grants ADD COLUMN mcp_installation jsonb,
     ADD CHECK(mcp_installation IS NULL OR (mcp_connection_id IS NULL AND mcp_node_id IS NOT NULL AND mcp_tool_digest IS NOT NULL));
   CREATE VIEW current_local_mcp_catalogs AS
     SELECT DISTINCT ON (c.resource_id) c.id,c.workspace_id,c.owner_id,c.team_id,c.resource_id,c.version_id,
       c.node_id,c.installation_id,c.host_revision,c.receipt
     FROM team_local_mcp_checks c JOIN team_resources r ON r.id=c.resource_id AND r.team_id=c.team_id AND r.version_id=c.version_id
     JOIN team_versions v ON v.id=r.version_id JOIN team_resource_artifacts a ON a.resource_id=r.id AND a.version_id=v.id
       AND a.verified_at IS NOT NULL AND a.digest=v.definition#>>'{definition,program,dependencyLock,sha256}'
     JOIN team_environments e ON e.team_id=c.team_id JOIN node_bindings n ON n.node_id=c.node_id AND n.environment_id=e.environment_id
       AND n.workspace_id=c.workspace_id AND n.owner_id=c.owner_id AND n.team_id=c.team_id AND n.revoked_at IS NULL
     JOIN team_skill_hosts h ON h.node_id=n.node_id AND h.revision=c.host_revision AND h.executor_key=c.permit#>>'{claim,pin,executorKey}'
     JOIN LATERAL (SELECT request_id,level,digest FROM team_environment_program_permissions p
       WHERE p.workspace_id=c.workspace_id AND p.owner_id=c.owner_id AND p.team_id=c.team_id AND p.resource_id=r.id
       AND p.version_id=v.id AND p.node_id=n.node_id AND p.environment_id=e.environment_id ORDER BY revision DESC LIMIT 1) permission
       ON permission.level='run' AND permission.digest=v.digest AND permission.request_id=c.installation_id
     WHERE c.receipt IS NOT NULL ORDER BY c.resource_id,c.sequence DESC;`,
  `CREATE TABLE team_local_mcp_sessions (
    id uuid PRIMARY KEY,execution_id uuid NOT NULL REFERENCES executions,node_id uuid NOT NULL REFERENCES node_bindings,
    employee_id uuid NOT NULL REFERENCES team_employees,account_id uuid NOT NULL REFERENCES team_accounts,
    resource_id uuid NOT NULL REFERENCES team_resources,version_id uuid NOT NULL REFERENCES team_versions,
    host_revision integer NOT NULL,installation_revision integer NOT NULL,permit jsonb NOT NULL,
    expires_at timestamptz NOT NULL);
    CREATE INDEX local_mcp_session_scope ON team_local_mcp_sessions(execution_id,account_id,resource_id,expires_at);
    CREATE VIEW employee_local_mcp_reads AS SELECT g.id AS grant_id,g.employee_id,g.account_id,
      v.workspace_id,v.owner_id,v.team_id,v.resource_id,v.version_id,v.node_id,v.host_revision,
      p.revision AS installation_revision,edition.digest AS definition_digest,edition.definition AS resource,
      g.tool,obs.item AS observed,a.name AS account_name
      FROM current_local_mcp_catalogs v
      JOIN employee_tool_grants g ON g.application_id=v.resource_id AND g.revoked_at IS NULL AND g.mcp_node_id=v.node_id
        AND g.mcp_installation=jsonb_build_object('versionId',v.version_id,'permissionId',v.installation_id,'hostRevision',v.host_revision)
      JOIN team_versions edition ON edition.id=v.version_id
      JOIN team_environment_program_permissions p ON p.request_id=v.installation_id AND p.workspace_id=v.workspace_id
      JOIN team_accounts a ON a.id=g.account_id AND a.workspace_id=v.workspace_id AND (a.team_id IS NULL OR a.team_id=v.team_id)
      JOIN team_employees e ON e.id=g.employee_id AND e.team_id=v.team_id AND e.status='active'
      CROSS JOIN LATERAL jsonb_array_elements(v.receipt->'tools') obs(item)
      WHERE obs.item->>'name'=g.tool AND obs.item->>'digest'=g.mcp_tool_digest
        AND EXISTS(SELECT 1 FROM jsonb_array_elements(edition.definition#>'{definition,tools}') d(item)
          WHERE d.item->>'key'=g.tool AND d.item->>'action'='read');`,
  `CREATE TABLE project_removed_members (
    project_id uuid NOT NULL REFERENCES projects, employee_id uuid NOT NULL REFERENCES team_employees,
    PRIMARY KEY(project_id,employee_id)
  );`,
  `ALTER TABLE conversation_tool_calls ADD COLUMN saved_material jsonb,
    ADD CHECK (saved_material IS NULL OR (tool_name='teloa_material_revise' AND category='tools'
      AND parent_position IS NULL AND state='succeeded' AND jsonb_typeof(saved_material)='object'));`,
  // Freeze the locales in this migration so later additions cannot change an applied revision.
  ['zh-CN', 'zh-Hant', 'en', 'ja', 'ko', 'vi', 'es', 'fr', 'de', 'pt', 'zh-TW', 'zh-HK']
    .map(
      (locale) =>
        `CREATE COLLATION "teloa_roster_${locale}" (provider = icu, locale = '${locale}-u-kn-true-ks-level1', deterministic = false);`,
    )
    .join('\n'),
  `ALTER TABLE projects ADD COLUMN out_of_scope text NOT NULL DEFAULT '';`,
  `CREATE TABLE project_milestones (
     id uuid PRIMARY KEY, project_id uuid NOT NULL REFERENCES projects ON DELETE CASCADE,
     position integer NOT NULL CHECK(position>=0), title text NOT NULL, acceptance text NOT NULL,
     UNIQUE(project_id,position), UNIQUE(project_id,id)
   );
   CREATE TABLE project_milestone_tasks (
     project_id uuid NOT NULL, milestone_id uuid NOT NULL,
     task_id uuid PRIMARY KEY REFERENCES work_assignments(task_id) ON DELETE CASCADE,
     FOREIGN KEY(project_id,milestone_id) REFERENCES project_milestones(project_id,id) ON DELETE CASCADE
   );
   CREATE INDEX project_milestone_tasks_by_milestone ON project_milestone_tasks(project_id,milestone_id);`,
  `CREATE TABLE project_milestone_deliveries (
     id uuid PRIMARY KEY, project_id uuid NOT NULL REFERENCES projects ON DELETE CASCADE, milestone_id uuid NOT NULL,
     stage_id uuid, version integer NOT NULL CHECK(version>0), title text NOT NULL, body text NOT NULL,
     criteria jsonb NOT NULL, author jsonb NOT NULL, final boolean NOT NULL,
     status text NOT NULL CHECK(status IN ('submitted','accepted','returned')),
     created_at timestamptz NOT NULL DEFAULT clock_timestamp(), review jsonb,
     UNIQUE(project_id,milestone_id,version),
     FOREIGN KEY(project_id,stage_id) REFERENCES project_milestones(project_id,id),
     CHECK((stage_id IS NULL AND milestone_id=project_id) OR (stage_id IS NOT NULL AND milestone_id=stage_id)),
     CHECK((status='submitted')=(review IS NULL))
   );
   CREATE UNIQUE INDEX one_pending_milestone_delivery ON project_milestone_deliveries(project_id,milestone_id) WHERE status='submitted';
   CREATE TABLE project_milestone_delivery_reports (
     delivery_id uuid NOT NULL REFERENCES project_milestone_deliveries ON DELETE CASCADE,
     ordinal integer NOT NULL CHECK(ordinal>=0), report_id uuid NOT NULL REFERENCES work_report_versions,
     PRIMARY KEY(delivery_id,ordinal), UNIQUE(delivery_id,report_id)
   );`,
  'ALTER TABLE employee_dialogue_inputs ADD COLUMN project_milestone_tools boolean NOT NULL DEFAULT false;',
  `CREATE TABLE project_adjustments (
     id uuid PRIMARY KEY, project_id uuid NOT NULL REFERENCES projects, project_revision integer NOT NULL,
     author_id uuid NOT NULL REFERENCES team_employees, previous jsonb NOT NULL, settings jsonb NOT NULL,
     reason text NOT NULL, impact jsonb NOT NULL, status text NOT NULL CHECK(status IN ('proposed','adopted','returned')),
     created_at timestamptz NOT NULL DEFAULT clock_timestamp(), review jsonb,
     CHECK((status='proposed')=(review IS NULL))
   );
   CREATE INDEX project_adjustments_by_project ON project_adjustments(project_id,created_at DESC,id DESC);`,
  'ALTER TABLE employee_dialogue_inputs ADD COLUMN project_adjustment_tools boolean NOT NULL DEFAULT false;',
  `CREATE TABLE project_retrospectives (
     id uuid PRIMARY KEY, project_id uuid NOT NULL REFERENCES projects, project_revision integer NOT NULL,
     version integer NOT NULL CHECK(version>0), author jsonb NOT NULL, content jsonb NOT NULL,
     created_at timestamptz NOT NULL DEFAULT clock_timestamp(), UNIQUE(project_id,version)
   );`,
  'ALTER TABLE employee_dialogue_inputs ADD COLUMN project_retrospective_tools boolean NOT NULL DEFAULT false;',
  `CREATE TABLE project_retrospective_adoptions (
     id uuid PRIMARY KEY, retrospective_id uuid NOT NULL REFERENCES project_retrospectives,
     section text NOT NULL CHECK(section IN ('wentWell','rework','nextTime')),
     destination_kind text NOT NULL CHECK(destination_kind IN ('team','employee')),
     destination_id uuid NOT NULL, title text NOT NULL, result_id uuid,
     created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
     UNIQUE(retrospective_id,section,destination_kind,destination_id)
   );`,
  `CREATE TABLE employee_skill_application_accounts (
     artifact_id uuid NOT NULL REFERENCES team_resource_artifacts ON DELETE CASCADE,
     employee_id uuid NOT NULL REFERENCES team_employees,
     script text NOT NULL, application text NOT NULL, operation text NOT NULL,
     grant_id uuid NOT NULL, revision integer NOT NULL CHECK(revision>0),
     PRIMARY KEY(artifact_id,employee_id,script,application,operation)
   );`,
  `CREATE TABLE employee_skill_application_calls (
     invocation_id uuid NOT NULL REFERENCES team_skill_invocations ON DELETE CASCADE,
     position integer NOT NULL CHECK(position BETWEEN 1 AND 32),
     call_digest text NOT NULL, target_digest text NOT NULL,
     grant_id uuid NOT NULL, application_id uuid NOT NULL, account_id uuid NOT NULL,
     connection_id uuid NOT NULL, operation text NOT NULL,
     dispatched_at timestamptz, result_digest text, confirmed_at timestamptz,
     CHECK((result_digest IS NULL)=(confirmed_at IS NULL)),
     PRIMARY KEY(invocation_id,position)
   );`,
  `CREATE TABLE employee_skill_local_invocations (
     parent_id uuid NOT NULL REFERENCES team_skill_invocations ON DELETE CASCADE,
     position integer NOT NULL CHECK(position BETWEEN 1 AND 32),
     child_id uuid NOT NULL UNIQUE REFERENCES team_skill_invocations ON DELETE CASCADE,
     application text NOT NULL,
     CHECK(parent_id<>child_id),
     PRIMARY KEY(parent_id,position)
   );`,
  `ALTER TABLE project_milestone_deliveries ADD COLUMN dialogue_execution_id uuid REFERENCES executions ON DELETE SET NULL;
   CREATE INDEX project_milestone_deliveries_dialogue ON project_milestone_deliveries(dialogue_execution_id)
     WHERE dialogue_execution_id IS NOT NULL;`,
  `ALTER TABLE project_adjustments ADD COLUMN dialogue_execution_id uuid REFERENCES executions ON DELETE SET NULL;
   ALTER TABLE project_retrospectives ADD COLUMN dialogue_execution_id uuid REFERENCES executions ON DELETE SET NULL;
   CREATE INDEX project_adjustments_dialogue ON project_adjustments(dialogue_execution_id)
     WHERE dialogue_execution_id IS NOT NULL;
   CREATE INDEX project_retrospectives_dialogue ON project_retrospectives(dialogue_execution_id)
     WHERE dialogue_execution_id IS NOT NULL;`,
  `ALTER TABLE conversation_tool_calls ADD COLUMN project_receipt jsonb,
     ADD CHECK (project_receipt IS NULL OR (category='tools' AND state='succeeded'
       AND parent_position IS NULL AND jsonb_typeof(project_receipt)='object'));`,
  `ALTER TABLE work_briefs DROP CONSTRAINT work_brief_kind,
     ADD CONSTRAINT work_brief_kind CHECK((kind='project' AND project_id IS NOT NULL) OR kind='handoff' OR
       (kind IN ('external','conversation','group','manual') AND project_id IS NULL));
   CREATE TABLE work_manual_requests (
     team_id uuid NOT NULL REFERENCES teams,
     request_id uuid NOT NULL, digest text NOT NULL,
     task_id uuid NOT NULL UNIQUE REFERENCES work_assignments(task_id) ON DELETE CASCADE,
     PRIMARY KEY(team_id,request_id)
   );`,
  `ALTER TABLE team_resources ADD COLUMN plan_archived_at timestamptz,
      ADD COLUMN plan_archive_revision integer NOT NULL DEFAULT 0,
      ADD CHECK (plan_archived_at IS NULL OR (kind='plan' AND NOT enabled));
   CREATE TABLE work_plan_archive_requests (
     plan_id uuid NOT NULL REFERENCES team_resources ON DELETE CASCADE,
     request_id uuid NOT NULL, digest text NOT NULL, receipt jsonb NOT NULL,
     PRIMARY KEY(plan_id,request_id)
   );`,
  `ALTER TABLE conversation_messages ADD COLUMN copied_from uuid REFERENCES conversation_messages ON DELETE SET NULL;
   CREATE INDEX conversation_message_copy_source ON conversation_messages(copied_from) WHERE copied_from IS NOT NULL;
   DROP TRIGGER conversation_auxiliary_after_message ON conversation_messages;
   CREATE TRIGGER conversation_auxiliary_after_message AFTER INSERT ON conversation_messages
     FOR EACH ROW WHEN (NEW.copied_from IS NULL) EXECUTE FUNCTION enqueue_conversation_model();
   CREATE TABLE conversation_copy_requests (
      source_conversation_id uuid NOT NULL REFERENCES conversations ON DELETE CASCADE,
      request_id uuid NOT NULL, conversation_id uuid NOT NULL UNIQUE REFERENCES conversations ON DELETE CASCADE,
      PRIMARY KEY(source_conversation_id, request_id)
   );`,
  `CREATE TABLE project_private_conversation_links (
      project_id uuid NOT NULL REFERENCES projects ON DELETE CASCADE,
      conversation_id uuid NOT NULL REFERENCES conversations ON DELETE CASCADE,
      PRIMARY KEY(project_id,conversation_id)
   );`,
  `CREATE TABLE project_group_links (
      project_id uuid NOT NULL REFERENCES projects ON DELETE CASCADE,
      group_id uuid NOT NULL REFERENCES discussion_groups ON DELETE CASCADE,
      PRIMARY KEY(project_id,group_id)
   );
   CREATE INDEX group_linked_projects ON project_group_links(group_id,project_id);`,
  `ALTER TABLE executions DROP CONSTRAINT executions_input_id_key,
     ADD COLUMN continuation_of uuid UNIQUE REFERENCES executions;
   CREATE UNIQUE INDEX original_execution_per_input ON executions(input_id) WHERE continuation_of IS NULL;`,
  `CREATE TABLE discussion_task_batches (
     workspace_id uuid NOT NULL REFERENCES workspaces,request_id uuid NOT NULL,
     group_id uuid NOT NULL,message_id uuid NOT NULL,digest text NOT NULL,receipt jsonb NOT NULL,
     PRIMARY KEY(workspace_id,request_id),
     FOREIGN KEY(group_id,message_id) REFERENCES discussion_messages(group_id,id)
   );`,
  `CREATE TABLE conversation_task_batches (
     workspace_id uuid NOT NULL REFERENCES workspaces,request_id uuid NOT NULL,
     message_id uuid NOT NULL REFERENCES conversation_messages,digest text NOT NULL,receipt jsonb NOT NULL,
     PRIMARY KEY(workspace_id,request_id)
   );`,
  `CREATE TABLE conversation_plan_actions (
     workspace_id uuid NOT NULL REFERENCES workspaces,request_id uuid NOT NULL,
     message_id uuid NOT NULL REFERENCES conversation_messages,plan_id uuid NOT NULL REFERENCES team_resources,
     position bigint GENERATED ALWAYS AS IDENTITY,digest text NOT NULL,receipt jsonb NOT NULL,
     PRIMARY KEY(workspace_id,request_id)
   );
   CREATE INDEX conversation_plan_action_history ON conversation_plan_actions(message_id,plan_id,position DESC);`,
  `CREATE TABLE task_dialogue_drafts (
     id uuid PRIMARY KEY,workspace_id uuid NOT NULL REFERENCES workspaces,
     conversation_id uuid NOT NULL REFERENCES conversations,task_id uuid NOT NULL REFERENCES work_tasks,
     request_id uuid NOT NULL,fields text[] NOT NULL,digest text NOT NULL,
     UNIQUE(workspace_id,request_id)
   );
   ALTER TABLE executions ADD COLUMN task_draft_ids uuid[] NOT NULL DEFAULT '{}';`,
  `ALTER TABLE team_resources ADD COLUMN skill_detached_at timestamptz,
     ADD CONSTRAINT detached_skill_kind CHECK(skill_detached_at IS NULL OR kind='skill');
   CREATE TABLE team_skill_detach_requests (
     resource_id uuid NOT NULL REFERENCES team_resources, request_id uuid NOT NULL,
     version_id uuid NOT NULL REFERENCES team_versions, detached_at timestamptz NOT NULL,
     PRIMARY KEY(resource_id,request_id)
   );`,
  `CREATE TABLE task_environment_copy_requests (
     workspace_id uuid NOT NULL REFERENCES workspaces,request_id uuid NOT NULL,
     source_task_id uuid NOT NULL REFERENCES work_assignments(task_id),
     task_id uuid NOT NULL UNIQUE REFERENCES work_assignments(task_id),digest text NOT NULL,
     PRIMARY KEY(workspace_id,request_id)
   );`,
  `ALTER TABLE work_assignments ADD COLUMN employee_environment uuid, ADD COLUMN employee_directory text;
   INSERT INTO team_environments(team_id,environment_id)
     SELECT DISTINCT team_id,gen_random_uuid() FROM work_assignments WHERE employee_id IS NOT NULL
   ON CONFLICT(team_id) DO NOTHING;
   UPDATE work_assignments a SET employee_environment=COALESCE(first.environment_id,e.environment_id),
     employee_directory=COALESCE(first.directory,n.profile->>'directory')
   FROM work_assignments x JOIN team_environments e ON e.team_id=x.team_id
   LEFT JOIN LATERAL (
     SELECT run.requested_environment AS environment_id,run.place->>'directory' AS directory
     FROM executions run JOIN conversation_messages m ON m.id=run.input_id
     WHERE run.task_id=x.task_id AND run.requested_environment IS NOT NULL
     ORDER BY m.sequence,run.id LIMIT 1
   ) first ON true
   LEFT JOIN node_bindings n ON n.environment_id=COALESCE(first.environment_id,e.environment_id)
   WHERE a.task_id=x.task_id AND a.employee_id IS NOT NULL;
   CREATE TABLE work_review_places (
     task_id uuid NOT NULL REFERENCES work_assignments(task_id),team_id uuid NOT NULL REFERENCES teams,
     environment_id uuid NOT NULL,directory text,PRIMARY KEY(task_id,team_id)
   );
   INSERT INTO team_environments(team_id,environment_id)
   SELECT DISTINCT u.team_id,gen_random_uuid() FROM work_turns u JOIN work_assignments a ON a.task_id=u.task_id
   WHERE u.purpose='review' AND u.team_id<>a.team_id ON CONFLICT(team_id) DO NOTHING;
   INSERT INTO work_review_places(task_id,team_id,environment_id,directory)
   SELECT DISTINCT ON (u.task_id,u.team_id) u.task_id,u.team_id,
     COALESCE(run.requested_environment,team.environment_id),COALESCE(run.place->>'directory',n.profile->>'directory')
   FROM work_turns u JOIN work_assignments a ON a.task_id=u.task_id JOIN team_environments team ON team.team_id=u.team_id
   LEFT JOIN executions run ON run.id=u.execution_id
   LEFT JOIN node_bindings n ON n.environment_id=COALESCE(run.requested_environment,team.environment_id)
   WHERE u.purpose='review' AND u.team_id<>a.team_id
   ORDER BY u.task_id,u.team_id,(run.id IS NULL),u.created_at,u.id;`,
  `CREATE TABLE project_creation_sources(
     project_id uuid PRIMARY KEY REFERENCES projects,conversation_id uuid NOT NULL REFERENCES conversations,
     message_id uuid NOT NULL REFERENCES conversation_messages,title text NOT NULL,
     UNIQUE(conversation_id,message_id)
   );`,
  `CREATE TABLE dialogue_tool_grant_requests(
     workspace_id uuid NOT NULL REFERENCES workspaces,conversation_id uuid NOT NULL REFERENCES conversations,
     message_id uuid NOT NULL REFERENCES conversation_messages,request_id uuid NOT NULL,receipt jsonb NOT NULL,
     PRIMARY KEY(workspace_id,request_id),UNIQUE(conversation_id,message_id)
   );`,
  `CREATE TABLE employee_forward_requests(
     workspace_id uuid NOT NULL REFERENCES workspaces,request_id uuid NOT NULL,
     source_id uuid NOT NULL REFERENCES conversations,destination_id uuid NOT NULL REFERENCES employee_dialogues(conversation_id),
     team_id uuid NOT NULL REFERENCES teams,employee_id uuid NOT NULL REFERENCES team_employees,
     proof text NOT NULL,attachment_ids uuid[] NOT NULL,
     PRIMARY KEY(workspace_id,request_id)
   );`,
  `CREATE TABLE application_connection_grants(
     grant_id uuid NOT NULL REFERENCES employee_tool_grants,
     connection_id uuid NOT NULL REFERENCES team_accounts,
     PRIMARY KEY(grant_id,connection_id)
   );
   CREATE TABLE project_application_connections(
     project_id uuid NOT NULL REFERENCES projects ON DELETE CASCADE,
     team_id uuid NOT NULL REFERENCES teams,
     application_id uuid NOT NULL REFERENCES team_resources,
     connection_id uuid NOT NULL REFERENCES team_accounts,
     PRIMARY KEY(project_id,team_id,application_id)
   );
   CREATE TABLE dialogue_application_connections(
     execution_id uuid NOT NULL REFERENCES executions ON DELETE CASCADE,
     application_id uuid NOT NULL REFERENCES team_resources,
     connection_id uuid NOT NULL REFERENCES team_accounts,
     explicit boolean NOT NULL,
     PRIMARY KEY(execution_id,application_id)
   );
   CREATE TABLE assignment_application_connections(
     task_id uuid NOT NULL REFERENCES work_assignments ON DELETE CASCADE,
     application_id uuid NOT NULL REFERENCES team_resources,
     connection_id uuid NOT NULL REFERENCES team_accounts,
     PRIMARY KEY(task_id,application_id)
   );
   ALTER TABLE work_action_calls ADD COLUMN alternate_connection boolean NOT NULL DEFAULT false;
   ALTER TABLE team_mcp_checks ADD COLUMN explicit_connection boolean NOT NULL DEFAULT false;
   ALTER TABLE team_mcp_catalogs DROP CONSTRAINT team_mcp_catalogs_pkey,
     ADD PRIMARY KEY(application_id,connection_id);
   CREATE VIEW active_application_connection_grants AS
     SELECT c.grant_id,c.connection_id FROM application_connection_grants c JOIN employee_tool_grants g ON g.id=c.grant_id
       JOIN team_resources app ON app.id=g.application_id
     WHERE g.revoked_at IS NULL AND (g.mcp_node_id IS NULL OR EXISTS(
       SELECT 1 FROM team_mcp_catalogs m JOIN team_environments e ON e.team_id=app.team_id
       JOIN node_bindings n ON n.environment_id=e.environment_id AND n.node_id=m.node_id AND n.revoked_at IS NULL
       CROSS JOIN LATERAL jsonb_array_elements(m.tools) entry(tool)
       WHERE m.application_id=app.id AND m.connection_id=c.connection_id AND m.node_id=g.mcp_node_id
         AND entry.tool->>'name'=g.tool AND entry.tool->>'digest'=g.mcp_tool_digest
     ));
   CREATE OR REPLACE VIEW work_action_rights AS
    SELECT b.operation_id,
      (t.state NOT IN ('cancelled','paused') AND NOT a.owner_handles AND p.status='active' AND access.record_readable AND g.revoked_at IS NULL
       AND b.employee_id=a.employee_id AND (
         (NOT b.alternate_connection AND EXISTS(SELECT 1 FROM team_resource_bindings rb WHERE rb.resource_id=b.application_id AND rb.kind='connection' AND rb.account_id=b.connection_id))
         OR (b.alternate_connection AND EXISTS(SELECT 1 FROM active_application_connection_grants c WHERE c.grant_id=g.id AND c.connection_id=b.connection_id))
       )
       AND EXISTS(SELECT 1 FROM team_resource_bindings rb WHERE rb.resource_id=p.resource_id AND rb.kind='account' AND rb.account_id=b.account_id)) AS may_write,
      (p.status='active' AND access.record_readable AND EXISTS(SELECT 1 FROM employee_tool_grants q WHERE q.employee_id=b.employee_id AND q.application_id=b.application_id
       AND q.account_id=b.account_id AND q.tool=b.lookup_tool AND q.revoked_at IS NULL
       AND (NOT b.alternate_connection OR EXISTS(SELECT 1 FROM active_application_connection_grants c WHERE c.grant_id=q.id AND c.connection_id=b.connection_id))
       AND (b.mcp_lookup_grant_id IS NULL OR ((q.mcp_connection_id=b.connection_id OR b.alternate_connection) AND q.mcp_node_id=pinned.mcp_node_id
         AND q.mcp_tool_digest=pinned.mcp_tool_digest)))) AS may_inspect
    FROM work_action_calls b JOIN work_operations o ON o.id=b.operation_id JOIN employee_tool_grants g ON g.id=o.employee_grant_id
    LEFT JOIN employee_tool_grants pinned ON pinned.id=b.mcp_lookup_grant_id
    JOIN work_assignments a ON a.task_id=b.task_id JOIN work_tasks t ON t.id=b.task_id
    JOIN team_employees p ON p.id=b.employee_id AND p.team_id=b.team_id JOIN business_record_index r ON a.record_id=r.id AND r.team_id=b.team_id
    CROSS JOIN LATERAL(SELECT EXISTS(SELECT 1 FROM business_record_grants rg WHERE rg.team_id=b.team_id AND rg.employee_id=p.id
      AND rg.record_type_id=r.record_type_id AND (rg.source_id IS NULL OR rg.source_id=r.source_id) AND rg.revoked_at IS NULL) AS record_readable) access;`,
  `ALTER TABLE teams DROP CONSTRAINT teams_check1,
     ADD CONSTRAINT team_removal_requires_archive CHECK(removed_at IS NULL OR is_example OR (NOT is_general AND archived_at IS NOT NULL));
   CREATE TABLE team_purge_requests(
    team_id uuid NOT NULL REFERENCES teams,workspace_id uuid NOT NULL REFERENCES workspaces,
    owner_id uuid NOT NULL REFERENCES deployment_users,request_id uuid NOT NULL,
    signature text NOT NULL,receipt jsonb NOT NULL,PRIMARY KEY(team_id,request_id));
   CREATE TABLE team_purged_files (id uuid PRIMARY KEY);
   CREATE TABLE team_purged_schedules (id text PRIMARY KEY);`,
  `ALTER TABLE platform_credentials ADD COLUMN material_kind text NOT NULL DEFAULT 'key' CHECK(material_kind IN ('key','aws','headers')),
     ADD COLUMN field_names text[] NOT NULL DEFAULT '{}';
   CREATE OR REPLACE VIEW bindable_credentials AS SELECT * FROM platform_credentials WHERE purpose='binding';`,
  `ALTER TABLE conversations ADD COLUMN composer_model_id uuid REFERENCES team_accounts(id),
    ADD COLUMN composer_model_revision integer NOT NULL DEFAULT 0;`,
  `ALTER TABLE team_accounts ADD COLUMN model_profile uuid, ADD COLUMN model_position integer NOT NULL DEFAULT 0,
     ADD COLUMN profile_name text, ADD COLUMN profile_revision integer NOT NULL DEFAULT 1, ADD COLUMN inherits_catalog boolean NOT NULL DEFAULT false;
   CREATE INDEX team_model_profile ON team_accounts(workspace_id,coalesce(model_profile,id)) WHERE kind='model';
   ALTER TABLE conversations ADD COLUMN composer_effort text, ADD COLUMN composer_effort_model uuid, ADD COLUMN composer_team_enabled boolean NOT NULL DEFAULT true;
   ALTER TABLE executions ADD COLUMN composer_effort text, ADD COLUMN composer_team_enabled boolean NOT NULL DEFAULT true;
   ALTER TABLE auxiliary_attempts ADD COLUMN retry_policy jsonb;
   ALTER TABLE platform_credentials ADD COLUMN model_profile uuid, ADD UNIQUE(workspace_id,model_profile);
   CREATE OR REPLACE VIEW bindable_credentials AS SELECT * FROM platform_credentials WHERE purpose='binding';`,
  `ALTER TABLE node_component_reports ADD COLUMN plugin_observation_id uuid, ADD COLUMN plugins_at timestamptz, ADD COLUMN plugins jsonb;`,
  `ALTER TABLE conversation_copy_requests ADD COLUMN before_message_id uuid REFERENCES conversation_messages(id);`,
  `ALTER TABLE executions ADD COLUMN requested_file_review boolean NOT NULL DEFAULT false;
   UPDATE executions e SET requested_file_review=true WHERE EXISTS(
     SELECT 1 FROM execution_commands cmd WHERE cmd.execution_id=e.id AND cmd.payload @> '{"reviewFiles":true}');`,
  `ALTER TABLE conversation_copy_requests ADD COLUMN through_message_id uuid REFERENCES conversation_messages(id),
     ADD CHECK(num_nonnulls(before_message_id,through_message_id)<=1);
   ALTER TABLE conversations ADD COLUMN directory_pinned boolean NOT NULL DEFAULT false,
     ADD CHECK(NOT directory_pinned OR archived_at IS NULL);`,
  `ALTER TABLE conversations ADD COLUMN deleted_at timestamptz,
     ADD CHECK(deleted_at IS NULL OR (archived_at IS NOT NULL AND NOT is_primary_assistant));
   CREATE OR REPLACE VIEW main_conversations AS
     SELECT id,owner_id,workspace_id,created_at,is_primary_assistant,is_side
     FROM conversations WHERE NOT is_side AND deleted_at IS NULL;`,
  materialEmbeddingSchema,
]

export const businessSchemaVersion = migrations.length

export async function migrate(client: PoolClient) {
  // A second platform starting against the same empty database waits for the whole migration.
  await client.query('SELECT pg_advisory_xact_lock(1834771601, 1)')
  await client.query(
    'CREATE TABLE IF NOT EXISTS teloa_migrations (version integer PRIMARY KEY, applied_at timestamptz NOT NULL DEFAULT now())',
  )
  const { rows } = await client.query<{ version: number }>(
    'SELECT version FROM teloa_migrations ORDER BY version',
  )
  if (rows.some((row, index) => row.version !== index + 1) || rows.length > businessSchemaVersion)
    throw new Error('Unsupported Teloa database schema')
  for (let index = rows.length; index < businessSchemaVersion; index++) {
    await client.query(migrations[index]!)
    await client.query('INSERT INTO teloa_migrations(version) VALUES ($1)', [index + 1])
  }
}
