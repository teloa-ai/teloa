import { randomUUID } from 'node:crypto'
import { once } from 'node:events'
import type { Duplex } from 'node:stream'
import {
  extensionArtifactMaxBytes,
  extensionHostSelection,
  extensionHostStatus,
  type ExtensionHostObservation,
  type ExtensionHostSelection,
  type ExtensionHostStatus,
} from '@teloa/protocol'
import { sha256 } from '@teloa/protocol/node'
import { extensionContainer, type ExtensionSandboxOptions } from './extension-container.ts'
import { dockerJsonFrames } from './docker-frames.ts'
import { ExecutorError, invalid, unavailable } from './protocol.ts'
export type { ExtensionSandboxOptions } from './extension-container.ts'

const applications = ['applied', 'restart-required', 'overridden', 'failed', 'cancelled']
const restartReasons = [
  'no-hmr',
  'package-moved',
  'host-module',
  'unmanaged-plugin',
  'module-comparison',
]
const managementErrors = [
  'management-required',
  'unaddressable',
  'unknown-plugin',
  'invalid-spec',
  'already-installed',
  'ambiguous-install',
  'not-bundle',
  'not-removable',
  'stop-profile',
  'bundle-in-use',
  'stale-approval',
  'incompatible-version',
  'operation-error',
]
type Command = 'status' | 'install' | 'enable' | 'disable'
export interface ExtensionPermit {
  /** Re-read the current fixed team, binding, artifact and permission from the trusted control plane. */
  assertCurrent: (
    target: Readonly<ExtensionHostSelection>,
    action: 'manage' | 'run',
  ) => Promise<void>
  revoked: AbortSignal
}
interface HostReply {
  status: ExtensionHostStatus
  application?: string
  error?: string
  restartReason?: string
}
function record(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw unavailable()
  return value as Record<string, unknown>
}
async function bounded<T>(work: Promise<T>, signal: AbortSignal) {
  signal.throwIfAborted()
  let stop = () => {}
  try {
    return await Promise.race([
      work,
      new Promise<never>((_, reject) => {
        stop = () => reject(unavailable())
        signal.addEventListener('abort', stop, { once: true })
        if (signal.aborted) stop()
      }),
    ])
  } finally {
    signal.removeEventListener('abort', stop)
  }
}

/** Trusted Docker host only. The plugin and the paired Agent never receive the Docker socket or a platform identity. */
export async function openExtensionSandbox(
  options: ExtensionSandboxOptions,
  delivery: {
    selection: ExtensionHostSelection
    archive: Uint8Array
    restore: boolean
    hotReload: boolean
  },
  permit: ExtensionPermit,
) {
  if (
    !/^sha256:[a-f0-9]{64}$/.test(options.imageId) ||
    !/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/.test(options.installationId) ||
    !(delivery.archive instanceof Uint8Array) ||
    !delivery.archive.length ||
    delivery.archive.length > extensionArtifactMaxBytes
  )
    throw invalid()
  const target = Object.freeze(extensionHostSelection.parse(delivery.selection))
  const bytes = Buffer.from(delivery.archive)
  if (sha256(bytes) !== target.digest) throw invalid()
  const { restore, hotReload } = delivery
  if (typeof restore !== 'boolean' || typeof hotReload !== 'boolean') throw invalid()
  const container = extensionContainer(options, target)
  const stop = new AbortController(),
    signal = AbortSignal.any([stop.signal, permit.revoked])
  const current = async (action: 'manage' | 'run') => {
    signal.throwIfAborted()
    await bounded(
      permit.assertCurrent(target, action),
      AbortSignal.any([signal, AbortSignal.timeout(10000)]),
    )
    signal.throwIfAborted()
  }
  let socket: Duplex | undefined
  let timer: ReturnType<typeof setInterval> | undefined, cleanup: Promise<void> | undefined
  // A reply from code inside the container can never lower the required permission.
  let started = false,
    needsRunGrant = restore,
    provisioning = false
  let waiting:
    | {
        id: string | null
        resolve: (v: Record<string, unknown>) => void
        reject: (e: Error) => void
      }
    | undefined
  async function authorize() {
    await current('manage')
    if (needsRunGrant) await current('run')
  }
  async function release() {
    clearInterval(timer)
    permit.revoked.removeEventListener('abort', revoked)
    stop.abort()
    waiting?.reject(unavailable())
    waiting = undefined
    socket?.destroy()
    if (provisioning) await container.release()
  }
  function hardClose() {
    return (cleanup ??= release().catch(() => {
      cleanup = undefined
      throw new ExecutorError('executor/cleanup-unverified')
    }))
  }
  function revoked() {
    void hardClose().catch(() => {})
  }
  function fail() {
    waiting?.reject(unavailable())
    stop.abort()
    if (started) revoked()
  }
  const frames = dockerJsonFrames(16384, (v) => {
    const data = record(v),
      request = waiting
    if (
      !request ||
      (request.id === null ? typeof data.ready !== 'boolean' : data.id !== request.id)
    )
      throw unavailable()
    waiting = undefined
    request.resolve(data)
  })
  const receive = (key: string | null) => {
    if (waiting) throw unavailable()
    const result = new Promise<Record<string, unknown>>((resolve, reject) => {
      waiting = { id: key, resolve, reject }
    })
    void result.catch(() => {})
    return result
  }
  async function send(op: Command | 'close') {
    if (!socket || signal.aborted || cleanup) throw unavailable()
    const key = randomUUID(),
      response = receive(key)
    const deadline = AbortSignal.any([signal, AbortSignal.timeout(60000)])
    if (!socket.write(JSON.stringify({ id: key, op }) + '\n'))
      await once(socket, 'drain', { signal: deadline })
    return bounded(response, deadline)
  }
  try {
    await authorize()
    provisioning = true
    await container.prepare(bytes)
    await authorize()
    const id = await container.create(restore, hotReload)
    const deadline = AbortSignal.any([signal, AbortSignal.timeout(45000)])
    const connected = await container.attach(id, signal)
    socket = connected.socket
    const ready = receive(null)
    socket.on('error', fail)
    socket.on('close', fail)
    socket.on('data', (chunk: Buffer) => {
      try {
        frames(chunk)
      } catch {
        fail()
      }
    })
    if (connected.head.length) frames(connected.head)
    await authorize()
    await container.start(id, deadline)
    const initial = await bounded(ready, deadline)
    if (initial.ready !== true) throw unavailable()
    const status = extensionHostStatus.parse(initial.status)
    if (!restore && (status.active || status.selected)) throw unavailable()
    await authorize()
    started = true
    permit.revoked.addEventListener('abort', revoked, { once: true })
    signal.throwIfAborted()
    let checking = false
    timer = setInterval(() => {
      if (checking) return
      checking = true
      void authorize()
        .catch(revoked)
        .finally(() => {
          checking = false
        })
    }, 10000)
    timer.unref()
    let tail = Promise.resolve(),
      closing: Promise<void> | undefined
    const changes = new EventTarget()
    const closingObservation = new AbortController()
    function request(op: Command): Promise<HostReply> {
      if (
        signal.aborted ||
        closing ||
        cleanup ||
        !['install', 'enable', 'disable', 'status'].includes(op)
      )
        return Promise.reject(unavailable())
      const result = tail
        .then(async () => {
          if (op === 'enable') needsRunGrant = true
          await authorize()
          const raw = await send(op)
          if (raw.error && !raw.status) throw unavailable()
          const fresh = extensionHostStatus.parse(raw.status)
          const outcome: HostReply = { status: fresh }
          if (typeof raw.application === 'string' && applications.includes(raw.application))
            outcome.application = raw.application
          if (typeof raw.restartReason === 'string' && restartReasons.includes(raw.restartReason))
            outcome.restartReason = raw.restartReason
          if (raw.error)
            outcome.error =
              typeof raw.error === 'string' && managementErrors.includes(raw.error)
                ? raw.error
                : 'operation-error'
          if (!needsRunGrant && (fresh.selected || fresh.active)) throw unavailable()
          await authorize()
          if (op !== 'status') changes.dispatchEvent(new Event('change'))
          return outcome
        })
        .catch(async (error) => {
          await hardClose()
          throw error
        })
      tail = result.then(
        () => {},
        () => {},
      )
      return result
    }
    const observation: ExtensionHostObservation = {
      selection: target,
      closed: AbortSignal.any([signal, closingObservation.signal]),
      readStatus: async () => (await request('status')).status,
      onChange(listener, until) {
        changes.addEventListener('change', listener, { signal: until })
      },
    }
    return {
      containerId: id,
      initial: status,
      observation,
      async setEnabled(selected: boolean) {
        const receipt = await request(selected ? 'enable' : 'disable')
        if (receipt.error || receipt.status.selected !== selected) throw unavailable()
      },
      request,
      close() {
        closingObservation.abort()
        return (closing ??= (async () => {
          await tail
          if (!signal.aborted && !cleanup) {
            // Let a cooperative plugin dispose, then enforce termination from outside the sandbox.
            try {
              await bounded(send('close'), AbortSignal.timeout(5000))
            } catch {
              /* The daemon still enforces closure. */
            }
          }
          await hardClose()
        })().catch((error) => {
          closing = undefined
          throw error
        }))
      },
    }
  } catch (error) {
    await hardClose()
    throw error
  }
}
