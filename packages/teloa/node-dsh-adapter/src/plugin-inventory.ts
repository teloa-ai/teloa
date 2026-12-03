import { existsSync, readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import {
  assertBundlePlatform,
  bundlePatchPaths,
  composeEntries,
  evaluatePluginCompatibility,
  loadOptionalPatches,
  loadOverlayPatches,
  PROFILE_PATCH_FILENAME,
  readProfileManifest,
  readProfilePlugins,
  readProfileVersionExemptions,
  resolveBundleDir,
  resolveProfileDir,
} from '@deepseek-ai/dsh-app-boot'
import {
  INSTALLATION_OWNED_PROFILE_TUPLES,
  PROFILE_TEMPLATES,
  RETIRED_BUNDLES,
} from '@deepseek-ai/dsh-official-bundles'
import { pluginModuleName, type EnvironmentPlugin, type PluginInventory } from '@teloa/protocol'

export const streamEntry = {
  id: 'teloa-execution-stream',
  name: fileURLToPath(new URL('./stream-plugin.js', import.meta.url)),
}
export const titlePatch = { id: 'session-title-llm', disabled: true }
const engine = createRequire(import.meta.url).resolve('@deepseek-ai/dsh/package.json')
type Entries = ReturnType<typeof composeEntries>
type Patches = ReturnType<typeof loadOverlayPatches>
type Origin = EnvironmentPlugin['origin']
type State = EnvironmentPlugin['state']
const idPattern = /^[a-zA-Z0-9_-]+(?::[a-zA-Z0-9_-]+)*$/u

function state(disabled: unknown, inherited: State): State {
  if (disabled === true || inherited === 'disabled') return 'disabled'
  if (!disabled) return inherited
  const condition =
    typeof disabled === 'object' && '__jsExpr' in disabled ? disabled.__jsExpr : null
  if (condition === "!ctx.get('profileContext')") return inherited
  if (condition === "process.platform === 'win32'")
    return process.platform === 'win32' ? 'disabled' : inherited
  if (condition === "process.platform !== 'win32'")
    return process.platform !== 'win32' ? 'disabled' : inherited
  return 'conditional'
}

// Only package-owned display dictionaries from the shipped distribution cross the Node boundary.
function display(anchor: string, name: string, language: string) {
  try {
    const file = createRequire(anchor).resolve(name + '/locale/' + language + '.json')
    const { meta } = JSON.parse(readFileSync(file, 'utf8'))
    if (typeof meta?.title !== 'string') return undefined
    return {
      title: meta.title.slice(0, 100),
      ...(typeof meta.description === 'string' && { description: meta.description.slice(0, 220) }),
    }
  } catch {
    return undefined
  }
}

function entries(
  rows: Entries,
  visit: (entry: Entries[number], id: string, enabled: State) => void,
  prefix = '',
  inherited: State = 'enabled',
) {
  for (const [index, entry] of rows.entries()) {
    if (!entry || typeof entry.name !== 'string') continue
    const leaf =
      typeof entry.id === 'string' && idPattern.test(entry.id) && entry.id.length <= 100
        ? entry.id
        : 'entry-' + (index + 1)
    const id = prefix + leaf
    const enabled = state(entry.disabled, inherited)
    if (entry.group && Array.isArray(entry.config)) entries(entry.config, visit, id + ':', enabled)
    else visit(entry, id, enabled)
  }
}

/** Project the same patch order as headless boot, without initializing a profile or evaluating Loader expressions. */
export function readEnvironmentPlugins(home: string, creatorPatch?: string): PluginInventory {
  const dir = resolveProfileDir('headless', home)
  const shipped = PROFILE_TEMPLATES.headless!.bundles
  const previous = INSTALLATION_OWNED_PROFILE_TUPLES.headless
  const profile = existsSync(join(dir, 'package.json'))
    ? readProfilePlugins({ binName: 'dsh', profileDir: dir, installAnchor: engine })
    : undefined
  const requested = profile ? (profile.manifest.dsh?.profile?.bundles ?? []) : shipped
  const bundles =
    previous && previous.length === requested.length && previous.every((n, i) => n === requested[i])
      ? shipped
      : requested
  const exemptions = readProfileVersionExemptions(dir)
  const builtin = new Map<string, string>()
  const layers: Patches[] = []
  const result: EnvironmentPlugin[] = []
  const profilePackages = new Map<string, State>()
  const project = (
    id: string,
    name: string,
    scope: EnvironmentPlugin['scope'],
    origin: Origin,
    state: State,
    anchor?: string,
  ) => {
    const module =
      name === streamEntry.name
        ? '@teloa/node-dsh-adapter'
        : (pluginModuleName.safeParse(name).data ?? null)
    const en = module && anchor ? display(anchor, module, 'en') : undefined
    const zh = module && anchor ? display(anchor, module, 'zh') : undefined
    result.push({ id, module, scope, origin, state, ...(en && { en }), ...(zh && { zh }) })
  }
  for (const bundle of bundles.filter((name) => !RETIRED_BUNDLES.has(name))) {
    try {
      const root = resolveBundleDir('dsh', bundle, engine, dir)
      const manifest = readProfileManifest('dsh', root)
      if (!manifest.dsh?.bundle) throw Error('unavailable')
      assertBundlePlatform(manifest.dsh.bundle.platforms, process.platform)
      const issue = evaluatePluginCompatibility(manifest, exemptions)
      if (issue && !issue.exempted) throw Error('incompatible')
      const patches = bundlePatchPaths(root, manifest.dsh.bundle).flatMap((p) =>
        loadOverlayPatches('dsh', p),
      )
      layers.push(patches)
      if (shipped.includes(bundle))
        entries(composeEntries([patches]), (entry, id) =>
          builtin.set(id + ' ' + entry.name, join(root, 'package.json')),
        )
      else profilePackages.set(bundle, 'enabled')
    } catch {
      profilePackages.set(bundle, 'unavailable')
    }
  }
  layers.push(
    loadOptionalPatches('dsh', join(dir, PROFILE_PATCH_FILENAME)) ?? [],
    loadOptionalPatches('dsh', join(home, PROFILE_PATCH_FILENAME)) ?? [],
    [titlePatch, { insert: [streamEntry] }],
  )
  const global = composeEntries(layers)
  entries(global, (entry, id, configured) => {
    const anchor = builtin.get(id + ' ' + entry.name)
    project(
      id,
      entry.name,
      'global',
      anchor ? 'builtin' : entry.name === streamEntry.name ? 'teloa' : 'extra',
      id === 'session-telemetry-otel' ? 'disabled' : configured,
      anchor,
    )
  })
  for (const dep of profile?.dependencies ?? []) {
    if (
      shipped.includes(dep.name) ||
      profilePackages.has(dep.name) ||
      !pluginModuleName.safeParse(dep.name).success
    )
      continue
    const projected = result.some(
      (row) =>
        row.origin === 'extra' &&
        (row.module === dep.name || row.module?.startsWith(dep.name + '/')),
    )
    if (!projected) {
      const present = existsSync(join(dir, 'node_modules', dep.name, 'package.json'))
      profilePackages.set(dep.name, present ? 'installed' : 'unavailable')
    }
  }
  for (const [name, status] of profilePackages) {
    if (pluginModuleName.safeParse(name).success)
      project(
        'package:' + name.replace(/[^a-zA-Z0-9_-]/gu, '_'),
        name,
        'global',
        shipped.includes(name) ? 'builtin' : 'extra',
        status,
      )
  }
  if (creatorPatch) {
    const patches = loadOverlayPatches('dsh', creatorPatch)
    const preset = composeEntries([...layers, patches]).find((item) => item.id === 'preset-cordis')
    if (!Array.isArray(preset?.config?.plugins)) throw Error('plugin_inventory_unavailable')
    const webAnchor = join(
      resolveBundleDir('dsh', '@deepseek-ai/dsh-web-app', engine, dir),
      'package.json',
    )
    const shippedRows = composeEntries([patches]).find((item) => item.id === 'preset-cordis')
      ?.config?.plugins
    const originals = new Set<string>()
    if (Array.isArray(shippedRows))
      entries(shippedRows, (entry, id) => originals.add(id + ' ' + entry.name))
    entries(
      preset.config.plugins,
      (entry, id, configured) => {
        const builtin = originals.has(id + ' ' + entry.name)
        project(
          id,
          entry.name,
          'creator',
          builtin ? 'builtin' : 'extra',
          configured,
          builtin ? webAnchor : undefined,
        )
      },
      '',
      state(preset.disabled, 'enabled'),
    )
  }
  return { creator: !!creatorPatch, rows: result }
}
