import { z } from 'zod'
import {
  credentialMaterial,
  modelRoute,
  validModelRoute,
  materialKind,
  routeMaterial,
  type ModelProvider,
} from './providers.ts'
import { modelDetails, type ModelDetails } from './details.ts'
import { modelPrice } from '../records/metering.ts'
export const catalogEntry = modelDetails.extend({
  id: z.string().trim().min(1).max(240),
  accountId: z.uuid().optional(),
  price: modelPrice.optional(),
})
export type ProviderCatalogEntry = z.infer<typeof catalogEntry>
const auth = z.discriminatedUnion('action', [
  z.strictObject({ action: z.literal('retain') }),
  z.strictObject({ action: z.literal('replace'), value: credentialMaterial }),
  z.strictObject({ action: z.literal('clear') }),
  z.strictObject({ action: z.literal('none') }),
  z.strictObject({
    action: z.literal('environment'),
    variable: z.string().regex(/^[A-Za-z_][A-Za-z0-9_]{0,95}$/),
  }),
])
export const providerEdit = z
  .strictObject({
    expectedRevision: z.int().nonnegative(),
    inheritCatalog: z.boolean().optional(),
    name: z.string().trim().min(1).max(240),
    teamId: z.uuid().nullable(),
    route: modelRoute.omit({ detail: true }),
    models: z.array(catalogEntry).min(1).max(1024),
    auth,
  })
  .refine(
    (v) =>
      new Set(v.models.map((m) => m.id)).size === v.models.length &&
      new Set(v.models.flatMap((m) => (m.accountId ? [m.accountId] : []))).size ===
        v.models.filter((m) => m.accountId).length &&
      (v.auth.action !== 'replace' || materialKind(v.auth.value) === routeMaterial(v.route)) &&
      (!v.inheritCatalog || v.route.provider !== 'openai-compatible') &&
      v.models.every((entry) =>
        validModelRoute({
          ...v.route,
          detail: entry,
          model: entry.id,
          secret:
            v.auth.action === 'replace'
              ? { mode: 'value', value: v.auth.value }
              : {
                  mode: ['none', 'environment'].includes(v.auth.action)
                    ? v.auth.action
                    : 'platform',
                },
        }),
      ),
  )
export type ProviderEdit = z.infer<typeof providerEdit>
export interface ModelProfile {
  id: string
  revision: number
  inheritCatalog: boolean
  name: string
  teamId: string | null
  route: ProviderEdit['route']
  models: ProviderCatalogEntry[]
  auth: { mode: 'platform' | 'none' | 'environment'; saved: boolean; variable?: string }
}
export type DetailedModelCatalog = Partial<Record<ModelProvider, (ModelDetails & { id: string })[]>>
