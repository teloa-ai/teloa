import type { Context } from 'cordis'
import type { IncomingMessage } from 'node:http'
import { decideRecordChange } from '@teloa/protocol'
import { HttpError, jsonBody } from '../http/index.ts'
import { RecordChanges } from './service.ts'

declare module 'cordis' {
  interface Context {
    recordChanges: RecordChanges
  }
}
export const recordChangesPlugin = {
  inject: ['database', 'identity', 'http', 'recordVisibility', 'businessRecords'],
  apply(ctx: Context) {
    const changes = new RecordChanges(ctx)
    ctx.set('recordChanges', changes)
    ctx.on('business-facts-published', (c, owner, team, ids) =>
      changes.factsChanged(c, owner, team, ids),
    )
    const root = '/api/teams/:team/record-changes'
    const owner = async (request: IncomingMessage, url: URL) => {
      const scope = await ctx.identity.require(request)
      if (url.searchParams.has('asEmployee')) throw new HttpError(403, 'owner_required')
      return scope
    }
    ctx.http.route(ctx, 'GET', root, async ({ request, url, params }) =>
      changes.list(
        await owner(request, url),
        params.team!,
        url.searchParams.get('task'),
        url.searchParams.get('before'),
        url.searchParams.get('fact'),
        url.searchParams.get('history'),
      ),
    )
    ctx.http.route(ctx, 'GET', root + '/:id', async ({ request, url, params }) => {
      const scope = await owner(request, url)
      const raw = url.searchParams.get('revision'),
        edition = raw === null ? null : Number(raw)
      if (raw !== null && (!/^[1-9][0-9]{0,9}$/.test(raw) || Number(raw) > 2147483647))
        throw new HttpError(400, 'invalid_record_change_revision')
      return changes.read(scope, params.team!, params.id!, edition)
    })
    ctx.http.route(ctx, 'POST', root + '/:id/decisions', async ({ request, url, params }) => {
      const scope = await owner(request, url),
        parsed = decideRecordChange.safeParse(await jsonBody(request))
      if (!parsed.success) throw new HttpError(422, 'invalid_record_change_decision')
      return changes.decide(scope, params.team!, params.id!, parsed.data)
    })
  },
}
