import { randomUUID, type KeyObject } from 'node:crypto'
import { once } from 'node:events'
import type { IncomingMessage, ServerResponse } from 'node:http'
import {
  actionAccessPath,
  collectionInputPath,
  mcpCheckPath,
  dialogueMaterialPath,
  dialogueMilestonePath,
  projectMilestoneByteLimit,
  projectMilestoneCapability,
  workMaterialPath,
  taskToolPath,
  taskToolByteLimits,
  listenerAssignedWorkCapability,
  listenerEmployeeDialogueCapability,
  listenerWorkMaterialsCapability,
  listenerTaskToolsCapability,
  SignedFileParts,
  canonicalJson,
  checkRequestProof,
  contentDigest,
  privateInputPath,
  privateInputTicketPath,
  privateInputByteLimit,
  maxPendingPrivateInputs,
  readExactBytes,
  requestProof,
  sha256,
  type ControlFrame,
  type CollectionInputRequest,
  type CollectionNotice,
  type ActionAccessRequest,
  type OperationInputRequest,
  type McpCheckInputRequest,
  type DialogueMaterialRequest,
  type DialogueMilestoneRequest,
  type WorkMaterialRequest,
  type TaskToolResource,
  type TaskToolRequest,
  type PrivateInputRequest,
  type PrivateInputResource,
  type Pairing,
  type ExecutionCommand,
} from '@teloa/protocol/node'
import { requestNodeInput } from './scoped-request.ts'

class InputConnectionClosed extends Error {}
type Recipient = PrivateInputRequest['recipient']
type RequestFields =
  | Omit<PrivateInputRequest, 'ticket' | 'proof'>
  | Omit<OperationInputRequest, 'ticket' | 'proof'>
  | Omit<McpCheckInputRequest, 'ticket' | 'proof'>
  | Omit<CollectionInputRequest, 'ticket' | 'proof'>
  | Omit<DialogueMaterialRequest, 'ticket' | 'proof'>
  | Omit<DialogueMilestoneRequest, 'ticket' | 'proof'>
  | Omit<WorkMaterialRequest, 'ticket' | 'proof'>
  | Omit<TaskToolRequest, 'ticket' | 'proof'>
type Claim = {
  assignedWork: boolean
  command: string
  path: string
  signal: AbortSignal
  reading: boolean
  parts: SignedFileParts | undefined
  accept: (sealed: string | undefined) => void
  fail: (error: Error) => void
}
export type PrivateInputChannel = URL | NodePrivateInputs

export function requestPrivateInput(
  channel: PrivateInputChannel,
  identity: KeyObject,
  pairing: Pairing,
  command: ExecutionCommand,
  resource: PrivateInputResource,
  recipient: Recipient,
  signal: AbortSignal,
) {
  if (channel instanceof URL)
    return requestNodeInput(
      channel,
      privateInputPath(command.executionId, resource),
      identity,
      pairing,
      command.commandId,
      canonicalJson(recipient),
      signal,
    )
  return channel.read(command, resource, recipient, signal)
}

/** The ephemeral public key is scoped to one turn. Encrypted replies stay in memory. */
export class NodePrivateInputs {
  private readonly claims = new Map<string, Claim>()
  private connection = new AbortController()
  private capabilities = new Set<string>()
  private readonly availability = new EventTarget()
  constructor(
    private readonly identity: KeyObject,
    private readonly pairing: Pairing,
    private readonly send: (frame: ControlFrame) => void,
  ) {}
  attach(capabilities: readonly string[]) {
    this.detach()
    this.capabilities = new Set(capabilities)
    if (this.capabilities.has(listenerAssignedWorkCapability))
      this.availability.dispatchEvent(new Event('assigned-work'))
  }
  detach() {
    this.capabilities.clear()
    this.connection.abort()
    this.connection = new AbortController()
  }
  async read(
    command: ExecutionCommand,
    resource: PrivateInputResource,
    recipient: Recipient,
    caller: AbortSignal,
  ): Promise<string | undefined> {
    if (
      resource === 'employee-dialogue' &&
      !this.capabilities.has(listenerEmployeeDialogueCapability)
    )
      throw Error('Employee dialogue connection unavailable')
    if (resource !== 'assigned-work') return this.claim(command, resource, recipient, caller)
    // The platform pins this recipient on first issuance. A new ticket may claim the same
    // encrypted brief after reconnection while the original job is still waiting to start.
    const signal = AbortSignal.any([caller, AbortSignal.timeout(45_000)])
    for (;;) {
      signal.throwIfAborted()
      if (!this.capabilities.has(listenerAssignedWorkCapability))
        await once(this.availability, 'assigned-work', { signal })
      try {
        return await this.claim(command, resource, recipient, signal)
      } catch (error) {
        if (!(error instanceof InputConnectionClosed)) throw error
      }
    }
  }
  private claim(
    command: ExecutionCommand,
    resource: PrivateInputResource,
    recipient: Recipient,
    caller: AbortSignal,
  ): Promise<string | undefined> {
    return this.exchange(
      command.commandId,
      privateInputPath(command.executionId, resource),
      canonicalJson(recipient),
      { type: 'privateInputRequest', executionId: command.executionId, resource, recipient },
      caller,
    )
  }
  readOperation(
    command: string,
    executionId: string,
    operationId: string,
    input: ActionAccessRequest,
    caller: AbortSignal,
  ) {
    return this.exchange(
      command,
      actionAccessPath(operationId),
      canonicalJson(input),
      {
        type: 'operationInputRequest',
        executionId,
        operationId,
        mode: input.mode,
        recipient: input.publicKey,
      },
      caller,
    )
  }
  readMcpCheck(id: string, recipient: Recipient, signal: AbortSignal) {
    return this.exchange(
      id,
      mcpCheckPath(id, 'input'),
      canonicalJson(recipient),
      { type: 'mcpCheckInputRequest', checkId: id, recipient },
      signal,
    )
  }
  readCollection(notice: CollectionNotice, recipient: Recipient, signal: AbortSignal) {
    return this.exchange(
      notice.token,
      collectionInputPath(notice.jobId),
      canonicalJson(recipient),
      { type: 'collectionInputRequest', jobId: notice.jobId, token: notice.token, recipient },
      signal,
    )
  }
  readMaterial(command: ExecutionCommand, body: string, signal: AbortSignal) {
    const work =
      command.action.kind === 'teamWork' && this.capabilities.has(listenerWorkMaterialsCapability)
    const dialogue =
      command.action.kind === 'employeeDialogue' &&
      this.capabilities.has(listenerEmployeeDialogueCapability)
    if (!work && !dialogue) throw Error('Employee material connection unavailable')
    return this.exchange(
      command.commandId,
      work ? workMaterialPath(command.executionId) : dialogueMaterialPath(command.executionId),
      body,
      {
        type: work ? 'workMaterialRequest' : 'dialogueMaterialRequest',
        executionId: command.executionId,
        digest: sha256(body),
        bytes: Buffer.byteLength(body),
      },
      signal,
    )
  }
  readTaskTool(
    command: ExecutionCommand,
    resource: TaskToolResource,
    body: string,
    signal: AbortSignal,
  ) {
    const bytes = Buffer.byteLength(body)
    if (command.action.kind !== 'teamWork' || !this.capabilities.has(listenerTaskToolsCapability))
      throw Error('Task tool connection unavailable')
    if (bytes > taskToolByteLimits[resource]) throw Error('Task tool request exceeds its limit')
    return this.exchange(
      command.commandId,
      taskToolPath(command.executionId, resource),
      body,
      {
        type: 'taskToolRequest',
        resource,
        executionId: command.executionId,
        bytes,
        digest: sha256(body),
      },
      signal,
    )
  }
  readMilestone(command: ExecutionCommand, body: string, signal: AbortSignal) {
    const bytes = Buffer.byteLength(body)
    if (
      command.action.kind !== 'employeeDialogue' ||
      !this.capabilities.has(projectMilestoneCapability)
    )
      throw Error('Project milestone connection unavailable')
    if (bytes > projectMilestoneByteLimit)
      throw Error('Project milestone request exceeds its limit')
    return this.exchange(
      command.commandId,
      dialogueMilestonePath(command.executionId),
      body,
      {
        type: 'dialogueMilestoneRequest',
        executionId: command.executionId,
        bytes,
        digest: sha256(body),
      },
      signal,
    )
  }
  serveRequestPart(
    ticket: string,
    part: number,
    request: IncomingMessage,
    response: ServerResponse,
  ) {
    const file = this.claims.get(ticket)?.parts
    if (!file) {
      response.writeHead(404, { 'cache-control': 'no-store' }).end()
      return
    }
    return file.serve(part, request, response)
  }
  private exchange(
    command: string,
    path: string,
    body: string,
    frame: RequestFields,
    caller: AbortSignal,
  ): Promise<string | undefined> {
    if (this.claims.size >= maxPendingPrivateInputs) throw Error('Execution input busy')
    const connection = this.connection.signal
    const signal = AbortSignal.any([caller, connection, AbortSignal.timeout(15_000)])
    signal.throwIfAborted()
    const ticket = randomUUID()
    const transfer =
      frame.type === 'dialogueMaterialRequest' ||
      frame.type === 'dialogueMilestoneRequest' ||
      frame.type === 'workMaterialRequest' ||
      frame.type === 'taskToolRequest'
        ? new AbortController()
        : undefined
    const parts = transfer
      ? new SignedFileParts(
          ticket,
          'private-request',
          Buffer.from(body),
          this.pairing.platformKey,
          AbortSignal.any([signal, transfer.signal]),
        )
      : undefined
    return new Promise<string | undefined>((resolve, reject) => {
      const cleanup = () => {
        transfer?.abort()
        signal.removeEventListener('abort', abort)
        this.claims.delete(ticket)
      }
      const fail = (error: Error) => {
        cleanup()
        reject(error)
      }
      const abort = () =>
        fail(
          connection.aborted
            ? new InputConnectionClosed('Execution input connection closed')
            : new Error('Execution input cancelled'),
        )
      this.claims.set(ticket, {
        assignedWork: frame.type === 'privateInputRequest' && frame.resource === 'assigned-work',
        command,
        path,
        signal,
        reading: false,
        parts,
        accept: (sealed) => {
          cleanup()
          resolve(sealed)
        },
        fail,
      })
      signal.addEventListener('abort', abort, { once: true })
      try {
        this.send({
          ...frame,
          ticket,
          proof: requestProof(this.identity, command, 'POST', path, sha256(body)),
        })
      } catch {
        fail(new Error('Execution input unavailable'))
      }
    })
  }
  unavailable(ticket: string, deferred = false) {
    const claim = this.claims.get(ticket)
    if (deferred && claim?.assignedWork) claim.accept(undefined)
    else claim?.fail(new Error('Execution input unavailable'))
  }
  async receive(ticket: string, req: IncomingMessage, res: ServerResponse) {
    const end = (status: number) => {
      res.writeHead(status, { 'cache-control': 'no-store' })
      res.end()
    }
    const claim = this.claims.get(ticket)
    if (!claim || claim.signal.aborted) return end(404)
    if (req.method !== 'PUT' || req.headers.origin !== undefined) return end(403)
    const size = Number(req.headers['content-length'])
    const header = String(req.headers['content-digest'] ?? '')
    const match = /^sha-256=:([A-Za-z0-9+/]{43}=):$/.exec(header)
    if (
      !match ||
      req.headers['content-encoding'] ||
      !Number.isInteger(size) ||
      size <= 0 ||
      size > privateInputByteLimit
    )
      return end(422)
    const digest = Buffer.from(match[1]!, 'base64').toString('hex')
    if (
      !checkRequestProof(
        this.pairing.platformKey,
        ticket,
        'PUT',
        privateInputTicketPath(ticket),
        digest,
        String(req.headers['x-teloa-proof'] ?? ''),
      ) ||
      !checkRequestProof(
        this.pairing.platformKey,
        claim.command,
        'RESPONSE',
        claim.path,
        digest,
        String(req.headers['x-teloa-response-proof'] ?? ''),
      )
    )
      return end(403)
    if (claim.reading) return end(409)
    claim.reading = true
    const cancel = () => req.destroy()
    claim.signal.addEventListener('abort', cancel, { once: true })
    try {
      const sealed = await readExactBytes(req, size, privateInputByteLimit)
      if (contentDigest(sha256(sealed)) !== header) return end(422)
      if (claim.signal.aborted || this.claims.get(ticket) !== claim) return end(404)
      end(204)
      claim.accept(sealed.toString('utf8'))
    } finally {
      claim.signal.removeEventListener('abort', cancel)
      claim.reading = false
    }
  }
}
