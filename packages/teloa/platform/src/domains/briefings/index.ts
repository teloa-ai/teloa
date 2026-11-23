import type { Context } from 'cordis'
import { z } from 'zod'
import { briefingPreferences } from '@teloa/protocol'
import { HttpError, jsonBody } from '../http/index.ts'
import {
  briefingSettings,
  editBriefing,
  listBriefings,
  prepareBriefing,
  publishBriefing,
  scheduleBriefing,
  submitBriefing,
} from './store.ts'
export const briefingsPlugin = {
  inject: ['database', 'identity', 'http', 'auxiliaryModels', 'memories'],
  apply(ctx: Context) {
    ctx.on(
      'dispose',
      ctx.auxiliaryModels.register('briefing', {
        prepare: (c, o, s) => prepareBriefing(ctx, c, o, String(s.runId)),
        publish: (c, o, s, j, out) => publishBriefing(c, o, String(s.runId), j, out),
      }),
    )
    ctx.http.route(ctx, 'GET', '/api/settings/briefings', async ({ request }) => {
      const owner = await ctx.identity.require(request)
      return ctx.database.transaction((c) => briefingSettings(c, owner))
    })
    ctx.http.route(ctx, 'PUT', '/api/settings/briefings', async ({ request }) => {
      const owner = await ctx.identity.require(request),
        s = briefingPreferences.safeParse(await jsonBody(request))
      if (!s.success) throw new HttpError(422, 'invalid_briefing_settings')
      return ctx.database.transaction((c) =>
        editBriefing(c, owner, s.data.expectedRevision, s.data.planId, s.data.teamIds),
      )
    })
    ctx.http.route(ctx, 'GET', '/api/briefings', async ({ request }) => {
      const owner = await ctx.identity.require(request)
      return ctx.database.transaction((c) => listBriefings(c, owner))
    })
    ctx.http.route(ctx, 'POST', '/api/briefings/:run/deliver', async ({ request, params }) => {
      const owner = await ctx.identity.require(request),
        p = z.strictObject({ requestId: z.uuid() }).safeParse(await jsonBody(request))
      if (!p.success) throw new HttpError(422, 'invalid_briefing_request')
      return ctx.database.transaction((c) =>
        submitBriefing(ctx, c, owner, params.run!, p.data.requestId),
      )
    })
    let pending: Promise<void> | undefined
    const timer = setInterval(() => {
      if (!ctx.database.ready || pending) return
      pending = ctx.database
        .transaction((c) => scheduleBriefing(ctx, c))
        .catch((e: unknown) =>
          console.error(
            'Briefing schedule failed',
            (e as { code?: string }).code ?? 'internal_error',
          ),
        )
        .finally(() => {
          pending = undefined
        })
    }, 750).unref()
    const stop = async () => {
      clearInterval(timer)
      await pending
    }
    ctx.on('platform-stopping', stop)
    ctx.on('dispose', stop)
  },
}
