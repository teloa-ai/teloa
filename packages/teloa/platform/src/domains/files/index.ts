import type { Context } from 'cordis'
import { pipeline } from 'node:stream/promises'
import { contentDigest } from '@teloa/protocol/node'
import { HttpError } from '../http/index.ts'
import { FileStore } from './store.ts'
export { FileStore } from './store.ts'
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
