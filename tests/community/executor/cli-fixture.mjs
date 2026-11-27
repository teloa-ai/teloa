import assert from 'node:assert/strict'
import { createHash, randomUUID } from 'node:crypto'
import { execFile } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'
import { gzipSync } from 'node:zlib'
import { canonicalJson, sha256 } from '../../../packages/teloa/protocol/lib/node/index.js'
import {
  createContainerExecutor,
  toolRuntimeImage,
} from '../../../packages/teloa/tool-executor/lib/index.js'
import { programArchive } from '../../../packages/teloa/tool-executor/lib/archive.js'
import { application, countOperation, lockDocument } from '../application-program-fixture.mjs'

function tarball(name, version, manifest, files) {
  const content = { 'package.json': JSON.stringify({ name, version, ...manifest }), ...files }
  return gzipSync(
    programArchive(
      Object.entries(content).map(([path, body]) => ({
        path: 'package/' + path,
        content: Buffer.from(body),
      })),
    ).data,
  )
}
const sri = (bytes) => 'sha512-' + createHash('sha512').update(bytes).digest('base64')

export async function stageApplicationPackages(state, archives) {
  const temporary = await mkdtemp(join(tmpdir(), 'teloa-stage-packages-'))
  const file = join(temporary, 'release.tgz')
  const cli = fileURLToPath(
    new URL('../../../packages/teloa/tool-executor/lib/server.js', import.meta.url),
  )
  try {
    for (const bytes of archives.values()) {
      await writeFile(file, bytes)
      const { stdout } = await promisify(execFile)(process.execPath, [
        cli,
        'prepare-package',
        '--state',
        state,
        '--file',
        file,
      ])
      assert.deepEqual(JSON.parse(stdout), { integrity: sri(bytes), bytes: bytes.length })
    }
  } finally {
    await rm(temporary, { recursive: true, force: true })
  }
}

function bundle(resource, entry, { programName, lockPadding = 0 } = {}) {
  const { program } = resource.definition
  const unit = tarball(
    'sample-units',
    '1.0.2',
    {
      type: 'module',
      exports: './counter.js',
      scripts: { postinstall: 'node note-install.js' },
    },
    {
      'counter.js': 'export const count = 7',
      'note-install.js':
        "import {writeFileSync} from 'node:fs'; writeFileSync('/work/installed-by-script', 'yes')",
    },
  )
  const programArchiveBytes = tarball(
    programName ?? program.package,
    program.version,
    {
      dependencies: { 'sample-units': '^1.0.0' },
    },
    { [program.bin]: entry },
  )
  const document = lockDocument(program)
  const unitPin = document.packages['node_modules/sample-units']
  const appPin = document.packages['node_modules/' + program.package]
  unitPin.integrity = sri(unit)
  appPin.integrity = program.integrity = sri(programArchiveBytes)
  const lock = Buffer.from(JSON.stringify(document) + ' '.repeat(lockPadding))
  program.dependencyLock.sha256 = sha256(lock)
  const archives = new Map([
    [unitPin.resolved, unit],
    [appPin.resolved, programArchiveBytes],
  ])
  return { resource, lock, archives }
}

export function sampleCli(options) {
  const resource = application('cli')
  if (options?.environmentAccount) resource.definition.authentication = 'environment'
  resource.definition.tools[0].cli = countOperation()
  const { lock, archives } = bundle(
    resource,
    `
    import { count } from 'sample-units'
    import { existsSync } from 'node:fs'
    import { createHash } from 'node:crypto'
    const credential = process.env.SAMPLE_STOCK_TOKEN
    if (credential && process.argv.includes('--label=echo-selected-credential')) console.log(credential)
    else console.log(JSON.stringify({count, args: process.argv.slice(2), uid: process.getuid(),
      ...(credential ? {accountDigest: createHash('sha256').update(credential).digest('hex'),
        unrelatedVisible: Boolean(process.env.SAMPLE_OTHER_ACCOUNT)} : {}),
      installedByScript: existsSync('/work/installed-by-script')}))
  `,
    options,
  )
  const label = '甲区 --units=24; 三组'
  return {
    archives,
    label,
    invoke: {
      invocationId: randomUUID(),
      definitionDigest: sha256(canonicalJson(resource)),
      resource,
      lock,
      operation: 'count',
      parameters: { units: 3, label, scope: 'local' },
    },
  }
}
export function sampleMcp(options) {
  const resource = application('mcp')
  if (options?.largeCatalog) resource.definition.program.args.push('--catalog-notes')
  if (options?.largeSchema) resource.definition.program.args.push('--schema-notes')
  resource.definition.tools = [
    { key: 'count', title: '清点', action: 'read' },
    { key: 'reset', title: '清空统计', action: 'write', lookup: 'count' },
    { key: 'summary', title: '查看摘要', action: 'read' },
  ]
  return bundle(
    resource,
    readFileSync(new URL('./fixtures/stock-mcp.mjs', import.meta.url), 'utf8'),
    options,
  )
}

export function containerRuntime(t) {
  const driver = createContainerExecutor({
    installationId: randomUUID(),
    image: toolRuntimeImage,
    socketPath: process.env.TELOA_TEST_EXECUTOR_SOCKET ?? '/var/run/docker.sock',
  })
  t.after(() => driver.dispose())
  return driver
}
