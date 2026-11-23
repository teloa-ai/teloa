import type { Context } from 'cordis'
import type { SideParent } from './parent.ts'
import type { IncomingMessage } from 'node:http'
import type { PoolClient } from 'pg'
import { openSideChat, returnSideText, sideQuestion, type SideQuestion } from '@teloa/protocol'
import { HttpError, jsonBody } from '../http/index.ts'
import { requireActiveParent } from '../employee-dialogues/index.ts'
import type { TeamScope } from '../teams/index.ts'
import { listSides, openSide, returnText, sideCursor, sideHistory, sideRow } from './store.ts'

async function ask(
  ctx: Context,
  owner: TeamScope,
  parent: SideParent,
  id: string,
  input: SideQuestion,
) {
  const read = async (c: PoolClient) => {
    const row = await sideRow(c, owner, parent, id)
    if (parent.kind === 'conversation' && row.employeeId)
      await requireActiveParent(c, owner, parent.id)
    return row
  }
  const side = await ctx.database.transaction(read)
  const run = await ctx.executions.start(
    owner,
    id,
    input.requestId,
    input.text,
    side.environmentId,
    null,
    async (c, model) => {
      const target = await ctx.nodes.registry.boundTarget(c, owner, side.environmentId, side.teamId)
      if (!ctx.nodes.online(target.nodeId)) throw new HttpError(503, 'node_offline')
      if (!ctx.nodes.supportsQuestion(target.nodeId, !!model))
        throw new HttpError(409, 'node_question_capability_required')
      return { target, place: undefined }
    },
    (node) => ctx.nodes.supportsModelAttempts(node),
    {
      kind: 'question',
      authorize: async (c) => {
        await read(c)
      },
      model: async (c) => {
        if (side.teamId && side.employeeId)
          return (await ctx.teamAccess.employeeAccounts(c, owner, side.teamId, side.employeeId))
            .modelId
        const model = await ctx.workspaceModels.primary(c, owner)
        if (model && !model.available) throw new HttpError(409, 'execution_model_unavailable')
        return model?.id ?? null
      },
      prompt: async (c) => {
        await c.query('SELECT id FROM side_chats WHERE id=$1 FOR UPDATE', [id])
        if (
          (
            await c.query(
              "SELECT 1 FROM executions WHERE conversation_id=$1 AND state NOT IN('completed','failed','cancelled') LIMIT 1",
              [id],
            )
          ).rowCount
        )
          throw new HttpError(409, 'side_question_in_progress')
        if (parent.kind === 'group')
          return JSON.stringify({ excerpt: side.quote, history: [], question: input.text })
        const { rows } = await c.query<{ role: string; text: string }>(
          'SELECT role,left(body,4096) AS text FROM conversation_messages WHERE conversation_id=$1 ORDER BY sequence DESC LIMIT 12',
          [id],
        )
        // The isolated driver receives only this approved quotation and the recent private exchange.
        return JSON.stringify({
          excerpt: side.quote,
          history: rows.reverse(),
          question: input.text,
        })
      },
    },
  )
  await ctx.nodes.dispatch(run.nodeId, run.executionId)
  return run
}
export const sideChatsPlugin = {
  inject: ['http', 'identity', 'database', 'nodes', 'executions', 'workspaceModels', 'teamAccess'],
  apply(ctx: Context) {
    for (const kind of ['conversation', 'group'] as const) mount(ctx, kind)
  },
}
function mount(ctx: Context, kind: SideParent['kind']) {
  const list = (kind === 'group' ? '/api/groups' : '/conversations') + '/:parent/side-chats',
    thread = list + '/:side'
  const parent = (id: string): SideParent => ({ kind, id })
  const ownerOf = async (request: IncomingMessage) => {
    const owner = await ctx.identity.require(request)
    if (
      kind === 'group' &&
      new URL(request.url!, 'http://localhost').searchParams.has('asEmployee')
    )
      throw new HttpError(403, 'private_group_question')
    return owner
  }
  ctx.http.route(ctx, 'GET', list, async ({ request, params, url }) => {
    const owner = await ownerOf(request),
      before = sideCursor(url.searchParams.get('before'))
    return ctx.database.transaction((c) => listSides(c, owner, parent(params.parent!), before))
  })
  ctx.http.route(ctx, 'POST', list, async ({ request, params }) => {
    const owner = await ownerOf(request),
      input = openSideChat.safeParse(await jsonBody(request))
    if (!input.success) throw new HttpError(422, 'invalid_side_source')
    return openSide(ctx, owner, parent(params.parent!), input.data, () =>
      ctx.identity.require(request),
    )
  })
  ctx.http.route(ctx, 'GET', thread, async ({ request, params, url }) => {
    const owner = await ownerOf(request),
      before = sideCursor(url.searchParams.get('before'))
    return ctx.database.transaction((c) =>
      sideHistory(c, owner, parent(params.parent!), params.side!, before),
    )
  })
  ctx.http.route(ctx, 'POST', thread + '/questions', async ({ request, params }) => {
    const owner = await ownerOf(request),
      input = sideQuestion.safeParse(await jsonBody(request))
    if (!input.success) throw new HttpError(422, 'invalid_side_question')
    return ask(ctx, owner, parent(params.parent!), params.side!, input.data)
  })
  ctx.http.route(ctx, 'POST', thread + '/return', async ({ request, params }) => {
    const owner = await ownerOf(request),
      input = returnSideText.safeParse(await jsonBody(request))
    if (!input.success) throw new HttpError(422, 'invalid_side_return')
    return ctx.database.transaction((c) =>
      returnText(ctx, c, owner, parent(params.parent!), params.side!, input.data),
    )
  })
}
