import type { IncomingMessage } from 'node:http'
import type { Context } from 'cordis'
import { skillImportRequest } from '@teloa/protocol'
import { HttpError, jsonBody } from '../http/index.ts'
import { detail, fileBytes, listEditions, prepareImport, uploadContent } from './store.ts'
import { teamSkillInstallations } from './installations.ts'
export { confirmedEdition, readEditionFile } from './store.ts'
export { directoryPackage, directoryReference } from './definition.ts'

async function readUpload(request: IncomingMessage, length: number) {
  if (request.headers['content-type']?.split(';')[0] !== 'application/octet-stream')
    throw new HttpError(415, 'binary_content_required')
  if (
    request.headers['content-length'] !== undefined &&
    Number(request.headers['content-length']) !== length
  )
    throw new HttpError(422, 'skill_upload_length_mismatch')
  const bytes = Buffer.alloc(length)
  let offset = 0
  for await (const part of request) {
    if (offset + part.length > length) throw new HttpError(413, 'body_too_large')
    bytes.set(part, offset)
    offset += part.length
  }
  if (offset !== length) throw new HttpError(422, 'skill_upload_length_mismatch')
  return bytes
}
export const skillLibraryPlugin = {
  inject: ['http', 'identity', 'database', 'files'],
  apply(ctx: Context) {
    const root = '/api/skill-library'
    const owner = async (request: IncomingMessage, url: URL) => {
      const session = await ctx.identity.require(request)
      if (url.searchParams.has('asEmployee')) throw new HttpError(403, 'workspace_owner_required')
      return session.workspace.id
    }
    ctx.http.route(ctx, 'GET', '/api/skill-installations', async ({ request, url }) =>
      teamSkillInstallations(ctx, await owner(request, url), url.searchParams),
    )
    ctx.http.route(ctx, 'POST', root + '/imports', async ({ request, url }) => {
      const workspace = await owner(request, url)
      const result = skillImportRequest.safeParse(await jsonBody(request))
      if (!result.success) throw new HttpError(422, 'invalid_skill_directory')
      return ctx.database.transaction((c) => prepareImport(ctx, c, workspace, result.data))
    })
    ctx.http.route(ctx, 'PUT', root + '/imports/:id/content', async ({ request, url, params }) =>
      uploadContent(ctx, await owner(request, url), params.id!, (length) =>
        readUpload(request, length),
      ),
    )
    ctx.http.route(ctx, 'GET', root, async ({ request, url }) => ({
      items: await listEditions(ctx.database.pool, await owner(request, url)),
    }))
    ctx.http.route(ctx, 'GET', root + '/:id', async ({ request, url, params }) =>
      detail(ctx, await owner(request, url), params.id!),
    )
    ctx.http.route(
      ctx,
      'GET',
      root + '/:id/files/:index',
      async ({ request, response, url, params }) => {
        const workspace = await owner(request, url)
        if (!/^\d{1,3}$/u.test(params.index!)) throw new HttpError(404, 'local_skill_file_missing')
        const { file, bytes } = await fileBytes(ctx, workspace, params.id!, Number(params.index))
        const name = encodeURIComponent(file.path.split('/').at(-1)!).replace(
          /['()*]/gu,
          (c) => '%' + c.charCodeAt(0).toString(16),
        )
        response.writeHead(200, {
          'content-type': 'application/octet-stream',
          'content-length': bytes.length,
          'content-disposition': "attachment; filename*=UTF-8''" + name,
          'cache-control': 'no-store',
          'x-content-type-options': 'nosniff',
        })
        response.end(bytes)
      },
    )
  },
}
