import type { KeyObject } from 'node:crypto'
import { WebSocket } from 'ws'
import {
  ControlError,
  contentDigest,
  encodeControl,
  filePartTarget,
  readPartBytes,
  filePartTimeoutMs,
  maxPendingFileParts,
  requestProof,
  reversePartPath,
  sha256,
  type Binding,
  type ReversePartRequest,
  type ReversePartResult,
} from '@teloa/protocol/node'
import type { FileStore } from '../files/index.ts'

type Listener = { origin: URL; binding: Binding; closed: AbortController; tickets: Set<string> }

/** Only the owner-configured listener that proved this binding may exchange execution-file parts. */
export class PairedFileParts {
  private readonly listeners = new WeakMap<WebSocket, Listener>()
  constructor(
    private readonly files: FileStore,
    private readonly key: KeyObject,
  ) {}
  enable(socket: WebSocket, binding: Binding, origin: URL) {
    const closed = new AbortController()
    this.listeners.set(socket, { origin, binding, closed, tickets: new Set() })
    socket.once('close', () => this.detach(socket))
  }
  detach(socket: WebSocket) {
    this.listeners.get(socket)?.closed.abort()
    this.listeners.delete(socket)
  }
  async receive(socket: WebSocket, frame: ReversePartRequest) {
    const peer = this.listeners.get(socket)
    if (!peer) throw new ControlError('file_parts_not_negotiated')
    if (peer.tickets.has(frame.ticket)) return
    const send = (result: ReversePartResult['result']) => {
      if (!peer.closed.signal.aborted && socket.readyState === WebSocket.OPEN)
        socket.send(encodeControl({ type: 'filePartResult', ticket: frame.ticket, result }))
    }
    if (peer.tickets.size >= maxPendingFileParts) {
      send({ kind: 'unavailable' })
      return
    }
    peer.tickets.add(frame.ticket)
    const signal = AbortSignal.any([peer.closed.signal, AbortSignal.timeout(filePartTimeoutMs)])
    try {
      const result = await this.exchange(peer, frame, signal)
      send(result)
    } catch {
      send({ kind: 'unavailable' })
    } finally {
      peer.tickets.delete(frame.ticket)
    }
  }
  private async exchange(
    peer: Listener,
    frame: ReversePartRequest,
    signal: AbortSignal,
  ): Promise<ReversePartResult['result']> {
    const { operation, fileId, ticket } = frame
    const target = filePartTarget(fileId, operation)
    const request = {
      method: target.method,
      headers: { authorization: 'Bearer ' + frame.token, 'x-teloa-proof': frame.proof },
    }
    const scope = { ...peer.binding, executionId: frame.executionId }
    if (operation.kind === 'complete') {
      const receipt = await this.files.complete(request, fileId, target.path, scope)
      return { kind: 'sealed', receipt }
    }
    const path = reversePartPath(ticket)
    const url = new URL(path, peer.origin)
    if (operation.kind === 'storePart') {
      const part = await this.files.storePart(
        request,
        fileId,
        operation.number,
        target.path,
        operation.digest,
        async (size) => {
          const response = await fetch(url, {
            method: 'GET',
            redirect: 'error',
            signal,
            headers: {
              'accept-encoding': 'identity',
              'x-teloa-proof': requestProof(this.key, ticket, 'GET', path, sha256('')),
            },
          })
          if (
            !response.ok ||
            !response.body ||
            response.headers.has('content-encoding') ||
            Number(response.headers.get('content-length')) !== size ||
            response.headers.get('content-digest') !== contentDigest(operation.digest)
          ) {
            await response.body?.cancel()
            throw new Error('Invalid paired file part')
          }
          return readPartBytes(response.body, size)
        },
        scope,
      )
      return { kind: 'stored', ...part }
    }
    const { bytes, digest } = await this.files.download(
      request,
      fileId,
      operation.number,
      target.path,
      scope,
    )
    const response = await fetch(url, {
      method: 'PUT',
      redirect: 'error',
      signal,
      headers: {
        'content-type': 'application/octet-stream',
        'content-digest': digest,
        'x-teloa-proof': requestProof(this.key, ticket, 'PUT', path, sha256(bytes)),
      },
      body: new Uint8Array(bytes),
    })
    await response.body?.cancel()
    if (response.status !== 204) throw new Error('Paired Node did not accept the file part')
    return { kind: 'delivered' }
  }
}
