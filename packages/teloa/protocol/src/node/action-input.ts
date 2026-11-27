import { z } from 'zod'
import { scopedPublicKey } from './scoped-input.ts'
import { mcpActionPair } from './mcp.ts'
export const actionAccessRequest = z.strictObject({
  mode: z.enum(['write', 'inspect']),
  publicKey: scopedPublicKey,
})
export type ActionAccessRequest = z.infer<typeof actionAccessRequest>
export const actionAccessPath = (operationId: string) =>
  '/node/operations/' + operationId + '/access'
export const scopedActionInput = z.strictObject({
  mode: z.enum(['write', 'inspect']),
  operationId: z.uuid(),
  executionId: z.uuid(),
  nodeId: z.uuid(),
  teamId: z.uuid(),
  digest: z.string().regex(/^[a-f0-9]{64}$/),
  endpoint: z.url(),
  mcp: mcpActionPair.optional(),
  expiresAt: z.iso.datetime(),
  authentication: z.discriminatedUnion('kind', [
    z.strictObject({ kind: z.literal('none') }),
    z.strictObject({ kind: z.literal('bearer'), value: z.string().min(1).max(65536) }),
    z.strictObject({
      kind: z.literal('environment'),
      variable: z.string().regex(/^[A-Za-z_][A-Za-z0-9_]{0,95}$/),
    }),
  ]),
})
export type ScopedActionInput = z.infer<typeof scopedActionInput>
