import type { Context } from 'cordis'
import { once } from 'node:events'
import { workingFilePartBytes, workingFileQuery } from '@teloa/protocol'
import { fileInfoHeader } from '@teloa/protocol/node'
import { HttpError } from '../http/index.ts'
import { workspaceTarget } from './selection.ts'

export function mountWorkingFiles(ctx: Context) {
  ctx.http.route(
    ctx,
    'GET',
    '/api/environments/:id/file',
    async ({ request, response, params, url }) => {
      const owner = await ctx.identity.require(request),
        download = url.searchParams.get('download') === '1'
      if (url.searchParams.has('asEmployee')) throw new HttpError(403, 'owner_required')
      const query = workingFileQuery.safeParse({
        path: url.searchParams.get('path'),
        offset: Number(url.searchParams.get('offset') ?? 0),
        limit: Number(url.searchParams.get('limit') ?? workingFilePartBytes),
        version: url.searchParams.get('version'),
        ...(url.searchParams.has('exactPath')
          ? { exactPath: url.searchParams.get('exactPath') === '1' }
          : {}),
        ...(url.searchParams.has('officePdfSource')
          ? { officePdfSource: url.searchParams.get('officePdfSource') }
          : {}),
        ...(url.searchParams.has('officeFontsFor')
          ? { officeFontsFor: url.searchParams.get('officeFontsFor') }
          : {}),
      })
      if (
        !query.success ||
        (download && (!query.data.version || query.data.offset !== 0 || query.data.officePdfSource))
      )
        throw new HttpError(422, 'invalid_file_window')
      const target = () =>
        ctx.database.transaction((c) => workspaceTarget(c, owner, params.id!, false))
      const { nodeId } = await target()
      const check = async () => {
        await ctx.identity.require(request)
        if ((await target()).nodeId !== nodeId)
          throw new HttpError(409, 'context_environment_changed')
      }
      let piece = await ctx.nodes.readWorkingFile(nodeId, query.data)
      await check()
      const version = piece.info.version,
        total = piece.info.bytes
      const title = piece.info.path.split(/[/\\]/).at(-1) || 'download'
      const disposition = download
        ? "attachment; filename*=UTF-8''" + encodeURIComponent(title).replace(/'/g, '%27')
        : 'attachment'
      response.writeHead(200, {
        'cache-control': 'no-store',
        'content-type': 'application/octet-stream',
        'content-length': download ? total : piece.bytes.length,
        'x-content-type-options': 'nosniff',
        'content-disposition': disposition,
        'x-teloa-file-info': fileInfoHeader(piece.info),
      })
      if (!download) {
        response.end(piece.bytes)
        return
      }
      const controller = new AbortController()
      const close = () => controller.abort()
      response.once('close', close)
      try {
        for (let offset = 0; ;) {
          if (response.destroyed) return
          offset += piece.bytes.length
          if (offset === total) {
            response.end(piece.bytes)
            return
          }
          if (!response.write(piece.bytes))
            await once(response, 'drain', { signal: controller.signal })
          await check()
          piece = await ctx.nodes.readWorkingFile(nodeId, {
            ...query.data,
            offset,
            version,
            limit: workingFilePartBytes,
          })
          await check()
        }
      } catch {
        response.destroy()
      } finally {
        response.off('close', close)
      }
    },
  )
}
