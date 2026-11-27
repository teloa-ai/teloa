import assert from 'node:assert/strict'
import { createHash, randomUUID } from 'node:crypto'
import test from 'node:test'
import { gzipSync } from 'node:zlib'
import { canonicalJson, sha256 } from '../../../packages/teloa/protocol/lib/node/index.js'
import {
  createContainerExecutor,
  runApplicationCli,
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

function sample({ programName } = {}) {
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
  const lock = Buffer.from(JSON.stringify(document))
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
function runtime(t) {
  const driver = createContainerExecutor({
    installationId: randomUUID(),
    image: toolRuntimeImage,
    socketPath: process.env.TELOA_TEST_EXECUTOR_SOCKET ?? '/var/run/docker.sock',
  })
  t.after(() => driver.dispose())
  return driver
}
test(
  'managed CLI installs the frozen dependency offline, then receives only the declared arguments in its own container',
  { timeout: 90000 },
  async (t) => {
    const driver = runtime(t)
    const { archives, invoke, label } = sample()
    const reads = []
    let starts = 0
    const ports = {
      assertCurrent: async (signal) => signal.throwIfAborted(),
      beforeStart: async () => {
        starts++
      },
      archive: async (url) => {
        reads.push(url.href)
        return archives.get(url.href)
      },
    }
    const result = await runApplicationCli(driver, invoke, ports, AbortSignal.timeout(60000))
    assert.equal(result.exitCode, 0)
    assert.deepEqual(JSON.parse(result.output), {
      count: 7,
      args: ['--format', 'json', 'count', '--label=' + label, '--units=3', '--scope=local'],
      uid: 1000,
      installedByScript: false,
    })
    assert.equal(starts, 1)
    assert.deepEqual(reads, [...archives.keys()].reverse())
  },
)

test('a changed dependency, unknown flag, mixed-up edition or withdrawn permission cannot start a managed CLI', async () => {
  const { invoke, archives } = sample()
  const impossible = async () => assert.fail('attempted to open a container')
  const driver = { open: impossible }
  const ports = {
    assertCurrent: async () => {},
    beforeStart: impossible,
    archive: async (url) => archives.get(url.href),
  }
  const signal = AbortSignal.timeout(5000)
  for (const parameters of [
    {},
    { label: 'one', units: '3' },
    { label: 'one', units: 1.5 },
    { label: true },
    { label: 'one', scope: 'all groups' },
    { label: 'one', arbitrary: true },
  ]) {
    await assert.rejects(
      runApplicationCli(
        driver,
        { ...invoke, parameters },
        { ...ports, archive: impossible },
        signal,
      ),
      /invalid_application_cli_arguments/,
    )
  }
  await assert.rejects(
    runApplicationCli(driver, { ...invoke, definitionDigest: '0'.repeat(64) }, ports, signal),
    { code: 'executor/invalid-input' },
  )
  await assert.rejects(
    runApplicationCli(driver, { ...invoke, lock: Buffer.from('{}') }, ports, signal),
    /lock_digest_mismatch/,
  )
  await assert.rejects(
    runApplicationCli(
      driver,
      invoke,
      { ...ports, archive: async () => Buffer.from('different content') },
      signal,
    ),
    { code: 'executor/application-package-unavailable' },
  )
  await assert.rejects(
    runApplicationCli(
      driver,
      invoke,
      {
        ...ports,
        assertCurrent: async () => {
          throw Error('permission revoked')
        },
        archive: impossible,
      },
      signal,
    ),
    /permission revoked/,
  )
})

test(
  'a tarball with the expected digest but a different published name is rejected before its operation can start',
  { timeout: 60000 },
  async (t) => {
    const { invoke, archives } = sample({ programName: '@sample-desk/other-counter' })
    const driver = runtime(t)
    let starts = 0
    await assert.rejects(
      runApplicationCli(
        driver,
        invoke,
        {
          assertCurrent: async () => {},
          beforeStart: async () => {
            starts++
          },
          archive: async (url) => archives.get(url.href),
        },
        AbortSignal.timeout(45000),
      ),
      { code: 'executor/application-package-unavailable' },
    )
    assert.equal(starts, 0)
  },
)
