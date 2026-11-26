import type { Context } from 'cordis'
import { approvalDecision, backgroundRequest, grantInput } from '@teloa/protocol'
import { HttpError, jsonBody } from '../http/index.ts'
import { ApprovalStore } from './store.ts'
export {
  ApprovalStore,
  freshDigest,
  approvalForReviewDetails,
  lockOperation,
  separateParameters,
  workflowNotice,
} from './store.ts'
export type { HeldOperation } from './store.ts'
export { queueDelegatedReview } from './delegation-state.ts'

declare module 'cordis' {
  interface Context {
    approvals: ApprovalStore
  }
}
export const approvalsPlugin = {
  inject: ['database', 'identity', 'http', 'files'],
  apply(ctx: Context) {
    const store = new ApprovalStore(ctx.database, ctx.files)
    ctx.set('approvals', store)
    ctx.http.route(ctx, 'GET', '/api/tool-grants', async ({ request }) => ({
      grants: await store.grants(await ctx.identity.require(request)),
    }))
    ctx.http.route(ctx, 'POST', '/api/tool-grants', async ({ request }) => {
      const scope = await ctx.identity.require(request),
        input = grantInput.safeParse(await jsonBody(request))
      if (!input.success) throw new HttpError(400, 'invalid_tool_grant')
      return store.grant(scope, input.data)
    })
    ctx.http.route(ctx, 'DELETE', '/api/tool-grants/:id', async ({ request, params }) =>
      store.revokeGrant(await ctx.identity.require(request), params.id!),
    )
    ctx.http.route(ctx, 'POST', '/conversations/:id/work', async ({ request, params }) => {
      const scope = await ctx.identity.require(request),
        input = backgroundRequest.safeParse(await jsonBody(request))
      if (!input.success) throw new HttpError(400, 'invalid_work_request')
      return store.submit(scope, params.id!, input.data)
    })
    ctx.http.route(ctx, 'GET', '/conversations/:id/work', async ({ request, params }) => ({
      work: await store.list(await ctx.identity.require(request), { conversationId: params.id! }),
    }))
    ctx.http.route(ctx, 'GET', '/api/approvals', async ({ request }) => ({
      items: await store.list(await ctx.identity.require(request)),
    }))
    ctx.http.route(ctx, 'GET', '/api/approvals/:id', async ({ request, params }) =>
      store.get(await ctx.identity.require(request), params.id!),
    )
    ctx.http.route(ctx, 'POST', '/api/approvals/:id/decisions', async ({ request, params }) => {
      const scope = await ctx.identity.require(request),
        input = approvalDecision.safeParse(await jsonBody(request))
      if (!input.success) throw new HttpError(400, 'invalid_approval_decision')
      return store.decide(scope, params.id!, input.data)
    })
  },
}
