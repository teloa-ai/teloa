const { existsSync, readdirSync, readFileSync } = require('node:fs')
const { dirname, join, resolve } = require('node:path')
const { createRequire } = require('node:module')
const { spawnSync } = require('node:child_process')

// DSH plugins resolve their own peers at runtime. Verify the deployed tree independently of the monorepo.
const destination = resolve(process.argv[2])
const installed = join(destination, 'node_modules/.pnpm')
const missing = []
for (const directory of readdirSync(installed)) {
  if (!directory.startsWith('@deepseek-ai+')) continue
  const name = directory.slice(0, directory.indexOf('@', 1)).replace('+', '/')
  const manifest = join(installed, directory, 'node_modules', name, 'package.json')
  const pkg = JSON.parse(readFileSync(manifest, 'utf8')),
    requireFromPlugin = createRequire(manifest)
  for (const peer of Object.keys(pkg.peerDependencies ?? {})) {
    if (!peer.startsWith('@deepseek-ai/') || pkg.peerDependenciesMeta?.[peer]?.optional) continue
    const locations = requireFromPlugin.resolve.paths(peer + '/package.json') ?? []
    if (!locations.some((root) => existsSync(join(root, peer, 'package.json'))))
      missing.push(name + ' -> ' + peer)
  }
}
if (missing.length)
  throw new Error('Unresolved required DSH peers in the Node image: ' + missing.join(', '))
const fromNode = createRequire(join(destination, 'package.json'))
const fromAdapter = createRequire(fromNode.resolve('@teloa/node-dsh-adapter'))
const pinned = JSON.parse(
  readFileSync(
    join(dirname(fromAdapter.resolve('@teloa/node-dsh-adapter')), '../package.json'),
    'utf8',
  ),
).dependencies['@deepseek-ai/dsh']
const version = spawnSync(
  process.execPath,
  [fromAdapter.resolve('@deepseek-ai/dsh/lib/bin.js'), '--version'],
  { encoding: 'utf8', env: { PATH: process.env.PATH } },
)
if (version.status !== 0 || !version.stdout.includes(pinned))
  throw new Error('The packaged DSH CLI did not report its pinned version')
console.log('Verified required DSH peers and standalone CLI ' + version.stdout.trim())
