import { CallToolResultSchema } from '@modelcontextprotocol/sdk/types.js'
import {
  openScopedInput,
  scopedKey,
  sha256,
  skillApplicationAccess,
  type SkillAuthorityRequest,
  type SkillAuthorityReply,
  type skillApplicationHostRequest,
} from '@teloa/protocol/node'
import { withMcpInventory } from './mcp-tools.ts'

type HostRequest = ReturnType<typeof skillApplicationHostRequest.parse>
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
) {
  const signal = AbortSignal.any([caller, AbortSignal.timeout(25_000)])
  const { call, parameters } = request
  const keys = await scopedKey()
  const reply = await authorize({ phase: 'prepare', call, publicKey: keys.publicKey }, signal)
  if (reply.kind !== 'application' || !reply.sealed) throw unavailable()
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
  return withMcpInventory(endpoint.href, bearer, signal, async (client, tools) => {
    const current = tools.find(({ name }) => name === tool.name)
    if (current?.digest !== tool.digest || current.definition.readOnly !== (tool.action === 'read'))
      throw unavailable()
    const dispatch = await authorize({ phase: 'dispatch', call }, signal)
    if (dispatch.kind !== 'application' || dispatch.sealed) throw unavailable()
    signal.throwIfAborted()
    const result = await client.request(
      { method: 'tools/call', params: { name: tool.name, arguments: parameters } },
      CallToolResultSchema,
      { signal },
    )
    if (result.isError) throw unavailable()
    const output = JSON.stringify(result.structuredContent ?? result.content)
    if (Buffer.byteLength(output) > 8192) throw unavailable()
    const confirmed = await authorize(
      { phase: 'confirm', call, resultDigest: sha256(output) },
      signal,
    )
    if (confirmed.kind !== 'application' || confirmed.sealed) throw unavailable()
    return output
  })
}
