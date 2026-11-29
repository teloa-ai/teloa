import assert from 'node:assert/strict'
import { execFile, spawn } from 'node:child_process'
import { createHash, randomUUID } from 'node:crypto'
import { once } from 'node:events'
import { chmod, copyFile, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createInterface } from 'node:readline'
import { test } from 'node:test'
import { promisify } from 'node:util'

import { exercisePlatformPermit } from './platform-supervisor.mjs'
import { exerciseSupervisor } from './supervisor.mjs'

const exec = promisify(execFile)
const docker = async (...args) =>
  (await exec('docker', args, { timeout: 600000, maxBuffer: 4 * 1024 * 1024 })).stdout.trim()

let builtImage
const hostImage = () =>
  (builtImage ??= exec(process.execPath, ['deploy/community/prepare-extension-image.mjs'], {
    cwd: process.env.TELOA_TEST_EXTENSION_RELEASE,
    timeout: 600000,
  }).then(({ stdout }) => stdout.trim()))

// The loaded plugin records its actual start and disposal independently of the management response.
async function packageFixture(dir) {
  const pkg = join(dir, 'package')
  await mkdir(pkg)
  await writeFile(
    join(pkg, 'package.json'),
    JSON.stringify({
      name: '@fixture/ledger',
      version: '1.0.0',
      type: 'module',
      dsh: { bundle: { patch: './cordis.patch.yml' } },
    }),
  )
  await writeFile(
    join(pkg, 'cordis.patch.yml'),
    JSON.stringify([{ insert: [{ id: 'receipt', name: './main.mjs' }] }]),
  )
  await writeFile(
    join(pkg, 'main.mjs'),
    [
      "import { appendFileSync } from 'node:fs'",
      "const log = (event) => appendFileSync('/var/lib/teloa/extension/fixture-log', event + '\\n')",
      'export function apply(ctx) {',
      "  console.info('Fixture extension ready')",
      "  process.stderr.write('Fixture extension started\\n')",
      "  log('started')",
      "  ctx.effect(() => () => { process.stderr.write('Fixture extension stopped\\n'); log('stopped') })",
      '}',
    ].join('\n'),
  )
  const file = join(dir, 'bundle.tgz')
  await exec('tar', ['-czf', file, '-C', dir, 'package'])
  return {
    file,
    digest: createHash('sha256')
      .update(await readFile(file))
      .digest('hex'),
  }
}

test(
  'two isolated DSH hosts install, hot-load, stop and restore only their own reviewed edition',
  { timeout: 750000 },
  async (t) => {
    const root = await mkdtemp(join(tmpdir(), 'teloa-extension-'))
    t.after(() => rm(root, { recursive: true, force: true }))
    const image = await hostImage()
    assert.match(image, /^sha256:[0-9a-f]{64}$/)
    const { file, digest } = await packageFixture(root)
    const label = 'ai.teloa.extension.test=' + randomUUID()
    const volumes = new Set(),
      containers = new Set()
    t.after(async () => {
      await Promise.all([...containers].map((name) => docker('rm', '-f', name).catch(() => {})))
      await Promise.all([...volumes].map((name) => docker('volume', 'rm', name)))
    })
    const selection = () => ({
      teamId: randomUUID(),
      environmentId: randomUUID(),
      resourceId: randomUUID(),
      name: '@fixture/ledger',
      version: '1.0.0',
      digest,
    })
    async function volume() {
      const name = await docker('volume', 'create', '--label', label)
      volumes.add(name)
      return name
    }
    async function launch(target, storage, { live = true, restore = false } = {}) {
      const input = join(root, randomUUID())
      await mkdir(input)
      await chmod(input, 0o755)
      await copyFile(file, join(input, 'bundle.tgz'))
      await writeFile(join(input, 'selection.json'), JSON.stringify(target))
      const name = 'teloa-extension-' + randomUUID()
      containers.add(name)
      const child = spawn(
        'docker',
        [
          'run',
          '--rm',
          '--interactive',
          '--name',
          name,
          '--label',
          label,
          '--network',
          'none',
          '--read-only',
          '--cap-drop',
          'ALL',
          '--user',
          '1000:1000',
          '--security-opt',
          'no-new-privileges',
          '--pids-limit',
          '96',
          '--memory',
          '512m',
          '--cpus',
          '1',
          '--tmpfs',
          '/tmp:rw,noexec,nosuid,nodev,size=192m,mode=1777',
          '--mount',
          'type=bind,src=' + input + ',dst=/run/teloa/extension,readonly',
          '--mount',
          'type=volume,src=' + storage + ',dst=/var/lib/teloa/extension',
          '-e',
          'TELOA_EXTENSION_HOT_RELOAD=' + Number(live),
          '-e',
          'TELOA_EXTENSION_RESTORE=' + Number(restore),
          image,
        ],
        { stdio: ['pipe', 'pipe', 'pipe'] },
      )
      const done = once(child, 'exit')
      let diagnostic = ''
      child.stderr.on('data', (chunk) => {
        diagnostic = (diagnostic + chunk).slice(-1000)
      })
      child.stdin.on('error', () => {})
      const lines = createInterface({ input: child.stdout })[Symbol.asyncIterator]()
      const receive = async () => {
        let timer
        try {
          const line = await Promise.race([
            lines.next(),
            new Promise((_, reject) => {
              timer = setTimeout(
                () => reject(new Error('Timed out waiting for isolated host: ' + diagnostic)),
                45000,
              )
            }),
          ])
          assert.ok(!line.done, 'Host closed the connection: ' + diagnostic)
          return JSON.parse(line.value)
        } finally {
          clearTimeout(timer)
        }
      }
      const ready = await receive()
      async function send(op) {
        const id = randomUUID()
        child.stdin.write(JSON.stringify({ id, op }) + '\n')
        const result = await receive()
        assert.equal(result.id, id)
        return result
      }
      return {
        name,
        ready,
        send,
        done,
        log: () => docker('exec', name, 'cat', '/var/lib/teloa/extension/fixture-log'),
        async close() {
          assert.ok((await send('close')).closed)
          assert.equal((await done)[0], 0)
        },
      }
    }

    const a = selection(),
      b = selection()
    const av = await volume(),
      bv = await volume()
    const first = await launch(a, av),
      second = await launch(b, bv)
    assert.equal(first.ready.status.runtime, 'absent')
    assert.equal(second.ready.status.runtime, 'absent')
    for (const host of [first, second]) {
      const info = JSON.parse(await docker('inspect', host.name))[0]
      assert.equal(info.HostConfig.NetworkMode, 'none')
      assert.equal(info.HostConfig.ReadonlyRootfs, true)
      assert.equal(info.HostConfig.Privileged, false)
      assert.equal(info.Config.User, '1000:1000')
      assert.deepEqual(info.HostConfig.CapDrop, ['ALL'])
      assert.deepEqual(info.Mounts.map((m) => [m.Destination, m.RW]).sort(), [
        ['/run/teloa/extension', false],
        ['/var/lib/teloa/extension', true],
      ])
      assert.equal((await host.send('enable')).error, 'extension_artifact_not_installed')
      assert.equal((await host.send('install')).status.runtime, 'stopped')
      assert.equal((await host.send('install')).status.selected, false)
    }
    assert.equal((await first.send('enable')).status.active, 1)
    assert.equal((await first.send('enable')).status.runtime, 'running')
    assert.equal(await first.log(), 'started')
    assert.equal((await second.send('status')).status.runtime, 'stopped')
    assert.equal((await first.send('disable')).status.active, 0)
    assert.equal(await first.log(), 'started\nstopped')
    await second.close()
    await first.send('enable')
    await first.close()
    const restored = await launch(a, av, { restore: true })
    assert.equal(restored.ready.status.runtime, 'running')
    assert.equal((await restored.log()).split('\n').filter((e) => e === 'started').length, 3)
    await restored.close()
    const denied = await launch(a, av)
    assert.equal(denied.ready.status.runtime, 'stopped')
    assert.equal(denied.ready.status.selected, false)
    assert.equal((await denied.log()).split('\n').filter((e) => e === 'started').length, 3)
    await denied.close()

    for (const [target, reason] of [
      [b, 'extension_profile_scope_mismatch'],
      [{ ...a, digest: '0'.repeat(64) }, 'extension_artifact_digest_mismatch'],
    ]) {
      const host = await launch(target, av, { restore: true })
      assert.deepEqual(host.ready, { ready: false, error: reason })
      assert.equal((await host.done)[0], 1)
    }
    const wrong = await launch({ ...a, name: 'another-bundle' }, await volume())
    assert.equal((await wrong.send('install')).error, 'extension_artifact_identity_mismatch')
    assert.equal((await wrong.send('status')).status.runtime, 'absent')
    await wrong.close()
    const cold = await launch(b, bv, { live: false })
    const queued = await cold.send('enable')
    assert.equal(queued.application, 'restart-required')
    assert.equal(queued.status.selected, true)
    assert.equal((await cold.send('status')).status.restartRequired, true)
    assert.equal(queued.status.runtime, 'stopped')
    await cold.close()
    const restarted = await launch(b, bv, { live: false, restore: true })
    assert.equal(restarted.ready.status.runtime, 'running')
    assert.equal(restarted.ready.status.restartRequired, undefined)
    const stopping = await restarted.send('disable')
    assert.equal(stopping.application, 'restart-required')
    assert.equal(stopping.status.runtime, 'running')
    assert.equal((await restarted.send('status')).status.restartRequired, true)
    await restarted.close()
    const stopped = await launch(b, bv, { live: false, restore: true })
    assert.equal(stopped.ready.status.runtime, 'stopped')
    assert.equal(stopped.ready.status.restartRequired, undefined)
    assert.equal(await stopped.log(), 'started\nstopped')
    await stopped.close()
  },
)

test(
  'the trusted supervisor enforces team scope, withdraws a running grant and retains only owned state',
  { timeout: 750000 },
  async (t) => {
    const dir = await mkdtemp(join(tmpdir(), 'teloa-extension-supervisor-'))
    t.after(() => rm(dir, { recursive: true, force: true }))
    const { file, digest } = await packageFixture(dir)
    await exerciseSupervisor(t, {
      imageId: await hostImage(),
      archive: await readFile(file),
      digest,
      docker,
    })
  },
)

test(
  'a live isolated host must retain the exact authorization granted by its platform',
  { timeout: 750000 },
  async (t) => {
    const dir = await mkdtemp(join(tmpdir(), 'teloa-extension-platform-'))
    t.after(() => rm(dir, { recursive: true, force: true }))
    const { file } = await packageFixture(dir)
    await exercisePlatformPermit(t, {
      directory: join(dir, 'recovery'),
      imageId: await hostImage(),
      archive: await readFile(file),
      docker,
    })
  },
)
