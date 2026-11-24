export const employeeLifecycleSchema = `
  ALTER TABLE team_employees ADD COLUMN lifecycle_revision integer NOT NULL DEFAULT 0 CHECK (lifecycle_revision >= 0);
  CREATE TABLE employee_lifecycle_requests (
    employee_id uuid NOT NULL REFERENCES team_employees, revision integer NOT NULL CHECK (revision > 0),
    request_id uuid NOT NULL, owner_id uuid NOT NULL REFERENCES deployment_users,
    status text NOT NULL CHECK (status IN ('active','paused')),
    reason text NOT NULL, changed_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    PRIMARY KEY (employee_id, revision), UNIQUE (employee_id, request_id)
  );
`
