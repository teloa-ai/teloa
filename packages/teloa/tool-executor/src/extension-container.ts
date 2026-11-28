import { randomUUID } from 'node:crypto'
import type { ExtensionHostSelection } from '@teloa/protocol'
import { canonicalJson, sha256 } from '@teloa/protocol/node'
import { programArchive } from './archive.ts'
import { DockerEngine } from './docker.ts'
import { unavailable } from './protocol.ts'
import { stageVolumeFiles } from './volume-files.ts'

const ownerLabel = 'ai.teloa.extension.installation'
const runLabel = 'ai.teloa.extension.run'
const scopeLabel = 'ai.teloa.extension.scope'
const roleLabel = 'ai.teloa.extension.role'
type Labels = Record<string, string>
type Inspection = { Id: string; Config?: { Labels?: Labels }; State?: { Status?: string } }

export interface ExtensionSandboxOptions {
  socketPath: string
  imageId: string
  installationId: string
}

/** Docker resources belong to this installation, exact team edition and one controller run. */
export function extensionContainer(
  options: ExtensionSandboxOptions,
  target: ExtensionHostSelection,
) {
  const { imageId, installationId } = options
  const engine = new DockerEngine(options.socketPath)
  const scope = sha256(canonicalJson([installationId, target]))
  const name = 'teloa-extension-' + scope
  const state = name + '-state'
  const run = randomUUID()
  const input = 'teloa-extension-' + run + '-input'
  const stage = 'teloa-extension-' + run + '-stage'
  const scoped = { [ownerLabel]: installationId, [scopeLabel]: scope }
  const labels = (role: string) => ({ ...scoped, [runLabel]: run, [roleLabel]: role })
  let id: string | undefined
  function owns(found: Labels | undefined, runId: string, role: 'host' | 'input') {
    return (
      found?.[ownerLabel] === installationId &&
      found[scopeLabel] === scope &&
      found[runLabel] === runId &&
      found[roleLabel] === role
    )
  }
  async function inspect(ref: string) {
    return engine.request<Inspection>(
      'GET',
      '/containers/' + ref + '/json',
      undefined,
      AbortSignal.timeout(10000),
      true,
    )
  }
  async function remove(ref: string, role: 'host' | 'input', runId: string) {
    const item = await inspect(ref)
    if (item && owns(item.Config?.Labels, runId, role)) {
      await engine.request(
        'DELETE',
        '/containers/' + item.Id + '?force=1&v=1',
        undefined,
        AbortSignal.timeout(15000),
        true,
      )
    }
  }
  async function removeInput(runId: string) {
    const volume = 'teloa-extension-' + runId + '-input'
    const info = await engine.request<{ Labels?: Labels }>(
      'GET',
      '/volumes/' + volume,
      undefined,
      AbortSignal.timeout(10000),
      true,
    )
    if (info && owns(info.Labels, runId, 'input')) {
      await engine.request(
        'DELETE',
        '/volumes/' + volume,
        undefined,
        AbortSignal.timeout(15000),
        true,
      )
    }
  }
  async function prepare(bytes: Buffer) {
    const image = await engine.request<{
      Os: string
      Config?: { Labels?: Labels; Volumes?: object }
    }>('GET', '/images/' + encodeURIComponent(imageId) + '/json')
    const system = await engine.request<{
      OSType: string
      MemoryLimit: boolean
      CpuCfsQuota: boolean
      PidsLimit: boolean
    }>('GET', '/info')
    if (
      system.OSType !== 'linux' ||
      !system.MemoryLimit ||
      !system.CpuCfsQuota ||
      !system.PidsLimit ||
      image.Os !== 'linux' ||
      image.Config?.Labels?.['ai.teloa.extension-host.protocol'] !== '1' ||
      Object.keys(image.Config?.Volumes ?? {}).length
    )
      throw unavailable()

    const existing = await inspect(name)
    if (existing) {
      const oldRun = existing.Config?.Labels?.[runLabel]
      if (
        !oldRun ||
        !/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/.test(oldRun) ||
        !owns(existing.Config?.Labels, oldRun, 'host') ||
        !['exited', 'dead'].includes(existing.State?.Status ?? '')
      )
        throw unavailable()
      // Only retire the exact stopped container; a simultaneous opener can already own its name.
      await engine.request(
        'DELETE',
        '/containers/' + existing.Id + '?v=1',
        undefined,
        AbortSignal.timeout(10000),
        true,
      )
      await removeInput(oldRun)
    }
    const stateLabels = { ...scoped, [roleLabel]: 'state' }
    const durable = await engine.request<{ Labels?: Labels }>('POST', '/volumes/create', {
      Name: state,
      Labels: stateLabels,
    })
    if (Object.entries(stateLabels).some(([k, v]) => durable.Labels?.[k] !== v)) throw unavailable()
    const files = programArchive([
      { path: 'bundle.tgz', content: bytes },
      { path: 'selection.json', content: Buffer.from(canonicalJson(target)) },
    ])
    await stageVolumeFiles(engine, {
      image: imageId,
      volume: input,
      stage,
      labels: labels('input'),
      target: '/run/teloa/extension',
      data: files.data,
    })

    await remove(stage, 'input', run)
  }
  async function create(restore: boolean, hotReload: boolean) {
    const created = await engine.request<{ Id: string }>(
      'POST',
      '/containers/create?name=' + name,
      {
        Image: imageId,
        User: '1000:1000',
        Entrypoint: ['/usr/local/bin/node', '/opt/teloa/node/lib/extension-host.mjs'],
        Cmd: [],
        Env: [
          'TELOA_EXTENSION_HOT_RELOAD=' + Number(hotReload),
          'TELOA_EXTENSION_RESTORE=' + Number(restore),
        ],
        OpenStdin: true,
        StdinOnce: true,
        AttachStdin: true,
        AttachStdout: true,
        AttachStderr: false,
        Tty: false,
        NetworkDisabled: true,
        Healthcheck: { Test: ['NONE'] },
        Labels: labels('host'),
        HostConfig: {
          NetworkMode: 'none',
          ReadonlyRootfs: true,
          Privileged: false,
          CapDrop: ['ALL'],
          SecurityOpt: ['no-new-privileges:true'],
          PidsLimit: 96,
          Memory: 512 * 1024 * 1024,
          MemorySwap: 512 * 1024 * 1024,
          NanoCpus: 1000000000,
          LogConfig: { Type: 'none' },
          RestartPolicy: { Name: 'no' },
          Tmpfs: { '/tmp': 'rw,noexec,nosuid,nodev,size=192m,uid=1000,gid=1000,mode=700' },
          Mounts: [
            {
              Type: 'volume',
              Source: input,
              Target: '/run/teloa/extension',
              ReadOnly: true,
              VolumeOptions: { NoCopy: true },
            },
            { Type: 'volume', Source: state, Target: '/var/lib/teloa/extension' },
          ],
        },
      },
    )
    if (!/^[a-f0-9]{64}$/.test(created.Id)) throw unavailable()

    id = created.Id
    return id
  }
  return {
    prepare,
    create,
    // An extension may emit diagnostics during activation and disposal. Only stdout carries host replies.
    attach: (ref: string, signal: AbortSignal) => engine.attach(ref, signal, 'stdout'),
    start: (ref: string, signal: AbortSignal) =>
      engine.request('POST', '/containers/' + ref + '/start', undefined, signal),
    async release() {
      await Promise.all([remove(id ?? name, 'host', run), remove(stage, 'input', run)])
      await removeInput(run)
    },
  }
}
