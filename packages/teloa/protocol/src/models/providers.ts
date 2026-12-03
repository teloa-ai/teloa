import { z } from 'zod'
import { customRouteId, modelDetails, providerRetry } from './details.ts'

export const modelProvider = z.enum([
  'dsh-default',
  'openai',
  'google',
  'groq',
  'cerebras',
  'baseten',
  'fireworks',
  'openrouter',
  'huggingface',
  'together',
  'kimi-coding',
  'moonshotai-cn',
  'xai',
  'zai',
  'zai-coding-cn',
  'nvidia',
  'ant-ling',
  'meta',
  'xiaomi',
  'qwen-token-plan',
  'qwen-token-plan-cn',
  'qwen-token-plan-individual',
  'xiaomi-token-plan-ams',
  'xiaomi-token-plan-cn',
  'xiaomi-token-plan-sgp',
  'opencode',
  'opencode-go',
  'vercel-ai-gateway',
  'anthropic',
  'minimax',
  'minimax-cn',
  'moonshotai',
  'amazon-bedrock',
  'openai-compatible',
])
export type ModelProvider = z.infer<typeof modelProvider>
export const modelProtocols = [
  'openai-completions',
  'openai-responses',
  'anthropic-messages',
  'google-generative-ai',
] as const
export const modelEndpoint = z.url().refine((raw) => {
  if (!URL.canParse(raw)) return false
  const url = new URL(raw)
  return (
    ['http:', 'https:'].includes(url.protocol) &&
    !url.username &&
    !url.password &&
    !url.search &&
    !url.hash
  )
}, 'Use an HTTP endpoint without embedded credentials')

const headerField = z
  .string()
  .regex(/^[A-Za-z][A-Za-z0-9_-]{0,63}$/)
  .refine((v) => !Object.hasOwn(Object.prototype, v))
const reservedHeader =
  /^(?:host|content-.*|connection|transfer-encoding|te|trailer|upgrade|expect|keep-alive|set-cookie|accept(?:-encoding)?|forwarded|x-forwarded-.*|proxy-.*|sec-.*|x-teloa-.*)$/i
const headerName = z
  .string()
  .regex(/^[A-Za-z0-9!#$%&'*+.^_\x60|~-]{1,128}$/)
  .refine((v) => !reservedHeader.test(v))
const headerBinding = z.strictObject({
  name: headerName,
  field: headerField,
  scheme: z
    .string()
    .regex(/^[A-Za-z][A-Za-z0-9+.-]{0,31}$/)
    .optional(),
})
export const modelRoute = z.strictObject({
  provider: modelProvider,
  detail: modelDetails.optional(),
  retryPolicy: providerRetry.optional(),
  routeId: customRouteId.optional(),
  url: modelEndpoint.optional(),
  region: z
    .string()
    .regex(/^[a-z]{2}(?:-[a-z0-9]+)+-\d+$/)
    .max(64)
    .optional(),
  api: z.enum(modelProtocols).optional(),
  headers: z
    .array(headerBinding)
    .min(1)
    .max(16)
    .refine((rows) => new Set(rows.map((row) => row.name.toLowerCase())).size === rows.length)
    .optional(),
})
export type ModelRoute = z.infer<typeof modelRoute>
export const materialKinds = ['key', 'aws', 'headers'] as const
export type MaterialKind = (typeof materialKinds)[number]
const secretText = z
  .string()
  .min(1)
  .max(8192)
  .regex(/^[\x20-\x7e]+$/)
export const awsCredential = z.strictObject({
  kind: z.literal('aws'),
  accessKeyId: secretText,
  secretAccessKey: secretText,
  sessionToken: secretText.optional(),
})
export const headerCredential = z.strictObject({
  kind: z.literal('headers'),
  fields: z.record(headerField, secretText).refine((v) => {
    const keys = Object.keys(v)
    return keys.length > 0 && keys.length <= 16 && JSON.stringify(v).length <= 32768
  }),
})
export const credentialMaterial = z.union([
  z.string().min(1).max(65536),
  awsCredential,
  headerCredential,
])
export type CredentialMaterial = z.infer<typeof credentialMaterial>
export function materialKind(value: CredentialMaterial): MaterialKind {
  return typeof value === 'string' ? 'key' : value.kind
}
export function routeMaterial(route: ModelRoute): MaterialKind {
  if (route.provider === 'amazon-bedrock') return 'aws'
  return route.headers ? 'headers' : 'key'
}
export function validModelRoute(
  route: ModelRoute & {
    model?: string
    name?: string
    secret: { mode: string; value?: CredentialMaterial }
  },
) {
  const custom = route.provider === 'openai-compatible'
  if ((custom && !route.url) || (!custom && (route.headers || route.api || route.routeId)))
    return false
  if (route.provider === 'amazon-bedrock' && route.url) return false
  if (route.provider === 'dsh-default' && route.detail?.reasoningEfforts !== undefined) return false
  if (route.api === 'google-generative-ai' && route.secret.mode === 'none') return false
  if (
    route.api === 'google-generative-ai' &&
    route.detail?.reasoningEfforts &&
    Object.entries(route.detail.reasoningEfforts).some(
      ([k, v]) => !['minimal', 'low', 'medium', 'high'].includes(k) || v !== k,
    )
  )
    return false
  if ((route.provider === 'amazon-bedrock') !== !!route.region) return false
  if (route.region) {
    const arnRegion = /^arn:aws(?:-[a-z0-9-]+)?:bedrock:([^:]+):/.exec(
      route.model ?? route.name ?? '',
    )?.[1]
    if (arnRegion && arnRegion !== route.region) return false
  }
  const expected = routeMaterial(route)
  if (expected !== 'key' && !['platform', 'value'].includes(route.secret.mode)) return false
  if (
    !['openai-compatible', 'dsh-default'].includes(route.provider) &&
    route.secret.mode === 'none'
  )
    return false
  if (route.secret.mode !== 'value') return true
  const value = route.secret.value
  return (
    value !== undefined &&
    materialKind(value) === expected &&
    (!route.headers ||
      (typeof value !== 'string' &&
        value.kind === 'headers' &&
        route.headers.every((header) => Object.hasOwn(value.fields, header.field))))
  )
}
export function resolveModelHeaders(
  route: ModelRoute,
  value: CredentialMaterial | null,
): Record<string, string> {
  if (!route.headers || !value || typeof value === 'string' || value.kind !== 'headers')
    throw Error('model_credential_incompatible')
  return Object.fromEntries(
    route.headers.map(({ name, field, scheme }) => {
      if (!Object.hasOwn(value.fields, field)) throw Error('model_credential_incompatible')
      return [name, (scheme ? scheme + ' ' : '') + value.fields[field]]
    }),
  )
}
export type ModelProviderCatalog = Partial<Record<ModelProvider, string[]>>
export interface CredentialSummary {
  id: string
  teamId: string | null
  name: string
  version: number
  revokedAt: string | null
  materialKind: MaterialKind
  fields: string[]
}
