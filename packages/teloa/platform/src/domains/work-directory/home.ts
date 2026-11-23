import type { WorkHomeSummary } from '@teloa/protocol'
import type { Database } from '../storage/index.ts'
import type { TeamScope } from '../teams/index.ts'

/** Use the same workspace owner and live teams as the directories, and omit empty chat sessions. */
export async function readWorkHome(db: Database, owner: TeamScope): Promise<WorkHomeSummary> {
  const { rows } = await db.pool.query<WorkHomeSummary>(
    `
    WITH teams_in_scope AS MATERIALIZED (
      SELECT t.id,t.name FROM visible_teams t JOIN workspaces w ON w.id=t.workspace_id
      WHERE t.workspace_id=$1 AND w.owner_id=$2 AND NOT t.is_example
    ), my_tasks AS MATERIALIZED (
      SELECT t.id,t.title,t.state,t.updated_at AS "updatedAt",d.id AS "teamId",d.name AS "teamName",
        e.name AS "employeeName",e.id AS employee,COALESCE(a.owner_handles,false) AS owner_handles
      FROM work_tasks t JOIN teams_in_scope d ON d.id=t.team_id
      JOIN main_conversations c ON c.id=t.conversation_id AND c.workspace_id=$1 AND c.owner_id=$2
      LEFT JOIN work_assignments a ON a.task_id=t.id LEFT JOIN team_employees e ON e.id=a.employee_id AND e.team_id=t.team_id
    ), open_tasks AS (
      SELECT * FROM my_tasks WHERE state NOT IN('completed','cancelled')
    ), recent_items AS (
      (SELECT 'task' AS kind,id,title,"teamId","teamName","employeeName",state,"updatedAt" FROM open_tasks ORDER BY "updatedAt" DESC,id LIMIT 5)
      UNION ALL
      (SELECT 'conversation',c.id,first.title,NULL::uuid,NULL::text,NULL::text,COALESCE(run.state,'idle'),last.created_at
        FROM main_conversations c
        JOIN LATERAL (SELECT left(m.body,80) title FROM conversation_messages m WHERE m.conversation_id=c.id AND m.role='user' ORDER BY m.sequence LIMIT 1) first ON true
        JOIN LATERAL (SELECT m.created_at FROM conversation_messages m WHERE m.conversation_id=c.id ORDER BY m.sequence DESC LIMIT 1) last ON true
        LEFT JOIN LATERAL (SELECT e.state FROM executions e JOIN conversation_messages m ON m.id=e.input_id WHERE e.conversation_id=c.id ORDER BY m.sequence DESC LIMIT 1) run ON true
        WHERE c.workspace_id=$1 AND c.owner_id=$2 AND NOT EXISTS(
          SELECT 1 FROM work_tasks t JOIN work_assignments a ON a.task_id=t.id WHERE t.conversation_id=c.id)
        ORDER BY last.created_at DESC,c.id LIMIT 5)
    ), recent AS (SELECT * FROM recent_items ORDER BY "updatedAt" DESC,id,kind LIMIT 5)
    SELECT (SELECT count(*)::int FROM my_tasks) AS "taskCount",
      (SELECT count(*)::int FROM team_resources r JOIN teams_in_scope t ON t.id=r.team_id WHERE r.kind='plan') AS "planCount",
      (SELECT count(*)::int FROM open_tasks WHERE employee IS NOT NULL AND NOT owner_handles) AS "employeeTasks",
      (SELECT count(DISTINCT employee)::int FROM open_tasks WHERE NOT owner_handles) AS employees,
      COALESCE((SELECT jsonb_agg(to_jsonb(r) ORDER BY r."updatedAt" DESC,r.id,r.kind) FROM recent r),'[]'::jsonb) AS recent
    `,
    [owner.workspace.id, owner.userId],
  )
  return rows[0]!
}
