import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, relative, resolve } from 'node:path'
import test from 'node:test'
import { parsers } from 'prettier/plugins/markdown'
import { parse } from 'yaml'
import { isolateWorkspace } from '../../deploy/community/isolate-build.cjs'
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
  const second = JSON.parse(
    execFileSync(
      process.execPath,
      [
        join(repository, 'scripts/release/community-package.mjs'),
        '--output',
        join(area, 'second.tar.gz'),
      ],
      {
        encoding: 'utf8',
        env: {
          ...process.env,
          GIT_CONFIG_COUNT: '1',
          GIT_CONFIG_KEY_0: 'tar.umask',
          GIT_CONFIG_VALUE_0: '0077',
        },
      },
    ),
  )
  assert.equal(first.sourceCommit, second.sourceCommit)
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
  const startupScript = `teloa-community-${manifest.version}/deploy/community/initialize-postgres.sh`
  assert.match(
    execFileSync('tar', ['-tvzf', second.archive, startupScript], { encoding: 'utf8' }),
    /^-rwxrwxr-x/u,
  )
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
  const sourceRoot = JSON.parse(
    execFileSync('git', ['-C', checkout, 'show', manifest.sourceCommit + ':package.json']),
  )
  assert.equal(root.scripts.build, sourceRoot.scripts.build)
  assert.equal(root.scripts['build:community-native'], sourceRoot.scripts['build:community-native'])
  assert.deepEqual(Object.keys(root.devDependencies), ['typescript'])
  assert.match(root.scripts['community:start'], /deploy\/community\/native\.mjs start/)
  assert.deepEqual(parse(file('compose.yaml').toString()), {
    name: parse(file('deploy/community/compose.yaml').toString()).name,
    include: ['deploy/community/compose.yaml'],
  })
  assert.ok(file('deploy/community/prepare-team-environment.mjs').byteLength > 0)
  for (const path of [
    'deploy/community/prepare-extension-image.mjs',
    'deploy/community/extension-host.mjs',
    'packages/teloa/node-dsh-adapter/src/extension-host.ts',
    'packages/teloa/platform/src/domains/extensions',
    'packages/teloa/tool-executor/src/extension-sandbox.ts',
    'deploy/community/recovery/extension-state.mjs',
  ]) {
    assert.equal(existsSync(join(extracted, path)), false, path)
  }
  assert.doesNotMatch(file('deploy/community/Node.Dockerfile').toString(), /extension-host/)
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
  const recoveryGuide = 'docs/deployment/backup-and-recovery.md'
  assert.ok(
    file('INSTALL.md').includes(recoveryGuide),
    'the installer directs operators to the recovery guide',
  )
  assert.deepEqual(
    file(recoveryGuide),
    execFileSync('git', ['-C', checkout, 'show', manifest.sourceCommit + ':' + recoveryGuide]),
  )
  const pairingGuide = 'docs/deployment/pair-a-computer.md'
  assert.ok(file('INSTALL.md').includes(pairingGuide))
  assert.deepEqual(
    file(pairingGuide),
    execFileSync('git', ['-C', checkout, 'show', manifest.sourceCommit + ':' + pairingGuide]),
  )
  for (const guide of [
    'INSTALL.md',
    recoveryGuide,
    pairingGuide,
    'docs/deployment/container-executor.md',
  ]) {
    const tree = parsers.markdown.parse(file(guide).toString(), { proseWrap: 'preserve' })
    function checkLinks(node) {
      if (['link', 'image', 'definition'].includes(node.type)) {
        const path = node.url.split(/[?#]/u)[0]
        if (path && !/^[a-z][a-z\d+.-]*:/iu.test(path)) {
          const target = resolve(extracted, dirname(guide), decodeURIComponent(path))
          assert.ok(
            !relative(extracted, target).startsWith('..') && existsSync(target),
            guide + ' -> ' + node.url,
          )
        }
      }
      node.children?.forEach(checkLinks)
    }
    checkLinks(tree)
  }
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
  // Reproduce each image's manifest-only install step from the archive itself.
  for (const [image, dependency] of [
    ['Node', '@deepseek-ai/dsh'],
    ['Worker', '@temporalio/worker'],
    ['Platform', '@fortune-sheet/react'],
    ['Executor', '@modelcontextprotocol/sdk'],
  ]) {
    const stage = join(area, image)
    mkdirSync(stage)
    const recipe = file('deploy/community/' + image + '.Dockerfile').toString()
    const manifests = Array.from(
      recipe.matchAll(/^COPY (packages\/teloa\/[^/]+\/package\.json) /gm),
      (match) => match[1],
    )
    assert.ok(manifests.length > 0, image)
    for (const path of ['package.json', 'pnpm-workspace.yaml', 'pnpm-lock.yaml', ...manifests]) {
      mkdirSync(dirname(join(stage, path)), { recursive: true })
      copyFileSync(join(extracted, path), join(stage, path))
    }
    isolateWorkspace(stage)
    const isolated = parse(readFileSync(join(stage, 'pnpm-lock.yaml'), 'utf8'))
    const hasPackage = (name) =>
      Object.keys(isolated.packages).some((key) => key.startsWith(name + '@'))
    assert.ok(hasPackage(dependency), image + ' retains its runtime dependencies')
    assert.equal(
      hasPackage('@fortune-sheet/react'),
      image === 'Platform',
      image + ' spreadsheet dependency',
    )
    assert.equal(hasPackage('@deepseek-ai/dsh'), image === 'Node', image + ' DSH dependency')
    assert.ok(Object.keys(isolated.snapshots).length < Object.keys(lock.snapshots).length, image)
    for (const [id, value] of Object.entries(isolated.snapshots))
      assert.deepEqual(value, lock.snapshots[id])
    for (const [id, value] of Object.entries(isolated.packages))
      assert.deepEqual(value, lock.packages[id])
  }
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
