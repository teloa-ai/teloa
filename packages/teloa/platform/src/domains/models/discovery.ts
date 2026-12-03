import { z } from 'zod'
import type { Context } from 'cordis'
import {
  modelRoute,
  credentialMaterial,
  resolveModelHeaders,
  routeMaterial,
  materialKind,
  type ModelConfiguration,
  type CredentialMaterial,
} from '@teloa/protocol'
import { HttpError, jsonBody, limitedJson } from '../http/index.ts'
import { httpModelRoute, detailedCatalog } from './catalog.ts'
const input = z.strictObject({
  profileId: z.uuid().optional(),
  route: modelRoute.omit({ detail: true, retryPolicy: true }),
  value: credentialMaterial.optional(),
  useSaved: z.boolean().optional(),
})
const item = z.object({
  id: z.string().optional(),
  name: z.string().optional(),
  displayName: z.string().optional(),
  context_length: z.number().int().positive().optional(),
  inputTokenLimit: z.number().int().positive().optional(),
  outputTokenLimit: z.number().int().positive().optional(),
})
const listing = z.object({ data: z.array(item).optional(), models: z.array(item).optional() })
export function registerModelDiscovery(ctx: Context) {
  ctx.http.route(ctx, 'POST', '/api/settings/model-profiles/discover', async ({ request, url }) => {
    const owner = await ctx.identity.requireOwnerView(request, url),
      probe = input.safeParse(await jsonBody(request))
    if (!probe.success) throw new HttpError(422, 'invalid_model_profile')
    const { route, value, profileId, useSaved } = probe.data
    if (route.provider !== 'openai-compatible' && !route.url)
      return detailedCatalog()[route.provider] ?? []
    if (!route.url || route.provider === 'amazon-bedrock')
      throw new HttpError(422, 'invalid_model_profile')
    const api = httpModelRoute(route, '').api
    const read = async (key: CredentialMaterial | null) => {
      const endpoint = new URL(route.url!),
        headers = new Headers()
      const basePath = endpoint.pathname.replace(/\/+$/, '')
      endpoint.pathname =
        basePath +
        (api === 'anthropic-messages' && !basePath.endsWith('/v1') ? '/v1/models' : '/models')
      if (api === 'anthropic-messages') headers.set('anthropic-version', '2023-06-01')
      if (route.headers) {
        if (!key || materialKind(key) !== 'headers')
          throw new HttpError(422, 'credential_incompatible')
        for (const [name, secret] of Object.entries(resolveModelHeaders(route, key)))
          headers.set(name, secret)
      } else if (typeof key === 'string') {
        if (api === 'anthropic-messages') headers.set('x-api-key', key)
        else if (api === 'google-generative-ai') headers.set('x-goog-api-key', key)
        else headers.set('authorization', 'Bearer ' + key)
      }
      try {
        const response = await fetch(endpoint, {
          headers,
          redirect: 'error',
          signal: AbortSignal.timeout(8000),
        })
        if (!response.ok) {
          await response.body?.cancel()
          throw Error('rejected')
        }
        const result = listing.parse(await limitedJson(response))
        return (result.data ?? result.models ?? []).flatMap((m) => {
          const id = m.id ?? m.name?.replace(/^models\//, '')
          return id && id.length <= 240
            ? [
                {
                  id,
                  name: m.displayName ?? m.name ?? id,
                  contextWindow: m.context_length ?? m.inputTokenLimit,
                  maxTokens: m.outputTokenLimit,
                },
              ]
            : []
        })
      } catch {
        throw new HttpError(502, 'model_listing_unavailable')
      }
    }
    if (!useSaved || !profileId || value !== undefined) return read(value ?? null)
    return ctx.database.transaction(async (c) => {
      const saved = (
        await c.query<{ settings: ModelConfiguration; team: string | null }>(
          `SELECT settings,team_id AS team FROM team_accounts WHERE workspace_id=$1 AND kind='model' AND coalesce(model_profile,id)=$2 LIMIT 1`,
          [owner.workspace.id, profileId],
        )
      ).rows[0]
      // The editor may only probe an already-bound endpoint with its saved headers.
      if (
        !saved ||
        saved.settings.url !== route.url ||
        saved.settings.provider !== route.provider ||
        saved.settings.api !== route.api ||
        saved.settings.secret.mode !== 'platform' ||
        routeMaterial(saved.settings) !== routeMaterial(route)
      )
        throw new HttpError(409, 'model_discovery_binding_changed')
      const stored = { ...route, headers: saved.settings.headers }
      if (
        JSON.stringify(stored.headers?.map((h) => [h.name, h.field, h.scheme])) !==
        JSON.stringify(route.headers?.map((h) => [h.name, h.field, h.scheme]))
      )
        throw new HttpError(409, 'model_discovery_binding_changed')
      return ctx.credentials.useModel(
        c,
        owner,
        saved.team,
        saved.settings.secret.credentialId,
        saved.settings,
        read,
      )
    })
  })
}
