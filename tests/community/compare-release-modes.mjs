import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { createHash } from 'node:crypto'
import { mkdtemp, readFile, readdir, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, relative, sep } from 'node:path'
import { parseArgs, promisify } from 'node:util'
import { componentDigest } from '../../deploy/community/release/components.mjs'

const run = promisify(execFile)
const sha = (bytes) => createHash('sha256').update(bytes).digest('hex')

// Temporal's generated bundle ends in an inline source map containing machine-specific paths.
function workflowProgram(bytes) {
  const start = bytes.lastIndexOf('\n//# sourceMappingURL=')
  if (start < 0) return bytes
  const match =
    /^\/\/# sourceMappingURL=data:application\/json(?:;charset=utf-8)?;base64,([A-Za-z0-9+/]+={0,2})\r?\n?$/.exec(
      bytes.toString('utf8', start + 1),
    )
  if (!match) return bytes
  const map = JSON.parse(Buffer.from(match[1], 'base64').toString('utf8'))
  assert.ok(
    map.version === 3 && Array.isArray(map.sources) && typeof map.mappings === 'string',
    'Invalid inline workflow source map',
  )
  return bytes.subarray(0, start + 1)
}

export async function workerFingerprint(lib) {
  const entries = await readdir(lib, { recursive: true, withFileTypes: true })
  assert.ok(
    entries.every((entry) => entry.isFile() || entry.isDirectory()),
    'Unexpected Worker file type',
  )
  const paths = entries
    .filter((entry) => entry.isFile() && /\.(js|cjs|mjs|json|wasm)$/.test(entry.name))
    .map((entry) => relative(lib, join(entry.parentPath, entry.name)).split(sep).join('/'))
    .sort()
  assert.ok(paths.includes('workflow-bundle.cjs'), 'Packaged Worker lacks its workflow bundle')
  const raw = [],
    programs = []
  for (const path of paths) {
    const bytes = await readFile(join(lib, path))
    const digest = sha(bytes)
    raw.push([path, digest])
    programs.push([path, path === 'workflow-bundle.cjs' ? sha(workflowProgram(bytes)) : digest])
  }
  return { raw: componentDigest(raw), programs }
}

export function compareReleaseModes(native, compose, nativeFiles, composeFiles) {
  assert.equal(native.mode, 'native')
  assert.equal(compose.mode, 'compose')
  for (const key of ['format', 'edition', 'version', 'databases', 'temporalServer'])
    assert.deepEqual(native[key], compose[key], key)
  assert.equal(
    native.components.worker.codeSha256,
    nativeFiles.raw,
    'Native Worker belongs to this installation',
  )
  assert.equal(
    compose.components.worker.codeSha256,
    composeFiles.raw,
    'Compose Worker belongs to this installation',
  )
  assert.deepEqual(nativeFiles.programs, composeFiles.programs, 'Worker program files differ')
  for (const role of ['platform', 'node', 'worker']) {
    const first = { ...native.components[role], runtime: null }
    const second = { ...compose.components[role], runtime: null }
    if (role === 'worker') {
      delete first.codeSha256
      delete second.codeSha256
    }
    assert.deepEqual(first, second, role + ' component differs between installations')
  }
}

// A server running the same Compose images must report the same installed programs, including
// the Worker bundle. Docker Engine and Compose themselves belong to the host.
export function compareComposeInstallations(local, server) {
  assert.equal(local.mode, 'compose')
  assert.equal(server.mode, 'compose')
  for (const key of ['format', 'edition', 'version', 'components', 'databases', 'temporalServer']) {
    assert.ok(local[key] != null, 'Local Compose receipt lacks ' + key)
    assert.deepEqual(server[key], local[key], 'Server Compose differs from local Compose: ' + key)
  }
}

if (import.meta.main) {
  const { values } = parseArgs({
    options: {
      evidence: { type: 'string' },
      'release-dir': { type: 'string' },
      'server-compose': { type: 'string' },
    },
  })
  if (!values.evidence || !values['release-dir'])
    throw Error('Expected --evidence and --release-dir')
  const report = async (mode) =>
    JSON.parse(await readFile(join(values.evidence, 'release-' + mode + '.json'), 'utf8'))
  const [native, compose] = await Promise.all([report('native'), report('compose')])
  assert.match(compose.images.worker, /^sha256:[a-f0-9]{64}$/)
  const nativeFiles = await workerFingerprint(
    join(values['release-dir'], 'packages/teloa/worker/lib'),
  )
  const dir = await mkdtemp(join(tmpdir(), 'teloa-release-worker-'))
  let container
  try {
    const { stdout } = await run('docker', [
      'create',
      '--pull=never',
      '--network',
      'none',
      '--read-only',
      compose.images.worker,
    ])
    const id = stdout.trim()
    assert.match(id, /^[a-f0-9]{64}$/)
    container = id
    await run('docker', ['cp', id + ':/opt/teloa/worker/lib/.', dir])
    compareReleaseModes(native, compose, nativeFiles, await workerFingerprint(dir))
    console.log(
      'Native and Compose release components, database versions and Worker programs match.',
    )
    if (values['server-compose']) {
      const server = JSON.parse(await readFile(values['server-compose'], 'utf8'))
      compareComposeInstallations(compose, server)
      console.log('The server Compose installation matches the local Compose release.')
    }
  } finally {
    try {
      if (container) await run('docker', ['rm', '-v', container])
    } finally {
      await rm(dir, { recursive: true, force: true })
    }
  }
}
