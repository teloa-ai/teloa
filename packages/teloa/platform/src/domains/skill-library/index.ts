import type { IncomingMessage } from 'node:http'
import { pipeline } from 'node:stream/promises'
import type { Context } from 'cordis'
import {
  employeeScriptGrantRequest,
  skillDirectoryLimits,
  skillImportRequest,
  skillProgramPermissionRequest,
} from '@teloa/protocol'
import { HttpError, jsonBody } from '../http/index.ts'
import {
  decideEmployeeScriptGrant,
  employeeScriptGrantReceipt,
  employeeScriptGrants,
} from './employee-programs.ts'
import { detail, fileBytes, listEditions, prepareImport, uploadContent } from './store.ts'
import { teamSkillInstallations } from './installations.ts'
import {
  decideProgramPermission,
  downloadProgram,
  programManifest,
  programDetail,
  programReceipt,
  storeProgram,
} from './programs.ts'
export { confirmedEdition, readEditionFile } from './store.ts'
export { directoryPackage, directoryReference } from './definition.ts'

async function readUpload(request: IncomingMessage, length?: number) {
  if (request.headers['content-type']?.split(';')[0] !== 'application/octet-stream')
    throw new HttpError(415, 'binary_content_required')
  const announced =
    request.headers['content-length'] === undefined
      ? undefined
      : Number(request.headers['content-length'])
  if (announced !== undefined && announced > skillDirectoryLimits.totalBytes)
    throw new HttpError(413, 'body_too_large')
  if (length !== undefined && announced !== undefined && announced !== length)
    throw new HttpError(422, 'skill_upload_length_mismatch')
  const chunks: Buffer[] = []
  const limit = length ?? skillDirectoryLimits.totalBytes
  let offset = 0
  for await (const part of request) {
    if (offset + part.length > limit) throw new HttpError(413, 'body_too_large')
    chunks.push(part)
    offset += part.length
  }
  if (length !== undefined && offset !== length)
    throw new HttpError(422, 'skill_upload_length_mismatch')
  return Buffer.concat(chunks, offset)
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
    const program = '/api/teams/:team/skills/:resource/program'
    const artifact = program + '/versions/:version/artifacts/:digest'
    const scope = async (request: IncomingMessage, url: URL, params: Record<string, string>) => ({
      workspace: await owner(request, url),
      team: params.team!,
      resource: params.resource!,
    })
    ctx.http.route(ctx, 'GET', program, async ({ request, url, params }) =>
      programDetail(ctx, await scope(request, url, params)),
    )
    ctx.http.route(ctx, 'PUT', artifact, async ({ request, url, params }) =>
      storeProgram(ctx, await scope(request, url, params), params.version!, params.digest!, () =>
        readUpload(request),
      ),
    )
    ctx.http.route(ctx, 'GET', artifact, async ({ request, response, url, params }) => {
      const { file, stream, name } = await downloadProgram(
        ctx,
        await scope(request, url, params),
        params.version!,
        params.digest!,
      )
      response.writeHead(200, {
        'content-type': 'application/octet-stream',
        'content-length': file.bytes,
        'content-disposition': "attachment; filename*=UTF-8''" + encodeURIComponent(name),
        'cache-control': 'no-store',
        'x-content-type-options': 'nosniff',
      })
      await pipeline(stream, response)
    })
    ctx.http.route(ctx, 'GET', artifact + '/manifest', async ({ request, url, params }) =>
      programManifest(ctx, await scope(request, url, params), params.version!, params.digest!),
    )
    ctx.http.route(ctx, 'POST', program + '/permissions', async ({ request, url, params }) => {
      const selected = await scope(request, url, params),
        change = skillProgramPermissionRequest.safeParse(await jsonBody(request))
      if (!change.success) throw new HttpError(422, 'invalid_skill_program_permission')
      return decideProgramPermission(ctx, selected, change.data)
    })
    ctx.http.route(ctx, 'GET', program + '/permissions/:id', async ({ request, url, params }) =>
      programReceipt(ctx.database.pool, await scope(request, url, params), params.id!),
    )
    const employeeGrants = program + '/employees/:employee/grants'
    ctx.http.route(ctx, 'GET', employeeGrants, async ({ request, url, params }) =>
      employeeScriptGrants(ctx.database.pool, await scope(request, url, params), params.employee!),
    )
    ctx.http.route(ctx, 'POST', employeeGrants, async ({ request, url, params }) => {
      const selected = await scope(request, url, params)
      const input = employeeScriptGrantRequest.safeParse(await jsonBody(request))
      if (!input.success) throw new HttpError(422, 'invalid_employee_script_grant')
      return decideEmployeeScriptGrant(ctx, selected, params.employee!, input.data)
    })
    ctx.http.route(ctx, 'GET', employeeGrants + '/:id', async ({ request, url, params }) =>
      employeeScriptGrantReceipt(
        ctx.database.pool,
        await scope(request, url, params),
        params.employee!,
        params.id!,
      ),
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
