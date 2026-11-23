export const approvalDelegationSchema = `
  CREATE TABLE reviewed_application_tools(
    id uuid PRIMARY KEY,application_digest text NOT NULL,action_digest text NOT NULL,tool text NOT NULL,
    endpoint text NOT NULL,basis text NOT NULL,effect text NOT NULL CHECK(effect IN ('internal-draft','reversible-annotation')),
    valid_until timestamptz NOT NULL,withdrawn_at timestamptz);
  CREATE UNIQUE INDEX reviewed_application_targets ON reviewed_application_tools(application_digest,action_digest,tool,endpoint) WHERE withdrawn_at IS NULL;
  CREATE TABLE reviewed_tool_catalog(singleton boolean PRIMARY KEY CHECK(singleton),revision integer NOT NULL,digest text NOT NULL);
  CREATE TABLE approval_delegations(
    id uuid PRIMARY KEY,owner_id uuid NOT NULL REFERENCES deployment_users,workspace_id uuid NOT NULL REFERENCES workspaces,
    anchor uuid NOT NULL REFERENCES work_operations,assessment_id uuid NOT NULL REFERENCES reviewed_application_tools,
    object_kind text NOT NULL CHECK(object_kind IN ('record','source')),object_id uuid NOT NULL,
    criteria text NOT NULL,expires_at timestamptz NOT NULL,revoked_at timestamptz,
    request_id uuid NOT NULL,signature text NOT NULL,created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    UNIQUE(workspace_id,request_id));
  CREATE INDEX active_approval_delegations ON approval_delegations(workspace_id,object_id) WHERE revoked_at IS NULL;
  CREATE TABLE delegated_tool_reviews(
    approval_id uuid PRIMARY KEY REFERENCES work_approvals,rule_id uuid NOT NULL REFERENCES approval_delegations,
    digest text NOT NULL,conversation_id uuid NOT NULL UNIQUE REFERENCES conversations,assistant_environment uuid REFERENCES node_bindings(environment_id),
    state text NOT NULL DEFAULT 'queued' CHECK(state IN ('queued','reviewing','approved','rejected','referred','superseded')),
    reason text,created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    deadline timestamptz NOT NULL DEFAULT (clock_timestamp()+interval '3 minutes'),finished_at timestamptz);
  CREATE INDEX pending_delegated_reviews ON delegated_tool_reviews(created_at) WHERE state IN ('queued','reviewing');
  ALTER TABLE approval_decisions DROP CONSTRAINT approval_decisions_approval_id_decision_key, ALTER COLUMN actor_id DROP NOT NULL,
    ADD COLUMN delegated_rule uuid REFERENCES approval_delegations,
    ADD CONSTRAINT approval_decision_actor CHECK(num_nonnulls(actor_id,delegated_rule)=1);
  ALTER TABLE work_approvals ADD COLUMN delegated_rule uuid REFERENCES approval_delegations;

  CREATE VIEW delegable_operations AS
    SELECT b.operation_id,b.team_id,b.employee_id,b.action_version,b.application_version,b.connection_id,b.account_id,
      g.id AS grant_id,o.environment_id,a.owner_id,c.workspace_id,r.id AS record_id,r.source_id,cap.id AS assessment_id
    FROM work_action_calls b JOIN work_operations o ON o.id=b.operation_id JOIN work_approvals a ON a.operation_id=o.id
    JOIN executions e ON e.id=o.execution_id JOIN conversations c ON c.id=e.conversation_id
    JOIN team_versions app ON app.id=b.application_version JOIN team_versions action ON action.id=b.action_version
    JOIN team_resources ar ON ar.id=b.application_id AND ar.version_id=b.application_version
    JOIN team_resources br ON br.id=b.action_id AND br.version_id=b.action_version
    JOIN team_accounts connection ON connection.id=b.connection_id
    JOIN reviewed_application_tools cap ON cap.application_digest=app.digest AND cap.action_digest=action.digest
      AND cap.tool=o.identity->>'action' AND cap.endpoint=connection.settings->>'url' AND cap.withdrawn_at IS NULL AND cap.valid_until>clock_timestamp()
    JOIN employee_tool_grants g ON g.id=o.employee_grant_id AND g.revoked_at IS NULL
    JOIN business_record_index r ON r.id=(b.source->>'recordId')::uuid AND r.team_id=b.team_id
    WHERE b.origin->>'kind'='employee' AND b.origin->>'id'=b.employee_id::text AND action.definition->'definition'->>'reviewer'='delegated-with-mandate';
  CREATE VIEW approval_delegation_targets AS
    SELECT candidate.operation_id,d.id AS rule_id,d.object_id,d.object_kind,candidate.record_id,candidate.source_id,anchor.source_id AS rule_source
    FROM approval_delegations d JOIN delegable_operations anchor ON anchor.operation_id=d.anchor AND anchor.assessment_id=d.assessment_id
    JOIN delegable_operations candidate ON
      (candidate.owner_id,candidate.workspace_id,candidate.team_id,candidate.employee_id,candidate.action_version,candidate.application_version,
       candidate.connection_id,candidate.account_id,candidate.grant_id,candidate.environment_id,candidate.assessment_id)=
      (anchor.owner_id,anchor.workspace_id,anchor.team_id,anchor.employee_id,anchor.action_version,anchor.application_version,
       anchor.connection_id,anchor.account_id,anchor.grant_id,anchor.environment_id,anchor.assessment_id)
    WHERE d.owner_id=candidate.owner_id AND d.workspace_id=candidate.workspace_id AND d.revoked_at IS NULL AND d.expires_at>clock_timestamp();
  CREATE VIEW matching_approval_delegations AS SELECT operation_id,rule_id FROM approval_delegation_targets
    WHERE object_id=CASE WHEN object_kind='record' THEN record_id ELSE source_id END;
  CREATE VIEW active_review_inputs AS
    SELECT j.conversation_id,j.approval_id,j.assistant_environment FROM delegated_tool_reviews j
    JOIN work_approvals a ON a.id=j.approval_id JOIN work_operations o ON o.id=a.operation_id AND o.digest=j.digest
    JOIN matching_approval_delegations m ON m.operation_id=o.id AND m.rule_id=j.rule_id
    JOIN work_action_rights rights ON rights.operation_id=o.id AND rights.may_write AND rights.may_inspect
    JOIN conversations c ON c.id=j.conversation_id JOIN workspaces w ON w.id=c.workspace_id AND NOT w.background_paused
    WHERE j.state='reviewing' AND j.deadline>clock_timestamp() AND a.state='pending' AND a.expires_at>clock_timestamp();
`
