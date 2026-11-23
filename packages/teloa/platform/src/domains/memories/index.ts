import type { Context } from 'cordis'
import type { KeyObject } from 'node:crypto'
import { changeMemory, createMemory, memoryScope, memorySource, memoryId } from '@teloa/protocol'
import {
  canonicalJson,
  conversationContextInput,
  privateMemoryInput,
  sealScopedInput,
  sha256,
} from '@teloa/protocol/node'
import { HttpError, jsonBody } from '../http/index.ts'
import { personalInput } from '../executions/index.ts'
import { conversationHistory } from './conversation-history.ts'
import { MemoryStore } from './store.ts'
declare module 'cordis' {
  interface Context {
    memories: MemoryStore
  }
}
function scopeOf(kind: string, subject: string) {
  const s = memoryScope.safeParse(
    kind === 'private' && subject === 'self' ? { kind } : { kind, id: subject },
  )
  if (!s.success) throw new HttpError(404, 'memory_scope_unavailable')
  return s.data
}
function idOf(s: string | null) {
  if (!memoryId.safeParse(s).success) throw new HttpError(404, 'memory_not_found')
  return s!
}
function versionOf(s: string) {
  if (!/^[1-9][0-9]{0,8}$/.test(s)) throw new HttpError(400, 'invalid_memory_version')
  return Number(s)
}
function viewerOf(url: URL) {
  const actor = url.searchParams.get('asEmployee')
  return actor === null ? null : idOf(actor)
}
export const memoriesPlugin = {
  inject: [
    'database',
    'http',
    'identity',
    'materials',
    'groups',
    'workDeliveries',
    'projectAssignments',
  ],
  apply(ctx: Context, options: { key?: KeyObject }) {
    const store = new MemoryStore(ctx)
    ctx.set('memories', store)
    const root = '/api/memories/:kind/:subject',
      item = root + '/:entry',
      version = item + '/versions/:version'
    ctx.http.route(
      ctx,
      'GET',
      '/api/memories/private/self/message-sources',
      async ({ request, url }) => {
        const owner = await ctx.identity.require(request)
        if (url.searchParams.has('asEmployee')) throw new HttpError(404, 'memory_scope_unavailable')
        const before = url.searchParams.get('before')
        if (before !== null && !/^[1-9][0-9]{0,17}$/.test(before))
          throw new HttpError(422, 'invalid_memory_cursor')
        const { rows } = await ctx.database.pool.query<{
          messageId: string
          conversationId: string
          sequence: string
          preview: string
        }>(
          `SELECT m.id AS "messageId",v.id AS "conversationId",m.sequence::text AS sequence,left(m.body,120) AS preview
         FROM conversation_messages m JOIN main_conversations v ON v.id=m.conversation_id AND v.owner_id=$1 AND v.workspace_id=$2
         WHERE NOT EXISTS(SELECT 1 FROM employee_conversation_targets t WHERE t.conversation_id=v.id) AND NOT EXISTS(SELECT 1 FROM executions x WHERE x.id=m.execution_id AND x.task_id IS NOT NULL) AND ($3::bigint IS NULL OR m.sequence<$3) ORDER BY m.sequence DESC LIMIT 26`,
          [owner.userId, owner.workspace.id, before],
        )
        const items = rows.slice(0, 25)
        return { items, next: rows.length > 25 ? items.at(-1)!.sequence : null }
      },
    )
    ctx.http.route(ctx, 'GET', root, async ({ request, params, url }) => {
      const owner = await ctx.identity.require(request),
        scope = scopeOf(params.kind!, params.subject!),
        q = url.searchParams.get('q')?.trim() ?? '',
        after = url.searchParams.get('after')
      if (q.length > 240) throw new HttpError(422, 'invalid_memory_query')
      return ctx.database.transaction((c) =>
        store.list(c, owner, scope, viewerOf(url), q, after === null ? null : idOf(after)),
      )
    })
    ctx.http.route(ctx, 'GET', version, async ({ request, params, url }) => {
      const owner = await ctx.identity.require(request)
      return ctx.database.transaction((c) =>
        store.version(
          c,
          owner,
          scopeOf(params.kind!, params.subject!),
          idOf(params.entry!),
          versionOf(params.version!),
          viewerOf(url),
        ),
      )
    })
    ctx.http.route(ctx, 'POST', version + '/source', async ({ request, params, url }) => {
      const owner = await ctx.identity.require(request),
        source = memorySource.safeParse(await jsonBody(request))
      if (!source.success) throw new HttpError(422, 'invalid_memory_source')
      return ctx.database.transaction((c) =>
        store.inspectSource(
          c,
          owner,
          scopeOf(params.kind!, params.subject!),
          idOf(params.entry!),
          versionOf(params.version!),
          viewerOf(url),
          source.data,
        ),
      )
    })
    ctx.http.route(ctx, 'POST', root, async ({ request, params, url }) => {
      const owner = await ctx.identity.require(request),
        scope = scopeOf(params.kind!, params.subject!)
      if (viewerOf(url) !== null) throw new HttpError(403, 'memory_owner_required')
      const input = createMemory.safeParse(await jsonBody(request))
      if (!input.success) throw new HttpError(422, 'invalid_memory')
      return ctx.database.transaction((c) => store.create(c, owner, scope, input.data))
    })
    ctx.http.route(ctx, 'POST', item + '/changes', async ({ request, params, url }) => {
      const owner = await ctx.identity.require(request),
        scope = scopeOf(params.kind!, params.subject!)
      if (viewerOf(url) !== null) throw new HttpError(403, 'memory_owner_required')
      const input = changeMemory.safeParse(await jsonBody(request))
      if (!input.success) throw new HttpError(422, 'invalid_memory_change')
      return ctx.database.transaction((c) =>
        store.change(c, owner, scope, idOf(params.entry!), input.data),
      )
    })
    for (const resource of ['private-memory', 'conversation-context'] as const) {
      ctx.http.route(ctx, 'POST', '/node/executions/:id/' + resource, ({ request, params }) =>
        personalInput(
          ctx.database,
          options.key,
          request,
          params.id!,
          resource,
          async (c, row, recipient) => {
            const entries = row.personal
              ? await store.context(
                  c,
                  { userId: row.owner, workspace: { id: row.workspace } },
                  { kind: 'private' },
                  null,
                )
              : []
            const result = {
              executionId: params.id!,
              conversationId: row.conversation,
              fingerprint: entries.length ? sha256(canonicalJson(entries)) : '',
              entries,
            }
            if (resource === 'private-memory')
              return sealScopedInput(recipient, privateMemoryInput, result)
            const history = row.personal
              ? await conversationHistory(
                  c,
                  params.id!,
                  row.conversation,
                  entries.map((entry) => sha256(canonicalJson(entry))),
                )
              : { privacyRevision: '0', lastForeignMessage: null, messages: [] }
            return sealScopedInput(recipient, conversationContextInput, { ...result, history })
          },
        ),
      )
    }
  },
}
