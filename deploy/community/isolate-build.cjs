// Keep the exact resolutions and integrity values for packages included in this distribution.
const { existsSync, readFileSync, writeFileSync } = require('node:fs')
const { join } = require('node:path')
const { parse, stringify } = require('yaml')

function isolateWorkspace(directory, { emptyRoot = true } = {}) {
  const file = (name) => join(directory, name)
  const lock = parse(readFileSync(file('pnpm-lock.yaml'), 'utf8'))
  if (lock.lockfileVersion !== '9.0' || !lock.importers?.['.'])
    throw Error('Unsupported workspace lock format')
  if (emptyRoot) {
    const root = JSON.parse(readFileSync(file('package.json'), 'utf8'))
    writeFileSync(
      file('package.json'),
      JSON.stringify({ name: root.name, private: true, packageManager: root.packageManager }),
    )
    lock.importers['.'] = {}
  }
  const omitted = Object.keys(lock.importers).filter(
    (name) => name !== '.' && !existsSync(file(name + '/package.json')),
  )
  for (const name of omitted) delete lock.importers[name]
  const config = parse(readFileSync(file('pnpm-workspace.yaml'), 'utf8'))
  // Patches owned by an omitted package are absent from this build context.
  for (const [name, path] of Object.entries(config.patchedDependencies ?? {})) {
    if (omitted.some((pkg) => path.startsWith(pkg + '/'))) {
      delete config.patchedDependencies[name]
      delete lock.patchedDependencies[name]
    }
  }
  if (!Object.keys(config.patchedDependencies ?? {}).length) {
    delete config.patchedDependencies
    delete lock.patchedDependencies
  }
  writeFileSync(file('pnpm-workspace.yaml'), stringify(config))
  writeFileSync(file('pnpm-lock.yaml'), stringify(lock))
}

module.exports = { isolateWorkspace }
if (require.main === module) isolateWorkspace(process.cwd())
