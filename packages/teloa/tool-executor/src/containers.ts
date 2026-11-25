import { randomUUID } from 'node:crypto'
import { once } from 'node:events'
import { readFileSync } from 'node:fs'
import type { Duplex } from 'node:stream'
import { DockerEngine } from './docker.ts'
import { programArchive } from './archive.ts'
import {
  ExecutorError,
  invalid,
  unavailable,
  programPath,
  environmentName,
  hasControlCharacter,
  maxMessageBytes,
  type ContainerProgram,
  type ExecutionPorts,
} from './protocol.ts'

const containerBootstrap = readFileSync(
  new URL('./container/bootstrap.cjs', import.meta.url),
  'utf8',
)

export type ContainerExecutorOptions = { socketPath: string; image: string; installationId: string }
export type ContainerRuntime = {
  kind: 'node'
  platform: 'linux'
  architecture: 'x64' | 'arm64'
  image: string
}
export type RunningProgram = {
  send: (message: unknown) => Promise<void>
  close: () => Promise<void>
  readonly containerId: string
  readonly closed: boolean
}
export const executorInstanceLabel = 'ai.teloa.tool-executor'
const label = executorInstanceLabel
type Labels = { Labels?: Record<string, string> }
const fields = (value: object, keys: string[]) => {
  if (
    !value ||
    typeof value !== 'object' ||
    Array.isArray(value) ||
    Object.keys(value).some((key) => !keys.includes(key))
  )
    throw invalid()
}
const encode = (value: unknown) => {
  let text: string
  try {
    text = JSON.stringify(value) + '\n'
  } catch {
    throw invalid()
  }
  if (Buffer.byteLength(text) > maxMessageBytes) throw invalid()
  return text
}

/** 独立执行器的容器驱动。调用者必须来自授权装配层，不能透传模型给出的程序、路径或凭据。 */
export function createContainerExecutor(options: ContainerExecutorOptions) {
  fields(options, ['socketPath', 'image', 'installationId'])
  if (
    !/^[a-z0-9.-]+(?::[0-9]+)?(?:\/[a-z0-9._-]+)*(?::[A-Za-z0-9_][A-Za-z0-9_.-]{0,127})?@sha256:[a-f0-9]{64}$/.test(
      options.image,
    ) ||
    !/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/.test(options.installationId)
  )
    throw invalid()
  const image = options.image,
    installationId = options.installationId
  const engine = new DockerEngine(options.socketPath),
    instance = randomUUID(),
    stop = new AbortController(),
    runs = new Map<string, () => Promise<void>>()
  const labels = { [label]: instance, [label + '.installation']: installationId }
  let disposed = false,
    engineCheck: Promise<ContainerRuntime> | undefined
  const checkEngine = () =>
    (engineCheck ??= (async (): Promise<ContainerRuntime> => {
      const info = await engine.request<{
        OSType: string
        MemoryLimit: boolean
        CpuCfsQuota: boolean
        PidsLimit: boolean
      }>('GET', '/info')
      if (info.OSType !== 'linux' || !info.MemoryLimit || !info.CpuCfsQuota || !info.PidsLimit)
        throw unavailable()
      const infoImage = await engine.request<{
        Os: string
        Architecture: string
        Config?: { Volumes?: object }
      }>('GET', '/images/' + encodeURIComponent(image) + '/json')
      if (
        infoImage.Os !== 'linux' ||
        !['amd64', 'arm64'].includes(infoImage.Architecture) ||
        Object.keys(infoImage.Config?.Volumes ?? {}).length
      )
        throw unavailable()
      return {
        kind: 'node',
        platform: 'linux',
        architecture: infoImage.Architecture === 'amd64' ? 'x64' : 'arm64',
        image,
      }
    })().catch((error) => {
      engineCheck = undefined
      throw error
    }))
  const remove = async (name: string) => {
    const value = await engine.request<{ Config?: Labels }>(
      'GET',
      '/containers/' + name + '/json',
      undefined,
      AbortSignal.timeout(10000),
      true,
    )
    if (!value) return false
    if (value.Config?.Labels?.[label] !== instance) throw unavailable()
    await engine.request('DELETE', '/containers/' + name + '?force=1&v=1')
    return true
  }
  async function removeVolume(volume: string) {
    const info = await engine.request<Labels>(
      'GET',
      '/volumes/' + volume,
      undefined,
      AbortSignal.timeout(10000),
      true,
    )
    if (!info) return
    if (info.Labels?.[label] !== instance) throw unavailable()
    await engine.request('DELETE', '/volumes/' + volume)
  }
  async function stageInput(volume: string, stage: string, data: Buffer, digest: string) {
    const volumeInfo = await engine.request<Labels>('POST', '/volumes/create', {
      Name: volume,
      Labels: { ...labels, [label + '.content']: digest },
    })
    if (volumeInfo.Labels?.[label] !== instance) throw unavailable()
    // Docker copies a generated archive through a stopped container. Nothing from the bundle runs here.
    await engine.request('POST', '/containers/create?name=' + stage, {
      Image: image,
      Cmd: ['true'],
      NetworkDisabled: true,
      Labels: labels,
      HostConfig: {
        NetworkMode: 'none',
        LogConfig: { Type: 'none' },
        CapDrop: ['ALL'],
        SecurityOpt: ['no-new-privileges:true'],
        Mounts: [
          { Type: 'volume', Source: volume, Target: '/bundle', VolumeOptions: { NoCopy: true } },
        ],
      },
    })
    await engine.request(
      'PUT',
      '/containers/' + stage + '/archive?path=/bundle&noOverwriteDirNonDir=1&copyUIDGID=1',
      data,
      AbortSignal.timeout(60000),
    )
    await remove(stage)
  }
  return {
    instanceId: instance,
    runtime: checkEngine,
    async open(
      value: ContainerProgram,
      ports: ExecutionPorts,
      signal: AbortSignal,
    ): Promise<RunningProgram> {
      fields(value, ['isolationKey', 'files', 'entry', 'args', 'environment'])
      programPath(value.entry)
      if (
        typeof value.isolationKey !== 'string' ||
        !/^[a-f0-9]{64}$/.test(value.isolationKey) ||
        !Array.isArray(value.args) ||
        value.args.length > 50 ||
        value.args.some((v) => typeof v !== 'string' || v.length > 1000 || v.includes('\0'))
      )
        throw invalid()
      const isolationKey = value.isolationKey
      if (
        !value.environment ||
        typeof value.environment !== 'object' ||
        Array.isArray(value.environment) ||
        Object.keys(value.environment).length > 16
      )
        throw invalid()
      const environment: Record<string, string> = {}
      for (const [key, item] of Object.entries(value.environment)) {
        environmentName(key)
        if (typeof item !== 'string' || item.length > 8192 || hasControlCharacter(item))
          throw invalid()
        environment[key] = item
      }
      const config = {
        entry: value.entry,
        args: [...value.args],
        environment,
      }
      const archive = programArchive(value.files, containerBootstrap)
      if (!value.files.some((file) => file.path === config.entry)) throw invalid()
      if (disposed || runs.size >= 16) throw unavailable()
      signal.throwIfAborted()
      const control = new AbortController(),
        lifetime = AbortSignal.timeout(60 * 60 * 1000),
        cancel = AbortSignal.any([control.signal, stop.signal, signal, lifetime]),
        name = 'teloa-exec-' + randomUUID(),
        stage = name + '-stage',
        volume = name + '-input'
      let socket: Duplex | undefined,
        closed = false,
        cleanup: Promise<void> | undefined,
        staging: Promise<void> | undefined,
        creating: Promise<{ Id: string }> | undefined,
        creationFailed = false,
        raw = Buffer.alloc(0),
        lines = Buffer.alloc(0),
        idle: ReturnType<typeof setTimeout> | undefined,
        checkTimer: ReturnType<typeof setInterval> | undefined,
        notified = false
      let readyResolve!: () => void,
        readyReject!: (error: unknown) => void,
        ready = false,
        queued = 0,
        delivery: Promise<void> = Promise.resolve()
      const started = new Promise<void>((resolve, reject) => {
        readyResolve = resolve
        readyReject = reject
      })
      void started.catch(() => {})
      const current = async () => {
        const checkSignal = AbortSignal.any([cancel, AbortSignal.timeout(15000)])
        checkSignal.throwIfAborted()
        if (disposed || closed) throw unavailable()
        let abort = () => {}
        try {
          await Promise.race([
            ports.assertCurrent(),
            new Promise<never>((_, reject) => {
              abort = () => reject(unavailable())
              checkSignal.addEventListener('abort', abort, { once: true })
              if (checkSignal.aborted) abort()
            }),
          ])
        } finally {
          checkSignal.removeEventListener('abort', abort)
        }
        checkSignal.throwIfAborted()
        if (disposed || closed) throw unavailable()
      }
      const close = (): Promise<void> => {
        if (cleanup) return cleanup
        closed = true
        clearTimeout(idle)
        clearInterval(checkTimer)
        cancel.removeEventListener('abort', onAbort)
        control.abort()
        socket?.destroy()
        readyReject(unavailable())
        if (!notified) {
          notified = true
          try {
            ports.closed()
          } catch {
            // A failing observer must not interrupt container cleanup.
          }
        }
        cleanup = Promise.allSettled([staging, creating])
          .then(async () => {
            const removed = creating ? await remove(name) : false
            if (staging) {
              await remove(stage)
              await removeVolume(volume)
            }
            if (creating && creationFailed && !removed)
              throw new ExecutorError('executor/cleanup-unverified')
            runs.delete(name)
          })
          .catch(() => {
            cleanup = undefined
            throw new ExecutorError('executor/cleanup-unverified')
          })
        return cleanup
      }
      const onAbort = () => {
        void close().catch(() => {})
      }
      const activity = () => {
        clearTimeout(idle)
        idle = setTimeout(onAbort, 5 * 60 * 1000)
        idle.unref()
      }
      const write = async (value: unknown) => {
        cancel.throwIfAborted()
        if (closed || !socket) throw unavailable()
        if (socket.writableLength > 4 * maxMessageBytes) throw unavailable()
        if (!socket.write(encode(value))) await once(socket, 'drain', { signal: cancel })
        cancel.throwIfAborted()
      }
      const frame = (chunk: Buffer) => {
        lines = Buffer.concat([lines, chunk])
        let index: number
        while ((index = lines.indexOf(10)) >= 0) {
          if (closed) return
          const line = lines.subarray(0, index)
          lines = lines.subarray(index + 1)
          if (line.length > maxMessageBytes) throw unavailable()
          const data = JSON.parse(line.toString('utf8'))
          if (data.kind === 'ready') {
            if (ready) throw unavailable()
            ready = true
            readyResolve()
          } else if (!ready) throw unavailable()
          else if (data.kind === 'message') {
            if (++queued > 32) throw unavailable()
            delivery = delivery
              .then(async () => {
                await current()
                ports.message(data.message)
              })
              .catch(onAbort)
              .finally(() => {
                queued--
              })
          } else throw unavailable()
        }
        if (lines.length > maxMessageBytes) throw unavailable()
      }
      const consume = (chunk: Buffer) => {
        if (closed) return
        try {
          raw = Buffer.concat([raw, chunk])
          while (raw.length >= 8) {
            const length = raw.readUInt32BE(4)
            if (length > maxMessageBytes || ![1, 2].includes(raw[0]!) || raw[1] || raw[2] || raw[3])
              throw unavailable()
            if (raw.length < 8 + length) break
            if (raw[0] === 1) frame(raw.subarray(8, 8 + length))
            else if (length) throw unavailable()
            raw = raw.subarray(8 + length)
          }
        } catch {
          onAbort()
        }
      }
      runs.set(name, close)
      try {
        await current()
        await checkEngine()
        await current()
        staging = stageInput(volume, stage, archive.data, archive.digest)
        await staging
        await current()
        // API 参数来自固定平台策略；既不接受 bind mount，也不把凭据写进 Env／Cmd／Labels。
        creating = engine.request<{ Id: string }>(
          'POST',
          '/containers/create?name=' + name,
          {
            Image: image,
            User: '1000:1000',
            Entrypoint: ['/usr/local/bin/node', '/bundle/.teloa-bootstrap.cjs'],
            Cmd: [],
            Healthcheck: { Test: ['NONE'] },
            WorkingDir: '/work',
            OpenStdin: true,
            StdinOnce: true,
            AttachStdin: true,
            AttachStdout: true,
            AttachStderr: true,
            Tty: false,
            NetworkDisabled: true,
            Labels: {
              ...labels,
              [label + '.content']: archive.digest,
              [label + '.identity']: isolationKey,
            },
            HostConfig: {
              NetworkMode: 'none',
              ReadonlyRootfs: true,
              Privileged: false,
              CapDrop: ['ALL'],
              SecurityOpt: ['no-new-privileges:true'],
              Memory: 256 * 1024 * 1024,
              MemorySwap: 256 * 1024 * 1024,
              NanoCpus: 1_000_000_000,
              PidsLimit: 64,
              ShmSize: 16 * 1024 * 1024,
              LogConfig: { Type: 'none' },
              RestartPolicy: { Name: 'no' },
              Mounts: [
                {
                  Type: 'volume',
                  Source: volume,
                  Target: '/bundle',
                  ReadOnly: true,
                  VolumeOptions: { NoCopy: true },
                },
              ],
              Tmpfs: {
                '/work': 'rw,noexec,nosuid,nodev,size=64m,uid=1000,gid=1000,mode=700',
                '/tmp': 'rw,noexec,nosuid,nodev,size=32m,uid=1000,gid=1000,mode=700',
              },
            },
          },
          AbortSignal.timeout(30000),
        )
        let created: { Id: string }
        try {
          created = await creating
        } catch (error) {
          creationFailed = true
          throw error
        }
        if (typeof created?.Id !== 'string' || !/^[a-f0-9]{64}$/.test(created.Id))
          throw unavailable()
        const id = created.Id
        await current()
        const attached = await engine.attach(id, cancel)
        socket = attached.socket
        socket.on('data', consume)
        socket.on('error', onAbort)
        socket.on('close', onAbort)
        cancel.addEventListener('abort', onAbort, { once: true })
        if (attached.head.length) consume(attached.head)
        await current()
        await engine.request('POST', '/containers/' + id + '/start', undefined, cancel)
        await current()
        await write({ kind: 'init', ...config })
        const startTimeout = setTimeout(() => readyReject(unavailable()), 15000)
        try {
          await started
          await current()
        } finally {
          clearTimeout(startTimeout)
        }
        activity()
        let checking = false
        checkTimer = setInterval(() => {
          if (checking) return
          checking = true
          void current()
            .catch(onAbort)
            .finally(() => {
              checking = false
            })
        }, 15000)
        checkTimer.unref()
        return {
          containerId: id,
          get closed() {
            return closed
          },
          send: async (message: unknown) => {
            try {
              await current()
              activity()
              await write({ kind: 'message', message })
            } catch {
              await close()
              throw unavailable()
            }
          },
          close,
        }
      } catch (error) {
        await close()
        if (error instanceof ExecutorError) throw error
        throw unavailable()
      }
    },
    async dispose() {
      disposed = true
      stop.abort()
      const results = await Promise.allSettled([...runs.values()].map((close) => close()))
      if (results.some((result) => result.status === 'rejected')) throw unavailable()
    },
  }
}
