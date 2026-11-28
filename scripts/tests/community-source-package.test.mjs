import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { parse } from 'yaml'
import { communityLock } from '../release/community-lock.mjs'
import { packCommunity } from '../release/community-package.mjs'

test('a package preserves the selected Git tree, operator entry points and exact dependency graph', (t) => {
  const area = mkdtempSync(join(tmpdir(), 'teloa-package-test-'))
  t.after(() => rmSync(area, { recursive: true, force: true }))
  const checkout = join(area, 'checkout')
  const repository = execFileSync('git', ['rev-parse', '--show-toplevel'], {
    encoding: 'utf8',
  }).trim()
  execFileSync('git', ['clone', '--quiet', '--shared', '--no-checkout', repository, checkout])
  mkdirSync(join(checkout, 'team-packages'))
  writeFileSync(join(checkout, 'team-packages/local-only.txt'), 'untracked rehearsal')
  writeFileSync(join(checkout, 'package.json'), 'uncommitted edit')
  const first = packCommunity(checkout, join(area, 'first.tar.gz'))
  const second = packCommunity(checkout, join(area, 'second.tar.gz'))
  assert.equal(first.sha256, second.sha256)
  assert.throws(() => packCommunity(checkout, first.archive), { code: 'EEXIST' })
  assert.equal(createHash('sha256').update(readFileSync(first.archive)).digest('hex'), first.sha256)
  const extracted = join(area, 'installed')
  mkdirSync(extracted)
  execFileSync('tar', ['-xzf', first.archive, '-C', extracted, '--strip-components=1'])
  // Resolve the build configuration from the delivered source before installing dependencies.
  execFileSync(process.execPath, ['scripts/architecture/workbench.vite.mjs'], { cwd: extracted })
  const file = (path) => readFileSync(join(extracted, path))
  const manifest = JSON.parse(file('release-manifest.json'))
  assert.equal(
    manifest.sourceCommit,
    execFileSync('git', ['-C', checkout, 'rev-parse', 'HEAD'], { encoding: 'utf8' }).trim(),
  )
  assert.equal(
    manifest.lockSha256,
    createHash('sha256').update(file('pnpm-lock.yaml')).digest('hex'),
  )
  assert.equal(
    manifest.teamCatalogSha256,
    createHash('sha256').update(file('team-packages/index.json')).digest('hex'),
  )
  assert.equal(
    manifest.dsh,
    JSON.parse(file('packages/teloa/node-dsh-adapter/package.json')).dependencies[
      '@deepseek-ai/dsh'
    ],
  )
  const root = JSON.parse(file('package.json'))
  assert.equal(root.version, manifest.version)
  assert.deepEqual(Object.keys(root.devDependencies), ['typescript'])
  assert.match(root.scripts['community:start'], /deploy\/community\/native\.mjs start/)
  assert.equal(root.scripts['release:pack'], undefined)
  assert.deepEqual(readdirSync(join(extracted, 'packages')), ['teloa'])
  assert.deepEqual(readdirSync(join(extracted, 'packages/teloa')).sort(), [
    'node',
    'node-dsh-adapter',
    'platform',
    'protocol',
    'sdk',
    'source-http',
    'tool-executor',
    'workbench',
    'worker',
  ])
  assert.match(file('INSTALL.md').toString(), /community:setup-code/)
  assert.ok(file('docs/deployment/container-executor.md').includes('--executor-ipc'))
  assert.ok(file('deploy/community/Executor.Dockerfile').includes('@teloa/tool-executor'))
  assert.ok(file('LICENSE').byteLength > 0)
  const soc = JSON.parse(file('team-packages/index.json')).teams.find(
    (team) => team.key === 'security-operations' && team.exampleDigest && !team.archived,
  )
  assert.ok(soc)
  assert.ok(
    file(join('team-packages/teams', soc.source, soc.key, soc.version, 'example.json')).byteLength >
      0,
  )
  for (const path of ['team-packages/local-only.txt', '.git', '.runtime', '.env', 'node_modules'])
    assert.equal(existsSync(join(extracted, path)), false, path)
  const lock = parse(file('pnpm-lock.yaml').toString())
  const original = parse(
    execFileSync('git', ['-C', checkout, 'show', 'HEAD:pnpm-lock.yaml'], {
      maxBuffer: 4 * 1024 * 1024,
      encoding: 'utf8',
    }),
  )
  assert.deepEqual(
    Object.keys(lock.importers).sort(),
    ['.', ...manifest.components.map(({ directory }) => directory)].sort(),
  )
  assert.deepEqual(
    lock.importers['packages/teloa/worker'],
    original.importers['packages/teloa/worker'],
  )
  for (const [key, record] of Object.entries(lock.packages))
    assert.deepEqual(record, original.packages[key])
  for (const [key, record] of Object.entries(lock.snapshots))
    assert.deepEqual(record, original.snapshots[key])
  assert.ok(Object.keys(lock.snapshots).length < Object.keys(original.snapshots).length)
})

test('a workspace edge leaving the packaged components fails before issuing an archive', () => {
  const lock = {
    lockfileVersion: '9.0',
    importers: {
      '.': {},
      'packages/teloa/platform': { dependencies: { previous: { version: 'link:../../previous' } } },
    },
    packages: {},
    snapshots: {},
  }
  assert.throws(() => communityLock(lock, ['packages/teloa/platform'], {}), /outside the release/)
})
