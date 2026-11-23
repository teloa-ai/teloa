import type { Context } from 'cordis'
import type { KeyObject } from 'node:crypto'
import { controlAssignment, workBudget, workCapacity } from '@teloa/protocol'
import { HttpError, jsonBody } from '../http/index.ts'
import { TeamWorkRuns } from './service.ts'
import { WorkControls } from './controls.ts'
import { refreshWorkerAvailability } from '../work-queue/index.ts'
export const workRunsPlugin = {
  inject: {
    database: { required: true },
    workDeliveries: { required: true },
    assignments: { required: true },
    workActions: { required: true },
    teamAccess: { required: true },
    businessRecords: { required: true },
    evidence: { required: true },
    groups: { required: true },
    handoffAccess: { required: true },
    handoffDelegation: { required: true },
    credentials: { required: true },
    http: { required: true },
    identity: { required: true },
    nodes: { required: false },
  },
  apply(ctx: Context, options: { key?: KeyObject }) {
    const runs = new TeamWorkRuns(ctx, options.key),
      control = new WorkControls(ctx)
    let active = false,
      disposed = false
    const pump = async () => {
      if (active || disposed || !ctx.database.ready) return
      active = true
      try {
        const online = ctx.nodes?.onlineWorkers() ?? []
        await refreshWorkerAvailability(ctx.database, online)
        for (let i = 0; i < 12 && !disposed; i++) {
          const completed = await runs.finish()
          const prepared = await runs.prepare(online)
          if (!completed && !prepared) break
        }
      } catch {
        if (!disposed)
          console.error(
            'Team execution queue is unavailable. The recorded turn can be checked again.',
          )
      } finally {
        active = false
      }
    }
    const timer = setInterval(() => void pump(), 350).unref()
    ctx.on('dispose', () => {
      disposed = true
      clearInterval(timer)
    })
    ctx.http.route(ctx, 'POST', '/node/turns/:id/input', ({ params, request }) =>
      runs.input(params.id!, request),
    )
    const route = '/api/teams/:team/assignments/:task'
    ctx.http.route(ctx, 'GET', '/api/work-capacity', async ({ request }) =>
      control.capacity(await ctx.identity.require(request)),
    )
    ctx.http.route(ctx, 'PUT', '/api/work-capacity', async ({ request }) => {
      const owner = await ctx.identity.require(request),
        input = workCapacity.safeParse(await jsonBody(request))
      if (!input.success) throw new HttpError(422, 'invalid_work_capacity')
      return control.capacity(owner, input.data)
    })
    ctx.http.route(ctx, 'GET', route + '/runs', async ({ request, params }) =>
      control.runs(await ctx.identity.require(request), params.team!, params.task!),
    )
    ctx.http.route(ctx, 'PUT', route + '/budget', async ({ request, params }) => {
      const owner = await ctx.identity.require(request),
        input = workBudget.safeParse(await jsonBody(request))
      if (!input.success) throw new HttpError(422, 'invalid_work_budget')
      return control.runs(owner, params.team!, params.task!, input.data)
    })
    ctx.http.route(ctx, 'POST', route + '/control', async ({ request, params }) => {
      const owner = await ctx.identity.require(request),
        input = controlAssignment.safeParse(await jsonBody(request))
      if (!input.success) throw new HttpError(422, 'invalid_work_control')
      return control.control(owner, params.team!, params.task!, input.data)
    })
  },
}
