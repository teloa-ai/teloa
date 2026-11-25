import { createHash } from 'node:crypto'
import type { IncomingMessage } from 'node:http'
import type { Context } from 'cordis'
import * as oauth from 'oauth4webapi'
import { z } from 'zod'
import { oauthEndpoint, applicationOAuthConfig, startApplicationLogin } from '@teloa/protocol'
import { HttpError, jsonBody } from '../http/index.ts'
import { ApplicationGrants, type Selection } from './grants.ts'
import { issuerMetadata, exchangeCode, serviceToken, sameScopes, type Server } from './provider.ts'

type Input = z.infer<typeof startApplicationLogin>
type Pending = {
  state: string
  session: string
  expires: number
  selection: Selection
  endpoint: string
  server: Server
  redirect: string
  input: Input
  verifier: string
  nonce?: string
}
type Attempt = {
  session: string
  expires: number
  phase: 'waiting' | 'exchanging' | 'saved' | 'failed'
  reason?: string
  pending?: Pending
}
type Options = { publicOrigin?: string }
function redirectAddress(request: IncomingMessage, config: Options, issuer: string) {
  let origin: URL
  try {
    origin = new URL(config.publicOrigin ?? 'http://' + request.headers.host)
    if (
      !oauthEndpoint.safeParse(origin.origin).success ||
      origin.pathname !== '/' ||
      origin.search ||
      origin.hash ||
      origin.username ||
      origin.password ||
      (!config.publicOrigin && !['127.0.0.1', '[::1]', 'localhost'].includes(origin.hostname))
    )
      throw Error()
  } catch {
    throw new HttpError(409, 'oauth_public_origin_required')
  }
  return (
    origin.origin +
    '/api/application-oauth/callback/' +
    createHash('sha256').update(issuer).digest('hex')
  )
}
const revoke = z.strictObject({
  identityId: z.uuid(),
  connectionId: z.uuid(),
  expectedRevision: z.int().positive(),
})
declare module 'cordis' {
  interface Context {
    applicationOAuth: ApplicationGrants
  }
}
export const applicationOAuthPlugin = {
  inject: ['database', 'credentials', 'http', 'identity'],
  apply(ctx: Context, options: Options = {}) {
    const grants = new ApplicationGrants(ctx)
    ctx.set('applicationOAuth', grants)
    const attempts = new Map<string, Attempt>()
    function prune() {
      for (const [id, value] of attempts) if (value.expires <= Date.now()) attempts.delete(id)
    }
    const timer = setInterval(prune, 60000).unref()
    ctx.on('dispose', () => {
      clearInterval(timer)
      attempts.clear()
    })
    async function owner(request: IncomingMessage, url: URL) {
      const user = await ctx.identity.require(request)
      if (url.searchParams.has('asEmployee')) throw new HttpError(403, 'owner_session_required')
      return user
    }
    const path = '/api/teams/:team/applications/:app/oauth'
    ctx.http.route(ctx, 'POST', '/api/application-oauth/discover', async ({ request, url }) => {
      await owner(request, url)
      const { issuer, grant, network, caBundle } = applicationOAuthConfig.shape
      const input = z
        .strictObject({ issuer, grant, network, caBundle })
        .safeParse(await jsonBody(request, 98304))
      if (!input.success) throw new HttpError(422, 'invalid_oauth_settings')
      const server = await issuerMetadata({
        ...input.data,
        clientId: 'discovery',
        clientAuthentication: 'none',
        subjectField: 'sub',
        scopes: '',
      })
      return {
        authorizationEndpoint: server.authorization_endpoint,
        tokenEndpoint: server.token_endpoint,
        accountEndpoint: server.userinfo_endpoint,
      }
    })
    ctx.http.route(ctx, 'GET', '/api/application-oauth/apps', async ({ request, url }) => {
      const user = await owner(request, url)
      const { rows } = await ctx.database.pool.query(
        `SELECT t.id AS "teamId",t.name AS "teamName",r.id AS "applicationId",v.definition->>'title' AS title
        FROM visible_teams t JOIN workspaces w ON w.id=t.workspace_id JOIN team_resources r ON r.team_id=t.id JOIN team_versions v ON v.id=r.version_id
        WHERE t.workspace_id=$1 AND w.owner_id=$2 AND NOT t.is_example AND r.kind='application' AND v.definition#>>'{definition,authentication}'='oauth'
        ORDER BY t.name,title,r.id`,
        [user.workspace.id, user.userId],
      )
      return { items: rows }
    })
    ctx.http.route(ctx, 'GET', path, async ({ request, url, params }) => {
      const user = await owner(request, url)
      return ctx.database.transaction((c) =>
        grants.view(c, user, params.team!, params.app!, url.searchParams.get('connection')),
      )
    })
    ctx.http.route(ctx, 'POST', '/api/application-oauth/redirect', async ({ request, url }) => {
      await owner(request, url)
      const input = z.strictObject({ issuer: oauthEndpoint }).safeParse(await jsonBody(request))
      if (!input.success) throw new HttpError(422, 'invalid_oauth_settings')
      return { redirectUri: redirectAddress(request, options, input.data.issuer) }
    })
    ctx.http.route(ctx, 'POST', path + '/logins', async ({ request, params, url }) => {
      const user = await owner(request, url)
      const input = startApplicationLogin.safeParse(await jsonBody(request, 98304))
      if (!input.success) throw new HttpError(422, 'invalid_oauth_settings')
      const data = input.data,
        config = data.config
      const selection = {
        team: params.team!,
        app: params.app!,
        connection: data.connectionId,
        identity: data.identityId,
      }
      const checked = await ctx.database.transaction((c) =>
        grants.check(c, user, selection, data.expectedRevision),
      )
      if (!sameScopes(config.scopes, checked.scopes))
        throw new HttpError(409, 'oauth_scope_changed')
      config.scopes = checked.scopes.join(' ')
      if (config.grant === 'client_credentials') {
        const server = await issuerMetadata(config)
        const token = await serviceToken(server, config, data.clientSecret)
        const current = await ctx.identity.require(request)
        if (current.sessionId !== user.sessionId) throw new HttpError(409, 'oauth_login_expired')
        await grants.save(
          current,
          selection,
          data.expectedRevision,
          checked.endpoint,
          config,
          server,
          token,
        )
        return { state: 'saved' }
      }
      const redirect = redirectAddress(request, options, config.issuer)
      const server = await issuerMetadata(config)
      if (!server.authorization_endpoint) throw new HttpError(422, 'invalid_oauth_settings')
      const state = oauth.generateRandomState(),
        verifier = oauth.generateRandomCodeVerifier()
      const target = new URL(server.authorization_endpoint)
      target.searchParams.set('response_type', 'code')
      target.searchParams.set('client_id', config.clientId)
      target.searchParams.set('redirect_uri', redirect)
      target.searchParams.set('state', state)
      target.searchParams.set('code_challenge', await oauth.calculatePKCECodeChallenge(verifier))
      target.searchParams.set('code_challenge_method', 'S256')
      if (config.scopes) target.searchParams.set('scope', config.scopes)
      const nonce = config.scopes.split(' ').includes('openid') ? oauth.generateRandomNonce() : null
      if (nonce) target.searchParams.set('nonce', nonce)
      prune()
      if (attempts.size >= 128) throw new HttpError(429, 'oauth_login_pending')
      const session = user.sessionId,
        expires = Date.now() + 5 * 60_000
      attempts.set(state, {
        session,
        expires,
        phase: 'waiting',
        pending: {
          state,
          session,
          expires,
          selection,
          endpoint: checked.endpoint,
          server,
          redirect,
          input: data,
          verifier,
          ...(nonce ? { nonce } : {}),
        },
      })
      return { state, startUrl: target.href, redirectUri: redirect }
    })
    ctx.http.route(
      ctx,
      'GET',
      '/api/application-oauth/logins/:state',
      async ({ request, url, params }) => {
        const user = await owner(request, url)
        prune()
        const attempt = attempts.get(params.state!)
        if (!attempt || attempt.session !== user.sessionId)
          throw new HttpError(404, 'oauth_login_expired')
        return { state: attempt.phase, ...(attempt.reason ? { reason: attempt.reason } : {}) }
      },
    )
    ctx.http.route(
      ctx,
      'GET',
      '/api/application-oauth/callback/:issuer',
      async ({ request, response, url, params }) => {
        const user = await owner(request, url)
        prune()
        const states = url.searchParams.getAll('state')
        const attempt = states.length === 1 ? attempts.get(states[0]!) : undefined
        const pending = attempt?.pending
        if (
          !attempt ||
          !pending ||
          attempt.phase !== 'waiting' ||
          attempt.session !== user.sessionId ||
          !pending.redirect.endsWith('/' + params.issuer)
        )
          throw new HttpError(400, 'oauth_login_invalid')
        attempt.phase = 'exchanging'
        delete attempt.pending
        try {
          if (url.searchParams.has('error')) throw new HttpError(409, 'oauth_login_declined')
          const token = await exchangeCode(
            pending.server,
            pending.input.config,
            pending.redirect,
            url.searchParams,
            {
              state: pending.state,
              verifier: pending.verifier,
              nonce: pending.nonce,
              clientSecret: pending.input.clientSecret,
            },
          )
          const current = await ctx.identity.require(request)
          if (
            current.sessionId !== pending.session ||
            Date.now() >= pending.expires ||
            attempts.get(pending.state) !== attempt
          )
            throw new HttpError(409, 'oauth_login_expired')
          await grants.save(
            current,
            pending.selection,
            pending.input.expectedRevision,
            pending.endpoint,
            pending.input.config,
            pending.server,
            token,
          )
          attempt.phase = 'saved'
        } catch (error) {
          attempt.phase = 'failed'
          attempt.reason = error instanceof HttpError ? error.message : 'oauth_provider_unavailable'
        }
        response.writeHead(attempt.phase === 'saved' ? 200 : 400, {
          'content-type': 'text/html; charset=utf-8',
          'cache-control': 'no-store',
          'referrer-policy': 'no-referrer',
          'content-security-policy': "default-src 'none'; frame-ancestors 'none'; base-uri 'none'",
        })
        response.end(
          '<!doctype html><html lang="zh-CN"><meta name="viewport" content="width=device-width"><title>Teloa</title><p>' +
            (attempt.phase === 'saved'
              ? '应用账号已连接。可关闭本页，返回 Teloa。'
              : '应用授权未完成。请返回 Teloa 查看状态。') +
            '</p></html>',
        )
      },
    )
    ctx.http.route(ctx, 'POST', path + '/revoke', async ({ request, url, params }) => {
      const user = await owner(request, url)
      const input = revoke.safeParse(await jsonBody(request))
      if (!input.success) throw new HttpError(422, 'invalid_oauth_identity')
      return grants.revoke(
        user,
        {
          team: params.team!,
          app: params.app!,
          connection: input.data.connectionId,
          identity: input.data.identityId,
        },
        input.data.expectedRevision,
      )
    })
  },
}
