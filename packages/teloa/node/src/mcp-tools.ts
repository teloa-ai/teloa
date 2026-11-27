import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'
import { ListToolsResultSchema } from '@modelcontextprotocol/sdk/types.js'
import type { McpObservedTool, McpProbeFailure } from '@teloa/protocol'
import { collectMcpTools, maxMcpInventoryBytes } from '@teloa/protocol/node'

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
    const tools = await collectMcpTools(async (cursor) => {
      const page = await client.request(
        { method: 'tools/list', params: cursor ? { cursor } : {} },
        ListToolsResultSchema,
        { signal },
      )
      receivedPage = true
      return page
    })
    verified = true
    return await use(client, tools)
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
