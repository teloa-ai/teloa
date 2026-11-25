import { posix } from 'node:path'

// Keep the exact peer contexts, optional binaries and integrity values from the source lock.
// Resolving the same versions in a smaller workspace can give Worker a different peer graph.
export function communityLock(source, packages, buildTools) {
  if (source.lockfileVersion !== '9.0' || !source.importers?.['.'])
    throw Error('Unsupported pnpm workspace lock')
  const root = {}
  for (const [name, specifier] of Object.entries(buildTools)) {
    const entry = source.importers['.'].devDependencies?.[name]
    if (entry?.specifier !== specifier) throw Error('Missing frozen build tool: ' + name)
    root[name] = entry
  }
  const importers = { '.': { devDependencies: root } }
  for (const path of packages) {
    if (!source.importers[path]) throw Error('Missing frozen workspace package: ' + path)
    importers[path] = source.importers[path]
  }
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
