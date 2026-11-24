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

export const employeeRetirementSchema = `
  CREATE TABLE employee_retirements (
    employee_id uuid PRIMARY KEY REFERENCES team_employees, request_id uuid NOT NULL,
    owner_id uuid NOT NULL REFERENCES deployment_users, expected_revision integer NOT NULL CHECK(expected_revision>=0),
    confirmed_name text NOT NULL, reason text NOT NULL, requested_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    checked_at timestamptz NOT NULL DEFAULT clock_timestamp(), completed_at timestamptz,
    UNIQUE(employee_id,request_id)
  );
  ALTER TABLE team_employees ADD COLUMN retirement_request uuid,
    ADD FOREIGN KEY(id,retirement_request) REFERENCES employee_retirements(employee_id,request_id);
  CREATE INDEX pending_employee_retirements ON employee_retirements(checked_at,employee_id) WHERE completed_at IS NULL;
`
