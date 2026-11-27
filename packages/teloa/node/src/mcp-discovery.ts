import type { KeyObject } from 'node:crypto'
import { once } from 'node:events'
import type { IncomingMessage, ServerResponse } from 'node:http'
import {
  CatalogParts,
  canonicalJson,
  mcpCheckPath,
  maxMcpInventoryBytes,
  mcpDiscoveryInput,
  openScopedInput,
  requestProof,
  scopedKey,
  sha256,
  type McpDiscoveryResult,
  type McpInventoryReady,
  type Pairing,
} from '@teloa/protocol/node'
import { requestNodeInput } from './scoped-request.ts'
import type { PrivateInputChannel } from './private-input-channel.ts'
import { discoverMcpTools, McpProbeError } from './mcp-tools.ts'

export class NodeMcpDiscovery {
  private readonly active = new Map<string, { controller: AbortController; run: Promise<void> }>()
  private readonly published = new Map<string, CatalogParts>()
  private channel: PrivateInputChannel | undefined
  constructor(
    private readonly key: KeyObject,
    private readonly pairing: Pairing,
    private readonly notify: (frame: McpInventoryReady) => void,
  ) {}
  attach(channel?: PrivateInputChannel) {
    this.detach()
    this.channel = channel
  }
  detach() {
    this.channel = undefined
    for (const { controller } of this.active.values()) controller.abort()
  }
  async stop() {
    this.detach()
    await Promise.allSettled([...this.active.values()].map((job) => job.run))
  }
  receive(id: string) {
    if (!this.channel || this.active.has(id) || this.active.size >= 8) return
    const controller = new AbortController()
    const run = this.run(
      this.channel,
      id,
      AbortSignal.any([controller.signal, AbortSignal.timeout(30000)]),
    )
      .catch(() => {})
      .finally(() => this.active.delete(id))
    this.active.set(id, { controller, run })
  }
  received(id: string) {
    if (this.published.has(id)) this.active.get(id)?.controller.abort()
  }
  serve(id: string, part: number, request: IncomingMessage, response: ServerResponse) {
    const result = this.published.get(id)
    if (result) return result.serve(part, request, response)
    response.writeHead(404, { 'cache-control': 'no-store' }).end()
  }
  private async run(channel: PrivateInputChannel, id: string, signal: AbortSignal) {
    const keys = await scopedKey()
    const sealed =
      channel instanceof URL
        ? await requestNodeInput(
            channel,
            mcpCheckPath(id, 'input'),
            this.key,
            this.pairing,
            id,
            canonicalJson(keys.publicKey),
            signal,
          )
        : await channel.readMcpCheck(id, keys.publicKey, signal)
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
    const path = mcpCheckPath(id, 'result')
    let body = canonicalJson(result)
    if (Buffer.byteLength(body) > maxMcpInventoryBytes)
      body = canonicalJson({ state: 'failed', reason: 'mcp_inventory_incomplete' })
    const proof = requestProof(this.key, id, 'POST', path, sha256(body))
    if (!(channel instanceof URL)) {
      const file = new CatalogParts(
        id,
        'inventory',
        Buffer.from(body),
        this.pairing.platformKey,
        signal,
      )
      this.published.set(id, file)
      try {
        this.notify({ type: 'mcpInventoryReady', id, ...file.reference, proof })
        if (!signal.aborted) await once(signal, 'abort')
      } finally {
        this.published.delete(id)
      }
      return
    }
    const post = () =>
      fetch(new URL(path, channel), {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'x-teloa-proof': proof,
        },
        redirect: 'error',
        body,
        signal,
      })
    const response = await post().catch(() => post())
    await response.body?.cancel()
  }
}
