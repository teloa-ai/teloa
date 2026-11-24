import type { Context } from 'cordis'
import { pipeline } from 'node:stream/promises'
import { contentDigest } from '@teloa/protocol/node'
import type { ConversationFile, ConversationFilePage } from '@teloa/protocol'
import { z } from 'zod'
import { requireConversation } from '../conversations/index.ts'
import { HttpError } from '../http/index.ts'
import { FileStore } from './store.ts'
import { registerConversationUploads } from './conversation-uploads.ts'
export { FileStore } from './store.ts'
export { attachMessageFiles, readMessageUploadIds } from './confirmed-inputs.ts'
declare module 'cordis' {
  interface Context {
    files: FileStore
  }
}
function partNumber(text: string) {
  if (!/^(0|[1-9][0-9]{0,5})$/.test(text)) throw new HttpError(416, 'invalid_chunk')
  return Number(text)
}
export const filesPlugin = {
  inject: ['database', 'http', 'identity'],
  apply(ctx: Context, config: { root?: string }) {
    const files = new FileStore(ctx.database, config.root)
    ctx.set('files', files)
    registerConversationUploads(ctx, files.content)
    if (config.root) {
      const collector = setInterval(
        () => void files.collect().catch(() => {}),
        60 * 60 * 1000,
      ).unref()
      ctx.on('dispose', () => clearInterval(collector))
    }
    ctx.http.route(ctx, 'GET', '/api/files/:id/metadata', async ({ request, params }) =>
      files.attachment(await ctx.identity.require(request), params.id!),
    )
    ctx.http.route(
      ctx,
      'GET',
      '/conversations/:id/files',
      async ({ request, params, url }): Promise<ConversationFilePage> => {
        const owner = await ctx.identity.require(request),
          conversation = params.id!,
          before = url.searchParams.get('before')
        if (before !== null && !z.uuid().safeParse(before).success)
          throw new HttpError(422, 'invalid_cursor')
        return ctx.database.transaction(async (client) => {
          await requireConversation(client, owner, conversation)
          const { rows } = await client.query<ConversationFile>(
            `SELECT f.id,f.purpose->>'name' AS title,f.execution_id AS "executionId",f.bytes::float8 AS bytes,f.digest
           FROM execution_files f JOIN executions e ON e.id=f.execution_id
           WHERE e.conversation_id=$1 AND f.complete AND f.linked_at IS NOT NULL AND f.purpose->>'kind'='attachment'
           AND ($2::uuid IS NULL OR (f.linked_at,f.id)<(SELECT p.linked_at,p.id FROM execution_files p
             JOIN executions prior ON prior.id=p.execution_id WHERE prior.conversation_id=$1 AND p.id=$2 AND p.complete AND p.purpose->>'kind'='attachment'))
           ORDER BY f.linked_at DESC,f.id DESC LIMIT 51`,
            [conversation, before],
          )
          const items = rows.slice(0, 50)
          return { items, next: rows.length > 50 ? items.at(-1)!.id : null }
        })
      },
    )
    ctx.http.route(ctx, 'GET', '/api/files/:id', async ({ request, response, params }) => {
      const result = await files.attachment(await ctx.identity.require(request), params.id!)
      response.writeHead(200, {
        'content-type': 'application/octet-stream',
        'content-length': result.file.bytes,
        'content-digest': contentDigest(result.file.digest),
        'cache-control': 'no-store',
        'x-content-type-options': 'nosniff',
        'content-disposition':
          "attachment; filename*=UTF-8''" + encodeURIComponent(result.name).replace(/'/g, '%27'),
      })
      await pipeline(await files.content.stream(result.file.id), response)
    })
    ctx.http.route(ctx, 'PUT', '/node/files/:id/parts/:part', async ({ request, params, url }) =>
      files.put(request, params.id!, partNumber(params.part!), url.pathname),
    )
    ctx.http.route(ctx, 'POST', '/node/files/:id/complete', async ({ request, params, url }) =>
      files.complete(request, params.id!, url.pathname),
    )
    ctx.http.route(
      ctx,
      'GET',
      '/node/files/:id/parts/:part',
      async ({ request, response, params, url }) => {
        const result = await files.download(
          request,
          params.id!,
          partNumber(params.part!),
          url.pathname,
        )
        response.writeHead(200, {
          'content-type': 'application/octet-stream',
          'content-length': result.bytes.length,
          'content-digest': result.digest,
          'cache-control': 'no-store',
        })
        response.end(result.bytes)
      },
    )
  },
}
