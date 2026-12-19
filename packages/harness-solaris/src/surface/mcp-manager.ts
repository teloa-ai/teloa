import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js'
import type { Transport } from '@modelcontextprotocol/sdk/shared/transport.js'
import {
  defineMcpTools,
  defineTool,
  type ApprovalPolicy,
  type McpToolSource,
  type ToolDefinition,
} from 'solaris-agent'
import { WorkError } from '@teloa/contract'
import type { SolarisRuntime } from '../runtime/solaris-runtime.ts'

export type InMemoryMcpServerLike = Readonly<{
  connect(transport: Transport): Promise<void>
  close(): Promise<void>
}>

export type DynamicMcpServerSpec =
  | Readonly<{
      id: string
      label?: string
      description?: string
      transport: 'stdio'
      command: string
      args?: readonly string[]
      env?: Readonly<Record<string, string>>
      cwd?: string
      namePrefix?: string
      approvalPolicy?: ApprovalPolicy<unknown>
    }>
  | Readonly<{
      id: string
      label?: string
      description?: string
      transport: 'http'
      url: string
      headers?: Readonly<Record<string, string>>
      namePrefix?: string
      approvalPolicy?: ApprovalPolicy<unknown>
    }>
  | Readonly<{
      id: string
      label?: string
      description?: string
      transport: 'in-memory'
      server: InMemoryMcpServerLike
      namePrefix?: string
      approvalPolicy?: ApprovalPolicy<unknown>
    }>

export type AttachedMcpServerInfo = Readonly<{
  id: string
  groupId: string
  label: string
  transport: DynamicMcpServerSpec['transport']
  toolNames: readonly string[]
  connectedAt: string
}>

type LiveMcpHandle = {
  readonly id: string
  readonly groupId: string
  readonly label: string
  readonly transportKind: DynamicMcpServerSpec['transport']
  readonly client: Client
  readonly closeTransport: () => Promise<void>
  readonly toolNames: readonly string[]
  readonly connectedAt: string
}

const SERVER_ID_RE = /^[A-Za-z0-9][A-Za-z0-9_.:-]{0,63}$/
const ALLOWED_SCHEMA_KEYS = new Set(['type', 'required', 'properties', 'items', 'enum', 'description'])

/**
 * Sanitize an arbitrary MCP JSON Schema into Solaris's validated tool parameter subset
 * (`type`, `required`, `properties`, `items`, `enum`, `description`) with object root.
 */
function sanitizeSolarisSchema(raw: unknown): Record<string, unknown> {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) {
    return { type: 'object', properties: {} }
  }
  const input = raw as Record<string, unknown>
  const out: Record<string, unknown> = {}
  for (const [key, value] of Object.entries(input)) {
    if (!ALLOWED_SCHEMA_KEYS.has(key)) continue
    if (key === 'properties' && typeof value === 'object' && value !== null && !Array.isArray(value)) {
      const props: Record<string, unknown> = {}
      for (const [propName, propSchema] of Object.entries(value as Record<string, unknown>)) {
        props[propName] = sanitizeSubSchema(propSchema)
      }
      out.properties = props
    } else if (key === 'items') {
      out.items = sanitizeSubSchema(value)
    } else if (key === 'required' && Array.isArray(value)) {
      out.required = value.filter((item): item is string => typeof item === 'string')
    } else if (key === 'enum' && Array.isArray(value)) {
      out.enum = [...value]
    } else if ((key === 'type' || key === 'description') && typeof value === 'string') {
      out[key] = value
    }
  }
  if (out.type !== 'object') {
    out.type = 'object'
  }
  if (out.properties === undefined) {
    out.properties = {}
  }
  return out
}

function sanitizeSubSchema(raw: unknown): Record<string, unknown> {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) {
    return { type: 'string' }
  }
  const input = raw as Record<string, unknown>
  const out: Record<string, unknown> = {}
  for (const [key, value] of Object.entries(input)) {
    if (!ALLOWED_SCHEMA_KEYS.has(key)) continue
    if (key === 'properties' && typeof value === 'object' && value !== null && !Array.isArray(value)) {
      const props: Record<string, unknown> = {}
      for (const [propName, propSchema] of Object.entries(value as Record<string, unknown>)) {
        props[propName] = sanitizeSubSchema(propSchema)
      }
      out.properties = props
    } else if (key === 'items') {
      out.items = sanitizeSubSchema(value)
    } else if (key === 'required' && Array.isArray(value)) {
      out.required = value.filter((item): item is string => typeof item === 'string')
    } else if (key === 'enum' && Array.isArray(value)) {
      out.enum = [...value]
    } else if ((key === 'type' || key === 'description') && typeof value === 'string') {
      out[key] = value
    }
  }
  if (!out.type) {
    out.type = out.properties ? 'object' : out.items ? 'array' : 'string'
  }
  return out
}

function sanitizeToolName(prefix: string, rawName: string): string {
  const clean = `${prefix}${rawName}`.replace(/[^A-Za-z0-9_-]/g, '_').replace(/^[^A-Za-z0-9]+/, 'mcp_')
  return clean.slice(0, 64)
}

function formatMcpCallResult(result: Awaited<ReturnType<Client['callTool']>>): string {
  if (result.isError) {
    const detail = Array.isArray(result.content)
      ? result.content
          .map(item => (typeof item === 'object' && item !== null && 'text' in item ? String(item.text) : ''))
          .filter(Boolean)
          .join('\n')
      : 'MCP tool call failed'
    throw new WorkError('teloa/dependency-unavailable', detail || 'MCP tool call failed')
  }
  if (!Array.isArray(result.content)) {
    return JSON.stringify(result)
  }
  const texts = result.content
    .map(item => {
      if (typeof item === 'object' && item !== null && item.type === 'text' && typeof item.text === 'string') {
        return item.text
      }
      return JSON.stringify(item)
    })
    .filter(Boolean)
  return texts.join('\n')
}

/** Create a static Solaris `McpToolSource` via `defineMcpTools` for startup-attached stdio servers. */
export function createStaticMcpSource(input: {
  command: readonly string[]
  env?: Record<string, string>
  namePrefix?: string
  approvalPolicies?: Readonly<Record<string, ApprovalPolicy<unknown>>>
}): McpToolSource {
  return defineMcpTools({
    command: input.command,
    ...(input.env !== undefined ? { env: input.env } : {}),
    ...(input.namePrefix !== undefined ? { namePrefix: input.namePrefix } : {}),
    ...(input.approvalPolicies !== undefined ? { approvalPolicies: input.approvalPolicies } : {}),
  })
}

/**
 * Dynamic MCP surface manager for SolarisRuntime.
 * Attaches stdio, Streamable HTTP, and in-memory MCP servers (including `@teloa/mcp-reference`)
 * as dynamic deferred tool groups `mcp:<serverId>`, and strictly awaits Solaris's `res.retired`
 * promise before tearing down transports on reload or disconnect.
 */
export class SolarisMcpManager {
  private readonly runtime: SolarisRuntime
  private readonly handles = new Map<string, LiveMcpHandle>()

  constructor(runtime: SolarisRuntime) {
    this.runtime = runtime
  }

  list(): AttachedMcpServerInfo[] {
    return [...this.handles.values()].map(h => ({
      id: h.id,
      groupId: h.groupId,
      label: h.label,
      transport: h.transportKind,
      toolNames: [...h.toolNames],
      connectedAt: h.connectedAt,
    }))
  }

  async attach(spec: DynamicMcpServerSpec): Promise<AttachedMcpServerInfo> {
    if (!SERVER_ID_RE.test(spec.id)) {
      throw new WorkError('teloa/invalid-input', `Invalid MCP server ID: ${spec.id}`)
    }
    const groupId = `mcp:${spec.id}`
    const prefix = spec.namePrefix ?? `mcp_${spec.id.replace(/[^A-Za-z0-9_]/g, '_')}_`

    const client = new Client({
      name: `teloa-solaris-${spec.id}`,
      version: '1.5.0',
    })

    let closeTransport: () => Promise<void>
    if (spec.transport === 'in-memory') {
      const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair()
      await spec.server.connect(serverTransport)
      await client.connect(clientTransport)
      closeTransport = async () => {
        await client.close().catch(() => {})
        await spec.server.close().catch(() => {})
      }
    } else if (spec.transport === 'stdio') {
      const transport = new StdioClientTransport({
        command: spec.command,
        args: [...(spec.args ?? [])],
        ...(spec.env !== undefined ? { env: { ...spec.env } } : {}),
        ...(spec.cwd !== undefined ? { cwd: spec.cwd } : {}),
      })
      await client.connect(transport)
      closeTransport = async () => {
        await client.close().catch(() => {})
        await transport.close().catch(() => {})
      }
    } else {
      const transport = new StreamableHTTPClientTransport(new URL(spec.url), {
        ...(spec.headers !== undefined ? { requestInit: { headers: { ...spec.headers } } } : {}),
      })
      await client.connect(transport)
      closeTransport = async () => {
        await client.close().catch(() => {})
        await transport.close().catch(() => {})
      }
    }

    try {
      const listing = await client.listTools()
      const tools: ToolDefinition[] = listing.tools.map(mcpTool => {
        const toolName = sanitizeToolName(prefix, mcpTool.name)
        return defineTool<Record<string, unknown>, string>({
          name: toolName,
          description: mcpTool.description ?? `MCP tool ${mcpTool.name} from ${spec.label ?? spec.id}`,
          parameters: sanitizeSolarisSchema(mcpTool.inputSchema),
          kind: 'mcp',
          group: groupId,
          delivery: 'deferred',
          replay: 'unsafe',
          idempotent: false,
          ...(spec.approvalPolicy !== undefined ? { approvalPolicy: spec.approvalPolicy } : {}),
          execute: async (args, ctx) => {
            const res = await client.callTool(
              { name: mcpTool.name, arguments: args ?? {} },
              undefined,
              { signal: ctx.signal },
            )
            return formatMcpCallResult(res)
          },
        })
      })

      const previous = this.handles.get(spec.id)
      const update = await this.runtime.upsertToolGroup(groupId, {
        kind: 'mcp',
        delivery: 'deferred',
        tools,
      })

      if (previous) {
        await update.retired
        await previous.closeTransport()
      }

      const handle: LiveMcpHandle = {
        id: spec.id,
        groupId,
        label: spec.label ?? spec.id,
        transportKind: spec.transport,
        client,
        closeTransport,
        toolNames: tools.map(t => t.name),
        connectedAt: new Date().toISOString(),
      }
      this.handles.set(spec.id, handle)
      return {
        id: handle.id,
        groupId: handle.groupId,
        label: handle.label,
        transport: handle.transportKind,
        toolNames: [...handle.toolNames],
        connectedAt: handle.connectedAt,
      }
    } catch (error) {
      await closeTransport()
      throw error
    }
  }

  async detach(serverId: string): Promise<boolean> {
    const existing = this.handles.get(serverId)
    if (!existing) return false
    this.handles.delete(serverId)
    const update = await this.runtime.removeToolGroup(existing.groupId)
    await update.retired
    await existing.closeTransport()
    return true
  }

  async closeAll(): Promise<void> {
    const ids = [...this.handles.keys()]
    for (const id of ids) {
      const handle = this.handles.get(id)
      if (!handle) continue
      this.handles.delete(id)
      if (this.runtime.isStarted) {
        const res = await this.runtime.removeToolGroup(handle.groupId).catch(() => undefined)
        if (res) await res.retired.catch(() => {})
      }
      await handle.closeTransport().catch(() => {})
    }
  }
}
