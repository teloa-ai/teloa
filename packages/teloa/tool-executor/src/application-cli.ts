import { readFileSync } from 'node:fs'
import { applicationCliArguments, resourceDefinition, type TeamResource } from '@teloa/protocol'
import { canonicalJson, sha256 } from '@teloa/protocol/node'
import type { createContainerExecutor, RunningProgram } from './containers.ts'
import {
  prepareApplicationPackages,
  type ApplicationArchiveReader,
} from './application-packages.ts'
import { ExecutorError, invalid } from './protocol.ts'

type Driver = Pick<ReturnType<typeof createContainerExecutor>, 'open'>
export interface ApplicationCliInvocation {
  invocationId: string
  definitionDigest: string
  resource: Extract<TeamResource, { kind: 'application' }>
  lock: Uint8Array
  operation: string
  parameters: Record<string, unknown>
}
export interface ApplicationCliPorts {
  assertCurrent: (signal: AbortSignal) => Promise<void>
  /** Persist that this exact invocation may have started, before releasing its arguments. */
  beforeStart: (signal: AbortSignal) => Promise<void>
  /** Optional trusted installation-supplied source of fixed archives. */
  archive?: ApplicationArchiveReader
}
const runner = readFileSync(new URL('./container/application-cli.mjs', import.meta.url))
const unknownResult = () => new ExecutorError('executor/application-result-unconfirmed')
type Result = { exitCode: number; output: string }

function pending<T>() {
  let resolve!: (value: T) => void
  let reject!: (error: Error) => void
  const promise = new Promise<T>((yes, no) => {
    resolve = yes
    reject = no
  })
  void promise.catch(() => {})
  return { promise, resolve, reject }
}

/** The host supplies an already authorized resource, operation and lifetime. User input only supplies option values. */
export async function runApplicationCli(
  driver: Driver,
  invocation: ApplicationCliInvocation,
  ports: ApplicationCliPorts,
  signal: AbortSignal,
): Promise<Result> {
  const { invocationId, definitionDigest, operation } = invocation
  const resource = resourceDefinition.parse(invocation.resource)
  if (
    !/^[a-f\d]{8}(?:-[a-f\d]{4}){3}-[a-f\d]{12}$/.test(invocationId) ||
    sha256(canonicalJson(resource)) !== definitionDigest ||
    resource.kind !== 'application'
  )
    throw invalid()
  const { program, transport, authentication, tools } = resource.definition
  const matches = tools.filter((t) => t.key === operation)
  const op = matches.length === 1 && matches[0]?.cli
  if (!program || transport !== 'cli' || authentication !== 'none' || !op) throw invalid()
  const args = applicationCliArguments(program.args, op, invocation.parameters)
  const lock = Buffer.from(invocation.lock)
  const stop = new AbortController()
  const cancel = AbortSignal.any([signal, stop.signal, AbortSignal.timeout(180000)])
  async function current() {
    cancel.throwIfAborted()
    await ports.assertCurrent(cancel)
    cancel.throwIfAborted()
  }
  await current()
  const files = await prepareApplicationPackages(program, lock, current, cancel, ports.archive)
  const installed = pending<void>()
  const result = pending<Result>()
  let running: RunningProgram | undefined
  let phase: 'installing' | 'prepared' | 'issued' | 'finished' = 'installing'
  function fail() {
    if (phase === 'finished') return
    const error =
      phase === 'issued'
        ? unknownResult()
        : new ExecutorError('executor/application-package-unavailable')
    phase = 'finished'
    installed.reject(error)
    result.reject(error)
    stop.abort()
  }
  function receive(frame: unknown) {
    if (!frame || typeof frame !== 'object' || !('kind' in frame)) return fail()
    if (phase === 'installing' && frame.kind === 'prepared' && Object.keys(frame).length === 1) {
      phase = 'prepared'
      installed.resolve()
      return
    }
    if (
      phase !== 'issued' ||
      frame.kind !== 'result' ||
      Object.keys(frame).length !== 3 ||
      !('code' in frame) ||
      typeof frame.code !== 'number' ||
      !Number.isInteger(frame.code) ||
      frame.code < 0 ||
      frame.code > 255 ||
      !('output' in frame) ||
      typeof frame.output !== 'string' ||
      frame.output.length > Math.ceil((256 * 1024) / 3) * 4
    )
      return fail()
    const bytes = Buffer.from(frame.output, 'base64')
    if (bytes.length > 256 * 1024 || bytes.toString('base64') !== frame.output) return fail()
    phase = 'finished'
    result.resolve({ exitCode: frame.code, output: bytes.toString('utf8') })
  }
  cancel.addEventListener('abort', fail, { once: true })
  let deadline: ReturnType<typeof setTimeout> | undefined
  try {
    running = await driver.open(
      {
        isolationKey: sha256(canonicalJson([invocationId, definitionDigest, operation])),
        entry: 'application-cli.mjs',
        args: [program.package, program.bin],
        environment: {},
        files: [...files, { path: 'application-cli.mjs', content: runner }],
      },
      { assertCurrent: current, closed: fail, message: receive },
      cancel,
    )
    await installed.promise
    await current()
    await ports.beforeStart(cancel)
    cancel.throwIfAborted()
    phase = 'issued'
    deadline = setTimeout(fail, 30000)
    await running.send(args).catch(() => {
      throw unknownResult()
    })
    const value = await result.promise
    await running.close()
    await current()
    return value
  } finally {
    phase = 'finished'
    clearTimeout(deadline)
    cancel.removeEventListener('abort', fail)
    stop.abort()
    await running?.close()
  }
}
