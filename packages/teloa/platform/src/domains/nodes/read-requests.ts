import { randomUUID } from 'node:crypto'
import { WebSocket } from 'ws'
import { controlLimit, encodeControl, type ControlFrame } from '@teloa/protocol/node'
import { HttpError } from '../http/index.ts'

interface Waiting<Result> {
  resolve: (result: Result) => void
  reject: (error: Error) => void
  timer: NodeJS.Timeout
}
/** Read-only responses belong to the paired socket that received the request. */
export class NodeReadRequests<Query, Result extends object> {
  constructor(
    private readonly frame: (id: string, query: Query) => ControlFrame,
    private readonly errors: {
      unsupported: string
      busy: string
      timeout: string
      status?: Readonly<Record<string, number>>
    },
  ) {}
  private readonly connections = new WeakMap<WebSocket, Map<string, Waiting<Result>>>()
  enable(socket: WebSocket) {
    this.connections.set(socket, new Map())
  }
  detach(socket: WebSocket) {
    const pending = this.connections.get(socket)
    if (!pending) return
    this.connections.delete(socket)
    for (const request of pending.values()) {
      clearTimeout(request.timer)
      request.reject(new HttpError(503, 'node_offline'))
    }
    pending.clear()
  }
  supported(socket: WebSocket | undefined) {
    return !!socket && this.connections.has(socket)
  }
  request(socket: WebSocket | undefined, query: Query, id: string = randomUUID()) {
    if (!socket || socket.readyState !== WebSocket.OPEN) throw new HttpError(503, 'node_offline')
    const pending = this.connections.get(socket)
    if (!pending) throw new HttpError(409, this.errors.unsupported)
    if (pending.size >= 8 || socket.bufferedAmount > 8 * controlLimit)
      throw new HttpError(429, this.errors.busy)
    const frame = encodeControl(this.frame(id, query))
    return new Promise<Result>((resolve, reject) => {
      const timer = setTimeout(() => {
        pending.delete(id)
        reject(new HttpError(504, this.errors.timeout))
      }, 10000).unref()
      pending.set(id, { resolve, reject, timer })
      socket.send(frame, (error) => {
        if (error && pending.delete(id)) {
          clearTimeout(timer)
          reject(new HttpError(503, 'node_offline'))
        }
      })
    })
  }
  receive(socket: WebSocket, frame: { id: string; result: Result | { error: string } }) {
    const pending = this.connections.get(socket),
      request = pending?.get(frame.id)
    if (!request) return
    pending!.delete(frame.id)
    clearTimeout(request.timer)
    if ('error' in frame.result)
      request.reject(
        new HttpError(
          frame.result.error === this.errors.busy
            ? 429
            : (this.errors.status?.[frame.result.error] ?? 409),
          frame.result.error,
        ),
      )
    else request.resolve(frame.result)
  }
}
