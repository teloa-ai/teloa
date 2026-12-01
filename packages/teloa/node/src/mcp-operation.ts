import { CallToolResultSchema } from '@modelcontextprotocol/sdk/types.js'
import type { McpActionPair } from '@teloa/protocol/node'
import { operationReceipt, type ToolPermit } from './operations.ts'
import { withMcpInventory } from './mcp-tools.ts'

export function mcpOperationDriver(
  url: URL,
  bearer: string | undefined,
  pair: McpActionPair,
  recheck: (signal: AbortSignal, mode: 'write' | 'inspect') => Promise<void>,
) {
  type Operation = Pick<ToolPermit, 'operationId' | 'digest' | 'parameters'> & {
    identity: Pick<ToolPermit['identity'], 'action'>
  }
  async function call(permit: Operation, mode: 'write' | 'inspect', parent: AbortSignal) {
    const signal = AbortSignal.any([parent, AbortSignal.timeout(15000)])
    return withMcpInventory(url.href, bearer, signal, async (client, tools) => {
      const needed = mode === 'write' ? [pair.write, pair.lookup] : [pair.lookup]
      const observed = new Map(tools.map((tool) => [tool.name, tool.digest]))
      if (
        permit.identity.action !== pair.write.name ||
        needed.some((tool) => observed.get(tool.name) !== tool.digest)
      )
        throw new Error('The approved MCP tool definition is unavailable')
      const args = {
        operationId: permit.operationId,
        digest: permit.digest,
        ...(mode === 'write' ? { parameters: permit.parameters } : {}),
      }
      const name = mode === 'write' ? pair.write.name : pair.lookup.name
      await recheck(signal, mode)
      const result = await client.request(
        { method: 'tools/call', params: { name, arguments: args } },
        CallToolResultSchema,
        { signal },
      )
      if (result.isError) throw new Error('The MCP target did not confirm the operation')
      if (mode === 'inspect') return operationReceipt(result.structuredContent, permit)
    })
  }
  return {
    async write(permit: Operation, signal: AbortSignal) {
      await call(permit, 'write', signal)
    },
    inspect(permit: Operation, signal: AbortSignal) {
      return call(permit, 'inspect', signal)
    },
  }
}
