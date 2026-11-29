// Keep the exact resolutions and integrity values for packages included in this distribution.
const { existsSync, readFileSync, writeFileSync } = require('node:fs')
const { join, posix } = require('node:path')
const { parse, stringify } = require('yaml')

// A release or image keeps the source lock's exact peer contexts and optional binaries.
function selectLockedPackages(source, importers) {
  const snapshots = new Set()
  const resolutions = new Set()
  function visit(name, ref) {
    // pnpm records an alias as the complete snapshot key of the target.
    const key = Object.hasOwn(source.snapshots, ref) ? ref : name + '@' + ref
    if (snapshots.has(key)) return
    const entry = source.snapshots[key]
    const resolution = key.split('(', 1)[0]
    if (!entry || !Object.hasOwn(source.packages, resolution))
      throw Error('Missing frozen resolution: ' + key)
    snapshots.add(key)
    resolutions.add(resolution)
    for (const [child, version] of Object.entries({
      ...entry.dependencies,
      ...entry.optionalDependencies,
    }))
      visit(child, version)
  }
  for (const [path, entry] of Object.entries(importers)) {
    for (const [name, { version }] of Object.entries({
      ...entry.dependencies,
      ...entry.optionalDependencies,
      ...entry.devDependencies,
    })) {
      if (version.startsWith('link:')) {
        if (!Object.hasOwn(importers, posix.join(path, version.slice(5))))
          throw Error('Workspace dependency outside the release: ' + path + ' → ' + name)
      } else visit(name, version)
    }
  }
  const keep = (entries, selected) =>
    Object.fromEntries(Object.entries(entries).filter(([key]) => selected.has(key)))
  return {
    ...source,
    importers,
    packages: keep(source.packages, resolutions),
    snapshots: keep(source.snapshots, snapshots),
  }
}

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
  writeFileSync(file('pnpm-lock.yaml'), stringify(selectLockedPackages(lock, lock.importers)))
}

module.exports = { isolateWorkspace, selectLockedPackages }
if (require.main === module) isolateWorkspace(process.cwd())
