import { DockerEngine } from './docker.ts'
import { unavailable } from './protocol.ts'

/** Docker copies only caller-generated ordinary files through a stopped staging container. */
export async function stageVolumeFiles(
  engine: DockerEngine,
  options: {
    image: string
    volume: string
    stage: string
    labels: Record<string, string>
    target: string
    data: Buffer
  },
) {
  const { image, volume, stage, labels, target, data } = options
  const found = await engine.request<{ Labels?: Record<string, string> }>(
    'POST',
    '/volumes/create',
    { Name: volume, Labels: labels },
  )
  if (Object.entries(labels).some(([key, value]) => found.Labels?.[key] !== value))
    throw unavailable()
  await engine.request('POST', '/containers/create?name=' + stage, {
    Image: image,
    Entrypoint: ['/usr/bin/true'],
    Cmd: [],
    NetworkDisabled: true,
    Labels: labels,
    HostConfig: {
      NetworkMode: 'none',
      LogConfig: { Type: 'none' },
      CapDrop: ['ALL'],
      SecurityOpt: ['no-new-privileges:true'],
      Mounts: [{ Type: 'volume', Source: volume, Target: target, VolumeOptions: { NoCopy: true } }],
    },
  })
  await engine.request(
    'PUT',
    '/containers/' +
      stage +
      '/archive?path=' +
      encodeURIComponent(target) +
      '&noOverwriteDirNonDir=1&copyUIDGID=1',
    data,
    AbortSignal.timeout(60000),
  )
}
