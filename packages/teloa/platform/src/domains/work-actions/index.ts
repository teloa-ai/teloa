import type { Context } from 'cordis'
import type { KeyObject } from 'node:crypto'
import { requestWorkAction } from '@teloa/protocol'
import { actionAccessPath } from '@teloa/protocol/node'
import { HttpError, jsonBody } from '../http/index.ts'
import { WorkActions } from './proposals.ts'
import { actionAccess, issueActionInput } from './access.ts'
declare module 'cordis' {
  interface Context {
    workActions: WorkActions
  }
}
export const workActionsPlugin = {
  inject: {
    database: { required: true },
    http: { required: true },
    identity: { required: true },
    teamAccess: { required: true },
    teamResources: { required: true },
    workDeliveries: { required: true },
    nodes: { required: false },
    approvals: { required: true },
    businessRecords: { required: true },
    credentials: { required: true },
    applicationOAuth: { required: true },
  },
  apply(ctx: Context, options: { key?: KeyObject }) {
    const service = new WorkActions(ctx)
    ctx.set('workActions', service)
    const signingKey = options.key
    if (signingKey)
      ctx.nodes?.registerOperationInput(ctx, (request, binding) =>
        issueActionInput(
          ctx,
          signingKey,
          request.operationId,
          { mode: request.mode, publicKey: request.recipient },
          request.proof,
          { binding, executionId: request.executionId },
        ),
      )
    ctx.http.route(ctx, 'POST', actionAccessPath(':id'), ({ request, params }) =>
      actionAccess(ctx, options.key, params.id!, request),
    )
    const route = '/api/teams/:team/assignments/:task/actions'
    ctx.http.route(ctx, 'GET', route, async ({ request, params }) => {
      const owner = await ctx.identity.require(request)
      return ctx.database.transaction(async (client) => {
        const task = await ctx.workDeliveries.task(client, owner, params.team!, params.task!, null)
        return {
          actions: await service.choices(client, owner, task),
          calls: await ctx.approvals.list(owner, { taskId: task.taskId }, client),
        }
      })
    })
    ctx.http.route(ctx, 'POST', route, async ({ request, params }) => {
      const owner = await ctx.identity.require(request),
        input = requestWorkAction.safeParse(await jsonBody(request))
      if (!input.success) throw new HttpError(422, 'invalid_work_action')
      return ctx.database.transaction((client) =>
        service.requestByOwner(client, owner, params.team!, params.task!, input.data),
      )
    })
  },
}
