import { spawnSync } from 'node:child_process'
import { readdirSync } from 'node:fs'
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { parseArgs } from 'node:util'

const { values } = parseArgs({
  options: {
    installers: { type: 'boolean' },
    serial: { type: 'boolean' },
    shard: { type: 'string' },
    'release-dir': { type: 'string' },
  },
})
if (values['release-dir'] && !values.installers) throw Error('--release-dir requires --installers')
const here = new URL('./', import.meta.url)
const all = readdirSync(here, { withFileTypes: true })
  .filter(
    (entry) => entry.isFile() && !entry.name.startsWith('.') && entry.name.endsWith('.test.mjs'),
  )
  .map((entry) => entry.name)
  .sort()
// These two tests start the packaged deployment with its release images.
const installers = ['native-installation.test.mjs', 'personal-node-compose.test.mjs']
for (const file of installers) {
  if (!all.includes(file)) throw new Error('Missing installation test: ' + file)
}
const files = all.filter((name) => installers.includes(name) === Boolean(values.installers))
if (!files.length) throw new Error('No community tests found')

const result = spawnSync(
  process.execPath,
  [
    '--test',
    '--test-reporter=tap',
    '--test-concurrency=' + (values.installers || values.serial ? 1 : 2),
    ...(values.shard ? ['--test-shard=' + values.shard] : []),
    ...files.map((name) => fileURLToPath(new URL(name, here))),
  ],
  {
    cwd: values['release-dir']
      ? resolve(values['release-dir'])
      : fileURLToPath(new URL('../../', here)),
    stdio: 'inherit',
  },
)
if (result.error) throw result.error
if (result.signal) console.error('Community tests interrupted by ' + result.signal)
process.exitCode = result.status ?? 1
