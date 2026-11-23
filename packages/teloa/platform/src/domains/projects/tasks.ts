import type { Context } from 'cordis'
import type { PoolClient } from 'pg'
import type { AssignProjectTask } from '@teloa/protocol'
import { HttpError } from '../http/index.ts'
import type { TeamScope } from '../teams/index.ts'
import { candidates, commitProjectRequest, projectRecord } from './store.ts'

export class ProjectAssignments {
  constructor(private readonly ctx: Context) {}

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
  create(client: PoolClient, owner: TeamScope, id: string, input: AssignProjectTask) {
    const { requestId, ...work } = input
    return commitProjectRequest(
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
        const team = await this.requireMember(client, owner, id, work.employeeId)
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
        return { projectId: id, receipt: { taskId: task.taskId, teamId: team, projectId: id } }
      },
    )
  }
}
