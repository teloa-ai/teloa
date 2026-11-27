import { randomUUID, type KeyObject } from 'node:crypto'
import { lstat, mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { WebSocket } from 'ws'
import {
  canonicalJson,
  checkRequestProof,
  employeeScriptListPath,
  employeeScriptProtocolVersion,
  skillHostStatusProtocolVersion,
  ControlError,
  type ControlFrame,
  employeeScriptToolCall,
  localSkillRun,
  encodeControl,
  requestProof,
  sameBinding,
  sha256,
  skillInvocationPath,
  teamProgramPermit,
  verifyTeamProgramPermit,
  verifySkillPermit,
  verifySkillRecheck,
  type ExecutionCommand,
  type EmployeeScriptQuery,
  type ChatTurn,
  type Pairing,
  type SkillAuthorityReply,
  type SkillAuthorityRequest,
  type SkillGrantCheck,
  type TeamProgramPermit,
  type SkillReceiptBody,
  type SkillRunRequest,
} from '@teloa/protocol/node'
import type { NodeTransfers } from './transfers.ts'
import { readHostSkillReceipt, readHostStatus } from './host-skill-receipt.ts'
import { runOnSkillHost } from './host-skill-run.ts'

const unavailable = () => Error('Team skill authorization unavailable')
function invocationId(executionId: string, key: string) {
  // UUIDv8 derived from the task execution and the caller's stable key, independently of its input.
  const bytes = Buffer.from(
    sha256(canonicalJson(['teloa-skill-run', executionId, key])).slice(0, 32),
    'hex',
  )
  bytes[6] = (bytes[6]! & 0x0f) | 0x80
  bytes[8] = (bytes[8]! & 0x3f) | 0x80
  const hex = bytes.toString('hex')
  return [
    hex.slice(0, 8),
    hex.slice(8, 12),
    hex.slice(12, 16),
    hex.slice(16, 20),
    hex.slice(20),
  ].join('-')
}
export class NodeSkillAuthority {
  private socket: WebSocket | undefined
  private directoryEnabled = false
  private canInspectHost = false
  private readonly pending = new Map<string, (reply?: SkillAuthorityReply) => void>()
  constructor(
    private readonly identity: KeyObject,
    private readonly pairing: Pairing,
    private readonly transfers: NodeTransfers,
    private readonly receiptDirectory?: string,
  ) {}
  async recoverReceipt(permit: TeamProgramPermit, signal: AbortSignal) {
    const signed = teamProgramPermit.parse(permit)
    const digest = verifyTeamProgramPermit(this.pairing.platformKey, signed)
    if (
      !this.receiptDirectory ||
      this.socket?.readyState !== WebSocket.OPEN ||
      !sameBinding(signed.claim.binding, this.pairing.binding)
    )
      throw unavailable()
    const result = await readHostSkillReceipt(
      this.receiptDirectory,
      signed,
      digest,
      (check, scope) => this.recheck(check, scope),
      signal,
    )
    await this.recordReceipt(signed, result.body, result.proof, signal)
    return result
  }
  async runProgram(permit: TeamProgramPermit, input: Record<string, unknown>, signal: AbortSignal) {
    const signed = teamProgramPermit.parse(permit)
    const digest = verifyTeamProgramPermit(this.pairing.platformKey, signed)
    if (!this.receiptDirectory || sha256(canonicalJson(input)) !== signed.claim.inputDigest)
      throw unavailable()
    const current = await this.recoverReceipt(signed, signal)
    if (current.body.state !== 'absent') return current
    const result = await runOnSkillHost(
      this.receiptDirectory,
      signed,
      digest,
      input,
      (scope) => this.readArchive(signed, scope),
      (check, scope) => this.recheck(check, scope),
      signal,
    )
    await this.recordReceipt(signed, result.body, result.proof, signal)
    return result
  }
  attach(socket?: WebSocket, version = 1) {
    for (const settle of this.pending.values()) settle()
    this.socket = socket
    this.directoryEnabled = !!socket && version >= employeeScriptProtocolVersion
    this.canInspectHost = !!socket && version >= skillHostStatusProtocolVersion
  }
  async observeHost(frame: Extract<ControlFrame, { type: 'skillHostQuery' }>) {
    const socket = this.socket
    if (!socket || !this.canInspectHost) throw new ControlError('skill_host_status_not_negotiated')
    const unavailable = { error: 'team_skill_host_unavailable' as const }
    const result =
      this.receiptDirectory && frame.query.id === frame.id
        ? await readHostStatus(this.receiptDirectory, this.pairing, frame.query).catch(
            () => unavailable,
          )
        : unavailable
    if (this.socket === socket && socket.readyState === WebSocket.OPEN)
      socket.send(encodeControl({ type: 'skillHostStatus', id: frame.id, result }))
  }
  async list(command: ExecutionCommand, after: EmployeeScriptQuery['after'], signal: AbortSignal) {
    if (
      !this.directoryEnabled ||
      command.action.kind !== 'teamWork' ||
      !sameBinding(command.binding, this.pairing.binding)
    )
      throw unavailable()
    const query = { executionId: command.executionId, after }
    const path = employeeScriptListPath(command.executionId)
    const nodeProof = requestProof(
      this.identity,
      command.commandId,
      'POST',
      path,
      sha256(canonicalJson(query)),
    )
    const reply = await this.request({ kind: 'list', query, nodeProof }, signal)
    if (
      reply.kind !== 'list' ||
      !checkRequestProof(
        this.pairing.platformKey,
        command.commandId,
        'RESPONSE',
        path,
        sha256(canonicalJson([query, reply.page])),
        reply.proof,
      )
    )
      throw unavailable()
    return reply.page
  }
  async employeeTool(
    command: ExecutionCommand,
    signal: AbortSignal,
  ): Promise<ChatTurn['employeeScripts']> {
    if (!this.directoryEnabled || !this.receiptDirectory || command.action.kind !== 'teamWork')
      return
    try {
      if (!(await lstat(join(this.receiptDirectory, localSkillRun.socket))).isSocket()) return
      const discovery = AbortSignal.any([signal, AbortSignal.timeout(10_000)])
      let page = await this.list(command, null, discovery)
      while (!page.items.length && page.next) page = await this.list(command, page.next, discovery)
      if (!page.items.length) return
    } catch {
      // An unavailable optional tool must not stop the employee from delivering ordinary work.
      signal.throwIfAborted()
      return
    }
    return async (raw, caller) => {
      const call = employeeScriptToolCall.parse(raw)
      const scope = caller ? AbortSignal.any([signal, caller]) : signal
      if (call.kind === 'list') return this.list(command, call.after, scope)
      if (
        !this.directoryEnabled ||
        Buffer.byteLength(JSON.stringify(call.input)) > localSkillRun.inputBytes
      )
        throw unavailable()
      const { resourceId, versionId, script, artifactDigest, grants } = call
      const permit = await this.permit(
        command,
        {
          executionId: command.executionId,
          invocationId: invocationId(command.executionId, call.key),
          resourceId,
          versionId,
          script,
          artifactDigest,
          grants,
          inputDigest: sha256(canonicalJson(call.input)),
        },
        scope,
      )
      try {
        const receipt = await this.runProgram(permit, call.input, scope)
        if (receipt.body.state === 'confirmed' && typeof receipt.result === 'string')
          return { state: 'confirmed', key: call.key, result: receipt.result }
      } catch {
        scope.throwIfAborted()
      }
      return { state: 'unconfirmed', key: call.key }
    }
  }
  async readArchive(permit: TeamProgramPermit, caller: AbortSignal) {
    const signed = teamProgramPermit.parse(permit)
    verifyTeamProgramPermit(this.pairing.platformKey, signed)
    const { claim } = signed
    const now = Date.now()
    if (
      this.socket?.readyState !== WebSocket.OPEN ||
      !sameBinding(claim.binding, this.pairing.binding) ||
      now < claim.issuedAt ||
      now >= claim.expiresAt
    )
      throw unavailable()
    const signal = AbortSignal.any([caller, AbortSignal.timeout(claim.expiresAt - now)])
    signal.throwIfAborted()
    const directory = await mkdtemp(join(tmpdir(), 'teloa-team-program-'))
    const path = join(directory, 'program.zip')
    try {
      await this.transfers.requestToFile(claim.executionId, claim.artifact, path, signal)
      return await readFile(path, { signal })
    } finally {
      await rm(directory, { recursive: true, force: true })
    }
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
      (call.grants &&
        (claim.installationRevision !== call.grants.installationRevision ||
          claim.employeeRevision !== call.grants.employeeRevision)) ||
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
    permit: TeamProgramPermit,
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
