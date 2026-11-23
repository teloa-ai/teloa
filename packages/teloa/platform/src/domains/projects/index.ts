import type { Context } from 'cordis'
import { createProject, changeProject, projectDirectoryQuery } from '@teloa/protocol'
import { HttpError, jsonBody } from '../http/index.ts'
import { candidates, directory, projectDetail } from './store.ts'
import { editProject, releaseLeader, startProject } from './settings.ts'

export const projectsPlugin = {
  inject: ['database', 'http', 'identity', 'teams', 'teamAccess'],
  apply(ctx: Context) {
    ctx.on('employee-paused', releaseLeader)
    const path = '/api/projects',
      project = path + '/:project'
    ctx.http.route(ctx, 'GET', path, async ({ request, url }) => {
      const owner = await ctx.identity.require(request),
        q = projectDirectoryQuery.safeParse(Object.fromEntries(url.searchParams))
      if (!q.success) throw new HttpError(400, 'invalid_project_query')
      return ctx.database.transaction((c) => directory(c, owner, q.data))
    })
    ctx.http.route(ctx, 'GET', path + '/participants', async ({ request }) => {
      const owner = await ctx.identity.require(request)
      return { employees: await ctx.database.transaction((c) => candidates(c, owner)) }
    })
    ctx.http.route(ctx, 'POST', path, async ({ request }) => {
      const owner = await ctx.identity.require(request),
        input = createProject.safeParse(await jsonBody(request, 192 * 1024))
      if (!input.success) throw new HttpError(422, 'invalid_project')
      return ctx.database.transaction((c) => startProject(c, owner, input.data))
    })
    ctx.http.route(ctx, 'GET', project, async ({ request, params }) => {
      const owner = await ctx.identity.require(request)
      return ctx.database.transaction((c) => projectDetail(c, owner, params.project!))
    })
    ctx.http.route(ctx, 'POST', project + '/changes', async ({ request, params }) => {
      const owner = await ctx.identity.require(request),
        input = changeProject.safeParse(await jsonBody(request, 192 * 1024))
      if (!input.success) throw new HttpError(422, 'invalid_project_change')
      return ctx.database.transaction((c) => editProject(c, owner, params.project!, input.data))
    })
  },
}
