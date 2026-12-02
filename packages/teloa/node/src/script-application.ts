import { CallToolResultSchema } from '@modelcontextprotocol/sdk/types.js'
import {
  openScopedInput,
  localApplicationExecutionTimeoutMs,
  scopedKey,
  sha256,
  skillApplicationAccess,
  skillApplicationOperationId,
  skillHttpReceiptKey,
  type SkillAuthorityRequest,
  type SkillAuthorityReply,
  type skillApplicationHostRequest,
} from '@teloa/protocol/node'
import { withMcpInventory } from './mcp-tools.ts'
import { httpOperationDriver } from './operations.ts'
import { mcpOperationDriver } from './mcp-operation.ts'

type HostRequest = ReturnType<typeof skillApplicationHostRequest.parse>
export type LocalScriptApplication = NonNullable<
  Extract<SkillAuthorityReply, { kind: 'application' }>['local']
>
type Authorize = (
  input: Extract<SkillAuthorityRequest, { kind: 'application' }>['input'],
  signal: AbortSignal,
) => Promise<SkillAuthorityReply>
const unavailable = () => Error('The script application call is unavailable')

/** The program has no network access. The selected team Node makes this call after platform authorization. */
export async function callScriptApplication(
  request: HostRequest,
  authorize: Authorize,
  caller: AbortSignal,
  runLocal: (target: LocalScriptApplication, signal: AbortSignal) => Promise<string>,
) {
  const signal = AbortSignal.any([caller, AbortSignal.timeout(25_000)])
  const { call, parameters } = request
  const keys = await scopedKey()
  const reply = await authorize({ phase: 'prepare', call, publicKey: keys.publicKey }, signal)
  if (reply.kind !== 'application') throw unavailable()
  if (reply.local) {
    if (reply.sealed) throw unavailable()
    // The local executor may have to initialize a container and prepare the locked dependencies.
    const localSignal = AbortSignal.any([
      caller,
      AbortSignal.timeout(localApplicationExecutionTimeoutMs),
    ])
    localSignal.throwIfAborted()
    const value = await runLocal(reply.local, localSignal)
    if (Buffer.byteLength(value) > 8192) throw unavailable()
    return value
  }
  if (!reply.sealed) throw unavailable()
  const access = await openScopedInput(keys.privateKey, skillApplicationAccess, reply.sealed)
  const endpoint = new URL(access.endpoint)
  const { tool, authentication } = access
  if (
    access.invocationId !== call.invocationId ||
    access.index !== call.index ||
    access.parametersDigest !== call.parametersDigest ||
    tool.name !== call.operation ||
    !['http:', 'https:'].includes(endpoint.protocol) ||
    endpoint.username ||
    endpoint.password ||
    endpoint.hash
  )
    throw unavailable()
  const bearer =
    authentication.kind === 'bearer'
      ? authentication.value
      : authentication.kind === 'environment'
        ? process.env[authentication.variable]
        : undefined
  if (authentication.kind !== 'none' && !bearer) throw unavailable()
  async function verifyPhase(phase: 'dispatch' | 'inspect', scope = signal) {
    const reply = await authorize({ phase, call }, scope)
    if (reply.kind !== 'application' || reply.sealed || reply.local) throw unavailable()
    scope.throwIfAborted()
  }
  const output = access.http
    ? await runHttp(access.http.operationId)
    : access.mcpReceipt
      ? await runMcpReceipt(access.mcpReceipt)
      : await withMcpInventory(endpoint.href, bearer, signal, async (client, tools) => {
          const current = tools.find(({ name }) => name === tool.name)
          if (
            current?.digest !== tool.digest ||
            current.definition.readOnly !== (tool.action === 'read')
          )
            throw unavailable()
          await verifyPhase('dispatch')
          const result = await client.request(
            { method: 'tools/call', params: { name: tool.name, arguments: parameters } },
            CallToolResultSchema,
            { signal },
          )
          if (result.isError) throw unavailable()
          return JSON.stringify(result.structuredContent ?? result.content)
        })
  if (Buffer.byteLength(output) > 8192) throw unavailable()
  const confirmed = await authorize(
    { phase: 'confirm', call, resultDigest: sha256(output) },
    signal,
  )
  if (confirmed.kind !== 'application' || confirmed.sealed || confirmed.local) throw unavailable()
  return output

  async function runHttp(operationId: string) {
    if (
      endpoint.search ||
      operationId !== skillApplicationOperationId(call.invocationId, call.index)
    )
      throw unavailable()
    const key =
      tool.action === 'write'
        ? { operationId, digest: call.parametersDigest }
        : skillHttpReceiptKey.parse(parameters)
    const driver = httpOperationDriver(async () => ({ url: endpoint, bearer }))
    const request = { ...key, parameters }
    await verifyPhase('dispatch')
    if (tool.action === 'write') {
      // A lost write response still permits a lookup of the same operation.
      try {
        await driver.write(request, signal)
      } catch {
        signal.throwIfAborted()
      }
      await verifyPhase('inspect')
    }
    const receipt = await driver.inspect(request, signal)
    if (!receipt) throw unavailable()
    return JSON.stringify({ ...key, receipt })
  }
  async function runMcpReceipt(target: NonNullable<typeof access.mcpReceipt>) {
    if (
      access.http ||
      tool.action !== 'write' ||
      target.pair.write.name !== tool.name ||
      target.pair.write.digest !== tool.digest ||
      target.operationId !== skillApplicationOperationId(call.invocationId, call.index)
    )
      throw unavailable()
    const key = { operationId: target.operationId, digest: call.parametersDigest }
    const request = { ...key, parameters, identity: { action: tool.name } }
    let dispatched = false
    const driver = mcpOperationDriver(endpoint, bearer, target.pair, async (scope, mode) => {
      await verifyPhase(mode === 'write' ? 'dispatch' : 'inspect', scope)
      if (mode === 'write') dispatched = true
    })
    try {
      await driver.write(request, signal)
    } catch (error) {
      if (!dispatched) throw error
      signal.throwIfAborted()
    }
    const receipt = await driver.inspect(request, signal)
    if (!receipt) throw unavailable()
    return JSON.stringify({ ...key, receipt })
  }
}
