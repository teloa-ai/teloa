import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'
import { ListToolsResultSchema } from '@modelcontextprotocol/sdk/types.js'
import { mcpToolName, type McpObservedTool, type McpProbeFailure } from '@teloa/protocol'
import { canonicalJson, maxMcpInventoryBytes, sha256 } from '@teloa/protocol/node'

export class McpProbeError extends Error {
  constructor(readonly reason: McpProbeFailure) {
    super(reason)
  }
}

/** A single, explicitly bound endpoint. An incomplete page or repeated cursor cannot replace the last good inventory. */
export async function discoverMcpTools(
  endpoint: string,
  bearer: string | undefined,
  signal: AbortSignal,
): Promise<McpObservedTool[]> {
  return withMcpInventory(endpoint, bearer, signal, (_, tools) => tools)
}
export async function withMcpInventory<T>(
  endpoint: string,
  bearer: string | undefined,
  signal: AbortSignal,
  use: (client: Client, tools: McpObservedTool[]) => T | Promise<T>,
): Promise<T> {
  const url = new URL(endpoint)
  const client = new Client({ name: 'Teloa Node', version: '1' }, { capabilities: {} })
  let failure: McpProbeFailure | undefined
  let receivedPage = false
  let verified = false
  const fail = (reason: McpProbeFailure) => {
    failure = reason
    return new McpProbeError(reason)
  }
  const transport = new StreamableHTTPClientTransport(url, {
    ...(bearer ? { requestInit: { headers: { authorization: 'Bearer ' + bearer } } } : {}),
    fetch: async (input, init) => {
      const requested = new URL(input instanceof Request ? input.url : input.toString())
      if (requested.href !== url.href) throw fail('mcp_unreachable')
      const res = await fetch(input, {
        ...init,
        redirect: 'error',
        signal: AbortSignal.any([signal, ...(init?.signal ? [init.signal] : [])]),
      })
      if (res.status === 401 || res.status === 403) {
        await res.body?.cancel()
        throw fail('mcp_access_denied')
      }
      if (!res.body) return res
      const limit = maxMcpInventoryBytes
      if (Number(res.headers.get('content-length')) > limit) {
        await res.body.cancel()
        throw fail('mcp_inventory_incomplete')
      }
      let size = 0
      const bounded = res.body.pipeThrough(
        new TransformStream<Uint8Array, Uint8Array>({
          transform(chunk, controller) {
            size += chunk.byteLength
            if (size > limit) throw fail('mcp_inventory_incomplete')
            controller.enqueue(chunk)
          },
        }),
      )
      return new Response(bounded, {
        status: res.status,
        statusText: res.statusText,
        headers: res.headers,
      })
    },
  })
  try {
    // The pinned SDK exposes sessionId as undefined until the HTTP session is established.
    await client.connect(transport as Parameters<typeof client.connect>[0], { signal })
    if (!client.getServerCapabilities()?.tools) {
      verified = true
      return await use(client, [])
    }
    const tools = new Map<string, McpObservedTool>(),
      cursors = new Set<string>()
    let cursor: string | undefined
    let resultBytes = Buffer.byteLength('{"state":"complete","tools":[]}')
    do {
      const page = await client.request(
        { method: 'tools/list', params: cursor ? { cursor } : {} },
        ListToolsResultSchema,
        { signal },
      )
      receivedPage = true
      for (const tool of page.tools) {
        if (!mcpToolName.safeParse(tool.name).success || tools.has(tool.name) || tools.size >= 1000)
          throw fail('mcp_inventory_incomplete')
        const { readOnlyHint, destructiveHint, idempotentHint, openWorldHint } =
          tool.annotations ?? {}
        // Display titles may change independently. A changed schema, description or action hint needs a new grant.
        const definition = {
          description: tool.description ?? '',
          input: tool.inputSchema,
          output: tool.outputSchema ?? null,
          readOnly: readOnlyHint ?? false,
          destructive: destructiveHint ?? true,
          idempotent: idempotentHint ?? false,
          openWorld: openWorldHint ?? true,
          execution: tool.execution ?? null,
        }
        const observed = {
          name: tool.name,
          title: (tool.title ?? tool.annotations?.title ?? tool.name).slice(0, 240),
          definition,
          digest: sha256(canonicalJson({ name: tool.name, ...definition })),
        }
        resultBytes += Buffer.byteLength(canonicalJson(observed)) + 1
        if (resultBytes > maxMcpInventoryBytes) throw fail('mcp_inventory_incomplete')
        tools.set(tool.name, observed)
      }
      cursor = page.nextCursor
      if (cursor !== undefined) {
        if (!cursor || cursors.has(cursor) || cursors.size >= 64)
          throw fail('mcp_inventory_incomplete')
        cursors.add(cursor)
      }
    } while (cursor !== undefined)
    verified = true
    return await use(
      client,
      [...tools.values()].sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0)),
    )
  } catch (error) {
    if (verified || error instanceof McpProbeError) throw error
    throw new McpProbeError(
      failure ?? (receivedPage ? 'mcp_inventory_incomplete' : 'mcp_unreachable'),
    )
  } finally {
    if (transport.sessionId && !signal.aborted) await transport.terminateSession().catch(() => {})
    await client.close().catch(() => {})
  }
}
