import type { KeyObject } from 'node:crypto'
import {
  canonicalJson,
  mcpDiscoveryInput,
  openScopedInput,
  requestProof,
  scopedKey,
  sha256,
  type McpDiscoveryResult,
  type Pairing,
} from '@teloa/protocol/node'
import { requestNodeInput } from './scoped-request.ts'
import { discoverMcpTools, McpProbeError } from './mcp-tools.ts'

export class NodeMcpDiscovery {
  private readonly active = new Map<string, { controller: AbortController; run: Promise<void> }>()
  private origin: URL | undefined
  constructor(
    private readonly key: KeyObject,
    private readonly pairing: Pairing,
  ) {}
  attach(origin?: URL) {
    this.detach()
    this.origin = origin
  }
  detach() {
    this.origin = undefined
    for (const { controller } of this.active.values()) controller.abort()
  }
  async stop() {
    this.detach()
    await Promise.allSettled([...this.active.values()].map((job) => job.run))
  }
  receive(id: string) {
    if (!this.origin || this.active.has(id) || this.active.size >= 8) return
    const controller = new AbortController()
    const run = this.run(
      this.origin,
      id,
      AbortSignal.any([controller.signal, AbortSignal.timeout(30000)]),
    )
      .catch(() => {})
      .finally(() => this.active.delete(id))
    this.active.set(id, { controller, run })
  }
  private async run(origin: URL, id: string, signal: AbortSignal) {
    const root = '/node/mcp-checks/' + id
    const keys = await scopedKey()
    const sealed = await requestNodeInput(
      origin,
      root + '/input',
      this.key,
      this.pairing,
      id,
      canonicalJson(keys.publicKey),
      signal,
    )
    if (!sealed) return
    const input = await openScopedInput(keys.privateKey, mcpDiscoveryInput, sealed)
    if (
      input.id !== id ||
      input.nodeId !== this.pairing.binding.nodeId ||
      input.teamId !== this.pairing.binding.teamId ||
      Date.parse(input.expiresAt) <= Date.now()
    )
      return
    const auth = input.authentication
    let result: McpDiscoveryResult
    try {
      const bearer =
        auth.kind === 'environment'
          ? process.env[auth.variable]
          : auth.kind === 'bearer'
            ? auth.value
            : undefined
      if (auth.kind !== 'none' && !bearer) throw new McpProbeError('runtime_credential_missing')
      result = {
        state: 'complete',
        tools: await discoverMcpTools(
          input.endpoint,
          bearer,
          AbortSignal.any([signal, AbortSignal.timeout(15000)]),
        ),
      }
    } catch (error) {
      result = {
        state: 'failed',
        reason: error instanceof McpProbeError ? error.reason : 'mcp_unreachable',
      }
    }
    const path = root + '/result',
      body = canonicalJson(result)
    const post = () =>
      fetch(new URL(path, origin), {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'x-teloa-proof': requestProof(this.key, id, 'POST', path, sha256(body)),
        },
        redirect: 'error',
        body,
        signal,
      })
    const response = await post().catch(() => post())
    await response.body?.cancel()
  }
}
