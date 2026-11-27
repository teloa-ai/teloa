import type { KeyObject } from 'node:crypto'
import type { Context } from 'cordis'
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
  type McpCheckInputRequest,
  type OperationInputRequest,
  type PrivateInputRequest,
  type PrivateInputResource,
} from '@teloa/protocol/node'
import type { PersonalInputs } from '../executions/index.ts'
import { HttpError } from '../http/index.ts'

export type SignedInputReader = (
  id: string,
  recipient: PrivateInputRequest['recipient'],
  proof: string,
  binding: Binding,
) => Promise<{ sealed: string; proof: string }>
export type OperationInput = (
  request: OperationInputRequest,
  binding: Binding,
) => Promise<{ sealed: string; proof: string }>
type InputRequest = PrivateInputRequest | OperationInputRequest | McpCheckInputRequest
export type InputResource = PrivateInputResource | 'application-operation' | 'mcp-inventory'
function resourceFor(req: InputRequest): InputResource {
  if (req.type === 'mcpCheckInputRequest') return 'mcp-inventory'
  return req.type === 'operationInputRequest' ? 'application-operation' : req.resource
}

type Target = {
  binding: Binding
  origin: URL
  allowed: ReadonlySet<InputResource>
  closed: AbortController
  requests: Set<string>
}

/** Deliver only a resource for which this authenticated command may obtain an encrypted response. */
export class PrivateInputDeliveries {
  private work: SignedInputReader | undefined
  private inventory: SignedInputReader | undefined
  private operation: OperationInput | undefined
  private readonly targets = new WeakMap<WebSocket, Target>()
  constructor(
    private readonly inputs: PersonalInputs,
    private readonly key: KeyObject,
  ) {}
  registerWork(ctx: Context, read: SignedInputReader) {
    this.work = read
    ctx.on('dispose', () => {
      if (this.work === read) this.work = undefined
    })
  }
  get offersWork() {
    return Boolean(this.work)
  }
  registerInventory(ctx: Context, read: SignedInputReader) {
    this.inventory = read
    ctx.on('dispose', () => {
      if (this.inventory === read) this.inventory = undefined
    })
  }
  get offersInventory() {
    return Boolean(this.inventory)
  }
  registerOperation(ctx: Context, read: OperationInput) {
    this.operation = read
    ctx.on('dispose', () => {
      if (this.operation === read) this.operation = undefined
    })
  }
  get offersOperations() {
    return Boolean(this.operation)
  }
  enable(socket: WebSocket, binding: Binding, origin: URL, allowed: InputResource[]) {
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
  private issue(req: InputRequest, binding: Binding) {
    if (req.type === 'mcpCheckInputRequest')
      return this.inventory?.(req.checkId, req.recipient, req.proof, binding)
    if (req.type === 'operationInputRequest') return this.operation?.(req, binding)
    if (req.resource === 'assigned-work') {
      return this.work?.(req.executionId, req.recipient, req.proof, binding)
    }
    return this.inputs.read(req.executionId, req.resource, req.recipient, req.proof, binding)
  }
  async receive(socket: WebSocket, req: InputRequest) {
    const target = this.targets.get(socket)
    const resource = resourceFor(req)
    if (!target || !target.allowed.has(resource))
      throw new ControlError('private_input_not_negotiated')
    const unavailable = (deferred = false) => {
      if (!target.closed.signal.aborted && socket.readyState === WebSocket.OPEN)
        socket.send(
          encodeControl({
            type: 'privateInputUnavailable',
            ticket: req.ticket,
            ...(deferred ? { deferred: true as const } : {}),
          }),
        )
    }
    if (target.requests.has(req.ticket)) return
    if (target.requests.size >= maxPendingPrivateInputs) {
      unavailable()
      return
    }
    target.requests.add(req.ticket)
    const signal = AbortSignal.any([target.closed.signal, AbortSignal.timeout(12_000)])
    try {
      const envelope = await this.issue(req, target.binding)
      if (!envelope) return unavailable()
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
    } catch (error) {
      unavailable(
        resource === 'assigned-work' && error instanceof HttpError && error.status === 425,
      )
    } finally {
      target.requests.delete(req.ticket)
    }
  }
}
