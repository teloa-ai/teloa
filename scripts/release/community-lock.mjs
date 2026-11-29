import { selectLockedPackages } from '../../deploy/community/isolate-build.cjs'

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
  return selectLockedPackages(source, importers)
}
