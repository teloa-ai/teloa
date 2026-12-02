import type { Context } from 'cordis'
import { memberInstructions } from './background.ts'
import type { PoolClient } from 'pg'
import type { AssignProjectTask, ProjectTaskReceipt } from '@teloa/protocol'
import { HttpError } from '../http/index.ts'
import type { TeamScope } from '../teams/index.ts'
import { candidates, commitProjectRequest, projectRecord } from './store.ts'
import { selectedMilestone } from './milestones.ts'

export class ProjectAssignments {
  constructor(private readonly ctx: Context) {}

  async receipt(client: PoolClient, owner: TeamScope, project: string, submittedRequestId: string) {
    const requestId = submittedRequestId.toLowerCase()
    // A read that overlaps an accepted command must see its commit or rollback.
    await client.query('SELECT pg_advisory_xact_lock_shared(hashtextextended($1,0))', [
      owner.workspace.id + ':project:' + requestId,
    ])
    const { rows } = await client.query<ProjectTaskReceipt>(
      `SELECT r.request_id AS "requestId", t.id AS "taskId", t.team_id AS "teamId", p.id AS "projectId"
         FROM project_requests r JOIN projects p ON p.id=r.project_id AND p.workspace_id=r.workspace_id
         JOIN visible_teams d ON d.workspace_id=p.workspace_id AND d.id=(r.receipt->>'teamId')::uuid
         JOIN work_tasks t ON t.team_id=d.id AND t.id=(r.receipt->>'taskId')::uuid
         JOIN work_assignments a ON a.task_id=t.id
         JOIN work_briefs b ON b.id=a.brief_id AND b.team_id=d.id AND b.project_id=p.id AND b.kind='project'
        WHERE r.workspace_id=$1 AND p.owner_id=$2 AND p.id::text=$3 AND r.request_id=$4`,
      [owner.workspace.id, owner.userId, project, requestId],
    )
    if (!rows[0]) throw new HttpError(404, 'project_task_receipt_not_found')
    return rows[0]
  }

  /** Keep membership stable throughout a read or a Node input claim. */
  async requireMember(
    client: PoolClient,
    owner: TeamScope,
    project: string,
    employee: string,
    team?: string,
  ) {
    const result = await client.query<{ teamId: string }>(
      `SELECT e.team_id AS "teamId" FROM team_employees e
       JOIN visible_teams t ON t.id=e.team_id JOIN project_members m ON m.employee_id=e.id
       JOIN projects p ON p.id=m.project_id AND p.workspace_id=t.workspace_id
       WHERE p.id::text=$1 AND p.owner_id=$2 AND p.workspace_id=$3 AND e.id::text=$4
         AND e.status='active' AND ($5::uuid IS NULL OR e.team_id=$5)
       FOR SHARE OF e,m`,
      [project, owner.userId, owner.workspace.id, employee, team ?? null],
    )
    if (!result.rows[0]) throw new HttpError(404, 'active_project_member_not_found')
    return result.rows[0].teamId
  }
  async create(
    client: PoolClient,
    owner: TeamScope,
    id: string,
    input: AssignProjectTask,
  ): Promise<ProjectTaskReceipt> {
    const { requestId: submittedRequestId, ...work } = input
    const requestId = submittedRequestId.toLowerCase()
    const receipt = await commitProjectRequest(
      client,
      owner,
      requestId,
      { kind: 'assign-project-task', project: id, ...work },
      async () => {
        // Suspension locks the employee before updating projects that they lead.
        await candidates(client, owner, [work.employeeId])
        const project = await projectRecord(client, owner, id)
        if (project.revision !== work.expectedRevision) throw new HttpError(409, 'project_changed')
        if (project.state === 'archived' || project.state === 'completed')
          throw new HttpError(409, 'project_closed')
        const milestone = work.milestoneId
          ? await selectedMilestone(client, project.id, work.milestoneId)
          : null
        const team = await this.requireMember(client, owner, id, work.employeeId)
        await memberInstructions(client, owner, id, work.employeeId, 'task')
        await this.ctx.teamAccess.employeeAccounts(client, owner, team, work.employeeId)
        const task = await this.ctx.assignments.direct(
          client,
          owner,
          team,
          work.employeeId,
          work.title,
          {
            kind: 'project',
            projectId: project.id,
            goal: work.goal,
            criteria: work.criteria,
          },
          work.budget,
        )
        if (milestone)
          await client.query(
            'INSERT INTO project_milestone_tasks(project_id,milestone_id,task_id) VALUES($1,$2,$3)',
            [project.id, milestone, task.taskId],
          )
        return { projectId: id, receipt: { taskId: task.taskId, teamId: team, projectId: id } }
      },
    )
    return { ...receipt, requestId }
  }
}
