import { z } from 'zod'

const scopeToken = z
  .string()
  .min(1)
  .max(200)
  .regex(/^[\x21\x23-\x5b\x5d-\x7e]+$/)
export const applicationScopes = z
  .array(scopeToken)
  .max(64)
  .refine((scopes) => new Set(scopes).size === scopes.length && scopes.join(' ').length <= 1024)

/** Issuers handle credentials; an HTTP loopback endpoint also supports native installations. */
export const oauthEndpoint = z
  .url()
  .max(2048)
  .refine((raw) => {
    if (!URL.canParse(raw)) return false
    const url = new URL(raw)
    return (
      !url.username &&
      !url.password &&
      !url.search &&
      !url.hash &&
      (url.protocol === 'https:' ||
        (url.protocol === 'http:' && ['127.0.0.1', '[::1]', 'localhost'].includes(url.hostname)))
    )
  })
export const applicationOAuthConfig = z
  .strictObject({
    grant: z.enum(['authorization_code', 'client_credentials']).default('authorization_code'),
    network: z.enum(['public', 'private']).default('public'),
    caBundle: z
      .string()
      .trim()
      .min(1)
      .max(65536)
      .refine((value) => {
        const blocks = value.match(
          /-----BEGIN CERTIFICATE-----[\r\n]+[A-Za-z0-9+/=\r\n]+-----END CERTIFICATE-----/gu,
        )
        return (
          !!blocks &&
          blocks.length <= 16 &&
          blocks.join('').replace(/\s/gu, '') === value.replace(/\s/gu, '')
        )
      })
      .optional(),
    issuer: oauthEndpoint,
    clientId: z.string().trim().min(1).max(256),
    clientAuthentication: z.enum(['none', 'client_secret_basic', 'client_secret_post']),
    scopes: z
      .string()
      .trim()
      .max(1024)
      .regex(/^[\x21\x23-\x5b\x5d-\x7e]+(?: [\x21\x23-\x5b\x5d-\x7e]+)*$|^$/),
    authorizationEndpoint: oauthEndpoint.optional(),
    tokenEndpoint: oauthEndpoint.optional(),
    accountEndpoint: oauthEndpoint.optional(),
    subjectField: z
      .string()
      .regex(/^[-a-zA-Z0-9_.]{1,80}$/)
      .default('sub'),
  })
  .refine((config) =>
    config.grant === 'client_credentials'
      ? config.clientAuthentication !== 'none' &&
        !config.authorizationEndpoint &&
        !config.accountEndpoint
      : !!config.authorizationEndpoint === !!config.tokenEndpoint,
  )
export type ApplicationOAuthConfig = z.infer<typeof applicationOAuthConfig>
export const startApplicationLogin = z
  .strictObject({
    connectionId: z.uuid(),
    identityId: z.uuid(),
    expectedRevision: z.int().nonnegative(),
    config: applicationOAuthConfig,
    clientSecret: z.string().min(1).max(8192).optional(),
  })
  .refine((input) => (input.config.clientAuthentication !== 'none') === !!input.clientSecret)
export interface ApplicationOAuthIdentity {
  identityId: string
  name: string
  kind: 'account' | 'collector' | 'connection'
  revision: number
  state: 'unconfigured' | 'active' | 'refreshing' | 'login-required' | 'revoked'
  loginHint?: 'oauth_short_token_required'
  subject: string | null
  config: ApplicationOAuthConfig | null
}
export interface ApplicationOAuthView {
  scopes: string[]
  connections: { id: string; name: string; url: string }[]
  connection: { id: string; name: string; url: string } | null
  identities: ApplicationOAuthIdentity[]
}
