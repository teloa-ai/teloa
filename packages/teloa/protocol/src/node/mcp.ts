import { z } from 'zod'
import { canonicalJson } from '../canonical-json.ts'
import { sha256 } from './files.ts'
import {
  mcpObservedTools,
  mcpObservedTool,
  mcpProbeFailure,
  mcpToolName,
  type McpObservedTool,
} from '../teams/mcp.ts'
import { collectionInput } from './collection.ts'
import { bindingSchema } from './binding.ts'

export const mcpDiscoveryCapability = 'remote-mcp-inventory-v1'
export const listenerMcpInventoryCapability = 'listener-mcp-inventory-v1'
export const mcpActionCapability = 'remote-mcp-action-v1'
const fixedTool = mcpObservedTool.pick({ name: true, digest: true })
export const mcpActionPair = z.strictObject({ write: fixedTool, lookup: fixedTool })
export type McpActionPair = z.infer<typeof mcpActionPair>
export const maxMcpInventoryBytes = 4 * 1024 * 1024
export const mcpCheckPath = (id: string, step: 'input' | 'result') =>
  '/node/mcp-checks/' + id + '/' + step
export const mcpInventoryReady = z.strictObject({
  type: z.literal('mcpInventoryReady'),
  id: z.uuid(),
  bytes: z.int().positive().max(maxMcpInventoryBytes),
  digest: z.string().regex(/^[a-f0-9]{64}$/u),
  proof: z.string().regex(/^[A-Za-z0-9_-]{86}$/u),
})
export type McpInventoryReady = z.infer<typeof mcpInventoryReady>
export const mcpInventoryReceived = z.strictObject({
  type: z.literal('mcpInventoryReceived'),
  id: z.uuid(),
})
export const mcpDiscoveryNotice = z.strictObject({ type: z.literal('discoverMcp'), id: z.uuid() })
export type McpDiscoveryNotice = z.infer<typeof mcpDiscoveryNotice>
export const mcpDiscoveryInput = collectionInput
  .pick({ nodeId: true, teamId: true, endpoint: true, authentication: true, expiresAt: true })
  .extend({ id: z.uuid(), applicationId: z.uuid(), connectionId: z.uuid() })
export const mcpDiscoveryResult = z.discriminatedUnion('state', [
  z.strictObject({ state: z.literal('complete'), tools: mcpObservedTools }),
  z.strictObject({ state: z.literal('failed'), reason: mcpProbeFailure }),
])
export type McpDiscoveryResult = z.infer<typeof mcpDiscoveryResult>

export const applicationMcpScope = z.strictObject({
  sessionId: z.uuid(),
  executionId: z.uuid(),
  employeeId: z.uuid(),
  accountId: z.uuid(),
  resourceId: z.uuid(),
  versionId: z.uuid(),
  definitionDigest: z.string().regex(/^[a-f0-9]{64}$/),
  binding: bindingSchema.extend({ teamId: z.uuid() }),
  expiresAt: z.int().positive(),
})
export type ApplicationMcpScope = z.infer<typeof applicationMcpScope>
export const applicationMcpRead = z.strictObject({
  grantId: z.uuid(),
  name: mcpToolName,
  digest: mcpObservedTool.shape.digest,
  input: z.record(z.string(), z.unknown()),
})

interface AdvertisedTool {
  name: string
  title?: string | undefined
  description?: string | undefined
  inputSchema: Record<string, unknown>
  outputSchema?: Record<string, unknown> | undefined
  execution?: Record<string, unknown> | undefined
  annotations?:
    | {
        title?: string | undefined
        readOnlyHint?: boolean | undefined
        destructiveHint?: boolean | undefined
        idempotentHint?: boolean | undefined
        openWorldHint?: boolean | undefined
      }
    | undefined
}

/** A grant has the same tool identity on both transports. Incomplete or repeated pages never form a valid catalog. */
export async function collectMcpTools(
  load: (
    cursor?: string,
  ) => Promise<{ tools: readonly AdvertisedTool[]; nextCursor?: string | undefined }>,
): Promise<McpObservedTool[]> {
  const tools = new Map<string, McpObservedTool>(),
    cursors = new Set<string>()
  let cursor: string | undefined
  let size = Buffer.byteLength('{"state":"complete","tools":[]}')
  do {
    const page = await load(cursor)
    for (const tool of page.tools) {
      if (!mcpToolName.safeParse(tool.name).success || tools.has(tool.name) || tools.size >= 1000)
        throw new Error('mcp_inventory_incomplete')
      const hints = tool.annotations
      const definition = {
        description: tool.description ?? '',
        input: tool.inputSchema,
        output: tool.outputSchema ?? null,
        readOnly: hints?.readOnlyHint ?? false,
        destructive: hints?.destructiveHint ?? true,
        idempotent: hints?.idempotentHint ?? false,
        openWorld: hints?.openWorldHint ?? true,
        execution: tool.execution ?? null,
      }
      const observed = {
        name: tool.name,
        title: (tool.title ?? hints?.title ?? tool.name).slice(0, 240),
        definition,
        digest: sha256(canonicalJson({ name: tool.name, ...definition })),
      }
      size += Buffer.byteLength(canonicalJson(observed)) + 1
      if (size > maxMcpInventoryBytes) throw new Error('mcp_inventory_incomplete')
      tools.set(tool.name, observed)
    }
    cursor = page.nextCursor
    if (cursor !== undefined) {
      if (!cursor || cursors.has(cursor) || cursors.size >= 64)
        throw new Error('mcp_inventory_incomplete')
      cursors.add(cursor)
    }
  } while (cursor !== undefined)
  return [...tools.values()].sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0))
}
