import type { Context } from 'cordis'
import { personalNodeOfferLimit } from '@teloa/protocol'
import { reviewPersonalNode } from '@teloa/protocol/node'
import { HttpError, jsonBody } from '../http/index.ts'
import type { NodeRegistry } from './registry.ts'

export function personalEnrollmentRoutes(ctx: Context, registry: NodeRegistry) {
  ctx.http.route(ctx, 'POST', '/api/nodes/pairing/preview', async ({ request }) => {
    await ctx.identity.require(request)
    const result = reviewPersonalNode(await jsonBody(request, personalNodeOfferLimit))
    if (!result) throw new HttpError(422, 'invalid_node_identity')
    return result
  })
  ctx.http.route(ctx, 'POST', '/api/nodes/pairing/confirm', async ({ request }) => {
    const owner = await ctx.identity.require(request)
    const { offer, digest, ...other } = await jsonBody(request, personalNodeOfferLimit + 256)
    if (Object.keys(other).length) throw new HttpError(422, 'invalid_node_identity')
    const review = reviewPersonalNode(offer)
    if (!review) throw new HttpError(422, 'invalid_node_identity')
    if (review.digest !== digest) throw new HttpError(409, 'node_identity_changed')
    return registry.confirmPersonal(owner, review)
  })
}
