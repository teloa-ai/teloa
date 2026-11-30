import type { KeyObject } from 'node:crypto'
import type { Context } from 'cordis'
import { WebSocket } from 'ws'
import {
  ControlError,
  SignedFileParts,
  contentDigest,
  encodeControl,
  privateInputByteLimit,
  maxPendingPrivateInputs,
  privateInputTicketPath,
  requestProof,
  sha256,
  type Binding,
  type CollectionInputRequest,
  type Pairing,
  type DialogueMaterialRequest,
  type DialogueMilestoneRequest,
  type MaterialRequest,
  type WorkMaterialRequest,
  type TaskToolRequest,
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
export type CollectionInputReader = (
  request: CollectionInputRequest,
  binding: Binding,
) => Promise<{ sealed: string; proof: string }>
type SignedBodyReader<R> = (
  request: R,
  binding: Binding,
  readBody: () => Promise<Buffer>,
  signal: AbortSignal,
) => Promise<{ sealed: string; proof: string }>
export type MaterialReader = SignedBodyReader<MaterialRequest>
export type TaskToolReader = SignedBodyReader<TaskToolRequest>
export type MilestoneReader = SignedBodyReader<DialogueMilestoneRequest>
type InputRequest =
  | PrivateInputRequest
  | OperationInputRequest
  | McpCheckInputRequest
  | DialogueMaterialRequest
  | DialogueMilestoneRequest
  | WorkMaterialRequest
  | TaskToolRequest
  | CollectionInputRequest
type MaterialResource = 'dialogue-material' | 'work-material'
export type InputResource =
  | PrivateInputResource
  | 'application-operation'
  | 'mcp-inventory'
  | MaterialResource
  | 'task-tool'
  | 'dialogue-milestone'
  | 'source-collection'
type ReaderResource = 'assigned-work' | 'mcp-inventory' | 'employee-dialogue'
function resourceFor(req: InputRequest): InputResource {
  if (req.type === 'taskToolRequest') return 'task-tool'
  if (req.type === 'collectionInputRequest') return 'source-collection'
  if (req.type === 'dialogueMaterialRequest') return 'dialogue-material'
  if (req.type === 'dialogueMilestoneRequest') return 'dialogue-milestone'
  if (req.type === 'workMaterialRequest') return 'work-material'
  if (req.type === 'mcpCheckInputRequest') return 'mcp-inventory'
  return req.type === 'operationInputRequest' ? 'application-operation' : req.resource
}
function hasRequestParts(
  req: InputRequest,
): req is
  DialogueMaterialRequest | DialogueMilestoneRequest | WorkMaterialRequest | TaskToolRequest {
  return (
    req.type === 'dialogueMaterialRequest' ||
    req.type === 'dialogueMilestoneRequest' ||
    req.type === 'workMaterialRequest' ||
    req.type === 'taskToolRequest'
  )
}

type Target = {
  pairing: Pairing
  origin: URL
  allowed: ReadonlySet<InputResource>
  closed: AbortController
  requests: Set<string>
}

/** Deliver only a resource for which this authenticated command may obtain an encrypted response. */
export class PrivateInputDeliveries {
  private readonly readers = new Map<ReaderResource, SignedInputReader>()
  private readonly materials = new Map<MaterialResource, MaterialReader>()
  private taskTools: TaskToolReader | undefined
  private dialogueMilestones: MilestoneReader | undefined
  private operation: OperationInput | undefined
  private collection: CollectionInputReader | undefined
  private readonly targets = new WeakMap<WebSocket, Target>()
  constructor(
    private readonly inputs: PersonalInputs,
    private readonly key: KeyObject,
  ) {}
  registerReader(ctx: Context, resource: ReaderResource, read: SignedInputReader) {
    this.readers.set(resource, read)
    ctx.on('dispose', () => {
      if (this.readers.get(resource) === read) this.readers.delete(resource)
    })
  }
  offers(resource: ReaderResource) {
    return this.readers.has(resource)
  }
  registerMaterials(ctx: Context, scope: MaterialResource, read: MaterialReader) {
    this.materials.set(scope, read)
    ctx.on('dispose', () => {
      if (this.materials.get(scope) === read) this.materials.delete(scope)
    })
  }
  registerMilestones(ctx: Context, read: MilestoneReader) {
    this.dialogueMilestones = read
    ctx.on('dispose', () => {
      if (this.dialogueMilestones === read) this.dialogueMilestones = undefined
    })
  }
  get offersMilestones() {
    return Boolean(this.dialogueMilestones)
  }
  registerOperation(ctx: Context, read: OperationInput) {
    this.operation = read
    ctx.on('dispose', () => {
      if (this.operation === read) this.operation = undefined
    })
  }
  registerTaskTools(ctx: Context, read: TaskToolReader) {
    this.taskTools = read
    ctx.on('dispose', () => {
      if (this.taskTools === read) this.taskTools = undefined
    })
  }
  get offersOperations() {
    return Boolean(this.operation)
  }
  registerCollection(ctx: Context, read: CollectionInputReader) {
    this.collection = read
    ctx.on('dispose', () => {
      if (this.collection === read) this.collection = undefined
    })
  }
  get offersCollection() {
    return Boolean(this.collection)
  }
  enable(socket: WebSocket, pairing: Pairing, origin: URL, allowed: InputResource[]) {
    this.targets.set(socket, {
      pairing,
      origin,
      allowed: new Set(allowed),
      closed: new AbortController(),
      requests: new Set(),
    })
  }
  detach(socket: WebSocket) {
    this.targets.get(socket)?.closed.abort()
    this.targets.delete(socket)
  }
  private issue(req: InputRequest, target: Target, signal: AbortSignal) {
    const { binding, nodeKey } = target.pairing
    if (req.type === 'collectionInputRequest') return this.collection?.(req, binding)
    if (hasRequestParts(req)) {
      const readBody = () =>
        new SignedFileParts(req.ticket, 'private-request', req, nodeKey, signal).exchange(
          target.origin,
          this.key,
        )
      if (req.type === 'taskToolRequest') return this.taskTools?.(req, binding, readBody, signal)
      if (req.type === 'dialogueMilestoneRequest')
        return this.dialogueMilestones?.(req, binding, readBody, signal)
      const scope = req.type === 'workMaterialRequest' ? 'work-material' : 'dialogue-material'
      return this.materials.get(scope)?.(req, binding, readBody, signal)
    }
    if (req.type === 'mcpCheckInputRequest')
      return this.readers.get('mcp-inventory')?.(req.checkId, req.recipient, req.proof, binding)
    if (req.type === 'operationInputRequest') return this.operation?.(req, binding)
    if (req.resource === 'assigned-work' || req.resource === 'employee-dialogue') {
      return this.readers.get(req.resource)?.(req.executionId, req.recipient, req.proof, binding)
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
      const envelope = await this.issue(req, target, signal)
      if (!envelope) return unavailable()
      const bytes = Buffer.from(envelope.sealed)
      if (bytes.length > privateInputByteLimit) throw Error('Encrypted input exceeds the limit')
      const digest = sha256(bytes),
        path = privateInputTicketPath(req.ticket)
      const deliver = () =>
        fetch(new URL(path, target.origin), {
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
      // Redeliver the same receipt. Running the employee's tool again could repeat a committed write.
      const response = await deliver().catch((error) => {
        if (!hasRequestParts(req) || signal.aborted) throw error
        return deliver()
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
