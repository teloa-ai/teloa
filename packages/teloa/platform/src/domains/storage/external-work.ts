// Public versions are allocated only when the ordinary employee task releases a report.
// Status, read access and the notification outbox must commit with that same decision.
export const externalWorkSchema = `
ALTER TABLE work_briefs DROP CONSTRAINT work_brief_kind,
  ADD CONSTRAINT work_brief_kind CHECK((kind='project' AND project_id IS NOT NULL) OR kind='handoff' OR (kind='external' AND project_id IS NULL));
CREATE TABLE employee_api_works(
  id uuid PRIMARY KEY,caller_id uuid NOT NULL REFERENCES employee_api_callers,employee_id uuid NOT NULL REFERENCES team_employees,
  employee_version uuid NOT NULL REFERENCES team_versions,title text NOT NULL,current_task uuid NOT NULL UNIQUE REFERENCES work_assignments,
  round integer NOT NULL DEFAULT 1,revision integer NOT NULL DEFAULT 1,state text NOT NULL DEFAULT 'queued',
  result_version integer,created_at timestamptz NOT NULL DEFAULT clock_timestamp(),updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  FOREIGN KEY(caller_id,employee_id) REFERENCES employee_api_grants(caller_id,employee_id));
CREATE INDEX employee_api_capacity ON employee_api_works(caller_id,state);
CREATE TABLE employee_api_rounds(
  task_id uuid PRIMARY KEY REFERENCES work_assignments,work_id uuid NOT NULL REFERENCES employee_api_works,round integer NOT NULL,
  UNIQUE(work_id,round), UNIQUE(work_id,task_id));
CREATE TABLE employee_api_results(
  work_id uuid NOT NULL REFERENCES employee_api_works,version integer NOT NULL,round integer NOT NULL,report_id uuid NOT NULL UNIQUE REFERENCES work_report_versions,
  review text NOT NULL CHECK(review IN('accepted','unreviewed')),released_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY(work_id,version),FOREIGN KEY(work_id,round) REFERENCES employee_api_rounds(work_id,round));
CREATE TABLE employee_api_events(
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),work_id uuid NOT NULL REFERENCES employee_api_works,revision integer NOT NULL,
  round integer NOT NULL,state text NOT NULL,result_version integer,happened_at timestamptz NOT NULL,UNIQUE(work_id,revision));
CREATE TABLE employee_api_notifications(
  event_id uuid PRIMARY KEY REFERENCES employee_api_events,state text NOT NULL DEFAULT 'pending' CHECK(state IN ('pending','delivered','failed','cancelled')),
  attempts integer NOT NULL DEFAULT 0,next_at timestamptz NOT NULL DEFAULT clock_timestamp(),lease uuid,lease_until timestamptz,last_status integer,updated_at timestamptz NOT NULL DEFAULT clock_timestamp());
CREATE INDEX pending_employee_notifications ON employee_api_notifications(next_at) WHERE state='pending';
CREATE TABLE employee_api_requests(
  caller_id uuid NOT NULL REFERENCES employee_api_callers,actor text NOT NULL CHECK(actor IN ('caller','owner')),request_id uuid NOT NULL,digest text NOT NULL,work_id uuid NOT NULL REFERENCES employee_api_works,
  revision integer NOT NULL,PRIMARY KEY(caller_id,actor,request_id),FOREIGN KEY(work_id,revision) REFERENCES employee_api_events(work_id,revision));
CREATE FUNCTION record_employee_api_event() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE event uuid;
BEGIN
  INSERT INTO employee_api_events(work_id,revision,round,state,result_version,happened_at)
    VALUES(NEW.id,NEW.revision,NEW.round,NEW.state,NEW.result_version,NEW.updated_at) RETURNING id INTO event;
  INSERT INTO employee_api_notifications(event_id) SELECT event FROM employee_api_callers
    WHERE id=NEW.caller_id AND webhook_url IS NOT NULL AND revoked_at IS NULL AND expires_at>clock_timestamp();
  RETURN NEW;
END $$;
CREATE TRIGGER employee_api_event AFTER INSERT OR UPDATE OF revision ON employee_api_works
  FOR EACH ROW EXECUTE FUNCTION record_employee_api_event();
CREATE FUNCTION refresh_employee_api_task(task uuid, task_state text) RETURNS void LANGUAGE plpgsql AS $$
DECLARE work employee_api_works%ROWTYPE; outward text; selected uuid; result integer; who text;
BEGIN
  SELECT * INTO work FROM employee_api_works WHERE current_task=task FOR UPDATE;
  IF NOT FOUND THEN RETURN; END IF;
  result := work.result_version;
  outward := CASE task_state WHEN 'pending' THEN 'queued' WHEN 'running' THEN 'running'
    WHEN 'awaiting-review' THEN 'awaiting-review' WHEN 'completed' THEN 'succeeded' WHEN 'cancelled' THEN 'cancelled' ELSE 'waiting' END;
  IF task_state='cancelled' AND EXISTS(SELECT 1 FROM work_turns WHERE task_id=task AND issued_at IS NOT NULL AND finished_at IS NULL AND status='cancelled') THEN
    outward := 'cancel_requested';
  ELSIF task_state='completed' THEN
    SELECT r.id,d.actor->>'kind' INTO selected,who FROM work_report_versions r
      JOIN work_report_decisions d ON d.report_id=r.id AND d.decision='accept'
      WHERE r.task_id=task AND r.status='accepted' ORDER BY r.version DESC,d.id DESC LIMIT 1;
    IF selected IS NULL THEN outward := 'waiting';
    ELSIF NOT EXISTS(SELECT 1 FROM employee_api_results WHERE report_id=selected) THEN
      result := COALESCE(result,0)+1;
      INSERT INTO employee_api_results(work_id,version,round,report_id,review)
        VALUES(work.id,result,work.round,selected,CASE WHEN who='direct' THEN 'unreviewed' ELSE 'accepted' END);
    END IF;
  END IF;
  IF (work.state,work.result_version) IS DISTINCT FROM (outward,result) THEN
    UPDATE employee_api_works SET state=outward,result_version=result,revision=revision+1,updated_at=clock_timestamp() WHERE id=work.id;
  END IF;
END $$;
CREATE FUNCTION employee_api_task_changed() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN PERFORM refresh_employee_api_task(NEW.id,NEW.state); RETURN NEW; END $$;
CREATE TRIGGER employee_api_task_changed AFTER UPDATE OF state ON work_tasks FOR EACH ROW EXECUTE FUNCTION employee_api_task_changed();
CREATE FUNCTION employee_api_cancelled_turn_finished() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN PERFORM refresh_employee_api_task(NEW.task_id,'cancelled') FROM work_tasks t WHERE t.id=NEW.task_id AND t.state='cancelled'; RETURN NEW; END $$;
CREATE TRIGGER employee_api_cancel_ack AFTER UPDATE OF finished_at ON work_turns FOR EACH ROW
  WHEN (OLD.finished_at IS NULL AND NEW.finished_at IS NOT NULL AND NEW.status='cancelled') EXECUTE FUNCTION employee_api_cancelled_turn_finished();
`
