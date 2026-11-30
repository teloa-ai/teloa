import type { Context } from 'cordis'
import type { PoolClient } from 'pg'
import { z } from 'zod'
import { editProjectBackground, type ProjectBackground } from '@teloa/protocol'
import { employeeDialogueInput, teamWorkInput } from '@teloa/protocol/node'
import { appendWorkbenchChange } from '../events/index.ts'
import { HttpError, jsonBody } from '../http/index.ts'
import type { TeamScope } from '../teams/index.ts'
import { commitProjectRequest, projectRecord } from './store.ts'
import { activeProjectRules } from './rules.ts'

async function latest(c: PoolClient, projectId: string): Promise<ProjectBackground> {
  const { rows } = await c.query<ProjectBackground>(
    'SELECT project_id AS "projectId",version,body FROM project_background_versions WHERE project_id=$1 ORDER BY version DESC LIMIT 1',
    [projectId],
  )
  return rows[0] ?? { projectId, version: 0, body: '' }
}

/** Membership is checked at delivery even when the task still refers to an earlier project. */
export async function memberInstructions(
  c: PoolClient,
  owner: TeamScope,
  project: string,
  employee: string,
  purpose: 'dialogue' | 'task',
) {
  const { rows } = await c.query<{ outOfScope: string }>(
    `SELECT p.out_of_scope AS "outOfScope" FROM projects p JOIN project_members m ON m.project_id=p.id
     WHERE p.id=$1 AND p.workspace_id=$2 AND p.owner_id=$3 AND m.employee_id=$4
       AND p.state<>'archived' FOR SHARE OF p,m`,
    [project, owner.workspace.id, owner.userId, employee],
  )
  if (!rows[0]) return null
  const background = await latest(c, project)
  const instructions = {
    background: background.body ? background : null,
    rules: await activeProjectRules(c, project),
    outOfScope: rows[0].outOfScope,
  }
  // Mandatory project instructions cannot be shortened or dropped to fit an execution.
  if (instructions.rules.length || instructions.outOfScope) {
    const prompt =
      purpose === 'dialogue' ? employeeDialogueInput.shape.prompt : teamWorkInput.shape.prompt
    if (!prompt.safeParse(JSON.stringify(instructions)).success)
      throw new HttpError(422, 'project_required_context_too_large')
  }
  return instructions
}

export function registerProjectBackground(ctx: Context) {
  const path = '/api/projects/:project/background'
  ctx.http.route(ctx, 'GET', path, async ({ request, params, url }) => {
    const owner = await ctx.identity.require(request)
    if (url.searchParams.has('asEmployee')) throw new HttpError(403, 'owner_required')
    return ctx.database.transaction(async (c) => {
      const project = await projectRecord(c, owner, params.project!)
      return latest(c, project.id)
    })
  })
  ctx.http.route(ctx, 'POST', path, async ({ request, params, url }) => {
    const owner = await ctx.identity.require(request)
    if (url.searchParams.has('asEmployee')) throw new HttpError(403, 'owner_required')
    const parsed = editProjectBackground.safeParse(await jsonBody(request, 128 * 1024))
    if (!parsed.success) throw new HttpError(422, 'invalid_project_background')
    const input = parsed.data
    return ctx.database.transaction((c) =>
      commitProjectRequest(
        c,
        owner,
        input.requestId,
        { project: params.project!, background: input },
        async () => {
          const project = await projectRecord(c, owner, params.project!, true)
          if (project.state === 'archived') throw new HttpError(409, 'project_archived')
          const last = await latest(c, project.id)
          if (last.version !== input.expectedVersion)
            throw new HttpError(409, 'project_background_changed')
          const { rows } = await c.query<ProjectBackground>(
            `INSERT INTO project_background_versions(project_id,version,request_id,author_id,body) VALUES($1,$2,$3,$4,$5)
            RETURNING project_id AS "projectId",version,body`,
            [project.id, last.version + 1, input.requestId, owner.userId, input.body],
          )
          await appendWorkbenchChange(c, owner.workspace.id, {
            kind: 'projectChanged',
            projectId: project.id,
          })
          return { projectId: project.id, receipt: rows[0]! }
        },
      ),
    )
  })
  ctx.http.route(ctx, 'GET', path + '/requests/:requestId', async ({ request, params, url }) => {
    const owner = await ctx.identity.require(request)
    if (url.searchParams.has('asEmployee')) throw new HttpError(403, 'owner_required')
    if (!z.uuid().safeParse(params.requestId).success)
      throw new HttpError(404, 'project_receipt_not_found')
    return ctx.database.transaction(async (c) => {
      const project = await projectRecord(c, owner, params.project!)
      const { rows } = await c.query<ProjectBackground>(
        'SELECT project_id AS "projectId",version,body FROM project_background_versions WHERE project_id=$1 AND request_id=$2 AND author_id=$3',
        [project.id, params.requestId, owner.userId],
      )
      if (!rows[0]) throw new HttpError(404, 'project_receipt_not_found')
      return rows[0]
    })
  })
}
