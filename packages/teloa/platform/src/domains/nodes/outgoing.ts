import { WebSocket } from 'ws'
import {
  controlLimit,
  controlPath,
  platformProtocolHeader,
  protocolVersion,
} from '@teloa/protocol/node'
import { HttpError } from '../http/index.ts'
import type { Database } from '../storage/index.ts'

export function pairedEndpoint(value: string) {
  let endpoint: URL
  try {
    endpoint = new URL(value)
  } catch {
    throw new HttpError(422, 'invalid_node_endpoint')
  }
  if (
    !['ws:', 'wss:'].includes(endpoint.protocol) ||
    endpoint.pathname !== controlPath ||
    endpoint.search ||
    endpoint.hash ||
    endpoint.username ||
    endpoint.password ||
    endpoint.href.length > 2048
  )
    throw new HttpError(422, 'invalid_node_endpoint')
  return endpoint
}

/** A configured address can connect only as the owner-paired Node bound to that address. */
export class OutgoingNodes {
  private readonly attempts = new Map<string, { socket: WebSocket; endpoint: string }>()
  private readonly retry = new Map<string, number>()
  private scanning = false
  private closed = false
  private readonly timer: NodeJS.Timeout
  constructor(
    private readonly db: Database,
    private readonly online: (id: string) => boolean,
    private readonly accept: (
      socket: WebSocket,
      target: { nodeId: string; origin: URL },
    ) => Promise<void>,
  ) {
    this.timer = setInterval(() => void this.scan().catch(() => {}), 3000).unref()
  }
  async set(
    scope: { userId: string; workspace: { id: string } },
    id: string,
    value: string | null,
  ) {
    const endpoint = value === null ? null : pairedEndpoint(value).href
    const { rowCount } = await this.db.pool.query(
      'UPDATE node_bindings SET control_endpoint=$4 WHERE node_id::text=$1 AND owner_id=$2 AND workspace_id=$3 AND revoked_at IS NULL',
      [id, scope.userId, scope.workspace.id, endpoint],
    )
    if (!rowCount) throw new HttpError(404, 'environment_unavailable')
    const current = this.attempts.get(id)
    if (current && current.endpoint !== endpoint) current.socket.terminate()
    this.retry.delete(id)
    await this.scan()
    return { endpoint }
  }
  private async scan() {
    if (this.closed || this.scanning) return
    this.scanning = true
    try {
      const { rows } = await this.db.pool.query<{ id: string; endpoint: string }>(
        'SELECT node_id AS id,control_endpoint AS endpoint FROM node_bindings WHERE revoked_at IS NULL AND control_endpoint IS NOT NULL',
      )
      if (this.closed) return
      const configured = new Map(rows.map((r) => [r.id, r.endpoint]))
      for (const [id, attempt] of this.attempts)
        if (configured.get(id) !== attempt.endpoint) attempt.socket.terminate()
      for (const id of this.retry.keys()) if (!configured.has(id)) this.retry.delete(id)
      for (const { id, endpoint } of rows) {
        if (this.online(id) || this.attempts.has(id) || (this.retry.get(id) ?? 0) > Date.now())
          continue
        const url = pairedEndpoint(endpoint)
        const origin = new URL(url.origin.replace(/^ws/, 'http'))
        const socket = new WebSocket(url, {
          headers: { [platformProtocolHeader]: String(protocolVersion) },
          maxPayload: controlLimit,
          perMessageDeflate: false,
          handshakeTimeout: 8000,
          followRedirects: false,
        })
        this.attempts.set(id, { socket, endpoint })
        socket.on('error', () => {})
        socket.once('open', () => {
          void this.accept(socket, { nodeId: id, origin }).catch(() => socket.terminate())
        })
        socket.once('close', () => {
          if (this.attempts.get(id)?.socket === socket) this.attempts.delete(id)
          if (!this.closed) this.retry.set(id, Date.now() + 3000)
        })
      }
    } finally {
      this.scanning = false
    }
  }
  close() {
    this.closed = true
    clearInterval(this.timer)
    for (const { socket } of this.attempts.values()) socket.terminate()
    this.attempts.clear()
    this.retry.clear()
  }
}
