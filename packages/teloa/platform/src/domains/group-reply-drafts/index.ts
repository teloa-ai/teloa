import type { IncomingMessage } from 'node:http'
import type { Context } from 'cordis'
import { askGroupReply, groupReplyEdit, openGroupReplyDraft } from '@teloa/protocol'
import { HttpError, jsonBody } from '../http/index.ts'
import { askReply } from './questions.ts'
import { answer, changeDraft, openDraft, readDraft, sourceMessage } from './store.ts'

function before(value: string | null) {
  if (value !== null && (!/^\d{1,19}$/.test(value) || BigInt(value) > 9223372036854775807n))
    throw new HttpError(400, 'invalid_reply_cursor')
  return value
}
export const groupReplyDraftsPlugin = {
  inject: {
    http: { required: true },
    identity: { required: true },
    database: { required: true },
    groups: { required: true },
    executions: { required: true },
    workspaceModels: { required: true },
    nodes: { required: false },
  },
  apply(ctx: Context) {
    const list = '/api/groups/:group/messages/:message/reply-drafts',
      item = '/api/groups/:group/reply-drafts/:id'
    async function principal(request: IncomingMessage, url: URL) {
      const owner = await ctx.identity.require(request)
      if (url.searchParams.has('asEmployee')) throw new HttpError(403, 'owner_session_required')
      return owner
    }
    ctx.http.route(ctx, 'GET', list, async ({ request, url, params }) => {
      const owner = await principal(request, url),
        cursor = before(url.searchParams.get('before'))
      return ctx.database.transaction(async (c) => {
        await sourceMessage(c, owner, params.group!, params.message!)
        const { rows } = await c.query<{
          id: string
          state: string
          revision: number
          position: string
        }>(
          'SELECT id,state,revision,position::text AS position FROM group_reply_drafts d WHERE d.group_id=$1 AND d.source_message_id=$2 AND d.workspace_id=$3 AND d.owner_id=$4 AND ($5::bigint IS NULL OR d.position<$5) ORDER BY d.position DESC LIMIT 51',
          [params.group!, params.message!, owner.workspace.id, owner.userId, cursor],
        )
        return { drafts: rows.slice(0, 50), next: rows.length > 50 ? rows[49]!.position : null }
      })
    })
    ctx.http.route(ctx, 'POST', list, async ({ request, url, params }) => {
      const owner = await principal(request, url),
        input = openGroupReplyDraft.safeParse(await jsonBody(request))
      if (!input.success) throw new HttpError(422, 'invalid_reply_draft')
      return ctx.database.transaction((c) =>
        openDraft(c, owner, params.group!, params.message!, input.data.requestId, input.data.body),
      )
    })
    ctx.http.route(ctx, 'GET', item, async ({ request, url, params }) => {
      const owner = await principal(request, url)
      return ctx.database.transaction(async (c) => {
        const draft = await readDraft(c, owner, params.group!, params.id!)
        return { draft, answer: await answer(c, draft.id) }
      })
    })
    ctx.http.route(ctx, 'GET', item + '/editions', async ({ request, url, params }) => {
      const owner = await principal(request, url),
        cursor = before(url.searchParams.get('before'))
      return ctx.database.transaction(async (c) => {
        const draft = await readDraft(c, owner, params.group!, params.id!)
        const { rows } = await c.query(
          'SELECT revision,body,reason,state FROM group_reply_editions WHERE draft_id=$1 AND ($2::bigint IS NULL OR revision<$2) ORDER BY revision DESC LIMIT 21',
          [draft.id, cursor],
        )
        return {
          editions: rows.slice(0, 20),
          next: rows.length > 20 ? String(rows[19]!.revision) : null,
        }
      })
    })
    ctx.http.route(ctx, 'POST', item + '/changes', async ({ request, url, params }) => {
      const owner = await principal(request, url),
        input = groupReplyEdit.safeParse(await jsonBody(request))
      if (!input.success) throw new HttpError(422, 'invalid_reply_change')
      return ctx.database.transaction((c) =>
        changeDraft(ctx, c, owner, params.group!, params.id!, input.data),
      )
    })
    ctx.http.route(ctx, 'POST', item + '/questions', async ({ request, url, params }) => {
      const owner = await principal(request, url),
        input = askGroupReply.safeParse(await jsonBody(request))
      if (!input.success) throw new HttpError(422, 'invalid_reply_question')
      if (!ctx.nodes) throw new HttpError(503, 'node_offline')
      return askReply(ctx, owner, params.group!, params.id!, input.data)
    })
  },
}
