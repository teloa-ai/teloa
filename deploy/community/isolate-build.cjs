// Keep the repository's exact resolutions and integrity values in an isolated image build.
const { existsSync, readFileSync, writeFileSync } = require('node:fs')
const { parse, stringify } = require('yaml')
const root = JSON.parse(readFileSync('package.json', 'utf8'))
const lock = parse(readFileSync('pnpm-lock.yaml', 'utf8'))
if (lock.lockfileVersion !== '9.0' || !lock.importers?.['.'])
  throw Error('Unsupported workspace lock format')
writeFileSync(
  'package.json',
  JSON.stringify({ name: root.name, private: true, packageManager: root.packageManager }),
)
lock.importers['.'] = {}
for (const name of Object.keys(lock.importers)) {
  if (name !== '.' && !existsSync(name + '/package.json')) delete lock.importers[name]
}
writeFileSync('pnpm-lock.yaml', stringify(lock))
