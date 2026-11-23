import { randomUUID } from 'node:crypto'
import { WebSocket } from 'ws'
import type { EnvironmentDirectory } from '@teloa/protocol'
import {
  controlLimit,
  encodeControl,
  type DirectoryRequest,
  type DirectoryResult,
} from '@teloa/protocol/node'
import { HttpError } from '../http/index.ts'

interface Waiting {
  resolve: (result: EnvironmentDirectory) => void
  reject: (error: Error) => void
  timer: NodeJS.Timeout
}
/** Read-only responses belong to the paired socket that received the request. */
export class DirectoryQueries {
  private readonly connections = new WeakMap<WebSocket, Map<string, Waiting>>()
  enable(socket: WebSocket) {
    const pending = new Map<string, Waiting>()
    this.connections.set(socket, pending)
    socket.once('close', () => {
      for (const request of pending.values()) {
        clearTimeout(request.timer)
        request.reject(new HttpError(503, 'node_offline'))
      }
      pending.clear()
    })
  }
  supported(socket: WebSocket | undefined) {
    return !!socket && this.connections.has(socket)
  }
  request(
    socket: WebSocket | undefined,
    query: Pick<DirectoryRequest, 'path' | 'after' | 'entries'>,
  ) {
    if (!socket || socket.readyState !== WebSocket.OPEN) throw new HttpError(503, 'node_offline')
    const pending = this.connections.get(socket)
    if (!pending) throw new HttpError(409, 'node_workspace_capability_required')
    if (pending.size >= 8 || socket.bufferedAmount > 8 * controlLimit)
      throw new HttpError(429, 'directory_busy')
    const id = randomUUID(),
      frame = encodeControl({ type: 'directoryRequest', id, ...query })
    return new Promise<EnvironmentDirectory>((resolve, reject) => {
      const timer = setTimeout(() => {
        pending.delete(id)
        reject(new HttpError(504, 'directory_timed_out'))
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
  receive(socket: WebSocket, frame: DirectoryResult) {
    const pending = this.connections.get(socket),
      request = pending?.get(frame.id)
    if (!request) return
    pending!.delete(frame.id)
    clearTimeout(request.timer)
    if ('error' in frame.result)
      request.reject(
        new HttpError(frame.result.error === 'directory_busy' ? 429 : 409, frame.result.error),
      )
    else request.resolve(frame.result)
  }
}
