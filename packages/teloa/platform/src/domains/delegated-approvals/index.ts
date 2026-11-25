import type { Context } from 'cordis'
import type { IncomingMessage } from 'node:http'
import { createApprovalDelegation } from '@teloa/protocol'
import { HttpError, jsonBody } from '../http/index.ts'
import { createRule, describe, listRules, revokeRule } from './rules.ts'
import { advanceReview } from './reviews.ts'
export { readAssessments, installAssessments } from './assessments.ts'

export const delegatedApprovalsPlugin = {
  inject: ['http', 'database', 'identity', 'approvals', 'executions', 'workspaceModels', 'nodes'],
  apply(ctx: Context) {
    const detail = '/api/approvals/:id/delegation',
      path = '/api/approval-delegations'
    const ownerOf = async (request: IncomingMessage, url: URL) => {
      const owner = await ctx.identity.require(request)
      if (url.searchParams.has('asEmployee')) throw new HttpError(403, 'owner_session_required')
      return owner
    }
    ctx.http.route(ctx, 'GET', detail, async ({ request, params, url }) => {
      const owner = await ownerOf(request, url)
      return ctx.database.retryRolledBackTransaction((c) => describe(c, owner, params.id!))
    })
    ctx.http.route(ctx, 'POST', detail, async ({ request, params, url }) => {
      const owner = await ownerOf(request, url),
        input = createApprovalDelegation.safeParse(await jsonBody(request))
      if (!input.success) throw new HttpError(422, 'invalid_approval_delegation')
      return ctx.database.transaction((c) => createRule(c, owner, params.id!, input.data))
    })
    ctx.http.route(ctx, 'GET', path, async ({ request, url }) => {
      const owner = await ownerOf(request, url)
      return { rules: await ctx.database.transaction((c) => listRules(c, owner)) }
    })
    ctx.http.route(ctx, 'DELETE', path + '/:id', async ({ request, params, url }) => {
      const owner = await ownerOf(request, url)
      return ctx.database.transaction((c) => revokeRule(c, owner, params.id!))
    })
    let running: Promise<void> | undefined
    const timer = setInterval(() => {
      if (!running && ctx.database.ready)
        running = advanceReview(ctx)
          .catch((e: unknown) =>
            console.error(
              'Delegated approval review failed',
              (e as { code?: string }).code ?? 'internal_error',
            ),
          )
          .finally(() => {
            running = undefined
          })
    }, 350).unref()
    const stop = async () => {
      clearInterval(timer)
      await running
    }
    ctx.on('platform-stopping', stop)
    ctx.on('dispose', stop)
  },
}
