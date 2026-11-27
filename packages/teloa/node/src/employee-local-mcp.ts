import type { KeyObject } from 'node:crypto'
import {
  canonicalJson,
  checkRequestProof,
  localMcpEmployeeCall,
  localMcpGrantPath,
  localSkillRun,
  matchesMcpSession,
  maxMcpInventoryBytes,
  requestProof,
  sameBinding,
  sha256,
  verifyTeamProgramPermit,
  type ChatTurn,
  type ExecutionCommand,
  type FileRef,
  type LocalMcpSessionPermit,
  type McpReadPermit,
  type Pairing,
  type SkillAuthorityReply,
  type SkillAuthorityRequest,
  type SkillGrantCheck,
  type SkillHostReceipt,
} from '@teloa/protocol/node'
import { openHostMcpSession } from './host-mcp-session.ts'

interface Ports {
  query(request: SkillAuthorityRequest, signal: AbortSignal): Promise<SkillAuthorityReply>
  recheck(check: SkillGrantCheck, signal: AbortSignal): Promise<string>
  readFile(file: FileRef, signal: AbortSignal): Promise<Buffer>
  receipt(permit: McpReadPermit, signal: AbortSignal): Promise<SkillHostReceipt>
  run(
    permit: McpReadPermit,
    input: Record<string, unknown>,
    signal: AbortSignal,
  ): Promise<SkillHostReceipt>
  invocation(key: string): string
}
const denied = () => Error('Employee local MCP unavailable')
export function localMcpEmployeeTools(
  key: KeyObject,
  pairing: Pairing,
  command: ExecutionCommand,
  directory: string,
  lifetime: AbortSignal,
  ports: Ports,
) {
  if (command.action.kind !== 'teamWork' || !sameBinding(command.binding, pairing.binding))
    throw denied()
  const task = command.action.taskId,
    path = localMcpGrantPath(command.executionId)
  const leases = new Map<string, ReturnType<typeof openHostMcpSession>>()
  async function ensureSession(permit: LocalMcpSessionPermit) {
    const id = permit.claim.sessionId
    let entry = leases.get(id)
    if (!entry) {
      entry = openHostMcpSession(directory, pairing, permit, ports.recheck, lifetime)
      leases.set(id, entry)
      const forget = () => {
        if (leases.get(id) === entry) leases.delete(id)
      }
      void entry.then((lease) => lease.closed.then(forget), forget)
    }
    return entry
  }
  async function list(after: string | null, signal: AbortSignal) {
    const query = { executionId: command.executionId, after }
    const nodeProof = requestProof(
      key,
      command.commandId,
      'POST',
      path,
      sha256(canonicalJson(query)),
    )
    const reply = await ports.query({ kind: 'localMcpList', query, nodeProof }, signal)
    if (
      reply.kind !== 'localMcpList' ||
      !checkRequestProof(
        pairing.platformKey,
        command.commandId,
        'RESPONSE',
        path,
        sha256(canonicalJson([query, reply.page])),
        reply.proof,
      )
    )
      throw denied()
    return reply.page
  }
  const invoke: NonNullable<ChatTurn['employeeLocalMcp']> = async (raw, caller) => {
    const call = localMcpEmployeeCall.parse(raw),
      signal = caller ? AbortSignal.any([lifetime, caller]) : lifetime
    signal.throwIfAborted()
    if (call.kind === 'list') {
      const page = await list(call.after, signal)
      const items = await Promise.all(
        page.items.map(async ({ input, ...item }) => {
          if (input.kind === 'inline') return { ...item, inputSchema: input.value }
          if (input.file.bytes > maxMcpInventoryBytes) throw denied()
          const bytes = await ports.readFile(input.file, signal)
          if (bytes.length !== input.file.bytes || sha256(bytes) !== input.file.digest)
            throw denied()
          const schema: unknown = JSON.parse(
            new TextDecoder('utf-8', { fatal: true }).decode(bytes),
          )
          if (!schema || typeof schema !== 'object' || Array.isArray(schema)) throw denied()
          return { ...item, inputSchema: schema as Record<string, unknown> }
        }),
      )
      return { items, next: page.next }
    }
    if (Buffer.byteLength(canonicalJson(call.input)) > localSkillRun.inputBytes) throw denied()
    const request = {
      executionId: command.executionId,
      invocationId: ports.invocation(call.key),
      grantId: call.grantId,
      toolDigest: call.toolDigest,
      inputDigest: sha256(canonicalJson(call.input)),
    }
    const reply = await ports.query(
      {
        kind: 'localMcpRead',
        call: request,
        nodeProof: requestProof(
          key,
          command.commandId,
          'POST',
          path + '/reads',
          sha256(canonicalJson(request)),
        ),
      },
      signal,
    )
    if (reply.kind !== 'localMcpRead') throw denied()
    const claim = reply.permit.claim
    verifyTeamProgramPermit(pairing.platformKey, reply.permit)
    if (
      !sameBinding(pairing.binding, claim.binding) ||
      claim.taskId !== task ||
      !matchesMcpSession(reply.session.claim, claim) ||
      Object.entries(request).some(([k, v]) => claim[k as keyof typeof request] !== v)
    )
      throw denied()
    try {
      let receipt = await ports.receipt(reply.permit, signal)
      if (receipt.body.state === 'absent') {
        await ensureSession(reply.session)
        receipt = await ports.run(reply.permit, call.input, signal)
      }
      if (receipt.body.state === 'confirmed' && typeof receipt.result === 'string')
        return { state: 'confirmed', key: call.key, result: receipt.result }
    } catch {
      signal.throwIfAborted()
    }
    return { state: 'unconfirmed', key: call.key }
  }
  return { list, invoke }
}
