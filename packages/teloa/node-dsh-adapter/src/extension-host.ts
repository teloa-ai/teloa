import { createHash } from 'node:crypto'
import { mkdir, readFile, realpath, stat, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import Timer from '@deepseek-ai/cordis-plugin-timer'
import {
  boot,
  createRuntimeResolution,
  initProfile,
  loadProfileDirectory,
  PluginPackages,
  readProfilePatches,
  type ProfileContext,
} from '@deepseek-ai/dsh-app-boot'
import Hmr from '@deepseek-ai/dsh-hmr'
import PluginManager, { type ChangeResult, type PluginInfo } from '@deepseek-ai/dsh-plugin-manager'
import {
  extensionArtifactMaxBytes,
  extensionHostSelection,
  type ExtensionHostSelection,
} from '@teloa/protocol'
import { canonicalJson } from '@teloa/protocol/node'

interface HostOptions {
  selection: ExtensionHostSelection
  home: string
  archive: string
  packageManager: string
  hotReload: boolean
  /** The supervisor rechecks the team's current permission before restoring a selected bundle. */
  allowStartup: boolean
}

async function bindProfile(home: string, selection: ExtensionHostSelection) {
  const file = join(home, 'teloa-extension.json')
  const identity = canonicalJson(selection)
  try {
    await writeFile(file, identity, { flag: 'wx', mode: 0o600 })
    return
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error
  }
  if ((await readFile(file, 'utf8')) !== identity)
    throw new Error('extension_profile_scope_mismatch')
}

function changeResult(change: ChangeResult) {
  return {
    application: change.application,
    ...(change.restartReason ? { restartReason: change.restartReason } : {}),
    ...(change.error ? { error: change.error.code } : {}),
  }
}

function runtimeState(installed: boolean, invalid: boolean, phases: PluginInfo['fiberPhase'][]) {
  if (!installed) return 'absent'
  if (invalid || !phases.length) return 'unverified'
  if (phases.includes('failed')) return 'failed'
  if (phases.some((phase) => phase !== 'active' && phase !== null)) return 'transitioning'
  if (phases.every((phase) => phase === 'active')) return 'running'
  return phases.includes('active') ? 'partial' : 'stopped'
}

/** Runs only in the isolated extension host. The authenticated Node and its Agent use a separate process and filesystem. */
export async function openExtensionHost(options: HostOptions) {
  const selection = extensionHostSelection.parse(options.selection)
  const archive = await realpath(options.archive)
  const info = await stat(archive)
  if (
    !info.isFile() ||
    info.size < 1 ||
    info.size > extensionArtifactMaxBytes ||
    createHash('sha256')
      .update(await readFile(archive))
      .digest('hex') !== selection.digest
  )
    throw new Error('extension_artifact_digest_mismatch')
  await mkdir(options.home, { recursive: true, mode: 0o700 })
  const home = await realpath(options.home)
  await bindProfile(home, selection)
  const dir = join(home, 'profiles', 'extension')
  // This minimal profile exposes the plugin loader. It has no Agent, tools, provider account or platform service.
  const anchor = join(home, 'package.json'),
    config = join(dir, 'cordis.yml')
  await writeFile(anchor, '{"name":"teloa-extension-host","private":true,"dependencies":{}}')
  initProfile(dir, [])
  await writeFile(config, '[]\n')
  const loaded = loadProfileDirectory('teloa', dir, anchor)
  const selected = loaded.layers.map((layer) => layer.packageName)
  if (selected.some((name) => name !== selection.name))
    throw new Error('extension_profile_scope_mismatch')
  const profile: ProfileContext = {
    name: 'extension',
    dir,
    cwd: dir,
    home,
    patchPath: join(dir, 'cordis.patch.yml'),
    installAnchor: anchor,
    startedBundles: options.allowStartup ? selected : [],
    overlays: [],
    telemetryDisabledEnv: '1',
    packageManager: {
      command: process.execPath,
      args: [options.packageManager],
      env: {
        HOME: home,
        CI: 'true',
        PNPM_HOME: join(home, 'pnpm'),
        npm_config_offline: 'true',
        npm_config_ignore_scripts: 'true',
      },
    },
  }
  const resolution = await createRuntimeResolution({ installAnchor: anchor, profile: loaded, home })
  const patches = options.allowStartup ? readProfilePatches('teloa', profile, loaded) : []
  const ctx = await boot('teloa', config, patches, async (host) => {
    host.provide('profileContext', profile)
    host.provide('appReady', {
      onReady(listener: () => void) {
        listener()
        return () => {}
      },
    })
    await host.plugin(PluginPackages, { resolution })
    await host.plugin(PluginManager, { fallbackRegistries: [] })
  })
  const manager = ctx.pluginManager
  try {
    if (!options.allowStartup && selected.includes(selection.name)) {
      const change = await manager.setBundleEnabled(selection.name, false)
      if (change.application === 'failed') throw new Error('extension_disable_failed')
    }
    if (options.hotReload) {
      await ctx.plugin(Timer)
      await ctx.plugin(Hmr, { root: [], ignored: [], debounce: 50 })
      await ctx.hmr.runExclusive(async () => {})
    }
  } catch (error) {
    await ctx.fiber.dispose()
    throw error
  }
  const bundle = async () =>
    (await manager.listBundles()).find((b) => b.name === selection.name && b.installed)
  const knownEntries = new Map<string, PluginInfo['entryId']>()
  let restartSelection: boolean | null = null
  async function inspect() {
    const target = await bundle()
    if (target && target.version !== selection.version)
      throw new Error('extension_artifact_identity_mismatch')
    const entries = await manager.listPlugins()
    const rows = target?.rows ?? []
    const phases = rows.map((row) => {
      if (row.entryId) knownEntries.set(row.rowId, row.entryId)
      const id = knownEntries.get(row.rowId)
      return (
        entries.find((entry) => entry.entryId === id && entry.moduleName === row.moduleName)
          ?.fiberPhase ?? null
      )
    })
    const selected = target?.enabled ?? false
    const runtime = runtimeState(!!target, !!target?.error, phases)
    if (
      restartSelection !== selected ||
      !target ||
      (selected && runtime === 'running') ||
      (!selected && runtime === 'stopped')
    )
      restartSelection = null
    const pending =
      restartSelection !== null &&
      (runtime === 'partial' || (selected ? runtime === 'stopped' : runtime === 'running'))
    return {
      installed: !!target,
      selected,
      ...(pending && { restartRequired: true as const }),
      rows: rows.length,
      active: phases.filter((phase) => phase === 'active').length,
      runtime,
    } as const
  }
  let tail = Promise.resolve(),
    closing: Promise<void> | undefined
  function serial<T>(work: () => Promise<T>) {
    if (closing) return Promise.reject<T>(new Error('extension_host_closed'))
    const next = tail.then(work)
    tail = next.then(
      () => {},
      () => {},
    )
    return next
  }
  return {
    inspect: () => serial(inspect),
    install: () =>
      serial(async () => {
        if (await bundle()) return { status: await inspect() }
        const change = await manager.installBundle(archive, { enabled: false, saveExact: true })
        if (
          change.bundle &&
          (change.bundle !== selection.name || change.version !== selection.version)
        )
          throw new Error('extension_artifact_identity_mismatch')
        return { ...changeResult(change), status: await inspect() }
      }),
    setEnabled: (enabled: boolean) =>
      serial(async () => {
        const before = await inspect()
        if (!before.installed) throw new Error('extension_artifact_not_installed')
        const change = await manager.setBundleEnabled(selection.name, enabled)
        if (change.application === 'restart-required') restartSelection = enabled
        else if (change.changed) restartSelection = null
        return { ...changeResult(change), status: await inspect() }
      }),
    close: () => (closing ??= tail.then(() => ctx.fiber.dispose()).then(() => {})),
  }
}
