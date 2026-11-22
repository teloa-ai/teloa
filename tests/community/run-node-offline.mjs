import { spawnSync } from 'node:child_process'
import { cp, mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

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
  for (const name of ['platform', 'protocol', 'source-http', 'node']) {
    const folder = 'packages/teloa/' + name
    const dest = join(temporary, folder)
    await mkdir(dest, { recursive: true })
    await cp(join(folder, 'package.json'), join(dest, 'package.json'))
    await cp(join(folder, 'lib'), join(dest, 'lib'), { recursive: true })
  }
  const adapter = 'packages/teloa/node-dsh-adapter'
  await mkdir(join(temporary, adapter), { recursive: true })
  await cp(join(adapter, 'package.json'), join(temporary, adapter, 'package.json'))
  await mkdir(join(temporary, 'tests/community'), { recursive: true })
  await cp('team-packages', join(temporary, 'team-packages'), { recursive: true })
  await mkdir(join(temporary, 'tests/community/background'), { recursive: true })
  for (const file of [
    'node-recovery.test.mjs',
    'node-collection.test.mjs',
    'file-transfer.test.mjs',
    'business-fixture.mjs',
    'scripted-background.test.mjs',
    'protocol-fixture.mjs',
    'scripted-node.mjs',
    'background/target.mjs',
  ]) {
    const path = 'tests/community/' + file
    await cp(path, join(temporary, path))
  }
  // Use only the populated pnpm store. The temporary root selects the three real compiled packages.
  run('pnpm', [
    '--filter',
    'teloa-offline-verification',
    '--filter',
    '@teloa/platform',
    '--filter',
    '@teloa/source-http',
    '--filter',
    '@teloa/protocol',
    '--filter',
    '@teloa/node',
    'install',
    '--offline',
    '--prod',
    '--no-optional',
    '--no-frozen-lockfile',
  ])
  const packages = await readdir(join(temporary, 'node_modules/.pnpm'))
  if (packages.some((name) => name.startsWith('@deepseek-ai+') || name.startsWith('dsh-context@')))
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
