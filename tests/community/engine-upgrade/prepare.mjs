import { spawnSync } from 'node:child_process'
import { cp, mkdir, mkdtemp, readFile, realpath, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

// Install only the two Node-side packages in a separate workspace. The release lock stays fixed.
const candidate = process.argv[2]
if (!/^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/.test(candidate ?? ''))
  throw Error('Pass an exact published DSH version, for example 0.2.1-rc.3')
const source = fileURLToPath(new URL('../../../', import.meta.url))
const readJson = async (path) => JSON.parse(await readFile(path, 'utf8'))
const writeJson = (path, value) => writeFile(path, JSON.stringify(value, null, 2) + '\n')
const { versions } = await readJson(join(source, 'config/dsh-package-versions.json'))
const enginePackage = (name) => name === '@deepseek-ai/dsh' || name.startsWith('@deepseek-ai/dsh-')
const root = await realpath(await mkdtemp(join(tmpdir(), 'teloa-engine-candidate-')))
const { packageManager } = await readJson(join(source, 'package.json'))
await writeJson(join(root, 'package.json'), {
  name: 'teloa-engine-contract-test',
  private: true,
  type: 'module',
  packageManager,
})
const packages = ['protocol', 'node-dsh-adapter']
await writeJson(join(root, 'pnpm-workspace.yaml'), {
  packages,
  overrides: Object.fromEntries(Object.entries(versions).filter(([name]) => !enginePackage(name))),
})
for (const name of packages) {
  const original = join(source, 'packages', 'teloa', name)
  const target = join(root, name)
  await mkdir(target)
  await cp(join(original, 'lib'), join(target, 'lib'), { recursive: true })
  const manifest = await readJson(join(original, 'package.json'))
  for (const dependencies of [manifest.dependencies, manifest.devDependencies]) {
    for (const entry of Object.keys(dependencies ?? {}))
      if (enginePackage(entry)) dependencies[entry] = candidate
  }
  await writeJson(join(target, 'package.json'), manifest)
}
const result = spawnSync(
  'pnpm',
  ['install', '--ignore-scripts', '--config.registry=https://registry.npmjs.org'],
  {
    cwd: root,
    stdio: ['ignore', 2, 2],
  },
)
if (result.error) throw result.error
if (result.status !== 0) throw Error('Candidate installation failed in ' + root)
console.log(join(root, 'node-dsh-adapter', 'lib', 'index.js'))
