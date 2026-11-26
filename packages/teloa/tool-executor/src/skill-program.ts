import { createHash, randomUUID } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { localSkillRun, readSkillArchive, skillResultByteLimit } from '@teloa/protocol/node'
import type { createContainerExecutor, RunningProgram } from './containers.ts'
import { invalid, ExecutorError } from './protocol.ts'

type Executor = Pick<ReturnType<typeof createContainerExecutor>, 'open'>
export type SkillInvocation = {
  archive: Uint8Array
  digest: string
  scriptId: string
  invocationId: string
  input: Record<string, unknown>
}
export type SkillApplicationCall = {
  callId: string
  application: string
  operation: string
  parameters: Record<string, unknown>
}
export type SkillExecutionPorts = {
  /** Revalidate the exact execution, target, employee, fixed edition and permission revision. */
  assertCurrent: (signal: AbortSignal) => Promise<void>
  /** The platform must check the specific application grant and required approval before any action. */
  application?: (call: SkillApplicationCall, signal: AbortSignal) => Promise<string>
}
const runner = readFileSync(new URL('./container/skill.mjs', import.meta.url))
const incomplete = () => new ExecutorError('executor/skill-result-unconfirmed')
const inputBytes = localSkillRun.inputBytes
function object(value: unknown): value is Record<string, unknown> {
  return (
    !!value &&
    typeof value === 'object' &&
    !Array.isArray(value) &&
    [Object.prototype, null].includes(Object.getPrototypeOf(value))
  )
}

function boundedJson(value: unknown, bytes: number) {
  let nodes = 0
  function check(item: unknown, depth: number) {
    if (depth > 32 || ++nodes > 32768) throw invalid()
    if (
      item === null ||
      typeof item === 'string' ||
      typeof item === 'boolean' ||
      Number.isFinite(item)
    )
      return
    if (!Array.isArray(item) && !object(item)) throw invalid()
    for (const child of Object.values(item)) check(child, depth + 1)
  }
  check(value, 0)
  const json = JSON.stringify(value)
  if (Buffer.byteLength(json) > bytes) throw invalid()
  return json
}

export function copySkillInput(value: unknown): Record<string, unknown> {
  if (!object(value)) throw invalid()
  return JSON.parse(boundedJson(value, inputBytes))
}

/** Resolve the fixed entry before reserving a run. A failed preflight has no execution receipt. */
export async function prepareSkillProgram(
  invocation: SkillInvocation,
  ports: SkillExecutionPorts,
  signal: AbortSignal,
) {
  const { digest, scriptId, invocationId } = invocation
  if (!/^[a-f\d]{8}(?:-[a-f\d]{4}){3}-[a-f\d]{12}$/.test(invocationId)) throw invalid()
  const input = copySkillInput(invocation.input)
  // Copy bytes before the first await so a caller cannot exchange the approved archive while it is being checked.
  const bytes = Buffer.from(invocation.archive)
  signal.throwIfAborted()
  await ports.assertCurrent(signal)
  signal.throwIfAborted()
  const { files, manifest } = await readSkillArchive(bytes, digest)
  const script = manifest.scripts.find((item) => item.id === scriptId)
  const entry = 'skill-runner-' + randomUUID() + '.mjs'
  if (!script || files.has(entry)) throw invalid()
  const allowedOperations = script.applications
  if (allowedOperations.length && !ports.application)
    throw new ExecutorError('executor/undeclared-application')
  const isolationKey = createHash('sha256')
    .update(JSON.stringify([invocationId, digest, scriptId]))
    .digest('hex')
  return { entry, files, script, isolationKey, invocationId, input }
}

export async function runSkillProgram(
  driver: Executor,
  invocation: SkillInvocation,
  ports: SkillExecutionPorts,
  signal: AbortSignal,
) {
  const prepared = await prepareSkillProgram(invocation, ports, signal)
  return runPreparedSkillProgram(driver, prepared, ports, signal)
}

export async function runPreparedSkillProgram(
  driver: Executor,
  prepared: Awaited<ReturnType<typeof prepareSkillProgram>>,
  ports: SkillExecutionPorts,
  signal: AbortSignal,
) {
  const { entry, files, script, isolationKey, invocationId, input } = prepared
  const allowedOperations = script.applications
  const stop = new AbortController()
  const cancel = AbortSignal.any([signal, stop.signal, AbortSignal.timeout(5 * 60 * 1000)])
  async function current() {
    cancel.throwIfAborted()
    await ports.assertCurrent(cancel)
    cancel.throwIfAborted()
  }
  await current()
  let resolve!: (value: string) => void, reject!: (error: Error) => void
  const result = new Promise<string>((yes, no) => {
    resolve = yes
    reject = no
  })
  void result.catch(() => {})
  let running: RunningProgram | undefined
  let started = false,
    active = false,
    ended = false,
    sequence = 0
  function fail(error = incomplete()) {
    if (ended) return
    ended = true
    reject(error)
    stop.abort()
  }
  const abort = () => fail()
  cancel.addEventListener('abort', abort, { once: true })
  async function receive(frame: unknown) {
    if (ended) return
    if (!started || active || !object(frame)) throw incomplete()
    active = true
    if (
      frame.kind === 'result' &&
      Object.keys(frame).length === 2 &&
      Object.hasOwn(frame, 'value')
    ) {
      const json = boundedJson(frame.value, skillResultByteLimit)
      await current()
      ended = true
      resolve(json)
      return
    }
    if (
      frame.kind !== 'application' ||
      Object.keys(frame).length !== 5 ||
      frame.id !== sequence + 1 ||
      sequence >= 32 ||
      typeof frame.application !== 'string' ||
      typeof frame.operation !== 'string' ||
      !object(frame.parameters)
    )
      throw incomplete()
    if (
      !ports.application ||
      !allowedOperations.some(
        (item) => item.application === frame.application && item.operation === frame.operation,
      )
    )
      throw new ExecutorError('executor/undeclared-application')
    const id = ++sequence
    const call: SkillApplicationCall = {
      callId: invocationId + '/skill/' + id,
      application: frame.application,
      operation: frame.operation,
      parameters: JSON.parse(boundedJson(frame.parameters, inputBytes)),
    }
    await current()
    const value = await ports.application(call, cancel)
    await current()
    if (typeof value !== 'string' || Buffer.byteLength(value) > skillResultByteLimit)
      throw incomplete()
    active = false
    await running!.send({ kind: 'application-result', id, value })
  }
  try {
    running = await driver.open(
      {
        isolationKey,
        entry,
        args: [script.entry],
        environment: {},
        files: [
          { path: entry, content: runner },
          ...Array.from(files, ([path, content]) => ({ path, content })),
        ],
      },
      {
        assertCurrent: current,
        message: (frame) =>
          void receive(frame).catch((error) =>
            fail(error instanceof ExecutorError ? error : incomplete()),
          ),
        closed: abort,
      },
      cancel,
    )
    await current()
    started = true
    await running.send({ kind: 'start', input })
    const value = await result
    await running.close()
    await current()
    return value
  } finally {
    ended = true
    cancel.removeEventListener('abort', abort)
    stop.abort()
    await running?.close()
  }
}
