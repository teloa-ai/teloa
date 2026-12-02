import type { Context } from 'cordis'
import type { PoolClient } from 'pg'
import { z } from 'zod'
import { projectApplicationConnection, type ProjectApplicationConnections } from '@teloa/protocol'
import { HttpError, jsonBody } from '../http/index.ts'
import { applicationConnectionOptions } from '../team-access/index.ts'
import type { TeamScope } from '../teams/index.ts'
import { commitProjectRequest, projectRecord, recordChange } from './store.ts'

async function participatingTeams(client: PoolClient, project: string) {
  return (
    await client.query<{ id: string; name: string }>(
      `SELECT DISTINCT t.id,t.name FROM project_members m JOIN team_employees e ON e.id=m.employee_id
     JOIN visible_teams t ON t.id=e.team_id WHERE m.project_id=$1 ORDER BY t.name,t.id`,
      [project],
    )
  ).rows
}

async function projectConnections(
  client: PoolClient,
  owner: TeamScope,
  project: string,
): Promise<ProjectApplicationConnections> {
  const target = await projectRecord(client, owner, project)
  const teams = await participatingTeams(client, target.id)
  const { rows: configured } = await client.query<
    ProjectApplicationConnections['teams'][number]['configured'][number]
  >(
    `SELECT c.team_id AS "teamId",c.application_id AS "applicationId",c.connection_id AS "connectionId",v.definition->>'title' AS title,a.name
     FROM project_application_connections c JOIN team_resources app ON app.id=c.application_id
     JOIN team_versions v ON v.id=app.version_id JOIN team_accounts a ON a.id=c.connection_id WHERE c.project_id=$1`,
    [target.id],
  )
  const items = []
  for (const team of teams) {
    const options = await applicationConnectionOptions(client, owner, team.id, undefined, target.id)
    items.push({ team, options, configured: configured.filter((row) => row.teamId === team.id) })
  }
  return { projectId: target.id, revision: target.revision, teams: items }
}

export function mountProjectApplicationConnections(ctx: Context) {
  const path = '/api/projects/:project/application-connections'
  ctx.http.route(ctx, 'GET', path, async ({ request, params, url }) => {
    const owner = await ctx.identity.requireOwnerView(request, url)
    return ctx.database.transaction((c) => projectConnections(c, owner, params.project!))
  })
  ctx.http.route(ctx, 'PUT', path, async ({ request, params, url }) => {
    const owner = await ctx.identity.requireOwnerView(request, url)
    const input = projectApplicationConnection.safeParse(await jsonBody(request))
    if (!input.success || !z.uuid().safeParse(params.project).success)
      throw new HttpError(422, 'invalid_project_application_connection')
    const id = params.project!,
      { teamId, applicationId, connectionId, expectedRevision, requestId } = input.data
    return ctx.database.transaction((c) =>
      commitProjectRequest(
        c,
        owner,
        requestId,
        {
          kind: 'application-connection',
          id,
          teamId,
          applicationId,
          connectionId,
          expectedRevision,
        },
        async () => {
          const project = await projectRecord(c, owner, id, true)
          if (project.revision !== expectedRevision) throw new HttpError(409, 'project_changed')
          if (project.state === 'archived') throw new HttpError(409, 'project_archived')
          if (connectionId) {
            if (!(await participatingTeams(c, id)).some((team) => team.id === teamId))
              throw new HttpError(404, 'project_team_not_found')
            const choices = await applicationConnectionOptions(c, owner, teamId, undefined, id)
            if (
              !choices.some(
                (choice) =>
                  choice.applicationId === applicationId && choice.connectionId === connectionId,
              )
            )
              throw new HttpError(403, 'application_connection_not_authorized')
            await c.query(
              `INSERT INTO project_application_connections(project_id,team_id,application_id,connection_id) VALUES($1,$2,$3,$4)
          ON CONFLICT(project_id,team_id,application_id) DO UPDATE SET connection_id=EXCLUDED.connection_id`,
              [id, teamId, applicationId, connectionId],
            )
          } else {
            await c.query(
              'DELETE FROM project_application_connections WHERE project_id=$1 AND team_id=$2 AND application_id=$3',
              [id, teamId, applicationId],
            )
          }
          const revision = project.revision + 1
          await c.query(
            'UPDATE projects SET revision=$2,updated_at=clock_timestamp() WHERE id=$1',
            [id, revision],
          )
          await recordChange(c, owner, id, revision, 'settings', project.title)
          return { projectId: id, receipt: { id, revision } }
        },
      ),
    )
  })
}
