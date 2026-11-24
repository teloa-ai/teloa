export const businessChangesSchema = `
  CREATE TABLE business_changes (
    id uuid PRIMARY KEY, team_id uuid NOT NULL REFERENCES teams, task_id uuid NOT NULL REFERENCES work_assignments,
    employee_id uuid NOT NULL REFERENCES team_employees, draft_key text NOT NULL,
    revision integer NOT NULL DEFAULT 0, state text NOT NULL DEFAULT 'draft' CHECK (state IN ('draft','submitted','adopted','rejected','expired')),
    submitted_revision integer, decided_by uuid REFERENCES deployment_users, decided_at timestamptz, results jsonb,
    created_at timestamptz NOT NULL DEFAULT clock_timestamp(), UNIQUE(task_id,employee_id,draft_key)
  );
  CREATE INDEX business_changes_team ON business_changes(team_id,created_at DESC,id);
  CREATE TABLE business_change_editions (
    change_id uuid NOT NULL REFERENCES business_changes, revision integer NOT NULL CHECK(revision>0),
    turn_id uuid NOT NULL REFERENCES work_turns, signature text NOT NULL, digest text NOT NULL, title text NOT NULL,
    edits jsonb NOT NULL, PRIMARY KEY(change_id,revision)
  );
  CREATE TABLE business_change_targets (
    change_id uuid NOT NULL, revision integer NOT NULL, record_id uuid NOT NULL REFERENCES business_record_index,
    base_fact uuid NOT NULL REFERENCES business_source_facts, record_type uuid NOT NULL REFERENCES team_resources,
    definition_version uuid NOT NULL REFERENCES team_versions, PRIMARY KEY(change_id,revision,record_id),
    FOREIGN KEY(change_id,revision) REFERENCES business_change_editions
  );
  CREATE INDEX business_change_targets_record ON business_change_targets(record_id);
  CREATE TABLE business_change_decisions (
    change_id uuid NOT NULL REFERENCES business_changes, request_id uuid NOT NULL, signature text NOT NULL, receipt jsonb NOT NULL,
    PRIMARY KEY(change_id,request_id)
  );
  ALTER TABLE business_source_facts ADD COLUMN adopted_change uuid REFERENCES business_changes,
    ADD CHECK (adopted_change IS NULL OR author_user_id IS NOT NULL);
  ALTER TABLE work_turns ADD COLUMN record_change_grants uuid[];`
