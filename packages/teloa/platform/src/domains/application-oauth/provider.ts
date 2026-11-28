import * as oauth from 'oauth4webapi'
import { oauthEndpoint, type ApplicationOAuthConfig } from '@teloa/protocol'
import { HttpError, limitedJson } from '../http/index.ts'
import { transport } from './transport.ts'

export type Server = {
  issuer: string
  authorization_endpoint?: string
  token_endpoint: string
  userinfo_endpoint?: string
  authorization_response_iss_parameter_supported?: boolean
}
export type Material = { access: string; refresh?: string; clientSecret?: string }
type TokenTime = { wallMs: number; monotonicMs: number }
type Token = { material: Material; expires: TokenTime; subject: string }

function tokenTime(): TokenTime {
  return { wallMs: Date.now(), monotonicMs: performance.now() }
}

// An issuer's lifetime keeps elapsing while the system clock is being corrected.
export function remainingTokenMs(expires: TokenTime, now = tokenTime()) {
  return Math.min(expires.wallMs - now.wallMs, expires.monotonicMs - now.monotonicMs)
}

export function storedTokenExpiry(expires: TokenTime) {
  const now = tokenTime()
  return new Date(now.wallMs + remainingTokenMs(expires, now))
}

const providerError = () => new HttpError(502, 'oauth_provider_unavailable')
const shortTokenSeconds = 3600

export function sameScopes(actual: string, required: readonly string[]) {
  const values = actual ? actual.split(' ') : []
  return (
    values.length === required.length &&
    new Set(values).size === values.length &&
    required.every((scope) => values.includes(scope))
  )
}

function endpoint(value: unknown) {
  const checked = oauthEndpoint.safeParse(value)
  if (!checked.success) throw providerError()
  return checked.data
}

export async function issuerMetadata(config: ApplicationOAuthConfig): Promise<Server> {
  try {
    let server: oauth.AuthorizationServer
    if (config.grant === 'client_credentials' && config.tokenEndpoint) {
      return { issuer: config.issuer, token_endpoint: endpoint(config.tokenEndpoint) }
    }
    if (config.authorizationEndpoint && config.tokenEndpoint && config.accountEndpoint) {
      server = {
        issuer: config.issuer,
        authorization_endpoint: config.authorizationEndpoint,
        token_endpoint: config.tokenEndpoint,
        userinfo_endpoint: config.accountEndpoint,
      }
    } else {
      const issuer = new URL(config.issuer)
      let response = await oauth.discoveryRequest(issuer, {
        ...transport(config),
        algorithm: 'oauth2',
      })
      if (response.status === 404)
        response = await oauth.discoveryRequest(issuer, { ...transport(config), algorithm: 'oidc' })
      server = await oauth.processDiscoveryResponse(issuer, response)
    }
    if (config.grant === 'client_credentials')
      return { issuer: server.issuer, token_endpoint: endpoint(server.token_endpoint) }
    if (
      server.code_challenge_methods_supported &&
      !server.code_challenge_methods_supported.includes('S256')
    )
      throw providerError()
    return {
      issuer: server.issuer,
      authorization_endpoint: endpoint(
        config.authorizationEndpoint ?? server.authorization_endpoint,
      ),
      token_endpoint: endpoint(config.tokenEndpoint ?? server.token_endpoint),
      userinfo_endpoint: endpoint(config.accountEndpoint ?? server.userinfo_endpoint),
      ...(server.authorization_response_iss_parameter_supported === true
        ? { authorization_response_iss_parameter_supported: true }
        : {}),
    }
  } catch (error) {
    if (error instanceof HttpError) throw error
    throw providerError()
  }
}
function authentication(config: ApplicationOAuthConfig, secret?: string) {
  if (config.clientAuthentication === 'none') return oauth.None()
  if (!secret) throw new HttpError(409, 'oauth_login_required')
  return config.clientAuthentication === 'client_secret_post'
    ? oauth.ClientSecretPost(secret)
    : oauth.ClientSecretBasic(secret)
}

async function declaredExpiry(response: Response, requestedAt: TokenTime) {
  if (response.status !== 200) return undefined
  // Read the issuer's declaration before the OAuth client coerces expires_in with parseFloat.
  // The original response remains available for the client's token and identity checks.
  const body = await limitedJson(response.clone())
  if (!body || typeof body !== 'object' || !('access_token' in body)) return undefined
  const raw = 'expires_in' in body ? body.expires_in : undefined
  const seconds = typeof raw === 'string' && /^\d+$/u.test(raw) ? Number(raw) : raw
  if (
    typeof seconds !== 'number' ||
    !Number.isSafeInteger(seconds) ||
    seconds < 1 ||
    seconds > shortTokenSeconds
  )
    throw new HttpError(409, 'oauth_short_token_required')
  const lifetimeMs = seconds * 1000
  return {
    wallMs: requestedAt.wallMs + lifetimeMs,
    monotonicMs: requestedAt.monotonicMs + lifetimeMs,
  }
}

async function material(
  server: Server,
  config: ApplicationOAuthConfig,
  result: oauth.TokenEndpointResponse,
  old: Partial<Material>,
  expires: TokenTime | undefined,
): Promise<Token> {
  if (!expires || remainingTokenMs(expires) <= 0 || result.token_type.toLowerCase() !== 'bearer')
    throw new HttpError(409, 'oauth_short_token_required')
  if (!/^[A-Za-z0-9._~+/-]+=*$/.test(result.access_token) || result.access_token.length > 8192)
    throw providerError()
  if (
    result.scope !== undefined &&
    !sameScopes(result.scope, config.scopes ? config.scopes.split(' ') : [])
  )
    throw new HttpError(409, 'oauth_scope_changed')
  if (config.grant === 'client_credentials')
    return {
      expires,
      subject: config.clientId,
      material: {
        access: result.access_token,
        ...(old.clientSecret ? { clientSecret: old.clientSecret } : {}),
      },
    }
  if (!server.userinfo_endpoint) throw providerError()
  const response = await oauth.protectedResourceRequest(
    result.access_token,
    'GET',
    new URL(server.userinfo_endpoint),
    new Headers({ accept: 'application/json' }),
    null,
    transport(config),
  )
  if (!response.ok) throw providerError()
  const body: unknown = await limitedJson(response)
  if (!body || typeof body !== 'object' || !Object.hasOwn(body, config.subjectField))
    throw providerError()
  const raw = (body as Record<string, unknown>)[config.subjectField]
  const subject = typeof raw === 'string' ? raw : Number.isSafeInteger(raw) ? String(raw) : ''
  if (!subject.trim() || subject.length > 240) throw providerError()
  const refresh = result.refresh_token ?? old.refresh
  if (remainingTokenMs(expires) <= 0) throw new HttpError(409, 'oauth_short_token_required')
  return {
    expires,
    subject,
    material: {
      access: result.access_token,
      ...(refresh ? { refresh } : {}),
      ...(old.clientSecret ? { clientSecret: old.clientSecret } : {}),
    },
  }
}
export async function exchangeCode(
  server: Server,
  config: ApplicationOAuthConfig,
  redirect: string,
  query: URLSearchParams,
  pending: {
    state: string
    verifier: string
    nonce?: string | undefined
    clientSecret?: string | undefined
  },
) {
  try {
    const client = { client_id: config.clientId }
    const callback = oauth.validateAuthResponse(server, client, query, pending.state)
    const requestedAt = tokenTime()
    const response = await oauth.authorizationCodeGrantRequest(
      server,
      client,
      authentication(config, pending.clientSecret),
      callback,
      redirect,
      pending.verifier,
      transport(config),
    )
    const expires = await declaredExpiry(response, requestedAt)
    const token = await oauth.processAuthorizationCodeResponse(
      server,
      client,
      response,
      pending.nonce ? { expectedNonce: pending.nonce, requireIdToken: true } : {},
    )
    const result = await material(
      server,
      config,
      token,
      pending.clientSecret ? { clientSecret: pending.clientSecret } : {},
      expires,
    )
    const idSubject = oauth.getValidatedIdTokenClaims(token)?.sub
    if (idSubject && config.subjectField === 'sub' && result.subject !== idSubject)
      throw new HttpError(409, 'oauth_subject_changed')
    return result
  } catch (error) {
    if (error instanceof HttpError) throw error
    throw providerError()
  }
}
export async function refreshToken(server: Server, config: ApplicationOAuthConfig, old: Material) {
  if (config.grant === 'client_credentials') return serviceToken(server, config, old.clientSecret)
  if (!old.refresh) throw new HttpError(409, 'oauth_login_required')
  try {
    const client = { client_id: config.clientId }
    const requestedAt = tokenTime()
    const response = await oauth.refreshTokenGrantRequest(
      server,
      client,
      authentication(config, old.clientSecret),
      old.refresh,
      transport(config),
    )
    const expires = await declaredExpiry(response, requestedAt)
    const token = await oauth.processRefreshTokenResponse(server, client, response)
    return await material(server, config, token, old, expires)
  } catch (error) {
    if (error instanceof HttpError) throw error
    throw new HttpError(409, 'oauth_login_required')
  }
}
export async function serviceToken(
  server: Server,
  config: ApplicationOAuthConfig,
  clientSecret?: string,
) {
  if (!clientSecret || config.grant !== 'client_credentials')
    throw new HttpError(409, 'oauth_login_required')
  try {
    const client = { client_id: config.clientId }
    const requestedAt = tokenTime()
    const response = await oauth.clientCredentialsGrantRequest(
      server,
      client,
      authentication(config, clientSecret),
      config.scopes ? { scope: config.scopes } : {},
      transport(config),
    )
    const expires = await declaredExpiry(response, requestedAt)
    return await material(
      server,
      config,
      await oauth.processClientCredentialsResponse(server, client, response),
      { clientSecret },
      expires,
    )
  } catch (error) {
    if (error instanceof HttpError) throw error
    throw providerError()
  }
}
