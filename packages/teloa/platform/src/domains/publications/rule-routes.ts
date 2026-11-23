import type { Context } from 'cordis'
import { z } from 'zod'
import { savePublicationRule, retryPublicationJob } from '@teloa/protocol'
import { HttpError, jsonBody } from '../http/index.ts'
import { listJobs, listRules, retryJob, ruleEvidence, saveRule } from './rules.ts'
import { runPublicationJob } from './rule-jobs.ts'
import type { ArtifactPublications } from './store.ts'

export function mountPublicationRules(ctx: Context, publications: ArtifactPublications) {
  const path = '/api/publication-rules'
  const ownerOf = async (request: import('node:http').IncomingMessage, url: URL) => {
    const owner = await ctx.identity.require(request)
    if (url.searchParams.has('asEmployee')) throw new HttpError(403, 'publication_owner_required')
    return owner
  }
  const cursor = (url: URL) => {
    const value = url.searchParams.get('before')
    if (value !== null && !z.uuid().safeParse(value).success)
      throw new HttpError(400, 'invalid_publication_cursor')
    return value
  }
  ctx.http.route(ctx, 'GET', path, async ({ request, url }) => {
    const owner = await ownerOf(request, url)
    return ctx.database.transaction(async (c) => ({ items: await listRules(c, owner) }))
  })
  ctx.http.route(ctx, 'POST', path, async ({ request, url }) => {
    const owner = await ownerOf(request, url),
      input = savePublicationRule.safeParse(await jsonBody(request))
    if (!input.success) throw new HttpError(422, 'invalid_publication_rule')
    return ctx.database.transaction((c) => saveRule(c, owner, input.data))
  })
  ctx.http.route(ctx, 'GET', path + '/projects/:id/evidence', async ({ request, url, params }) => {
    const owner = await ownerOf(request, url)
    const before = cursor(url)
    const ids = url.searchParams.get('ids')?.split(',')
    if (
      !z.uuid().safeParse(params.id).success ||
      (ids &&
        (before ||
          !z.array(z.uuid()).min(1).max(32).safeParse(ids).success ||
          new Set(ids).size !== ids.length))
    )
      throw new HttpError(400, 'invalid_publication_evidence_selection')
    return ctx.database.transaction(async (c) => {
      const result = await ruleEvidence(c, owner, params.id!, before, ids)
      if (ids && result.items.length !== ids.length)
        throw new HttpError(422, 'publication_evidence_not_in_project')
      return result
    })
  })
  ctx.http.route(ctx, 'GET', path + '/jobs', async ({ request, url }) => {
    const owner = await ownerOf(request, url)
    return ctx.database.transaction((c) => listJobs(c, owner, cursor(url)))
  })
  ctx.http.route(ctx, 'POST', path + '/jobs/:id/retry', async ({ request, url, params }) => {
    const owner = await ownerOf(request, url),
      input = retryPublicationJob.safeParse(await jsonBody(request))
    if (!input.success || !z.uuid().safeParse(params.id).success)
      throw new HttpError(422, 'invalid_publication_retry')
    return ctx.database.transaction((c) =>
      retryJob(c, owner, params.id!, input.data.requestId, input.data.expectedAttempts),
    )
  })
  let running: Promise<unknown> | undefined
  const timer = setInterval(() => {
    if (!running && ctx.database.ready)
      running = ctx.database
        .transaction((c) => runPublicationJob(ctx, c, publications))
        .catch((error: unknown) =>
          console.error(
            'Publication job failed',
            (error as { code?: string }).code ?? 'internal_error',
          ),
        )
        .finally(() => {
          running = undefined
        })
  }, 350).unref()
  const stop = async () => {
    clearInterval(timer)
    await running
  }
  ctx.on('platform-stopping', stop)
  ctx.on('dispose', stop)
}
