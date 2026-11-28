import type { Context } from 'cordis'
import type { IncomingMessage } from 'node:http'
import {
  adoptResourceDraft,
  askResourceDraft,
  createResourceDraft,
  draftFileSelection,
  draftFileDownload,
  discardResourceDraft,
  editResourceDraft,
  previewResourceDraft,
} from '@teloa/protocol'
import { HttpError, jsonBody } from '../http/index.ts'
import { buildDraftFile } from './distribution.ts'
import { adoptDraft, previewDraft } from './preview.ts'
import {
  createDraft,
  discardDraft,
  draft,
  editDraft,
  history,
  listDrafts,
  readDraftRequest,
} from './store.ts'
import { askDraft, questionList, readAnswer } from './questions.ts'
import { registerReplyDraftCards } from './message-cards.ts'

function revisionNumber(value: string | null) {
  if (value === null) return 2147483647
  const parsed = Number(value)
  if (!Number.isSafeInteger(parsed) || parsed < 1 || parsed > 2147483647)
    throw new HttpError(400, 'invalid_revision')
  return parsed
}

export const resourceDraftsPlugin = {
  inject: {
    http: { required: true },
    database: { required: true },
    identity: { required: true },
    teams: { required: true },
    executions: { required: true },
    workspaceModels: { required: true },
    nodes: { required: false },
  },
  apply(ctx: Context) {
    registerReplyDraftCards(ctx)
    const root = '/api/resource-drafts',
      item = root + '/:id'
    const ownerOf = async (request: IncomingMessage, url: URL) => {
      const owner = await ctx.identity.require(request)
      if (url.searchParams.has('asEmployee')) throw new HttpError(403, 'owner_session_required')
      return owner
    }
    ctx.http.route(ctx, 'GET', root, async ({ request, url }) => {
      const owner = await ownerOf(request, url)
      const resource = url.searchParams.get('resource')
      if (
        resource &&
        !['remote-mcp', 'application-template', 'other-template', 'employee-template'].includes(
          resource,
        )
      )
        throw new HttpError(400, 'invalid_draft_filter')
      return ctx.database.transaction((c) =>
        listDrafts(
          c,
          owner,
          url.searchParams.get('team'),
          url.searchParams.get('before'),
          resource ? { resource, history: url.searchParams.get('phase') === 'history' } : null,
        ),
      )
    })
    ctx.http.route(ctx, 'POST', root, async ({ request, url }) => {
      const owner = await ownerOf(request, url),
        input = createResourceDraft.safeParse(await jsonBody(request, 3 * 1024 * 1024))
      if (!input.success) throw new HttpError(422, 'invalid_resource_draft')
      return ctx.database.transaction((c) => createDraft(c, owner, input.data))
    })
    ctx.http.route(ctx, 'GET', root + '/requests/:requestId', async ({ request, url, params }) => {
      const owner = await ownerOf(request, url),
        id = createResourceDraft.shape.requestId.safeParse(params.requestId)
      if (!id.success) throw new HttpError(400, 'invalid_request_id')
      const result = await ctx.database.transaction((c) => readDraftRequest(c, owner, id.data))
      if (!result) throw new HttpError(404, 'resource_draft_request_missing')
      return result
    })
    ctx.http.route(ctx, 'GET', item, async ({ request, url, params }) => {
      const owner = await ownerOf(request, url)
      return ctx.database.transaction((c) => draft(c, owner, params.id!))
    })
    ctx.http.route(ctx, 'GET', item + '/editions', async ({ request, url, params }) => {
      const owner = await ownerOf(request, url)
      return ctx.database.transaction((c) =>
        history(c, owner, params.id!, revisionNumber(url.searchParams.get('before'))),
      )
    })
    ctx.http.route(ctx, 'GET', item + '/editions/:revision', async ({ request, url, params }) => {
      const owner = await ownerOf(request, url)
      return ctx.database.transaction((c) =>
        history(c, owner, params.id!, 0, revisionNumber(params.revision!)),
      )
    })
    const exports = item + '/editions/:revision/exports'
    ctx.http.route(ctx, 'POST', exports + '/preview', async ({ request, url, params }) => {
      const owner = await ownerOf(request, url)
      const input = draftFileSelection.safeParse(await jsonBody(request))
      if (!input.success) throw new HttpError(422, 'invalid_draft_file_selection')
      const result = await ctx.database.transaction((c) =>
        buildDraftFile(c, owner, params.id!, revisionNumber(params.revision!), input.data.selected),
      )
      return result.preview
    })
    ctx.http.route(
      ctx,
      'POST',
      exports + '/download',
      async ({ request, response, url, params }) => {
        const owner = await ownerOf(request, url)
        const input = draftFileDownload.safeParse(await jsonBody(request))
        if (!input.success) throw new HttpError(422, 'invalid_draft_file_selection')
        const { document, preview } = await ctx.database.transaction((c) =>
          buildDraftFile(
            c,
            owner,
            params.id!,
            revisionNumber(params.revision!),
            input.data.selected,
          ),
        )
        if (preview.digest !== input.data.digest) throw new HttpError(409, 'export_preview_changed')
        response.writeHead(200, {
          'cache-control': 'no-store',
          'content-type': 'application/json; charset=utf-8',
          'content-disposition': 'attachment; filename="' + preview.filename + '"',
          'content-length': preview.bytes,
          'x-content-type-options': 'nosniff',
        })
        response.end(document)
      },
    )
    ctx.http.route(ctx, 'POST', item + '/questions', async ({ request, url, params }) => {
      const owner = await ownerOf(request, url),
        input = askResourceDraft.safeParse(await jsonBody(request))
      if (!input.success) throw new HttpError(422, 'invalid_draft_question')
      if (!ctx.nodes) throw new HttpError(503, 'node_offline')
      return askDraft(ctx, owner, params.id!, input.data)
    })
    ctx.http.route(ctx, 'GET', item + '/questions', async ({ request, url, params }) => {
      const owner = await ownerOf(request, url)
      return ctx.database.transaction((c) =>
        questionList(c, owner, params.id!, url.searchParams.get('before')),
      )
    })
    ctx.http.route(ctx, 'GET', item + '/questions/:question', async ({ request, url, params }) => {
      const owner = await ownerOf(request, url)
      return ctx.database.transaction((c) => readAnswer(c, owner, params.id!, params.question!))
    })
    ctx.http.route(ctx, 'PUT', item, async ({ request, url, params }) => {
      const owner = await ownerOf(request, url),
        input = editResourceDraft.safeParse(await jsonBody(request, 3 * 1024 * 1024))
      if (!input.success) throw new HttpError(422, 'invalid_resource_draft')
      return ctx.database.transaction((c) => editDraft(c, owner, params.id!, input.data))
    })
    ctx.http.route(ctx, 'POST', item + '/preview', async ({ request, url, params }) => {
      const owner = await ownerOf(request, url),
        input = previewResourceDraft.safeParse(await jsonBody(request))
      if (!input.success) throw new HttpError(422, 'invalid_resource_draft')
      return ctx.database.transaction((c) => previewDraft(ctx, c, owner, params.id!, input.data))
    })
    ctx.http.route(ctx, 'POST', item + '/adopt', async ({ request, url, params }) => {
      const owner = await ownerOf(request, url),
        input = adoptResourceDraft.safeParse(await jsonBody(request))
      if (!input.success) throw new HttpError(422, 'invalid_resource_draft')
      return ctx.database.transaction((c) => adoptDraft(ctx, c, owner, params.id!, input.data))
    })
    ctx.http.route(ctx, 'POST', item + '/discard', async ({ request, url, params }) => {
      const owner = await ownerOf(request, url),
        input = discardResourceDraft.safeParse(await jsonBody(request))
      if (!input.success) throw new HttpError(422, 'invalid_resource_draft')
      return ctx.database.transaction((c) => discardDraft(c, owner, params.id!, input.data))
    })
  },
}
