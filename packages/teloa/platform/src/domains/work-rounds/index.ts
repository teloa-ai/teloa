import type { PoolClient } from 'pg'

/** Dashboard and drilldown use one team position for both source observations and accepted work. */
export async function recordWorkRound(client: PoolClient, parent: string) {
  await client.query('SELECT pg_advisory_xact_lock(hashtextextended($1,109))', [parent])
  await client.query(
    `WITH gap_changes AS (
       SELECT g.id,g.origin_accepted,g.decision_id FROM work_assignments c JOIN work_current_gaps g ON g.child_task=c.task_id
       LEFT JOIN LATERAL (SELECT * FROM work_gap_history h WHERE h.gap_id=g.id ORDER BY position DESC LIMIT 1) old ON true
       WHERE c.parent_task=$1 AND (old.position IS NULL OR (old.origin_accepted,old.decision_id) IS DISTINCT FROM (g.origin_accepted,g.decision_id))
     ), state AS (
       SELECT a.team_id,a.record_id,a.plan_id,a.task_id,a.round,v.id AS report_id,v.version AS report_version,c.task_id AS child_task,
        (SELECT count(*)::int FROM work_current_gaps g WHERE g.child_task=c.task_id AND g.origin_accepted AND (g.decision IS NULL OR g.decision='reopened')) AS open_gaps
       FROM work_assignments a LEFT JOIN work_assignments c ON c.parent_task=a.task_id
       LEFT JOIN LATERAL (SELECT id,version FROM work_report_versions rv WHERE rv.task_id=a.task_id AND rv.status='accepted' ORDER BY version DESC LIMIT 1) v ON true
       WHERE a.task_id=$1 AND a.parent_task IS NULL AND a.record_id IS NOT NULL
    ), changed AS (SELECT s.* FROM state s LEFT JOIN LATERAL (SELECT * FROM business_work_rounds b WHERE b.team_id=s.team_id AND b.record_id=s.record_id AND b.plan_id=s.plan_id AND b.task_id=s.task_id ORDER BY position DESC LIMIT 1) old ON true
       WHERE old.position IS NULL OR (old.report_id,old.child_task,old.open_gaps) IS DISTINCT FROM (s.report_id,s.child_task,s.open_gaps) OR EXISTS(SELECT 1 FROM gap_changes)),
    tick AS (INSERT INTO business_fact_positions(team_id,last_position) SELECT team_id,1 FROM changed ON CONFLICT(team_id) DO UPDATE SET last_position=business_fact_positions.last_position+1 RETURNING team_id,last_position),
    saved_gaps AS (INSERT INTO work_gap_history(gap_id,position,origin_accepted,decision_id)
      SELECT g.id,t.last_position,g.origin_accepted,g.decision_id FROM gap_changes g CROSS JOIN tick t)
    INSERT INTO business_work_rounds(team_id,position,record_id,plan_id,task_id,round,report_id,report_version,child_task,open_gaps)
      SELECT c.team_id,t.last_position,c.record_id,c.plan_id,c.task_id,c.round,c.report_id,c.report_version,c.child_task,c.open_gaps FROM changed c JOIN tick t USING(team_id)`,
    [parent],
  )
}
