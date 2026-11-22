import type { Context } from 'cordis'
import type { ServerResponse } from 'node:http'
import { sessionRoutes } from '@teloa/protocol'
import { jsonBody, type RequestContext } from '../http/index.ts'
import { Identity, sessionToken } from './service.ts'
export type { Principal } from './service.ts'

declare module 'cordis' {
  interface Context {
    identity: Identity
  }
}

function cookie(response: ServerResponse, token: string, maxAge: number, secure: boolean) {
  response.setHeader(
    'set-cookie',
    'teloa_session=' +
      token +
      '; Path=/; HttpOnly; SameSite=Lax; Max-Age=' +
      maxAge +
      (secure ? '; Secure' : ''),
  )
}

export const identityPlugin = {
  inject: ['database', 'http'],
  apply(ctx: Context, options: { secureCookies?: boolean } = {}) {
    const identity = new Identity(ctx.database)
    ctx.set('identity', identity)
    const secure = options.secureCookies ?? false
    async function authenticate({ request, response }: RequestContext, setup: boolean) {
      const body = await jsonBody(request)
      const token = setup
        ? await identity.initialize(body.password, body.setupCode)
        : await identity.login(body.password)
      cookie(response, token, 30 * 24 * 3600, secure)
      return identity.current(token)
    }
    ctx.http.route(ctx, 'GET', sessionRoutes.current, ({ request }) =>
      identity.current(sessionToken(request)),
    )
    ctx.http.route(ctx, 'POST', sessionRoutes.initialize, (request) => authenticate(request, true))
    ctx.http.route(ctx, 'POST', sessionRoutes.login, (request) => authenticate(request, false))
    ctx.http.route(ctx, 'POST', sessionRoutes.logout, async ({ request, response }) => {
      const owner = await identity.require(request)
      await identity.revoke(owner.userId, owner.sessionId)
      cookie(response, '', 0, secure)
      return { status: 'signed-out' }
    })
    ctx.http.route(ctx, 'GET', sessionRoutes.sessions, async ({ request }) =>
      identity.sessions((await identity.require(request)).userId),
    )
    ctx.http.route(ctx, 'DELETE', sessionRoutes.sessions + '/:id', async ({ request, params }) => {
      await identity.revoke((await identity.require(request)).userId, params.id!)
      return { revoked: true }
    })
  },
}
