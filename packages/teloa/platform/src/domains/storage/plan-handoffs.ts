export const planHandoffSchema = `
  CREATE TABLE work_plan_handoffs (
    plan_id uuid NOT NULL REFERENCES team_resources, revision integer NOT NULL CHECK (revision>0),
    request_id uuid NOT NULL, owner_id uuid NOT NULL REFERENCES deployment_users,
    previous_employee uuid NOT NULL REFERENCES team_employees, employee_id uuid NOT NULL REFERENCES team_employees,
    note text NOT NULL, changed_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    PRIMARY KEY(plan_id,revision), UNIQUE(plan_id,request_id), CHECK(previous_employee<>employee_id)
  );
  CREATE VIEW team_plan_assignees AS
    SELECT r.id AS plan_id,r.team_id,e.id AS employee_id,e.resource_id,e.name,coalesce(h.revision,0) AS revision,h.changed_at
    FROM team_resources r JOIN team_versions v ON v.id=r.version_id
    LEFT JOIN LATERAL (SELECT revision,employee_id,changed_at FROM work_plan_handoffs
      WHERE plan_id=r.id ORDER BY revision DESC LIMIT 1) h ON true
    LEFT JOIN LATERAL (SELECT original.id FROM jsonb_array_elements(v.definition->'dependencies') ref
      JOIN team_versions edition ON (edition.source,edition.kind,edition.resource_key,edition.version)=
        (ref->'resource'->>'source',ref->'resource'->>'kind',ref->'resource'->>'key',ref->'resource'->>'version')
      JOIN team_resources adopted ON adopted.team_id=r.team_id AND adopted.version_id=edition.id
      JOIN team_employees original ON original.team_id=r.team_id AND original.resource_id=adopted.id
      WHERE ref->>'name'=v.definition->'definition'->>'employee') preset ON h.employee_id IS NULL
    LEFT JOIN team_employees e ON e.id=coalesce(h.employee_id,preset.id) AND e.team_id=r.team_id
    WHERE r.kind='plan';`
