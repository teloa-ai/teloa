import { execFileSync, spawnSync } from 'node:child_process'
import { isolateWorkspace } from '../../deploy/community/isolate-build.cjs'
import { cp, mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, relative } from 'node:path'

const temporary = await mkdtemp(join(tmpdir(), 'teloa-offline-node-'))
const manifest = JSON.parse(await readFile('package.json', 'utf8'))
const env = Object.fromEntries(
  Object.entries(process.env).filter(
    ([name]) =>
      [
        'PATH',
        'HOME',
        'USERPROFILE',
        'TMPDIR',
        'TEMP',
        'TMP',
        'SystemRoot',
        'PNPM_HOME',
        'XDG_DATA_HOME',
        'XDG_CACHE_HOME',
      ].includes(name) ||
      name.startsWith('DOCKER_') ||
      name.startsWith('TESTCONTAINERS_'),
  ),
)
env.CI = 'true'
function run(command, args) {
  const result = spawnSync(command, args, { cwd: temporary, env, stdio: 'inherit' })
  if (result.error) throw result.error
  if (result.status !== 0)
    throw new Error(command + ' failed with ' + (result.status ?? result.signal))
}
try {
  await writeFile(
    join(temporary, 'package.json'),
    JSON.stringify({
      name: 'teloa-offline-verification',
      private: true,
      type: 'module',
      packageManager: manifest.packageManager,
      dependencies: {
        '@testcontainers/postgresql': manifest.devDependencies['@testcontainers/postgresql'],
      },
    }),
  )
  for (const file of ['pnpm-workspace.yaml', 'pnpm-lock.yaml'])
    await cp(file, join(temporary, file))
  const packages = JSON.parse(
    execFileSync(
      'pnpm',
      [
        '--filter',
        '@teloa/platform...',
        '--filter',
        '@teloa/node...',
        'list',
        '--depth',
        '-1',
        '--json',
      ],
      { encoding: 'utf8' },
    ),
  )
  const filters = []
  for (const descriptor of packages) {
    const folder = relative(process.cwd(), descriptor.path)
    if (!folder.startsWith('packages/teloa/'))
      throw Error('Unexpected verification package ' + folder)
    const dest = join(temporary, folder)
    await mkdir(dest, { recursive: true })
    await cp(join(folder, 'package.json'), join(dest, 'package.json'))
    // pnpm must resolve the optional workspace reference even when installing without DSH.
    if (descriptor.name === '@teloa/node-dsh-adapter') continue
    const release = JSON.parse(await readFile(join(folder, 'package.json'), 'utf8'))
    for (const file of release.files)
      await cp(join(folder, file), join(dest, file), { recursive: true })
    filters.push('--filter', descriptor.name)
  }
  await mkdir(join(temporary, 'tests/community'), { recursive: true })
  await cp('team-packages', join(temporary, 'team-packages'), { recursive: true })
  await mkdir(join(temporary, 'tests/community/background'), { recursive: true })
  for (const file of [
    'node-recovery.test.mjs',
    'node-collection.test.mjs',
    'file-transfer.test.mjs',
    'business-fixture.mjs',
    'database-fixture.mjs',
    'scripted-background.test.mjs',
    'protocol-fixture.mjs',
    'compose-project.mjs',
    'scripted-node.mjs',
    'background/target.mjs',
  ]) {
    const path = 'tests/community/' + file
    await cp(path, join(temporary, path))
  }
  // Use the populated pnpm store and the runtime files from the selected release packages.
  isolateWorkspace(temporary, { emptyRoot: false })
  // On a separate filesystem pnpm would otherwise select an empty store next to the fixture.
  const store = execFileSync('pnpm', ['store', 'path'], { encoding: 'utf8' }).trim()
  run('pnpm', [
    '--filter',
    'teloa-offline-verification',
    ...filters,
    'install',
    '--store-dir',
    store,
    '--offline',
    '--prod',
    '--no-optional',
    '--no-frozen-lockfile',
  ])
  const installed = await readdir(join(temporary, 'node_modules/.pnpm'))
  if (installed.some((name) => name.startsWith('@deepseek-ai+') || name.startsWith('dsh-context@')))
    throw new Error('DSH entered the offline verification environment')
  console.log('Verified isolated Node protocol environment without DSH or model credentials')
  run(process.execPath, [
    '--test',
    'tests/community/node-recovery.test.mjs',
    'tests/community/node-collection.test.mjs',
    'tests/community/file-transfer.test.mjs',
    'tests/community/scripted-background.test.mjs',
  ])
} finally {
  await rm(temporary, { recursive: true, force: true })
}
