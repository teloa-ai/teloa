import { z } from 'zod'

export const mcpToolName = z
  .string()
  .min(1)
  .max(128)
  .regex(/^[A-Za-z0-9._-]+$/u)
export const mcpObservedTool = z.strictObject({
  name: mcpToolName,
  title: z.string().max(240),
  definition: z.strictObject({
    description: z.string(),
    input: z.record(z.string(), z.unknown()),
    output: z.record(z.string(), z.unknown()).nullable(),
    readOnly: z.boolean(),
    destructive: z.boolean(),
    idempotent: z.boolean(),
    openWorld: z.boolean(),
    execution: z.record(z.string(), z.unknown()).nullable(),
  }),
  digest: z.string().regex(/^[a-f0-9]{64}$/u),
})
export type McpObservedTool = z.infer<typeof mcpObservedTool>
export const mcpToolIdentity = z.strictObject({
  connectionId: z.uuid(),
  nodeId: z.uuid(),
  digest: mcpObservedTool.shape.digest,
})
export type McpToolIdentity = z.infer<typeof mcpToolIdentity>
export const mcpObservedTools = z
  .array(mcpObservedTool)
  .max(1000)
  .refine((rows) => new Set(rows.map((r) => r.name)).size === rows.length)
export const mcpProbeFailure = z.enum([
  'mcp_unreachable',
  'mcp_access_denied',
  'mcp_inventory_incomplete',
  'runtime_credential_missing',
  'node_offline',
  'mcp_node_update_required',
  'mcp_connection_changed',
  'mcp_probe_expired',
])
export type McpProbeFailure = z.infer<typeof mcpProbeFailure>
export interface McpInventoryView {
  title: string
  connectionId: string | null
  nodeId: string | null
  online: boolean
  supported: boolean
  verifiedAt: string | null
  lastCheck: {
    id: string
    state: 'pending' | 'complete' | 'failed'
    reason: McpProbeFailure | null
  } | null
  tools: McpObservedTool[]
  changes: { added: string[]; changed: string[]; removed: string[] }
}
export interface TeamMcpApplication {
  teamId: string
  teamName: string
  applicationId: string
  title: string
}
