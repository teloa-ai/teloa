export const taskResponsibilitySchema = `
  CREATE VIEW workbench_attention AS
    SELECT id,owner_id,workspace_id,source_kind,source_id,category,title,resolved_at,NULL::timestamptz AS noticed_at
      FROM attention_entries WHERE resolved_at IS NULL
    UNION ALL
    SELECT a.task_id,w.owner_id,w.id,'task-assignee',a.task_id,'task-assignee',job.title,NULL::timestamptz,
      GREATEST(job.created_at,coalesce(retirement.requested_at,period.closed_at))
      FROM work_assignments a JOIN work_tasks job ON job.id=a.task_id
      JOIN visible_teams team ON team.id=a.team_id JOIN workspaces w ON w.id=team.workspace_id
      JOIN team_employees employee ON employee.id=a.employee_id AND employee.team_id=a.team_id
      LEFT JOIN employee_retirements retirement ON retirement.employee_id=employee.id
      LEFT JOIN LATERAL (SELECT max(closed_at) AS closed_at FROM team_resource_enabled_periods WHERE resource_id=employee.resource_id) period ON true
      WHERE NOT a.owner_handles AND job.state NOT IN ('completed','cancelled')
        AND (employee.status IN ('paused','retired') OR employee.retirement_request IS NOT NULL);

  ALTER TABLE work_assignments
    ADD COLUMN responsibility_revision integer NOT NULL DEFAULT 0 CHECK(responsibility_revision >= 0),
    ADD COLUMN reviewer_before_takeover jsonb;
  CREATE FUNCTION touch_task_responsibility() RETURNS trigger LANGUAGE plpgsql AS $$
    BEGIN
      NEW.responsibility_revision=OLD.responsibility_revision+1;
      IF NOT OLD.owner_handles AND NEW.owner_handles THEN NEW.reviewer_before_takeover=OLD.reviewer;
      ELSIF OLD.owner_handles AND NOT NEW.owner_handles THEN NEW.reviewer_before_takeover=NULL;
      END IF;
      RETURN NEW;
    END $$;
  CREATE TRIGGER task_responsibility_changed BEFORE UPDATE OF employee_id,owner_handles,reviewer ON work_assignments
    FOR EACH ROW WHEN ((NEW.employee_id,NEW.owner_handles,NEW.reviewer) IS DISTINCT FROM (OLD.employee_id,OLD.owner_handles,OLD.reviewer))
    EXECUTE FUNCTION touch_task_responsibility();
  CREATE TABLE work_assignee_changes(
    workspace_id uuid NOT NULL REFERENCES workspaces,request_id uuid NOT NULL,
    task_id uuid NOT NULL REFERENCES work_assignments,owner_id uuid NOT NULL REFERENCES deployment_users,
    revision integer NOT NULL CHECK(revision>0),input_digest text NOT NULL,receipt jsonb NOT NULL,
    PRIMARY KEY(workspace_id,request_id),UNIQUE(task_id,revision));
`
