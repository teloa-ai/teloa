import { randomUUID, type KeyObject } from 'node:crypto'
import { lstat, mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { WebSocket } from 'ws'
import {
  canonicalJson,
  applicationCliProtocolVersion,
  cliGrantListPath,
  cliGrantPermitPath,
  employeeCliCall,
  checkRequestProof,
  employeeScriptListPath,
  employeeScriptProtocolVersion,
  skillHostStatusProtocolVersion,
  skillApplicationProtocolVersion,
  skillApplicationAuthorityPath,
  skillApplicationOperationId,
  matchesMcpSession,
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
  type CliGrantPage,
  type CliPermitRequest,
  type Pairing,
  type SkillAuthorityReply,
  type SkillAuthorityRequest,
  type SkillGrantCheck,
  type TeamProgramPermit,
  type LocalMcpSessionPermit,
  type SkillRunClaim,
  type SkillReceiptBody,
  type SkillRunRequest,
} from '@teloa/protocol/node'
import type { NodeTransfers } from './transfers.ts'
import { readHostSkillReceipt, readHostStatus } from './host-skill-receipt.ts'
import { hostSupportsScriptApplications, runOnSkillHost } from './host-skill-run.ts'
import { localCliCredential, MissingCliCredential } from './local-cli-credential.ts'
import { localMcpEmployeeTools } from './employee-local-mcp.ts'
import { openHostMcpSession } from './host-mcp-session.ts'
import { callScriptApplication, type LocalScriptApplication } from './script-application.ts'

const unavailable = () => Error('Team skill authorization unavailable')
function invocationId(executionId: string, key: string, domain = 'teloa-skill-run') {
  // UUIDv8 derived from the task execution and the caller's stable key, independently of its input.
  const bytes = Buffer.from(sha256(canonicalJson([domain, executionId, key])).slice(0, 32), 'hex')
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
  private cliEnabled = false
  private localMcpConnection: AbortController | undefined
  private canInspectHost = false
  private scriptApplications = false
  private readonly pending = new Map<string, (reply?: SkillAuthorityReply) => void>()
  private readonly mcpLeases = new Map<string, ReturnType<typeof openHostMcpSession>>()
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
  async runProgram(
    permit: TeamProgramPermit,
    input: Record<string, unknown>,
    signal: AbortSignal,
    taskLifetime = signal,
  ) {
    const signed = teamProgramPermit.parse(permit)
    const digest = verifyTeamProgramPermit(this.pairing.platformKey, signed)
    if (!this.receiptDirectory || sha256(canonicalJson(input)) !== signed.claim.inputDigest)
      throw unavailable()
    const current = await this.recoverReceipt(signed, signal)
    if (current.body.state !== 'absent') return current
    if ('credentialVariable' in signed.claim && signed.claim.credentialVariable)
      localCliCredential(signed.claim.credentialVariable)
    const { claim } = signed
    const result = await runOnSkillHost(
      this.receiptDirectory,
      signed,
      digest,
      input,
      (scope) => this.readArchive(signed, scope),
      (check, scope) => this.recheck(check, scope),
      signal,
      this.scriptApplications && !('kind' in claim)
        ? (input, scope) =>
            callScriptApplication(
              input,
              (request, child) => this.authorizeApplication(request, child),
              scope,
              (target, child) =>
                this.runLocalScriptApplication(claim, input, target, child, taskLifetime),
            )
        : undefined,
    )
    await this.recordReceipt(signed, result.body, result.proof, signal)
    return result
  }
  attach(socket?: WebSocket, version = 1, localMcp = false) {
    this.localMcpConnection?.abort()
    this.mcpLeases.clear()
    this.localMcpConnection = socket && localMcp ? new AbortController() : undefined
    for (const settle of this.pending.values()) settle()
    this.socket = socket
    this.directoryEnabled = !!socket && version >= employeeScriptProtocolVersion
    this.cliEnabled = !!socket && version >= applicationCliProtocolVersion
    this.canInspectHost = !!socket && version >= skillHostStatusProtocolVersion
    this.scriptApplications = !!socket && version >= skillApplicationProtocolVersion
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
    const query = {
      executionId: command.executionId,
      after,
      ...(await this.scriptApplicationFlag(signal)),
    }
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
    if (
      !this.directoryEnabled ||
      command.action.kind !== 'teamWork' ||
      !(await this.hasOperations<NonNullable<EmployeeScriptQuery['after']>>(
        (after, scope) => this.list(command, after, scope),
        signal,
      ))
    )
      return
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
      return this.employeeOutcome(permit, call.input, call.key, scope, signal)
    }
  }
  private async employeeOutcome(
    permit: TeamProgramPermit,
    input: Record<string, unknown>,
    key: string,
    scope: AbortSignal,
    taskLifetime = scope,
  ) {
    try {
      const receipt = await this.runProgram(permit, input, scope, taskLifetime)
      if (receipt.body.state === 'confirmed' && typeof receipt.result === 'string')
        return { state: 'confirmed' as const, key, result: receipt.result }
    } catch (error) {
      scope.throwIfAborted()
      if (error instanceof MissingCliCredential) throw error
    }
    return { state: 'unconfirmed' as const, key }
  }

  private async hasOperations<Cursor>(
    list: (
      after: Cursor | null,
      signal: AbortSignal,
    ) => Promise<{ items: unknown[]; next: Cursor | null }>,
    signal: AbortSignal,
  ) {
    try {
      if (
        !this.receiptDirectory ||
        !(await lstat(join(this.receiptDirectory, localSkillRun.socket))).isSocket()
      )
        return false
      const discovery = AbortSignal.any([signal, AbortSignal.timeout(10_000)])
      let page = await list(null, discovery)
      while (!page.items.length && page.next) page = await list(page.next, discovery)
      return !!page.items.length
    } catch {
      signal.throwIfAborted()
      return false
    }
  }
  async listCli(
    command: ExecutionCommand,
    after: string | null,
    signal: AbortSignal,
  ): Promise<CliGrantPage> {
    if (
      !this.cliEnabled ||
      command.action.kind !== 'teamWork' ||
      !sameBinding(command.binding, this.pairing.binding)
    )
      throw unavailable()
    const query = { executionId: command.executionId, after },
      path = cliGrantListPath(command.executionId)
    const nodeProof = requestProof(
      this.identity,
      command.commandId,
      'POST',
      path,
      sha256(canonicalJson(query)),
    )
    const reply = await this.request({ kind: 'cliList', query, nodeProof }, signal)
    if (
      reply.kind !== 'cliList' ||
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
  async cliPermit(command: ExecutionCommand, call: CliPermitRequest, signal: AbortSignal) {
    if (
      !this.cliEnabled ||
      command.action.kind !== 'teamWork' ||
      call.executionId !== command.executionId ||
      !sameBinding(command.binding, this.pairing.binding)
    )
      throw unavailable()
    const nodeProof = requestProof(
      this.identity,
      command.commandId,
      'POST',
      cliGrantPermitPath(call.executionId),
      sha256(canonicalJson(call)),
    )
    const reply = await this.request({ kind: 'cliPermit', call, nodeProof }, signal)
    if (reply.kind !== 'cliPermit') throw unavailable()
    verifyTeamProgramPermit(this.pairing.platformKey, reply.permit)
    const claim = reply.permit.claim
    if (
      !sameBinding(claim.binding, this.pairing.binding) ||
      claim.taskId !== command.action.taskId ||
      Object.entries(call).some(([name, value]) => claim[name as keyof CliPermitRequest] !== value)
    )
      throw unavailable()
    return reply.permit
  }
  async employeeCliTool(
    command: ExecutionCommand,
    signal: AbortSignal,
  ): Promise<ChatTurn['employeeCli']> {
    if (
      !this.cliEnabled ||
      command.action.kind !== 'teamWork' ||
      !(await this.hasOperations<string>(
        (after, scope) => this.listCli(command, after, scope),
        signal,
      ))
    )
      return
    return async (raw, caller) => {
      const call = employeeCliCall.parse(raw)
      const scope = caller ? AbortSignal.any([signal, caller]) : signal
      if (call.kind === 'list') return this.listCli(command, call.after, scope)
      const {
        resourceId,
        versionId,
        operation,
        accountId,
        grantId,
        definitionDigest,
        installationRevision,
        key,
        input,
      } = call
      if (Buffer.byteLength(JSON.stringify(input)) > localSkillRun.inputBytes) throw unavailable()
      const permit = await this.cliPermit(
        command,
        {
          resourceId,
          versionId,
          operation,
          accountId,
          grantId,
          definitionDigest,
          installationRevision,
          executionId: command.executionId,
          invocationId: invocationId(command.executionId, key, 'teloa-application-cli'),
          inputDigest: sha256(canonicalJson(input)),
        },
        scope,
      )
      try {
        return await this.employeeOutcome(permit, input, key, scope)
      } catch (error) {
        if (error instanceof MissingCliCredential)
          return { state: 'not-started', key, reason: 'runtime_credential_missing' }
        throw error
      }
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
    return this.readScopedFile(claim.executionId, claim.artifact, signal)
  }
  async employeeMcpTool(
    command: ExecutionCommand,
    caller: AbortSignal,
  ): Promise<ChatTurn['employeeLocalMcp']> {
    if (!this.receiptDirectory || !this.localMcpConnection || command.action.kind !== 'teamWork')
      return
    const scope = AbortSignal.any([caller, this.localMcpConnection.signal])
    const access = localMcpEmployeeTools(this.identity, this.pairing, command, scope, {
      query: (request, signal) => this.request(request, signal),
      readFile: (file, signal) => this.readScopedFile(command.executionId, file, signal),
      receipt: (permit, signal) => this.recoverReceipt(permit, signal),
      run: (permit, input, signal) => this.runProgram(permit, input, signal),
      invocation: (key) => invocationId(command.executionId, key, 'teloa-application-mcp-read'),
      session: (permit) => this.ensureMcpSession(permit, scope),
    })
    if (await this.hasOperations<string>(access.list, scope)) return access.invoke
  }
  private ensureMcpSession(permit: LocalMcpSessionPermit, lifetime: AbortSignal) {
    if (!this.receiptDirectory || !this.localMcpConnection) throw unavailable()
    const id = permit.claim.sessionId
    const existing = this.mcpLeases.get(id)
    if (existing) return existing
    const entry = openHostMcpSession(
      this.receiptDirectory,
      this.pairing,
      permit,
      (check, signal) => this.recheck(check, signal),
      AbortSignal.any([lifetime, this.localMcpConnection.signal]),
    )
    this.mcpLeases.set(id, entry)
    const forget = () => {
      if (this.mcpLeases.get(id) === entry) this.mcpLeases.delete(id)
    }
    void entry.then((lease) => lease.closed.then(forget), forget)
    return entry
  }
  private async runLocalScriptApplication(
    parent: SkillRunClaim,
    input: Parameters<typeof callScriptApplication>[0],
    target: LocalScriptApplication,
    signal: AbortSignal,
    lifetime: AbortSignal,
  ) {
    const { permit } = target
    const { claim } = permit
    const { call, parameters } = input
    verifyTeamProgramPermit(this.pairing.platformKey, permit)
    if (
      !sameBinding(parent.binding, claim.binding) ||
      claim.executionId !== parent.executionId ||
      claim.taskId !== parent.taskId ||
      claim.employeeId !== parent.employeeId ||
      claim.executorKey !== parent.executorKey ||
      claim.invocationId !== skillApplicationOperationId(parent.invocationId, call.index) ||
      claim.operation !== call.operation ||
      claim.inputDigest !== call.parametersDigest
    )
      throw unavailable()
    if ('session' in target) {
      if (!matchesMcpSession(target.session.claim, target.permit.claim)) throw unavailable()
      await this.ensureMcpSession(target.session, lifetime)
    }
    const receipt = await this.runProgram(permit, parameters, signal)
    if (receipt.body.state !== 'confirmed' || receipt.result === undefined) throw unavailable()
    return receipt.result
  }
  private async readScopedFile(
    executionId: string,
    file: import('@teloa/protocol/node').FileRef,
    signal: AbortSignal,
  ) {
    const directory = await mkdtemp(join(tmpdir(), 'teloa-team-program-'))
    const path = join(directory, 'program.zip')
    try {
      await this.transfers.requestToFile(executionId, file, path, signal)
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
  private async authorizeApplication(
    input: Extract<SkillAuthorityRequest, { kind: 'application' }>['input'],
    signal: AbortSignal,
  ) {
    const invocation = input.call.invocationId
    const nodeProof = requestProof(
      this.identity,
      invocation,
      'POST',
      skillApplicationAuthorityPath,
      sha256(canonicalJson(input)),
    )
    const response = await this.request({ kind: 'application', input, nodeProof }, signal)
    if (response.kind !== 'application') throw unavailable()
    const data = {
      ...(response.sealed === undefined ? {} : { sealed: response.sealed }),
      ...(response.local === undefined ? {} : { local: response.local }),
    }
    if (
      !checkRequestProof(
        this.pairing.platformKey,
        invocation,
        'RESPONSE',
        skillApplicationAuthorityPath,
        sha256(canonicalJson([input, data])),
        response.proof,
      )
    )
      throw unavailable()
    return response
  }
  private async scriptApplicationFlag(signal: AbortSignal) {
    if (!this.scriptApplications || !this.receiptDirectory) return {}
    return (await hostSupportsScriptApplications(this.receiptDirectory, signal))
      ? { applications: true as const }
      : {}
  }
  async permit(command: ExecutionCommand, call: SkillRunRequest, signal: AbortSignal) {
    if (
      command.action.kind !== 'teamWork' ||
      call.executionId !== command.executionId ||
      !sameBinding(command.binding, this.pairing.binding)
    )
      throw unavailable()
    const verified = { ...call, ...(await this.scriptApplicationFlag(signal)) }
    const nodeProof = requestProof(
      this.identity,
      command.commandId,
      'POST',
      skillInvocationPath(call.executionId),
      sha256(canonicalJson(verified)),
    )
    const reply = await this.request({ kind: 'permit', call: verified, nodeProof }, signal)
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
