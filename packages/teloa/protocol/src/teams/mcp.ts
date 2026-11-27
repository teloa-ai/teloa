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
const localMcpInstallation = z.strictObject({
  versionId: z.uuid(),
  permissionId: z.uuid(),
  hostRevision: z.int().positive(),
})
export type LocalMcpInstallation = z.infer<typeof localMcpInstallation>
export const mcpToolIdentity = z
  .strictObject({
    connectionId: z.uuid().optional(),
    installation: localMcpInstallation.optional(),
    nodeId: z.uuid(),
    digest: mcpObservedTool.shape.digest,
  })
  .refine((id) => !!id.connectionId !== !!id.installation)
export type McpToolIdentity = z.infer<typeof mcpToolIdentity>
export function sameMcpTool(
  a: McpToolIdentity | null | undefined,
  b: McpToolIdentity | null | undefined,
) {
  return (
    a?.digest === b?.digest &&
    a?.nodeId === b?.nodeId &&
    a?.connectionId === b?.connectionId &&
    a?.installation?.permissionId === b?.installation?.permissionId &&
    a?.installation?.versionId === b?.installation?.versionId &&
    a?.installation?.hostRevision === b?.installation?.hostRevision
  )
}
export function catalogToolIdentity(
  catalog: McpInventoryView,
  tool: McpObservedTool,
): McpToolIdentity | undefined {
  if (!catalog.nodeId) return
  const selected = { nodeId: catalog.nodeId, digest: tool.digest }
  if (catalog.localProgram?.installation)
    return { ...selected, installation: catalog.localProgram.installation }
  if (catalog.connectionId) return { ...selected, connectionId: catalog.connectionId }
}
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
export function compareMcpTools(previous: McpObservedTool[], tools: McpObservedTool[]) {
  const old = new Map(previous.map((t) => [t.name, t.digest]))
  const current = new Set(tools.map((t) => t.name))
  return {
    added: tools.filter((t) => !old.has(t.name)).map((t) => t.name),
    changed: tools
      .filter((t) => old.has(t.name) && old.get(t.name) !== t.digest)
      .map((t) => t.name),
    removed: previous.filter((t) => !current.has(t.name)).map((t) => t.name),
  }
}
export interface McpInventoryView {
  localProgram?: { ready: boolean; installation?: LocalMcpInstallation }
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
