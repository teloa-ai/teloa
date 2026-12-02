import { z } from 'zod'
import { modelPrice } from '../records/metering.ts'
import { mcpToolIdentity, mcpToolName } from './mcp.ts'
const named = { name: z.string().trim().min(1).max(240), teamId: z.uuid().nullable() }
const token = z.string().regex(/^[a-zA-Z_][a-zA-Z_0-9]{0,95}$/)
export const secretSource = z.discriminatedUnion('mode', [
  z.strictObject({ mode: z.literal('none') }),
  z.strictObject({ mode: z.literal('platform'), credentialId: z.uuid() }),
  z.strictObject({ mode: z.literal('environment'), variable: token }),
])
const endpoint = z.url().refine((raw) => {
  const u = new URL(raw)
  return (
    ['http:', 'https:'].includes(u.protocol) && !u.username && !u.password && !u.search && !u.hash
  )
}, 'Use an HTTP endpoint without embedded credentials')
export const connectionSettings = z.strictObject({ url: endpoint, secret: secretSource })
export const accountDescriptor = z.discriminatedUnion('kind', [
  z.strictObject({
    ...named,
    kind: z.literal('model'),
    settings: z
      .strictObject({
        provider: z.enum(['dsh-default', 'openai-compatible']),
        price: modelPrice.optional(),
        model: z.string().trim().min(1).max(240),
        url: endpoint.optional(),
        secret: secretSource,
      })
      .refine(
        (settings) => (settings.provider === 'openai-compatible' ? !!settings.url : !settings.url),
        'Only a custom provider takes an endpoint',
      ),
  }),
  z.strictObject({
    ...named,
    kind: z.literal('connection'),
    settings: connectionSettings,
  }),
  z.strictObject({
    ...named,
    kind: z.literal('account'),
    settings: z.strictObject({
      principal: z.string().trim().min(1).max(240),
      secret: secretSource,
    }),
  }),
  z.strictObject({
    ...named,
    kind: z.literal('collector'),
    settings: z.strictObject({
      principal: z.string().trim().min(1).max(240),
      readOnly: z.literal(true),
      secret: secretSource,
    }),
  }),
])
export type AccountDescriptor = z.infer<typeof accountDescriptor>

export interface CredentialConnection {
  id: string
  name: string
  kind: AccountDescriptor['kind']
  team: { id: string; name: string } | null
  resourceCount: number
}
export const employeeGrant = z.strictObject({
  applicationId: z.uuid(),
  tool: mcpToolName,
  mcp: mcpToolIdentity.optional(),
  accountId: z.uuid(),
})
/** Recorded grant for one employee, application operation and calling account. */
export type EmployeeApplicationGrant = Omit<z.infer<typeof employeeGrant>, 'mcp'> & {
  id: string
  revokedAt: string | null
  connectionIds?: string[]
}
const zone = z.string().trim().min(1).max(100)
export const enabledInput = z.strictObject({
  enabled: z.boolean(),
  timezone: zone.optional(),
  initialTimezone: zone.optional(),
  expectedAssigneeRevision: z.int().nonnegative().optional(),
})
export type ResourceEnabledInput = z.infer<typeof enabledInput>
