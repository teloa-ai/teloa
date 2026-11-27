import { readFileSync } from 'node:fs'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { CallToolResultSchema, ListToolsResultSchema } from '@modelcontextprotocol/sdk/types.js'
import { resourceDefinition, type TeamResource } from '@teloa/protocol'
import {
  applicationMcpRead,
  applicationMcpScope,
  canonicalJson,
  collectMcpTools,
  sha256,
  type ApplicationMcpScope,
  type LocalMcpCatalogClaim,
} from '@teloa/protocol/node'
import {
  prepareApplicationPackages,
  type ApplicationArchiveReader,
} from './application-packages.ts'
import type { createContainerExecutor } from './containers.ts'
import { containerMcpTransport } from './mcp-transport.ts'
import { invalid, unavailable } from './protocol.ts'

const runner = readFileSync(new URL('./container/application-mcp.mjs', import.meta.url))
type Application = Extract<TeamResource, { kind: 'application' }>
type Driver = Pick<ReturnType<typeof createContainerExecutor>, 'open'>
interface Operation {
  grantId: string
  name: string
  digest: string
  inputDigest: string
}
export interface ApplicationMcpPorts {
  assertCurrent(scope: ApplicationMcpScope, signal: AbortSignal): Promise<void>
  authorize(scope: ApplicationMcpScope, operation: Operation, signal: AbortSignal): Promise<void>
  beforeDispatch?(operation: Operation, signal: AbortSignal): Promise<void>
  archive?: ApplicationArchiveReader
}

type ProcessScope = Pick<ApplicationMcpScope, 'definitionDigest' | 'expiresAt'>
type CurrentScope<S> = (scope: S, signal: AbortSignal) => Promise<void>
/** One isolated stdio connection. An inspection has no authority to dispatch a business call. */
async function connectApplication<S extends ProcessScope>(
  driver: Driver,
  scope: S,
  application: Application,
  lock: Uint8Array,
  ports: {
    assertCurrent: CurrentScope<S>
    authorize?: (scope: S, operation: Operation, signal: AbortSignal) => Promise<void>
    beforeDispatch?: ApplicationMcpPorts['beforeDispatch']
    archive?: ApplicationArchiveReader
  },
  lifetime: AbortSignal,
) {
  const resource = resourceDefinition.parse(application)
  if (resource.kind !== 'application' || sha256(canonicalJson(resource)) !== scope.definitionDigest)
    throw invalid()
  const { program, transport, mcpTransport, authentication, tools } = resource.definition
  if (!program || transport !== 'mcp' || mcpTransport !== 'stdio' || authentication !== 'none')
    throw invalid()
  const remaining = scope.expiresAt - Date.now()
  if (remaining <= 0) throw unavailable()
  const stop = new AbortController()
  const signal = AbortSignal.any([
    lifetime,
    stop.signal,
    AbortSignal.timeout(Math.min(remaining, 3_600_000)),
  ])
  async function current(check = signal) {
    signal.throwIfAborted()
    check.throwIfAborted()
    try {
      await ports.assertCurrent(scope, check)
    } catch (error) {
      if (!check.aborted) stop.abort()
      throw error
    }
    check.throwIfAborted()
  }
  async function authorize(operation: Operation, check: AbortSignal) {
    if (!ports.authorize) throw unavailable()
    try {
      await ports.authorize(scope, operation, check)
    } catch (error) {
      // An individual grant can expire while this employee's session and other tools remain usable.
      await current(check)
      throw error
    }
    check.throwIfAborted()
  }
  await current()
  const files = await prepareApplicationPackages(program, lock, current, signal, ports.archive)
  let active: { operation: Operation; signal: AbortSignal } | undefined
  const peer = containerMcpTransport(
    driver,
    {
      isolationKey: sha256(canonicalJson(scope)),
      files: [...files, { path: 'application-mcp.mjs', content: runner }],
      entry: 'application-mcp.mjs',
      args: [program.package, program.bin, ...program.args],
      environment: {},
    },
    current,
    signal,
    async (message) => {
      if (
        !active ||
        !('params' in message) ||
        !message.params ||
        message.params.name !== active.operation.name ||
        sha256(canonicalJson(message.params.arguments)) !== active.operation.inputDigest
      ) {
        stop.abort()
        throw unavailable()
      }
      await authorize(active.operation, active.signal)
      await ports.beforeDispatch?.(active.operation, active.signal)
      active.signal.throwIfAborted()
    },
  )
  const client = new Client({ name: 'Teloa', version: '1' }, { capabilities: {} })
  try {
    await client.connect(peer, { signal })
  } catch (error) {
    stop.abort()
    await peer.close()
    throw error
  }
  async function inventory(caller?: AbortSignal) {
    const check = caller ? AbortSignal.any([caller, signal]) : signal
    await current(check)
    if (!client.getServerCapabilities()?.tools) return []
    const result = await collectMcpTools((cursor) =>
      client.request(
        {
          method: 'tools/list',
          params: cursor ? { cursor } : {},
        },
        ListToolsResultSchema,
        { signal: check },
      ),
    )
    await current(check)
    return result
  }
  // Stateful methods run in the order in which this session received them.
  let tail = Promise.resolve(),
    queued = 0
  return {
    inventory,
    async read(
      request: Omit<Operation, 'inputDigest'>,
      input: Record<string, unknown>,
      caller: AbortSignal,
    ) {
      if (queued >= 16) throw unavailable()
      const check = AbortSignal.any([signal, caller])
      const { input: values, ...selected } = applicationMcpRead.parse({ ...request, input })
      const args = structuredClone(values)
      const operation = { ...selected, inputDigest: sha256(canonicalJson(args)) }
      queued++
      const task = tail
        .then(async () => {
          if (!tools.some((item) => item.key === operation.name && item.action === 'read'))
            throw unavailable()
          await current(check)
          await authorize(operation, check)
          const found = (await inventory(check)).find((item) => item.name === operation.name)
          if (!found || found.digest !== operation.digest) throw unavailable()
          active = { operation, signal: check }
          try {
            const result = await client.request(
              { method: 'tools/call', params: { name: operation.name, arguments: args } },
              CallToolResultSchema,
              { signal: check },
            )
            await current(check)
            await authorize(operation, check)
            return result
          } finally {
            active = undefined
          }
        })
        .finally(() => {
          queued--
        })
      tail = task.then(
        () => {},
        () => {},
      )
      return task
    },
    async close() {
      stop.abort()
      await client.close()
      await peer.close()
    },
  }
}

/** Keep one isolated process for this employee, account and edition until the grant or session ends. */
export function openApplicationMcp(
  driver: Driver,
  identity: ApplicationMcpScope,
  application: Application,
  lock: Uint8Array,
  ports: ApplicationMcpPorts,
  lifetime: AbortSignal,
) {
  return connectApplication(
    driver,
    applicationMcpScope.parse(identity),
    application,
    lock,
    ports,
    lifetime,
  )
}

export async function inspectApplicationMcp(
  driver: Driver,
  claim: LocalMcpCatalogClaim,
  application: Application,
  lock: Uint8Array,
  ports: { assertCurrent: CurrentScope<LocalMcpCatalogClaim>; archive?: ApplicationArchiveReader },
  signal: AbortSignal,
) {
  const session = await connectApplication(driver, claim, application, lock, ports, signal)
  try {
    return await session.inventory(signal)
  } finally {
    await session.close()
  }
}
