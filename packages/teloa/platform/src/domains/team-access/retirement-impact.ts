import type { PoolClient } from 'pg'
import type { RetirementImpact } from '@teloa/protocol'

/** A group is shown for context. Only duties and unresolved execution receipts block retirement. */
export async function retirementImpact(c: PoolClient, team: string, employee: string) {
  const { rows } = await c.query<RetirementImpact>(
    `SELECT
      (SELECT count(*)::int FROM work_assignments a JOIN work_tasks t ON t.id=a.task_id
        WHERE a.team_id=$1 AND a.employee_id=$2 AND NOT a.owner_handles AND t.state NOT IN ('completed','cancelled')) AS tasks,
      (SELECT count(*)::int FROM team_resources p LEFT JOIN team_plan_assignees a ON a.plan_id=p.id
        WHERE p.team_id=$1 AND p.kind='plan' AND (a.employee_id=$2 OR p.settings#>>'{reviewer,employeeId}'=($2::uuid)::text)) AS plans,
      (SELECT count(*)::int FROM work_assignments a JOIN work_tasks t ON t.id=a.task_id
        WHERE a.reviewer->>'kind'='employee' AND a.reviewer->>'employeeId'=($2::uuid)::text AND t.state NOT IN ('completed','cancelled')) AS reviews,
      (SELECT count(*)::int FROM (
        SELECT x.id FROM employee_dialogues d JOIN executions x ON x.conversation_id=d.conversation_id
        WHERE d.employee_id=$2 AND x.task_id IS NULL AND x.state NOT IN ('completed','cancelled','failed')
        UNION
        SELECT x.id FROM side_chats s JOIN executions x ON x.conversation_id=s.id
        WHERE s.employee_id=$2 AND x.state NOT IN ('completed','cancelled','failed')
        UNION
        SELECT u.id FROM work_turns u LEFT JOIN executions x ON x.id=u.id WHERE u.employee_id=$2
          AND (u.status IN ('pending','queued','ready','running','received')
            OR u.issued_at IS NOT NULL AND u.finished_at IS NULL OR x.state='needs-review')
      ) progress) AS executions,
      (SELECT count(*)::int FROM discussion_members m WHERE m.employee_id=$2 AND m.active) AS groups`,
    [team, employee],
  )
  return rows[0]!
}
