import { existsSync, globSync, readFileSync, realpathSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, join, relative, resolve, sep } from 'node:path'

export const readManifest = (filename) => JSON.parse(readFileSync(filename, 'utf8'))

export function workspacePackages(root) {
  const locations = globSync(
    ['packages/*/package.json', 'packages/client/*/package.json', 'packages/teloa/*/package.json'],
    { cwd: root },
  )
  return locations.map((location) => {
    const dir = realpathSync(resolve(root, dirname(location)))
    const manifest = readManifest(join(dir, 'package.json'))
    return {
      dir,
      manifest,
      role: location.startsWith('packages/teloa/') ? location.split('/')[2] : 'legacy',
    }
  })
}

export function within(path, dir) {
  const rel = relative(dir, path)
  return rel === '' || (rel !== '..' && !rel.startsWith('..' + sep) && !rel.startsWith(sep))
}

export const isEngine = (name) => name.startsWith('@deepseek-ai/') || name === 'dsh-context'

// A relative path or a TypeScript alias can resolve straight into an installed package.
export function isInstalledEngineFile(file) {
  return /\/node_modules\/(?:@deepseek-ai\/|dsh-context(?:\/|$))/.test(file.split(sep).join('/'))
}

const allowed = {
  protocol: [],
  workbench: ['protocol'],
  'source-http': ['protocol'],
  'tool-executor': ['protocol'],
  platform: ['protocol', 'source-http', 'sdk'],
  sdk: [],
  worker: ['protocol', 'platform'],
  node: ['protocol', 'source-http', 'node-dsh-adapter'],
  'node-dsh-adapter': ['protocol'],
}

export function forbiddenLayer(from, to) {
  if (to === 'legacy') return '旧包不能由新代码导入'
  if (from === to || allowed[from]?.includes(to)) return null
  return '依赖方向不允许'
}

function installedManifest(from, name) {
  const req = createRequire(join(from, 'package.json'))
  // A published package can share a name with a Node builtin, such as webpack's browser dependency "events".
  for (const dir of req.resolve.paths(name + '/package.json') ?? []) {
    const file = join(dir, name, 'package.json')
    if (existsSync(file)) return realpathSync(file)
  }
}

export function checkRuntimeDependencies(root) {
  const checkout = realpathSync(root)
  const packages = workspacePackages(checkout)
  const byDir = new Map(packages.map((pkg) => [pkg.dir, pkg]))
  const { versions, communityPlugins } = readManifest(
    join(checkout, 'config/dsh-package-versions.json'),
  )
  const engineVersions = { ...communityPlugins, ...versions }
  const errors = []
  for (const origin of packages.filter((p) => p.role !== 'legacy')) {
    const seen = new Set()
    function visit(dir, manifest, chain) {
      if (seen.has(dir)) return
      seen.add(dir)
      for (const name of Object.keys({
        ...manifest.dependencies,
        ...manifest.optionalDependencies,
        ...manifest.peerDependencies,
      })) {
        const target = installedManifest(dir, name)
        const next = [...chain, name]
        if (!target) {
          if (
            !manifest.optionalDependencies?.[name] &&
            !manifest.peerDependenciesMeta?.[name]?.optional
          ) {
            errors.push(next.join(' → ') + '：依赖未安装')
          }
          continue
        }
        const actual = readManifest(target)
        const targetDir = dirname(target)
        const workspace = byDir.get(targetDir)
        // A legal Node → adapter edge starts a separate dependency tree owned by the adapter.
        if (workspace && !forbiddenLayer(origin.role, workspace.role)) continue
        let reason = workspace ? forbiddenLayer(origin.role, workspace.role) : null
        if (!reason && isEngine(actual.name)) {
          const expected = engineVersions[actual.name]
          if (origin.role !== 'node-dsh-adapter') reason = 'DSH 依赖只属于 Node 适配器'
          else if (!within(targetDir, checkout)) reason = 'DSH 依赖位于当前检出之外'
          else if (!expected || actual.version !== expected)
            reason =
              'DSH 依赖版本不符，预期 ' + (expected ?? '已登记版本') + '，实际 ' + actual.version
        }
        if (reason) {
          errors.push(next.join(' → ') + '：' + reason)
        } else {
          visit(targetDir, actual, next)
        }
      }
    }
    visit(origin.dir, origin.manifest, [origin.manifest.name])
  }
  return errors
}
