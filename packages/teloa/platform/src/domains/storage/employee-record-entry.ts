export const employeeRecordEntrySchema = `
  CREATE TABLE business_entry_grants (
    id uuid PRIMARY KEY, team_id uuid NOT NULL REFERENCES teams, employee_id uuid NOT NULL REFERENCES team_employees,
    record_type_id uuid NOT NULL REFERENCES team_resources, request_id uuid NOT NULL, revision integer NOT NULL CHECK(revision>0),
    enabled boolean NOT NULL, decided_by uuid NOT NULL REFERENCES deployment_users, decided_at timestamptz NOT NULL DEFAULT now(),
    UNIQUE(team_id,employee_id,request_id), UNIQUE(team_id,employee_id,record_type_id,revision)
  );
  CREATE TABLE business_employee_entry_keys (
    task_id uuid NOT NULL REFERENCES work_assignments, entry_key text NOT NULL, request_id uuid NOT NULL UNIQUE,
    PRIMARY KEY(task_id,entry_key)
  );
  ALTER TABLE work_turns ADD COLUMN record_entry_grants uuid[];
  ALTER TABLE business_source_facts DROP CONSTRAINT business_fact_origin,
    ADD COLUMN author_employee_id uuid REFERENCES team_employees,
    ADD COLUMN actor_task uuid REFERENCES work_assignments,
    ADD COLUMN actor_turn uuid REFERENCES work_turns,
    ADD CONSTRAINT business_fact_origin CHECK (num_nonnulls(rule_id,author_user_id,author_employee_id)=1),
    ADD CHECK ((author_employee_id IS NULL)=(actor_task IS NULL) AND (actor_task IS NULL)=(actor_turn IS NULL));`
