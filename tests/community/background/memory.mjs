import { setTimeout as delay } from 'node:timers/promises'
function bytes(value) {
  const match = /^([\d.]+)(B|KiB|MiB|GiB|kB|MB|GB)$/.exec(value)
  if (!match) throw new Error('Unknown Docker memory unit: ' + value)
  return Math.round(
    Number(match[1]) *
      { B: 1, KiB: 1024, MiB: 1024 ** 2, GiB: 1024 ** 3, kB: 1000, MB: 1e6, GB: 1e9 }[match[2]],
  )
}
export async function watchMemory(
  deployment,
  {
    services: composeServices = [
      'platform',
      'database',
      'temporal',
      'worker',
      'assistant',
      'test-target',
    ],
    teamContainers = {},
    model = 'external when requested',
  } = {},
) {
  const { compose, docker } = deployment
  const services = [...composeServices, ...Object.keys(teamContainers)]
  const ids = await Promise.all(
    services.map((s) =>
      s in teamContainers
        ? docker(['inspect', '--format', '{{.Id}}', teamContainers[s]])
        : compose(['ps', '-q', s]),
    ),
  )
  for (const [index, id] of ids.entries())
    if (!/^[a-f\d]{12,64}$/.test(id))
      throw new Error('Expected a running ' + services[index] + ' container before memory sampling')
  const samples = []
  let stage = 'idle',
    stopped = false,
    samplingError
  const loop = (async () => {
    while (!stopped) {
      const label = stage,
        time = new Date().toISOString()
      const out = await docker([
        'stats',
        '--no-stream',
        '--format',
        '{{.ID}} {{.MemUsage}}',
        ...ids,
      ])
      const sample = {}
      for (const line of out.split('\n')) {
        const [id, memory] = line.split(' ')
        const index = ids.findIndex((full) => full.startsWith(id))
        if (index >= 0) sample[services[index]] = bytes(memory)
      }
      // An intentionally stopped service contributes zero only once Docker omits it or reports 0 B.
      for (const s of services) sample[s] ??= 0
      samples.push({
        time,
        stage: label,
        bytes: sample,
        total: services.filter((s) => s !== 'test-target').reduce((n, s) => n + sample[s], 0),
      })
      if (!stopped) await delay(300)
    }
  })()
  void loop.catch((error) => {
    samplingError = error
  })
  return {
    setStage(value) {
      stage = value
    },
    get samples() {
      if (samplingError) throw samplingError
      return samples
    },
    async stop() {
      stopped = true
      await loop
      const system = JSON.parse(
        await docker([
          'info',
          '--format',
          '{"architecture":{{json .Architecture}},"cpus":{{.NCPU}},"memoryBytes":{{.MemTotal}},"system":{{json .OSType}}}',
        ]),
      )
      return {
        system,
        source: 'docker stats --no-stream; bytes; one snapshot across services',
        interval: 'one Docker statistics sample followed by 300 ms',
        teamEnvironments: Object.keys(teamContainers).length,
        model,
        excluded: [
          ...(services.includes('test-target') ? ['test-target'] : []),
          'test browser and host verification process',
        ],
        samples,
      }
    },
  }
}
