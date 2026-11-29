import assert from 'node:assert/strict'
import { mkdtemp, mkdir, rename, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { componentDigest, inspectComponent } from '../../deploy/community/release/components.mjs'
import {
  compareComposeInstallations,
  compareReleaseModes,
  workerFingerprint,
} from '../../tests/community/compare-release-modes.mjs'

test('a second Compose host may change Docker versions but must run the same programs and schemas', () => {
  const local = {
    mode: 'compose',
    format: 1,
    edition: 'community',
    version: '1.0.0',
    components: { worker: { codeSha256: 'release-worker' } },
    databases: { business: 10, nodeJournal: 5 },
    temporalServer: '1.32.2',
    dockerEngine: '28',
  }
  const server = { ...structuredClone(local), dockerEngine: '29' }
  compareComposeInstallations(local, server)
  server.components.worker.codeSha256 = 'previous-worker'
  assert.throws(() => compareComposeInstallations(local, server), /differs.*components/)
  server.components = structuredClone(local.components)
  server.databases.nodeJournal -= 1
  assert.throws(() => compareComposeInstallations(local, server), /differs.*databases/)
  assert.throws(() => compareComposeInstallations({}, {}))
})

test('the Worker receipt follows installed Teloa libraries through its platform package', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'teloa-worker-release-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  async function install(directory, name, dependencies = {}) {
    await mkdir(join(directory, 'lib'), { recursive: true })
    await writeFile(
      join(directory, 'package.json'),
      JSON.stringify({ name, version: '1.0.0', dependencies, files: ['lib'] }),
    )
    await writeFile(join(directory, 'lib', 'index.js'), 'export const revision = 1\n')
  }
  await install(dir, '@teloa/worker', { '@teloa/platform': '1.0.0' })
  for (const name of ['client', 'worker', 'workflow'])
    await install(join(dir, 'node_modules/@temporalio', name), '@temporalio/' + name)
  const platform = join(dir, 'node_modules/@teloa/platform')
  const protocol = join(platform, 'node_modules/@teloa/protocol')
  await install(platform, '@teloa/platform', { '@teloa/protocol': '1.0.0' })
  await install(protocol, '@teloa/protocol')
  const receipt = () => inspectComponent('worker', dir)
  const first = receipt()
  // Identical package content may be hoisted into a different directory in the container.
  const hoisted = join(dir, 'node_modules/@teloa/protocol')
  await rename(protocol, hoisted)
  assert.deepEqual(receipt(), first)
  await writeFile(join(hoisted, 'lib/index.js'), 'export const revision = 2\n')
  const changed = receipt()
  assert.equal(changed.codeSha256, first.codeSha256)
  assert.notEqual(componentDigest(changed), componentDigest(first))
})

test('release comparison preserves the raw reports and disregards only a final workflow debug map', async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'teloa-release-comparison-'))
  t.after(() => rm(root, { recursive: true, force: true }))
  async function sample(mode) {
    const directory = join(root, mode)
    await mkdir(directory)
    const map = { version: 3, sources: [mode + '/workflows.js'], mappings: 'AAAA' }
    const comment =
      '//# sourceMappingURL=data:application/json;charset=utf-8;base64,' +
      Buffer.from(JSON.stringify(map)).toString('base64')
    const bundle = join(directory, 'workflow-bundle.cjs')
    const content = 'const budget = 2\n' + comment
    await writeFile(bundle, content)
    await writeFile(join(directory, 'server.js'), 'const workflow = "accepted"')
    const files = await workerFingerprint(directory)
    const report = {
      mode,
      format: 'v1',
      edition: 'community',
      version: '1',
      databases: { business: 1 },
      temporalServer: '1',
      components: {
        platform: { runtime: { os: mode }, workbench: { assetsSha256: 'same' } },
        node: { runtime: { os: mode }, adapter: { version: '1' } },
        worker: { runtime: { os: mode }, codeSha256: files.raw, temporal: { worker: '1' } },
      },
    }
    return { directory, bundle, content, files, report }
  }
  const native = await sample('native'),
    compose = await sample('compose')
  const compare = (files = compose.files) =>
    compareReleaseModes(native.report, compose.report, native.files, files)
  assert.notEqual(native.files.raw, compose.files.raw)
  compare()
  compose.report.components.worker.codeSha256 = native.files.raw
  assert.throws(() => compare(), /belongs to this installation/)
  compose.report.components.worker.codeSha256 = compose.files.raw
  compose.report.components.platform.workbench.assetsSha256 = 'different'
  assert.throws(() => compare(), /platform component differs/)
  compose.report.components.platform.workbench.assetsSha256 = 'same'
  for (const changed of [
    compose.content.replace('budget = 2', 'budget = 3'),
    compose.content + '\nconst changed = true',
  ]) {
    await writeFile(compose.bundle, changed)
    const files = await workerFingerprint(compose.directory)
    compose.report.components.worker.codeSha256 = files.raw
    assert.throws(() => compare(files), /Worker program files differ/)
  }
  await writeFile(compose.bundle, compose.content)
  await writeFile(join(compose.directory, 'server.js'), 'const workflow = "changed"')
  const files = await workerFingerprint(compose.directory)
  compose.report.components.worker.codeSha256 = files.raw
  assert.throws(() => compare(files), /Worker program files differ/)
})
