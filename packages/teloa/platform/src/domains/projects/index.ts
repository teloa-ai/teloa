import type { Context } from 'cordis'
import type { IncomingMessage } from 'node:http'
import { z } from 'zod'
import {
  assignProjectTask,
  confirmProjectMilestones,
  createProject,
  changeProject,
  projectDirectoryQuery,
} from '@teloa/protocol'
import { HttpError, jsonBody } from '../http/index.ts'
import { candidates, directory, projectDetail, readProjectCommand } from './store.ts'
import { editProject, releaseLeader, startProject } from './settings.ts'

import { registerProjectMaterials } from './materials.ts'
import { ProjectAssignments } from './tasks.ts'
import { memberInstructions, registerProjectBackground } from './background.ts'
import { registerProjectRules } from './rules.ts'
import { mountProjectRoster } from './roster.ts'
import { confirmMilestones, projectMilestones } from './milestones.ts'
declare module 'cordis' {
  interface Context {
    projectAssignments: ProjectAssignments
    projectMemberInstructions: typeof memberInstructions
  }
}
export const projectsPlugin = {
  inject: ['database', 'http', 'identity', 'teams', 'teamAccess', 'assignments', 'materials'],
  apply(ctx: Context) {
    mountProjectRoster(ctx)
    const assignments = new ProjectAssignments(ctx)
    ctx.set('projectAssignments', assignments)
    ctx.set('projectMemberInstructions', memberInstructions)
    registerProjectBackground(ctx)
    registerProjectRules(ctx)
    registerProjectMaterials(ctx, assignments)
    ctx.on('employee-paused', releaseLeader)
    ctx.on('team-archived', async (c, owner, team) => {
      const leaders = await c.query<{ id: string }>(
        'SELECT DISTINCT p.leader_id AS id FROM projects p JOIN team_employees e ON e.id=p.leader_id WHERE p.workspace_id=$1 AND p.owner_id=$2 AND e.team_id=$3 ORDER BY p.leader_id',
        [owner.workspace.id, owner.userId, team],
      )
      for (const leader of leaders.rows) await releaseLeader(c, owner, leader.id)
    })
    const path = '/api/projects',
      project = path + '/:project'
    async function requireOwner(request: IncomingMessage, url: URL) {
      const owner = await ctx.identity.require(request)
      if (url.searchParams.has('asEmployee')) throw new HttpError(403, 'owner_required')
      return owner
    }
    ctx.http.route(ctx, 'GET', path, async ({ request, url }) => {
      const owner = await requireOwner(request, url),
        q = projectDirectoryQuery.safeParse(Object.fromEntries(url.searchParams))
      if (!q.success) throw new HttpError(400, 'invalid_project_query')
      return ctx.database.transaction((c) => directory(c, owner, q.data))
    })
    ctx.http.route(ctx, 'GET', path + '/participants', async ({ request, url }) => {
      const owner = await requireOwner(request, url)
      return { employees: await ctx.database.transaction((c) => candidates(c, owner)) }
    })
    ctx.http.route(ctx, 'GET', path + '/requests/:id', async ({ request, params, url }) => {
      const owner = await requireOwner(request, url)
      if (!z.uuid().safeParse(params.id).success)
        throw new HttpError(404, 'project_receipt_not_found')
      return ctx.database.transaction((c) => readProjectCommand(c, owner, params.id!))
    })
    ctx.http.route(ctx, 'POST', path, async ({ request, url }) => {
      const owner = await requireOwner(request, url),
        input = createProject.safeParse(await jsonBody(request, 192 * 1024))
      if (!input.success) throw new HttpError(422, 'invalid_project')
      return ctx.database.transaction((c) => startProject(c, owner, input.data))
    })
    ctx.http.route(ctx, 'GET', project, async ({ request, params, url }) => {
      const owner = await requireOwner(request, url)
      return ctx.database.transaction((c) => projectDetail(c, owner, params.project!))
    })
    ctx.http.route(ctx, 'GET', project + '/milestones', async ({ request, params, url }) => {
      const owner = await requireOwner(request, url)
      return ctx.database.transaction((c) => projectMilestones(c, owner, params.project!))
    })
    ctx.http.route(ctx, 'POST', project + '/milestones', async ({ request, params, url }) => {
      const owner = await requireOwner(request, url)
      const input = confirmProjectMilestones.safeParse(await jsonBody(request, 1024 * 1024))
      if (!input.success) throw new HttpError(422, 'invalid_project_milestones')
      return ctx.database.transaction((c) =>
        confirmMilestones(c, owner, params.project!, input.data),
      )
    })
    ctx.http.route(
      ctx,
      'GET',
      project + '/tasks/receipts/:id',
      async ({ request, params, url }) => {
        const owner = await requireOwner(request, url)
        if (!z.uuid().safeParse(params.id).success)
          throw new HttpError(404, 'project_task_receipt_not_found')
        return ctx.database.transaction((c) =>
          assignments.receipt(c, owner, params.project!, params.id!),
        )
      },
    )
    ctx.http.route(ctx, 'POST', project + '/tasks', async ({ request, params, url }) => {
      const owner = await requireOwner(request, url)
      const input = assignProjectTask.safeParse(await jsonBody(request, 96 * 1024))
      if (!input.success) throw new HttpError(422, 'invalid_project_task')
      return ctx.database.transaction((c) =>
        assignments.create(c, owner, params.project!, input.data),
      )
    })
    ctx.http.route(ctx, 'POST', project + '/changes', async ({ request, params, url }) => {
      const owner = await requireOwner(request, url),
        input = changeProject.safeParse(await jsonBody(request, 192 * 1024))
      if (!input.success) throw new HttpError(422, 'invalid_project_change')
      return ctx.database.transaction((c) => editProject(c, owner, params.project!, input.data))
    })
  },
}
