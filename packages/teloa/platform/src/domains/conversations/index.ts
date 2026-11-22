import { randomUUID } from 'node:crypto'
import type { Context } from 'cordis'
import { HttpError } from '../http/index.ts'

export const conversationsPlugin = {
  inject: ['http', 'identity', 'database'],
  apply(ctx: Context) {
    ctx.http.route(ctx, 'POST', '/conversations', async ({ request }) => {
      const scope = await ctx.identity.require(request)
      const id = randomUUID()
      await ctx.database.pool.query(
        'INSERT INTO conversations(id,owner_id,workspace_id) VALUES ($1,$2,$3)',
        [id, scope.userId, scope.workspace.id],
      )
      return { id }
    })
    ctx.http.route(ctx, 'GET', '/conversations', async ({ request }) => {
      const scope = await ctx.identity.require(request)
      const result = await ctx.database.pool.query(
        'SELECT id,created_at AS "createdAt" FROM conversations WHERE owner_id=$1 AND workspace_id=$2 ORDER BY created_at DESC,id',
        [scope.userId, scope.workspace.id],
      )
      return { conversations: result.rows }
    })
    ctx.http.route(ctx, 'GET', '/conversations/:id/messages', async ({ request, params, url }) => {
      const scope = await ctx.identity.require(request)
      const after = url.searchParams.get('after') ?? '0'
      if (!/^\d{1,19}$/.test(after) || BigInt(after) > 9223372036854775807n)
        throw new HttpError(400, 'invalid_cursor')
      const record = await ctx.database.pool.query(
        'SELECT id FROM conversations WHERE id::text=$1 AND owner_id=$2 AND workspace_id=$3',
        [params.id, scope.userId, scope.workspace.id],
      )
      if (!record.rowCount) throw new HttpError(404, 'conversation_not_found')
      const { rows } = await ctx.database.pool.query(
        `SELECT id,role,body,execution_id AS "executionId",sequence::text AS cursor,created_at AS "createdAt"
         FROM conversation_messages WHERE conversation_id=$1 AND sequence>$2 ORDER BY sequence LIMIT 101`,
        [record.rows[0].id, after],
      )
      const messages = rows.slice(0, 100)
      return {
        conversationId: params.id,
        messages,
        cursor: messages.at(-1)?.cursor ?? after,
        hasMore: rows.length > 100,
      }
    })
  },
}
