import { createHash, randomUUID } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { DockerEngine } from './docker.ts'
import {
  createContainerExecutor,
  executorInstanceLabel,
  type ContainerExecutorOptions,
} from './containers.ts'
import { unavailable, ExecutorError } from './protocol.ts'

type ContainerInspection = {
  Config: { User: string; NetworkDisabled: boolean }
  HostConfig: {
    ReadonlyRootfs: boolean
    NetworkMode: string
    Privileged: boolean
    PidsLimit: number
    Memory: number
    MemorySwap: number
    NanoCpus: number
    LogConfig: { Type: string }
  }
  Mounts: { Type: string; Destination: string; RW: boolean }[]
}
function checkContainer(record: ContainerInspection) {
  const { Config: config, HostConfig: host, Mounts: mounts } = record
  const inputs = mounts.filter((mount) => mount.Type !== 'tmpfs')
  if (
    config.User !== '1000:1000' ||
    !config.NetworkDisabled ||
    host.NetworkMode !== 'none' ||
    host.Privileged ||
    !host.ReadonlyRootfs ||
    host.PidsLimit !== 64 ||
    host.Memory !== 256 * 1024 * 1024 ||
    host.MemorySwap !== host.Memory ||
    host.NanoCpus !== 1_000_000_000 ||
    host.LogConfig.Type !== 'none' ||
    inputs.length !== 1 ||
    inputs[0]?.Type !== 'volume' ||
    inputs[0].Destination !== '/bundle' ||
    inputs[0].RW
  )
    throw unavailable()
}
function checkReply(value: unknown, challenge: string) {
  if (!value || typeof value !== 'object') throw unavailable()
  const r = value as Record<string, unknown>
  if (
    r.challenge !== challenge ||
    r.input !== challenge ||
    r.uid !== 1000 ||
    r.gid !== 1000 ||
    r.inputWritable !== false ||
    r.dockerSocket !== false ||
    r.noNewPrivileges !== true ||
    r.effectiveCapabilities !== 'none' ||
    !Array.isArray(r.interfaces) ||
    r.interfaces.some((name) => name !== 'lo')
  )
    throw unavailable()
}

/** Verify a real call and its cleanup before reporting a host's isolation capabilities. */
export async function checkToolIsolation(options: ContainerExecutorOptions, signal: AbortSignal) {
  const driver = createContainerExecutor(options)
  const engine = new DockerEngine(options.socketPath)
  const challenge = randomUUID()
  const checked = AbortSignal.any([signal, AbortSignal.timeout(60000)])
  const filters = encodeURIComponent(
    JSON.stringify({ label: [executorInstanceLabel + '=' + driver.instanceId] }),
  )
  try {
    const runtime = await driver.runtime()
    const script = await readFile(new URL('./container/check.cjs', import.meta.url))
    let accept!: (value: unknown) => void, reject!: (reason: Error) => void
    const reply = new Promise<unknown>((resolve, fail) => {
      accept = resolve
      reject = fail
    })
    // A disconnect while open() is still settling may precede the caller awaiting the reply.
    void reply.catch(() => {})
    const program = await driver.open(
      {
        isolationKey: createHash('sha256').update(challenge).digest('hex'),
        files: [
          { path: 'check.cjs', content: script },
          { path: 'input.txt', content: Buffer.from(challenge) },
        ],
        entry: 'check.cjs',
        args: [],
        environment: {},
      },
      {
        assertCurrent: async () => checked.throwIfAborted(),
        message: accept,
        closed: () => reject(unavailable()),
      },
      checked,
    )
    try {
      checkContainer(
        await engine.request<ContainerInspection>(
          'GET',
          '/containers/' + program.containerId + '/json',
          undefined,
          checked,
        ),
      )
      await program.send({ challenge })
      checkReply(await reply, challenge)
    } finally {
      await program.close()
    }
    return {
      runtime,
      uid: 1000,
      readOnlyInput: true,
      writableScratch: true,
      network: 'none',
      cleanup: 'verified',
    } as const
  } finally {
    await driver.dispose()
    await verifyRemoval(engine, filters)
  }
}

async function verifyRemoval(engine: DockerEngine, filters: string) {
  // Query by this instance's random label. Concurrent deployments own their own containers and volumes.
  const [containers, volumes] = await Promise.all([
    engine.request<unknown[]>('GET', '/containers/json?all=1&filters=' + filters),
    engine.request<{ Volumes: unknown[] | null }>('GET', '/volumes?filters=' + filters),
  ])
  if (
    !Array.isArray(containers) ||
    containers.length ||
    !Object.hasOwn(volumes, 'Volumes') ||
    (volumes.Volumes !== null && (!Array.isArray(volumes.Volumes) || volumes.Volumes.length))
  )
    throw new ExecutorError('executor/cleanup-unverified')
}
