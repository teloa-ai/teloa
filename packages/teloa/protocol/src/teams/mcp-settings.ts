import { z } from 'zod'
import { connectionSettings } from './bindings.ts'

export const changeMcpConnection = z.strictObject({
  requestId: z.uuid(),
  expectedDigest: z.string().regex(/^[a-f0-9]{64}$/),
  target: z.discriminatedUnion('kind', [
    z.strictObject({ kind: z.literal('existing'), id: z.uuid() }),
    z.strictObject({
      kind: z.literal('new'),
      name: z.string().trim().min(1).max(240),
      settings: connectionSettings,
    }),
    z.strictObject({ kind: z.literal('disconnect') }),
  ]),
})
export type ChangeMcpConnection = z.infer<typeof changeMcpConnection>
export interface McpConnectionReview {
  digest: string
  authentication: 'none' | 'bearer' | 'environment' | 'local-account' | 'oauth'
  current: { id: string; name: string; url: string } | null
  grants: { id: string; employee: string; account: string; tool: string }[]
  unsettled: number
}
