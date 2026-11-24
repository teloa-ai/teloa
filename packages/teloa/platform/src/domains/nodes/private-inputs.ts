import type { KeyObject } from 'node:crypto'
import { WebSocket } from 'ws'
import {
  ControlError,
  contentDigest,
  encodeControl,
  privateInputByteLimit,
  maxPendingPrivateInputs,
  privateInputTicketPath,
  requestProof,
  sha256,
  type Binding,
  type PrivateInputRequest,
  type PrivateInputResource,
} from '@teloa/protocol/node'
import type { PersonalInputs } from '../executions/index.ts'

type Target = {
  binding: Binding
  origin: URL
  allowed: ReadonlySet<PrivateInputResource>
  closed: AbortController
  requests: Set<string>
}

/** Deliver only a resource for which this authenticated command may obtain an encrypted response. */
export class PrivateInputDeliveries {
  private readonly targets = new WeakMap<WebSocket, Target>()
  constructor(
    private readonly inputs: PersonalInputs,
    private readonly key: KeyObject,
  ) {}
  enable(socket: WebSocket, binding: Binding, origin: URL, allowed: PrivateInputResource[]) {
    this.targets.set(socket, {
      binding,
      origin,
      allowed: new Set(allowed),
      closed: new AbortController(),
      requests: new Set(),
    })
    socket.once('close', () => this.detach(socket))
  }
  detach(socket: WebSocket) {
    this.targets.get(socket)?.closed.abort()
    this.targets.delete(socket)
  }
  async receive(socket: WebSocket, req: PrivateInputRequest) {
    const target = this.targets.get(socket)
    if (!target || !target.allowed.has(req.resource))
      throw new ControlError('private_input_not_negotiated')
    const unavailable = () => {
      if (!target.closed.signal.aborted && socket.readyState === WebSocket.OPEN)
        socket.send(encodeControl({ type: 'privateInputUnavailable', ticket: req.ticket }))
    }
    if (target.requests.has(req.ticket)) return
    if (target.requests.size >= maxPendingPrivateInputs) {
      unavailable()
      return
    }
    target.requests.add(req.ticket)
    const signal = AbortSignal.any([target.closed.signal, AbortSignal.timeout(12_000)])
    try {
      const envelope = await this.inputs.read(
        req.executionId,
        req.resource,
        req.recipient,
        req.proof,
        target.binding,
      )
      const bytes = Buffer.from(envelope.sealed)
      if (bytes.length > privateInputByteLimit) throw Error('Encrypted input exceeds the limit')
      const digest = sha256(bytes),
        path = privateInputTicketPath(req.ticket)
      const response = await fetch(new URL(path, target.origin), {
        method: 'PUT',
        redirect: 'error',
        signal,
        headers: {
          'cache-control': 'no-store',
          'content-type': 'application/jose',
          'content-digest': contentDigest(digest),
          'x-teloa-proof': requestProof(this.key, req.ticket, 'PUT', path, digest),
          'x-teloa-response-proof': envelope.proof,
        },
        body: new Uint8Array(bytes),
      })
      await response.body?.cancel()
      if (response.status !== 204) unavailable()
    } catch {
      unavailable()
    } finally {
      target.requests.delete(req.ticket)
    }
  }
}
