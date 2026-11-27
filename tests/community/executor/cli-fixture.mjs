import { createHash, randomUUID } from 'node:crypto'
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

export function sampleCli({ programName, lockPadding = 0 } = {}) {
  const resource = application('cli')
  const { tools, program } = resource.definition
  tools[0].cli = countOperation()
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
    {
      [program.bin]: `
    import { count } from 'sample-units'
    import { existsSync } from 'node:fs'
    console.log(JSON.stringify({count, args: process.argv.slice(2), uid: process.getuid(),
      installedByScript: existsSync('/work/installed-by-script')}))
  `,
    },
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
export function containerRuntime(t) {
  const driver = createContainerExecutor({
    installationId: randomUUID(),
    image: toolRuntimeImage,
    socketPath: process.env.TELOA_TEST_EXECUTOR_SOCKET ?? '/var/run/docker.sock',
  })
  t.after(() => driver.dispose())
  return driver
}
