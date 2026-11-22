import { once } from 'node:events'
import { WebSocket } from 'ws'
import {
  chatCapability,
  operationCapability,
  operationDigest,
  connectionNonce,
  ControlError,
  controlLimit,
  controlPath,
  encodeControl,
  pairingSchema,
  protocolVersion,
  publicIdentity,
  readControlFrames,
  sameBinding,
  signHandshake,
  verifyHandshake,
  type ControlFrame,
  type ExecutionCommand,
  type Hello,
  type Pairing,
  type PersistentEvent,
  type ChatDriver,
} from '@teloa/protocol/node'
import { NodeJournal } from './journal.ts'
import type { OperationDriver, ToolPermit } from './operations.ts'
export { loadOperationTargets } from './operations.ts'
export type { OperationDriver, ToolPermit } from './operations.ts'

export { NodeJournal } from './journal.ts'
export type { ChatTurn, ChatDriver } from '@teloa/protocol/node'

export class TeloaNode {
  private readonly journal: NodeJournal
  readonly pairing: Pairing
  private readonly runChat: ChatDriver
  private readonly operationDriver: OperationDriver | undefined
  private readonly operations = new Map<string, { operationId: string; digest: string }>()
  private readonly operationJobs = new Set<Promise<void>>()
  private readonly jobs = new Map<string, AbortController>()
  private readonly conversationTails = new Map<string, Promise<void>>()
  private readonly queued = new Set<string>()
  private readonly lastReplayed = new Map<string, number>()
  private active?: WebSocket
  constructor(
    journal: NodeJournal,
    pairing: Pairing,
    runChat: ChatDriver,
    operationDriver?: OperationDriver,
  ) {
    this.pairing = pairingSchema.parse(pairing)
    if (publicIdentity(journal.key) !== pairing.nodeKey)
      throw new ControlError('pairing_for_different_node')
    this.journal = journal
    this.runChat = runChat
    this.operationDriver = operationDriver
  }
  async connect(endpoint: string, onReady?: () => void, signal?: AbortSignal) {
    const url = new URL(endpoint)
    if (
      !['ws:', 'wss:'].includes(url.protocol) ||
      url.pathname !== controlPath ||
      url.search ||
      url.hash ||
      url.username ||
      url.password
    )
      throw new Error('Expected a WS or WSS Teloa control endpoint')
    signal?.throwIfAborted()
    const socket = new WebSocket(url, {
      maxPayload: controlLimit,
      perMessageDeflate: false,
      handshakeTimeout: 10_000,
      followRedirects: false,
    })
    const abort = () => socket.terminate()
    signal?.addEventListener('abort', abort, { once: true })
    try {
      await once(socket, 'open')
      await this.serveConnection(socket, onReady)
    } finally {
      signal?.removeEventListener('abort', abort)
      if (socket.readyState === WebSocket.OPEN) socket.close()
    }
  }
  async serveConnection(socket: WebSocket, onReady?: () => void) {
    const hello: Hello = {
      type: 'hello',
      nodeId: this.pairing.binding.nodeId,
      nonce: connectionNonce(),
      versions: [protocolVersion],
      capabilities: this.operationDriver ? [chatCapability, operationCapability] : [chatCapability],
    }
    const deadline = setTimeout(() => socket.close(1008, 'pairing_timeout'), 10_000).unref()
    const frames = readControlFrames(socket)
    try {
      socket.send(encodeControl(hello))
      const first = await frames.next()
      if (first.done || first.value.type !== 'ready' || first.value.step !== 'challenge')
        throw new ControlError('platform_challenge_required')
      const challenge = first.value
      if (
        !sameBinding(challenge.binding, this.pairing.binding) ||
        !challenge.capabilities.includes(chatCapability) ||
        challenge.capabilities.some((cap) => !hello.capabilities.includes(cap))
      )
        throw new ControlError('platform_scope_rejected')
      verifyHandshake(this.pairing.platformKey, 'platform', hello, challenge, challenge.signature)
      socket.send(
        encodeControl({
          type: 'ready',
          step: 'proof',
          signature: signHandshake(this.journal.key, 'node', hello, challenge),
        }),
      )
      const second = await frames.next()
      if (second.done || second.value.type !== 'ready' || second.value.step !== 'accepted')
        throw new ControlError('node_not_accepted')
      const old = this.active
      this.active = socket
      this.lastReplayed.clear()
      old?.close(1000, 'node_reconnected')
      clearTimeout(deadline)
      onReady?.()
      for await (const frame of frames) {
        if (this.active !== socket) throw new ControlError('stale_platform_connection')
        this.handle(frame)
      }
    } catch (error) {
      if (socket.readyState === WebSocket.OPEN)
        socket.close(
          error instanceof ControlError ? error.closeCode : 1011,
          error instanceof ControlError ? error.message : 'node_connection_failed',
        )
      throw error
    } finally {
      clearTimeout(deadline)
      if (this.active === socket) delete this.active
      await frames.return(undefined)
    }
  }
  private send(frame: ControlFrame) {
    const socket = this.active
    if (socket?.readyState !== WebSocket.OPEN) return
    // Recover durable frames from the journal. A slow connection can discard transient text.
    if (socket.bufferedAmount > controlLimit * 8) {
      if (frame.type !== 'messageDelta') socket.close(1013, 'node_backpressure')
      return
    }
    socket.send(encodeControl(frame))
  }
  private record(id: string, data: PersistentEvent['data']) {
    this.send(this.journal.append(this.pairing.binding, id, data))
  }
  private replay(id: string, through: number) {
    const events = this.journal.pending(this.pairing.binding, id, through)
    for (const event of events) this.send(event)
    if (events.length === NodeJournal.pageSize) this.lastReplayed.set(id, events.at(-1)!.seq)
    else this.lastReplayed.delete(id)
  }
  private handle(frame: ControlFrame) {
    const binding = this.pairing.binding
    if (frame.type === 'received') {
      this.journal.acknowledge(binding, frame.executionId, frame.through)
      const last = this.lastReplayed.get(frame.executionId)
      if (last !== undefined && frame.through >= last) this.replay(frame.executionId, frame.through)
    } else if (frame.type === 'operationPermit') {
      const expected = this.operations.get(frame.executionId)
      if (
        !this.operationDriver ||
        !expected ||
        expected.operationId !== frame.operationId ||
        expected.digest !== frame.digest ||
        operationDigest({
          operationId: frame.operationId,
          executionId: frame.executionId,
          environmentId: binding.environmentId,
          grantId: frame.grantId,
          identity: frame.identity,
          parameters: frame.parameters,
        }) !== frame.digest
      )
        throw new ControlError('operation_permit_mismatch')
      if (!this.jobs.has(frame.executionId)) {
        const job = this.performOperation(frame, this.operationDriver)
          .catch(() => this.active?.close(1011, 'operation_journal_unavailable'))
          .finally(() => this.operationJobs.delete(job))
        this.operationJobs.add(job)
      }
    } else if (frame.type === 'operationDenied') {
      this.operations.delete(frame.executionId)
    } else if (frame.type === 'reconcile') {
      const snapshot = this.journal.snapshot(binding, frame.executionId)
      if (snapshot.state === 'running' && !this.jobs.has(frame.executionId))
        snapshot.state = 'needs-review'
      this.send(snapshot)
      this.replay(frame.executionId, frame.through)
    } else if (frame.type === 'command') {
      const status = this.journal.admit(binding, frame)
      this.send({ type: 'ack', executionId: frame.executionId, commandId: frame.commandId, status })
      if (status === 'rejected') return
      const state = this.journal.snapshot(binding, frame.executionId).state
      if (
        frame.action.kind === 'prepareOperation' &&
        state !== 'finished' &&
        this.operationDriver &&
        !this.jobs.has(frame.executionId)
      ) {
        const { operationId, digest } = frame.action
        this.operations.set(frame.executionId, { operationId, digest })
        this.send({ type: 'operationCheck', executionId: frame.executionId, operationId, digest })
      }
      if (
        frame.action.kind === 'start' &&
        state === 'accepted' &&
        !this.jobs.has(frame.executionId)
      )
        this.enqueue(frame, frame.action)
      if (frame.action.kind === 'cancel') {
        this.jobs.get(frame.executionId)?.abort()
        if (state === 'accepted') this.record(frame.executionId, { kind: 'cancelled' })
      }
    } else throw new ControlError('unexpected_platform_message')
  }
  private enqueue(
    command: ExecutionCommand,
    input: Extract<ExecutionCommand['action'], { kind: 'start' }>,
  ) {
    if (this.queued.has(command.executionId)) return
    this.queued.add(command.executionId)
    const chain = this.conversationTails.get(input.conversationId) ?? Promise.resolve()
    const next = chain
      .then(async () => {
        if (
          this.active?.readyState === WebSocket.OPEN &&
          this.journal.snapshot(this.pairing.binding, command.executionId).state === 'accepted'
        )
          await this.start(command, input)
      })
      .finally(() => {
        this.queued.delete(command.executionId)
        if (this.conversationTails.get(input.conversationId) === next)
          this.conversationTails.delete(input.conversationId)
      })
    this.conversationTails.set(input.conversationId, next)
    void next.catch(() => this.active?.close(1011, 'node_journal_unavailable'))
  }
  async stop() {
    this.active?.terminate()
    delete this.active
    for (const controller of this.jobs.values()) controller.abort()
    await Promise.allSettled(this.conversationTails.values())
    await Promise.allSettled(this.operationJobs)
  }
  private async performOperation(permit: ToolPermit, driver: OperationDriver) {
    const id = permit.executionId,
      controller = new AbortController()
    this.jobs.set(id, controller)
    try {
      const prior = this.journal.snapshot(this.pairing.binding, id)
      if (prior.state === 'finished') return
      if (prior.state === 'accepted') this.record(id, { kind: 'started' })
      if (permit.mode === 'write' && prior.state === 'accepted') {
        try {
          await driver.write(permit, controller.signal)
        } catch {
          /* A missing response still requires an independent read-back. */
        }
      }
      if (controller.signal.aborted || this.active?.readyState !== WebSocket.OPEN) return
      let receipt: string | undefined
      try {
        receipt = await driver.inspect(permit, controller.signal)
      } catch {
        /* Keep the original operation for manual verification. */
      }
      if (controller.signal.aborted || this.active?.readyState !== WebSocket.OPEN) return
      this.record(id, {
        kind: 'operationOutcome',
        operationId: permit.operationId,
        digest: permit.digest,
        result: receipt
          ? { status: 'confirmed', receipt }
          : { status: 'unverified', reason: 'external_receipt_unavailable' },
      })
    } finally {
      this.jobs.delete(id)
      this.operations.delete(id)
    }
  }
  private async start(
    command: ExecutionCommand,
    input: Extract<ExecutionCommand['action'], { kind: 'start' }>,
  ) {
    const id = command.executionId
    const controller = new AbortController()
    this.jobs.set(id, controller)
    try {
      this.record(id, { kind: 'started' })
      const nativeSessionId = this.journal.nativeSession(this.pairing.binding, input.conversationId)
      const text = await this.runChat({
        executionId: id,
        conversationId: input.conversationId,
        text: input.text,
        signal: controller.signal,
        ...(nativeSessionId ? { nativeSessionId } : {}),
        onSession: (nativeId) =>
          this.journal.bindSession(this.pairing.binding, input.conversationId, nativeId),
        onText: (delta, reset) => {
          if (!controller.signal.aborted)
            this.send({
              type: 'messageDelta',
              executionId: id,
              messageId: input.replyMessageId,
              text: delta,
              ...(reset ? { reset: true } : {}),
            })
        },
      })
      if (controller.signal.aborted) this.record(id, { kind: 'cancelled' })
      else {
        this.record(id, { kind: 'messageCommitted', messageId: input.replyMessageId, text })
        this.record(id, { kind: 'completed' })
      }
    } catch {
      this.record(
        id,
        controller.signal.aborted
          ? { kind: 'cancelled' }
          : { kind: 'failed', reason: 'assistant_turn_failed' },
      )
    } finally {
      this.jobs.delete(id)
    }
  }
}
