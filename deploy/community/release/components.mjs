import { createHash } from 'node:crypto'
import { existsSync, readFileSync, readdirSync, realpathSync, statSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'

const json = (file) => JSON.parse(readFileSync(file, 'utf8'))
const sha = (value) => createHash('sha256').update(value).digest('hex')
export const componentDigest = (components) => sha(JSON.stringify(components))

export function journalVersion(path) {
  const db = new DatabaseSync(path, { readOnly: true })
  try {
    return db.prepare('PRAGMA user_version').get().user_version
  } finally {
    db.close()
  }
}

function identity(file, expected) {
  const { name, version } = json(file)
  if (name !== expected || typeof version !== 'string' || !version.length)
    throw Error('Missing installed version of ' + expected)
  return { name, version }
}

function dependency(parent, name) {
  const from = createRequire(join(parent, 'package.json'))
  for (const path of from.resolve.paths(name) ?? []) {
    const file = join(path, name, 'package.json')
    if (existsSync(file))
      return { dir: dirname(realpathSync(file)), identity: identity(file, name) }
  }
  throw Error('Dependency unavailable in the installed component: ' + name)
}

// Hash relative names and delivered bytes. Build paths, local configuration and data are excluded.
function fingerprint(dir, paths) {
  if (!paths.length) throw Error('Missing files in the installed release')
  const entries = paths.sort().map((path) => [path, sha(readFileSync(join(dir, path)))])
  return componentDigest(entries)
}

function files(dir, prefix = '') {
  return readdirSync(join(dir, prefix), { withFileTypes: true }).flatMap((entry) => {
    const name = prefix ? prefix + '/' + entry.name : entry.name
    if (entry.isDirectory()) return files(dir, name)
    if (!entry.isFile()) throw Error('Unexpected non-regular release asset: ' + name)
    return [name]
  })
}

function program(dir, role, parents = []) {
  const manifest = join(dir, 'package.json')
  const metadata = json(manifest)
  // Compiled packages use lib-relative names in existing code digests. The SDK ships root files.
  const libOnly = metadata.files.length === 1 && metadata.files[0] === 'lib'
  const root = libOnly ? join(dir, 'lib') : dir
  const shipped = libOnly
    ? files(root)
    : metadata.files.flatMap((entry) =>
        statSync(join(dir, entry)).isDirectory() ? files(dir, entry) : [entry],
      )
  const chain = [...parents, realpathSync(dir)]
  const libraries = []
  for (const name of Object.keys(metadata.dependencies ?? {}).sort()) {
    if (!name.startsWith('@teloa/')) continue
    const installed = dependency(dir, name)
    libraries.push(
      chain.includes(installed.dir)
        ? installed.identity
        : program(installed.dir, name.slice('@teloa/'.length), chain),
    )
  }
  return {
    ...identity(manifest, '@teloa/' + role),
    codeSha256: fingerprint(
      root,
      shipped.filter((path) => /\.(js|cjs|mjs|json|wasm)$/.test(path)),
    ),
    libraries,
  }
}

export function inspectComponent(role, dir, workbench) {
  const base = {
    ...program(dir, role),
    runtime: { node: process.versions.node, os: process.platform, arch: process.arch },
  }
  if (role === 'worker') {
    return {
      ...base,
      temporal: Object.fromEntries(
        ['client', 'worker', 'workflow'].map((name) => [
          name,
          dependency(dir, '@temporalio/' + name).identity.version,
        ]),
      ),
    }
  }
  const from = createRequire(join(dir, 'package.json'))
  const protocol = {
    ...dependency(dir, '@teloa/protocol').identity,
    wire: from('@teloa/protocol/node').protocolVersion,
  }
  if (role === 'platform') {
    return {
      ...base,
      protocol,
      framework: dependency(dir, 'cordis').identity,
      businessSchema: from('./lib/domains/storage/migrations.js').businessSchemaVersion,
      workbench: {
        ...identity(join(workbench, '.teloa-release.json'), '@teloa/workbench'),
        assetsSha256: fingerprint(workbench, [
          'index.html',
          ...files(workbench, 'assets'),
          ...files(workbench, 'licenses'),
        ]),
        indexSha256: sha(readFileSync(join(workbench, 'index.html'))),
      },
    }
  }
  if (role === 'node') {
    const adapter = dependency(dir, '@teloa/node-dsh-adapter')
    return {
      ...base,
      protocol,
      adapter: program(adapter.dir, 'node-dsh-adapter'),
      engine: dependency(adapter.dir, '@deepseek-ai/dsh').identity,
      framework: dependency(adapter.dir, '@deepseek-ai/cordis').identity,
    }
  }
  throw Error('Unknown release component')
}

export function installedNativeComponents(repository) {
  const packages = join(repository, 'packages/teloa')
  return {
    platform: inspectComponent(
      'platform',
      join(packages, 'platform'),
      join(packages, 'workbench/dist'),
    ),
    node: inspectComponent('node', join(packages, 'node')),
    worker: inspectComponent('worker', join(packages, 'worker')),
  }
}

export function installedContainerComponent(role) {
  return {
    component: inspectComponent(role, '/opt/teloa/' + role, '/opt/teloa/workbench'),
    journal: role === 'node' ? journalVersion('/var/lib/teloa/node/journal.sqlite') : undefined,
  }
}
