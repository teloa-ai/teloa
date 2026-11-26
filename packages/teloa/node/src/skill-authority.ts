import { randomUUID, type KeyObject } from 'node:crypto'
import { WebSocket } from 'ws'
import {
  canonicalJson,
  encodeControl,
  requestProof,
  sameBinding,
  sha256,
  skillInvocationPath,
  verifySkillPermit,
  verifySkillRecheck,
  type ExecutionCommand,
  type Pairing,
  type SkillAuthorityReply,
  type SkillAuthorityRequest,
  type SkillGrantCheck,
  type SkillRunPermit,
  type SkillReceiptBody,
  type SkillRunRequest,
} from '@teloa/protocol/node'

const unavailable = () => Error('Team skill authorization unavailable')
export class NodeSkillAuthority {
  private socket: WebSocket | undefined
  private readonly pending = new Map<string, (reply?: SkillAuthorityReply) => void>()
  constructor(
    private readonly identity: KeyObject,
    private readonly pairing: Pairing,
  ) {}
  attach(socket?: WebSocket) {
    for (const settle of this.pending.values()) settle()
    this.socket = socket
  }
  receive(ticket: string, reply: SkillAuthorityReply) {
    this.pending.get(ticket)?.(reply)
  }
  private async request(request: SkillAuthorityRequest, caller: AbortSignal) {
    const socket = this.socket
    if (!socket || socket.readyState !== WebSocket.OPEN || this.pending.size >= 8)
      throw unavailable()
    const signal = AbortSignal.any([caller, AbortSignal.timeout(10_000)])
    signal.throwIfAborted()
    const ticket = randomUUID()
    return new Promise<SkillAuthorityReply>((resolve, reject) => {
      const abort = () => settle()
      const settle = (reply?: SkillAuthorityReply) => {
        signal.removeEventListener('abort', abort)
        this.pending.delete(ticket)
        if (reply && reply.kind !== 'unavailable') resolve(reply)
        else reject(unavailable())
      }
      this.pending.set(ticket, settle)
      signal.addEventListener('abort', abort, { once: true })
      try {
        socket.send(encodeControl({ type: 'skillAuthorityQuery', ticket, request }))
      } catch {
        settle()
      }
    })
  }
  async permit(command: ExecutionCommand, call: SkillRunRequest, signal: AbortSignal) {
    if (
      command.action.kind !== 'teamWork' ||
      call.executionId !== command.executionId ||
      !sameBinding(command.binding, this.pairing.binding)
    )
      throw unavailable()
    const nodeProof = requestProof(
      this.identity,
      command.commandId,
      'POST',
      skillInvocationPath(call.executionId),
      sha256(canonicalJson(call)),
    )
    const reply = await this.request({ kind: 'permit', call, nodeProof }, signal)
    if (reply.kind !== 'permit') throw unavailable()
    verifySkillPermit(this.pairing.platformKey, reply.permit)
    const { claim } = reply.permit
    if (
      !sameBinding(claim.binding, this.pairing.binding) ||
      claim.taskId !== command.action.taskId ||
      claim.invocationId !== call.invocationId ||
      claim.executionId !== call.executionId ||
      claim.resourceId !== call.resourceId ||
      claim.versionId !== call.versionId ||
      claim.script !== call.script ||
      claim.inputDigest !== call.inputDigest ||
      claim.artifact.digest !== call.artifactDigest
    )
      throw unavailable()
    return reply.permit
  }
  async recheck(check: SkillGrantCheck, signal: AbortSignal) {
    const reply = await this.request({ kind: 'recheck', check }, signal)
    if (
      reply.kind !== 'recheck' ||
      !verifySkillRecheck(this.pairing.platformKey, check, reply.proof)
    )
      throw unavailable()
    return reply.proof
  }
  async recordReceipt(
    permit: SkillRunPermit,
    body: SkillReceiptBody,
    proof: string,
    signal: AbortSignal,
  ) {
    const { invocationId, receiptId } = permit.claim
    const reply = await this.request(
      { kind: 'receipt', invocationId, receiptId, body, proof },
      signal,
    )
    if (reply.kind !== 'recorded') throw unavailable()
  }
}
