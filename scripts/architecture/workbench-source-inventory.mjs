import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { existsSync, readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { parseArgs } from 'node:util'
import { fileURLToPath } from 'node:url'
import { sourceGraph, sourceSnapshot } from './workbench-source-graph.mjs'
import { readPageSamples } from './workbench-page-samples.mjs'
import { hostRegistrationStates, readHostRegistrations } from './workbench-host-registrations.mjs'

const root = fileURLToPath(new URL('../../', import.meta.url))
const baseline = '61192a3bacf85a16b2bf02055cde01425e3b23a5'
const oldClient = 'packages/client/ui-workbench/src/client/'
const newClient = 'packages/teloa/workbench/src/client/'
const decisions = 'docs/architecture/entrypoints/workbench-migration/'
const text = (path) => readFileSync(resolve(root, path), 'utf8')
const json = (path) => JSON.parse(text(path))
const { values } = parseArgs({
  options: {
    row: { type: 'string' },
    slots: { type: 'boolean' },
    dsh: { type: 'string' },
    package: { type: 'string' },
    samples: { type: 'string' },
    'require-current-screens': { type: 'boolean' },
    json: { type: 'boolean' },
  },
})
const targetRows = json('config/workbench-migration-targets.json')
const sourceDestinations = json('config/workbench-dsh-sources.json')
const requireCurrent = values['require-current-screens']
if (requireCurrent) assert.ok(values.samples, '--require-current-screens requires --samples')
const samples = values.samples
  ? readPageSamples(resolve(values.samples), root, { requireCurrent })
  : undefined
if (samples) assert.deepEqual([...samples.keys()].sort(), Object.keys(targetRows).sort())
// Migration evidence belongs to the original workbench checkout. Later adaptations own a revision per mapping.
const reference = sourceSnapshot(root, baseline, [
  'config/dsh-baseline.json',
  'config/dsh-package-versions.json',
])
const pinned = JSON.parse(reference.text('config/dsh-baseline.json'))
const lock = JSON.parse(reference.text('config/dsh-package-versions.json'))
assert.equal(lock.sourceCommit, pinned.commit)
const inputs = new Set(
  json('packages/teloa/workbench/dist/.teloa-inputs.json').map((p) => p.replaceAll('\\', '/')),
)
const snapshot = sourceSnapshot(root, baseline, [
  'packages/client/ui-workbench',
  'packages/client/ui-kit/src',
  'packages/realtime-voice/src/client',
  'packages/harness-dsh/compat',
  'packages/bundle/package.json',
  'LICENSE',
])
const graph = sourceGraph(snapshot)
const host = graph.follow([oldClient + 'index.ts', oldClient + 'guest.tsx'])
const hostSources = new Set(host.files)
const registrations = readHostRegistrations({
  directory: resolve(root, decisions, 'host-registrations'),
  root,
  slots: host.slots,
  oldClient,
  newClient,
  inputs,
  pages: new Set(Object.keys(targetRows)),
})
const injected = JSON.parse(snapshot.text('packages/client/ui-workbench/package.json')).dsh.client
  .inject
assert.deepEqual(
  host.unresolved,
  [],
  'Inspect unresolved baseline imports before accepting this inventory',
)
const nav = snapshot.text(oldClient + 'workbench-navigation-state.ts')
const viewNames = [...nav.match(/const views[^=]*=\[([^\]]+)\]/)[1].matchAll(/'([^']+)'/g)].map(
  (m) => m[1],
)
assert.equal(new Set(viewNames).size, 11)

// Read the primary files and the additionally required DSH families from the accepted page table.
const chapters = [
  'work',
  'conversations',
  'teams-and-projects',
  'business',
  'library',
  'market',
  'settings',
]
const families = new Map()
for (const line of text(decisions + 'dsh-sources.md').split('\n')) {
  const cells = line.split('|').map((s) => s.trim())
  if (!cells[2] || !cells[2].includes('`ui-')) continue
  const names = [
    ...new Set(
      [...cells[2].matchAll(/`(ui-[a-z0-9-]+|locale)[/`]/g)].map((m) => 'packages/client/' + m[1]),
    ),
  ]
  if (cells[2].includes('packages/experimental/client-ui-voice-input'))
    names.push('packages/experimental/client-ui-voice-input')
  families.set(cells[1], names)
}
// These conditional native panels and the common brand/store are registered outside page imports.
families
  .get('配置')
  .push(
    ...['account', 'agent-loop', 'plugins', 'shell', 'subagent', 'web-search', 'session-log'].map(
      (key) => 'packages/client/ui-settings-' + key,
    ),
  )
families
  .get('壳')
  .push(
    'packages/client/ui-brand-official',
    'packages/client/ui-deepseek-model-label-1017',
    'packages/client/store',
    'packages/util/brand',
  )
// The page families cover visible controls. The fixed distribution also contains the host,
// test support and panels that other plugins register without importing them into a page.
const dshPrefix = '@deepseek-ai/dsh-'
const packageDirectories = new Map([
  ['packages/util/brand', dshPrefix + 'brand'],
  ['packages/context/file-reference', dshPrefix + 'file-reference'],
  ['packages/extensions/cordis-client-runner', dshPrefix + 'cordis-client-runner'],
])
const exceptionalDirectories = {
  'client-test-runtime': 'packages/test-support/client-runtime',
  'client-ui-cordis': 'packages/extensions/ui-cordis',
}
for (const name of Object.keys(lock.versions)) {
  if (!name.startsWith(dshPrefix)) continue
  const suffix = name.slice(dshPrefix.length)
  if (!/^(?:experimental-)?client-/.test(suffix)) continue
  const directory =
    exceptionalDirectories[suffix] ??
    (suffix.startsWith('experimental-')
      ? 'packages/experimental/' + suffix.slice('experimental-'.length)
      : 'packages/client/' + suffix.slice('client-'.length))
  assert.ok(!packageDirectories.has(directory), 'Duplicate DSH source directory ' + directory)
  packageDirectories.set(directory, name)
}
const pageSources = new Set([...families.values()].flat())
for (const directory of pageSources)
  assert.ok(packageDirectories.has(directory), 'Unlisted DSH page source ' + directory)
const upstreamRoots = [...packageDirectories.keys()].sort()
const upstream =
  values.dsh && sourceSnapshot(resolve(values.dsh), pinned.commit, ['LICENSE', ...upstreamRoots])
const engineGraph = upstream && sourceGraph(upstream)
const patchIndex = new Map()
for (const file of snapshot.files.keys()) {
  if (!file.startsWith('packages/harness-dsh/compat/') || !file.endsWith('.json')) continue
  const item = JSON.parse(snapshot.text(file))
  if (
    item.upstreamCommit !== pinned.commit ||
    !item.package?.includes('client-') ||
    item.version !== lock.versions[item.package]
  )
    continue
  const patch = file.replace(/\.json$/, '.patch')
  assert.equal(
    createHash('sha256').update(snapshot.text(patch)).digest('hex'),
    item.patchSha256,
    patch,
  )
  patchIndex.set(item.package, [
    ...(patchIndex.get(item.package) ?? []),
    { file: patch, sha256: item.patchSha256, targets: item.files.map((file) => file.path) },
  ])
}
function inspectUpstream(directory) {
  const name = packageDirectories.get(directory)
  const version = lock.versions[name]
  assert.ok(version, 'Missing DSH version for ' + name)
  const ref = {
    directory,
    name,
    version,
    inPageFamilies: pageSources.has(directory),
    patches: patchIndex.get(name) ?? [],
  }
  if (!upstream) return ref
  const manifest = JSON.parse(upstream.text(directory + '/package.json'))
  assert.equal(manifest.name, name)
  assert.equal(manifest.version, version)
  assert.equal(manifest.repository.directory, directory)
  const candidates =
    directory === 'packages/context/file-reference'
      ? ['src/grammar.ts']
      : ['src/client/index.tsx', 'src/client/index.ts', 'src/index.tsx', 'src/index.ts']
  const entry = candidates.map((p) => directory + '/' + p).find((p) => upstream.files.has(p))
  assert.ok(entry, 'Missing browser source entry for ' + name)
  const closure = engineGraph.follow([entry])
  assert.deepEqual(closure.unresolved, [], 'Inspect unresolved upstream imports for ' + name)
  assert.deepEqual(closure.unresolvedTypeImports, [], 'Inspect unresolved local types for ' + name)
  return {
    ...ref,
    entry,
    license: manifest.license,
    injectedServices: manifest.dsh?.client?.inject ?? [],
    ...closure,
  }
}
const distributionLicense = text('packages/teloa/workbench/public/licenses/deepseek-harness.txt')
assert.equal(
  text('packages/teloa/workbench/dist/licenses/deepseek-harness.txt'),
  distributionLicense,
  'The built workbench must ship the upstream license',
)
if (upstream)
  assert.equal(
    upstream.text('LICENSE').trim(),
    distributionLicense.trim(),
    'Upstream copyright or license changed',
  )
const components = new Map(upstreamRoots.map((dir) => [dir, inspectUpstream(dir)]))
const migratedSources = []
const migratedTargets = new Set()
for (const {
  pages,
  packageDirectory,
  files,
  sourceOnly = false,
  sourceRevision,
} of sourceDestinations) {
  const revision =
    sourceRevision && values.dsh
      ? sourceSnapshot(resolve(values.dsh), sourceRevision.commit, [packageDirectory])
      : upstream
  if (sourceRevision && revision)
    assert.equal(
      JSON.parse(revision.text(packageDirectory + '/package.json')).version,
      sourceRevision.version,
    )
  const component = components.get(packageDirectory)
  assert.ok(component, 'Unknown upstream migration package: ' + packageDirectory)
  const packageSources = (component.migratedSources ??= [])
  for (const page of pages) assert.ok(targetRows[page], 'Unknown migration page: ' + page)
  for (const [source, destination] of files) {
    const upstreamFile = packageDirectory + '/' + source
    const target = newClient + destination
    if (revision)
      assert.ok(revision.files.has(upstreamFile), 'Missing fixed version source: ' + upstreamFile)
    assert.ok(existsSync(resolve(root, target)), 'Missing migration destination: ' + target)
    assert.ok(!migratedTargets.has(target), 'Duplicate migration destination: ' + target)
    assert.equal(inputs.has(target), !sourceOnly, 'Unexpected workbench build status: ' + target)
    migratedTargets.add(target)
    const mapped = {
      upstream: component.name,
      version: sourceRevision?.version ?? component.version,
      commit: sourceRevision?.commit ?? pinned.commit,
      source: upstreamFile,
      target,
      sourceOnly,
      pages,
    }
    packageSources.push(mapped)
    migratedSources.push(mapped)
  }
}
const rows = []
for (const chapter of chapters) {
  for (const line of text(decisions + chapter + '.md').split('\n')) {
    const cell = line.split('|')[1]?.trim()
    const match = cell?.match(/^([WCTBLMS]\d{2}) /)
    if (!match) continue
    const id = match[1]
    const primaries = [...cell.matchAll(/`([^`]+)`/g)].map((m) =>
      m[1].startsWith('packages/') ? m[1] + '/index.ts' : oldClient + m[1],
    )
    assert.ok(primaries.length)
    const registeredSources = [
      ...new Set(
        registrations
          .filter((slot) => slot.migration.pages.includes(id))
          .flatMap((slot) => [
            ...slot.registrationSources,
            ...(slot.path === oldClient + 'index.ts' ? [] : [slot.path]),
          ]),
      ),
    ].sort()
    const sources = graph.follow([...primaries, ...registeredSources])
    assert.deepEqual(sources.unresolved, [], 'Inspect unresolved row imports for ' + id)
    assert.deepEqual(sources.unresolvedTypeImports, [], 'Inspect unresolved local types for ' + id)
    const sourceSet = new Set(sources.files)
    const entries = targetRows[id]
    const targets = entries
      .filter((entry) => typeof entry === 'string')
      .map((name) => newClient + name)
    for (const target of targets)
      assert.ok(inputs.has(target), 'Missing Vite input for ' + id + ': ' + target)
    const retainedSources = entries
      .filter((entry) => typeof entry !== 'string')
      .map(({ sourceOnly }) => newClient + sourceOnly)
    for (const file of retainedSources) {
      assert.ok(existsSync(resolve(root, file)), 'Missing retained source for ' + id + ': ' + file)
      assert.ok(
        !inputs.has(file),
        'Move bundled source into active targets for ' + id + ': ' + file,
      )
    }
    const familyNames = [...families.keys()].filter(
      (name) => name === '壳' || cell.split('DSH')[1]?.includes(name),
    )
    rows.push({
      id,
      chapter,
      primaries,
      registeredSources,
      targets,
      retainedSources,
      migratedSources: migratedSources.filter((mapping) => mapping.pages.includes(id)),
      ...samples?.get(id),
      families: familyNames,
      outsideHostClosure: primaries.filter((p) => !hostSources.has(p)),
      hostRegistrations: registrations.filter(
        (slot) => slot.migration.pages.includes(id) || sourceSet.has(slot.componentSource),
      ),
      ...sources,
    })
  }
}
assert.deepEqual(rows.map((r) => r.id).sort(), Object.keys(targetRows).sort())
assert.equal(rows.length, 53)
const pageSourcesSeen = new Set(rows.flatMap((row) => row.files))
const outsidePageSources = host.files.filter((path) => !pageSourcesSeen.has(path)).sort()
const pageTypeSources = new Set(rows.flatMap((row) => row.typeSources))
const outsidePageSourcesWithoutTypeReferences = outsidePageSources.filter(
  (path) => !pageTypeSources.has(path),
)
assert.deepEqual(
  outsidePageSources.filter((path) => path.endsWith('.tsx')),
  [],
  'Assign original host views to the pages that display them',
)
const selected = values.row && rows.find((r) => r.id === values.row.toUpperCase())
if (values.row && !selected) throw Error('Unknown migration row ' + values.row)
const selectedPackage =
  values.package && [...components.values()].find((p) => p.name === values.package)
if (values.package && !selectedPackage) throw Error('Unknown DSH browser package ' + values.package)
const overview = {
  baseline,
  dsh: pinned.commit,
  upstreamSourceChecked: Boolean(upstream),
  upstreamPackages: components.size,
  migratedDshFiles: migratedSources.length,
  migratedDshSourceOnlyFiles: migratedSources.filter((mapping) => mapping.sourceOnly).length,
  pageFamilyPackages: pageSources.size,
  views: viewNames,
  contextExtension: JSON.parse(snapshot.text('packages/bundle/package.json')).dependencies[
    'dsh-context'
  ],
  hostServices: injected.map((name) => ({ name, version: lock.versions[name] })),
  hostFiles: host.files.length,
  hostFilesInPages: host.files.length - outsidePageSources.length,
  hostFilesOutsidePages: outsidePageSources.length,
  hostFilesOutsidePagesWithoutTypeReferences: outsidePageSourcesWithoutTypeReferences.length,
  registrations: registrations.length,
  registrationStates: Object.fromEntries(
    hostRegistrationStates.map((state) => [
      state,
      registrations.filter((slot) => slot.migration.status === state).length,
    ]),
  ),
  pages: rows.length,
  ...(samples && {
    pagesWithOriginalScreens: samples.size,
    pagesWithCurrentScreens: rows.filter((row) => row.currentScreens).length,
  }),
  primaryFiles: new Set(rows.flatMap((r) => r.primaries)).size,
  rowsWithTargets: rows.filter((r) => r.targets.length).length,
  rowsWithoutTargets: rows.filter((r) => !r.targets.length).map((r) => r.id),
}
if (selectedPackage) {
  console.log(JSON.stringify({ dsh: pinned.commit, upstream: selectedPackage }, null, 2))
} else if (values.slots) {
  console.log(JSON.stringify({ baseline, slots: registrations }, null, 2))
} else if (selected) {
  const dirs = [...new Set(selected.families.flatMap((name) => families.get(name)))]
  console.log(
    JSON.stringify(
      {
        baseline,
        dsh: pinned.commit,
        page: selected,
        upstream: dirs.map((dir) => components.get(dir)),
      },
      null,
      2,
    ),
  )
} else if (values.json) {
  console.log(
    JSON.stringify(
      {
        ...overview,
        rows,
        host,
        outsidePageSources,
        outsidePageSourcesWithoutTypeReferences,
        upstream: [...components.values()],
      },
      null,
      2,
    ),
  )
} else {
  console.log(JSON.stringify(overview, null, 2))
}
