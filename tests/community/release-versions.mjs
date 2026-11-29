import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { createHash } from 'node:crypto'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { promisify } from 'node:util'
import { until } from './compose-project.mjs'

const run = promisify(execFile)
export async function readRelease(args) {
  const { stdout } = await run('pnpm', ['--silent', 'community:versions', ...args])
  return JSON.parse(stdout)
}
const manifest = async (role) =>
  JSON.parse(
    await readFile(
      new URL('../../packages/teloa/' + role + '/package.json', import.meta.url),
      'utf8',
    ),
  )

export async function verifyRelease({ args, installed, mode, base, get, evidence }) {
  const report = installed ?? (await readRelease(args))
  const { platform, node, worker } = report.components
  const { platform: live, targets } = await until(
    () => get('/api/deployment/components'),
    (status) =>
      status.targets.some((entry) => !entry.teamId && entry.online && entry.observation?.current),
    'paired private Node reporting its installed DSH',
  )
  const peer = targets.find((entry) => !entry.teamId && entry.online && entry.observation?.current)
    .observation.components
  const { manualFeedback, ...release } = await get('/api/deployment/release')
  assert.equal(typeof manualFeedback, 'boolean')
  assert.deepEqual(release, {
    version: report.version,
    edition: report.edition,
  })
  assert.equal(report.mode, mode)
  for (const [role, component] of Object.entries(report.components)) {
    assert.equal(component.version, (await manifest(role)).version)
    assert.match(component.codeSha256, /^[a-f0-9]{64}$/)
    assert.equal(component.runtime.os, mode === 'compose' ? 'linux' : process.platform)
  }
  assert.equal(platform.version, live.version)
  assert.deepEqual(platform.framework, live.framework)
  assert.equal(platform.framework.version, (await manifest('platform')).dependencies.cordis)
  assert.equal(platform.workbench.version, (await manifest('workbench')).version)
  assert.equal(node.version, peer.nodeVersion)
  assert.deepEqual(node.engine, peer.runtime.engine)
  assert.deepEqual({ name: node.adapter.name, version: node.adapter.version }, peer.runtime.adapter)
  const adapter = await manifest('node-dsh-adapter')
  assert.equal(node.engine.version, adapter.dependencies['@deepseek-ai/dsh'])
  assert.equal(node.framework.version, adapter.dependencies['@deepseek-ai/cordis'])
  assert.equal(platform.protocol.wire, node.protocol.wire)
  // All three programs in the default release were built from the same source package.
  const workerPlatform = worker.libraries.find((library) => library.name === platform.name)
  assert.deepEqual(workerPlatform, {
    name: platform.name,
    version: platform.version,
    codeSha256: platform.codeSha256,
    libraries: platform.libraries,
  })
  for (const component of [platform, worker, node, node.adapter]) {
    const declared = (await manifest(component.name.slice('@teloa/'.length))).dependencies ?? {}
    assert.deepEqual(
      component.libraries.map((library) => library.name),
      Object.keys(declared)
        .filter((name) => name.startsWith('@teloa/'))
        .sort(),
    )
    for (const library of component.libraries) {
      const shared = platform.libraries.find((other) => other.name === library.name)
      if (shared) assert.deepEqual(library, shared)
    }
  }
  const dependencies = (await manifest('worker')).dependencies
  for (const [name, version] of Object.entries(worker.temporal))
    assert.equal(version, dependencies['@temporalio/' + name])
  assert.equal(report.temporalServer, '1.32.2')
  assert.match(report.databases.postgres, /^16\.15(?:\s|$)/)
  assert.equal(report.databases.business, platform.businessSchema)
  assert.equal(report.databases.temporal.current, '1.19')
  assert.equal(report.databases.visibility.current, '1.14')
  assert.equal(report.databases.nodeJournal, 5)
  const served = await fetch(base + '/')
  assert.equal(served.status, 200)
  assert.equal(
    createHash('sha256')
      .update(Buffer.from(await served.arrayBuffer()))
      .digest('hex'),
    platform.workbench.indexSha256,
  )
  assert.match(platform.workbench.assetsSha256, /^[a-f0-9]{64}$/)
  const imageKeys =
    mode === 'native'
      ? ['database', 'temporal', 'schemaInstaller']
      : ['platform', 'worker', 'node', 'database', 'temporal', 'schemaInstaller']
  assert.deepEqual(Object.keys(report.images).sort(), imageKeys.sort())
  for (const id of Object.values(report.images)) assert.match(id, /^sha256:[0-9a-f]{64}$/)
  assert.equal(report.launcher.name, mode === 'native' ? 'pnpm' : 'docker compose')
  if (evidence) {
    await mkdir(evidence, { recursive: true })
    await writeFile(
      join(evidence, 'release-' + mode + '.json'),
      JSON.stringify(report, null, 2) + '\n',
    )
  }
  return report
}
