import type { KeyObject } from 'node:crypto'
import type { Context } from 'cordis'
import { WebSocket } from 'ws'
import {
  CatalogParts,
  checkRequestProof,
  encodeControl,
  mcpCheckPath,
  type Binding,
  type McpInventoryReady,
  type Pairing,
} from '@teloa/protocol/node'

export type SaveInventory = (
  id: string,
  raw: unknown,
  proof: string,
  binding: Binding,
) => Promise<void>
type Check = { stop: AbortController; signal: AbortSignal; receiving: boolean }
type Target = { pairing: Pairing; origin: URL; checks: Map<string, Check> }

/** A report may be pulled only from the paired listener to which this check was dispatched. */
export class ListeningMcpInventories {
  private readonly targets = new WeakMap<WebSocket, Target>()
  private save: SaveInventory | undefined
  constructor(private readonly key: KeyObject) {}
  register(ctx: Context, save: SaveInventory) {
    this.save = save
    ctx.on('dispose', () => {
      if (this.save === save) this.save = undefined
    })
  }
  enable(socket: WebSocket, pairing: Pairing, origin: URL) {
    const checks = new Map<string, Check>()
    this.targets.set(socket, { pairing, origin, checks })
  }
  detach(socket: WebSocket) {
    const target = this.targets.get(socket)
    if (!target) return
    for (const check of target.checks.values()) check.stop.abort()
    this.targets.delete(socket)
  }
  supports(socket: WebSocket) {
    return this.targets.has(socket)
  }
  expects(socket: WebSocket, id: string) {
    return this.targets.get(socket)?.checks.has(id) ?? false
  }
  start(socket: WebSocket, id: string) {
    const target = this.targets.get(socket)
    if (!target || !this.save) return false
    if (target.checks.has(id)) return true
    if (target.checks.size >= 8) return false
    const stop = new AbortController()
    const signal = AbortSignal.any([stop.signal, AbortSignal.timeout(40_000)])
    target.checks.set(id, { stop, signal, receiving: false })
    signal.addEventListener('abort', () => target.checks.delete(id), { once: true })
    socket.send(encodeControl({ type: 'discoverMcp', id }), (error) => {
      if (error) stop.abort()
    })
    return true
  }
  async receive(socket: WebSocket, frame: McpInventoryReady) {
    const target = this.targets.get(socket),
      check = target?.checks.get(frame.id),
      save = this.save
    if (!target || !check || check.receiving || !save) return
    const path = mcpCheckPath(frame.id, 'result'),
      peer = target.pairing.nodeKey
    if (!checkRequestProof(peer, frame.id, 'POST', path, frame.digest, frame.proof)) return
    check.receiving = true
    try {
      const incoming = new CatalogParts(frame.id, 'inventory', frame, peer, check.signal)
      const bytes = await incoming.exchange(target.origin, this.key)
      await save(frame.id, JSON.parse(bytes.toString('utf8')), frame.proof, target.pairing.binding)
      if (socket.readyState === WebSocket.OPEN)
        socket.send(encodeControl({ type: 'mcpInventoryReceived', id: frame.id }))
    } finally {
      check.stop.abort()
    }
  }
}
