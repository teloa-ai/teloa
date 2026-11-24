import { z } from 'zod'
import { mcpObservedTools, mcpProbeFailure } from '../teams/mcp.ts'
import { collectionInput } from './collection.ts'

export const mcpDiscoveryCapability = 'remote-mcp-inventory-v1'
export const maxMcpInventoryBytes = 4 * 1024 * 1024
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
