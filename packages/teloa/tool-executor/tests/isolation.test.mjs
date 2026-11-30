import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { createHash, randomUUID } from 'node:crypto'
import { once, EventEmitter } from 'node:events'
import { test } from 'node:test'
import { promisify } from 'node:util'
import { createContainerExecutor, toolRuntimeImage } from '../lib/index.js'
import { DockerEngine } from '../lib/docker.js'

const execute = promisify(execFile)
const socket = process.env.TELOA_TEST_EXECUTOR_SOCKET ?? '/var/run/docker.sock'
const counter = Buffer.from(`
const fs = require('node:fs')
require('node:readline').createInterface({ input: process.stdin }).on('line', line => {
  const { increment } = JSON.parse(line)
  const previous = fs.existsSync('sum') ? Number(fs.readFileSync('sum', 'utf8')) : 0
  const value = previous + increment
  fs.writeFileSync('sum', String(value))
  process.stdout.write(JSON.stringify({ value, uid: process.getuid() }) + '\\n')
})
`)

for (const lost of [false, true]) {
  test(
    'withdrawal during a ' + (lost ? 'lost' : 'delayed') + ' Docker creation receipt',
    async (t) => {
      const driver = createContainerExecutor({
        socketPath: socket,
        image: toolRuntimeImage,
        installationId: randomUUID(),
      })
      const created = Promise.withResolvers()
      const release = Promise.withResolvers()
      const revoke = new AbortController()
      let creates = 0,
        starts = 0,
        notifications = 0,
        messages = 0,
        programId,
        disposing
      const removals = []
      const request = DockerEngine.prototype.request
      t.mock.method(DockerEngine.prototype, 'request', async function (method, path, ...args) {
        if (method === 'DELETE') removals.push(path.split('?')[0])
        if (programId && path === '/containers/' + programId + '/start') starts++
        const result = await request.call(this, method, path, ...args)
        if (
          method === 'POST' &&
          path.startsWith('/containers/create?') &&
          args[0]?.User === '1000:1000'
        ) {
          creates++
          programId = result.Id
          created.resolve()
          await release.promise
          if (lost) throw Error('synthetic lost creation reply')
        }
        return result
      })
      const opening = driver.open(
        {
          isolationKey: createHash('sha256').update(randomUUID()).digest('hex'),
          entry: 'counter.cjs',
          files: [{ path: 'counter.cjs', content: counter }],
          args: [],
          environment: {},
        },
        {
          assertCurrent: async () => {},
          message: () => {
            messages++
          },
          closed() {
            notifications++
            // The session owner also shuts down its executor on notification.
            disposing = driver.dispose()
            void disposing.catch(() => {})
          },
        },
        AbortSignal.any([revoke.signal, AbortSignal.timeout(45000)]),
      )
      try {
        await Promise.race([created.promise, opening.then(() => assert.fail('unexpected open'))])
        revoke.abort()
        const stopping = driver.dispose()
        void stopping.catch(() => {})
        assert.equal(notifications, 1)
        assert.equal(removals.length, 1)
        assert.match(removals[0], /-stage$/)
        release.resolve()
        await assert.rejects(opening, { code: 'executor/unavailable' })
        await Promise.all([disposing, stopping])
        assert.equal(creates, 1)
        assert.equal(starts, 0)
        assert.equal(messages, 0)
        assert.equal(notifications, 1)
        assert.equal(removals.filter((path) => path.startsWith('/containers/')).length, 2)
        assert.equal(removals.filter((path) => path.startsWith('/volumes/')).length, 1)
        for (const cmd of [
          ['container', 'ls', '-aq'],
          ['volume', 'ls', '-q'],
        ]) {
          const { stdout } = await execute('docker', [
            '--host',
            'unix://' + socket,
            ...cmd,
            '--filter',
            'label=ai.teloa.tool-executor=' + driver.instanceId,
          ])
          assert.equal(stdout.trim(), '')
        }
      } finally {
        release.resolve()
        await driver.dispose()
      }
    },
  )
}

test(
  'two authorized sessions with the same program have private working files and revoke independently',
  { timeout: 90000 },
  async () => {
    const driver = createContainerExecutor({
      socketPath: socket,
      image: toolRuntimeImage,
      installationId: randomUUID(),
    })
    const signal = AbortSignal.timeout(60000)
    const byInstance = ['--filter', 'label=ai.teloa.tool-executor=' + driver.instanceId]
    async function remaining(args) {
      const { stdout } = await execute('docker', [
        '--host',
        'unix://' + socket,
        ...args,
        ...byInstance,
      ])
      return stdout.trim() ? stdout.trim().split('\n').length : 0
    }
    async function start() {
      let active = true
      const results = new EventEmitter()
      const program = await driver.open(
        {
          isolationKey: createHash('sha256').update(randomUUID()).digest('hex'),
          entry: 'counter.cjs',
          files: [{ path: 'counter.cjs', content: counter }],
          args: [],
          environment: {},
        },
        {
          assertCurrent: async () => {
            if (!active) throw Error('permission withdrawn')
          },
          message: (value) => results.emit('result', value),
          closed: () => {},
        },
        signal,
      )
      return {
        program,
        revoke: () => {
          active = false
        },
        async add(increment) {
          const reply = once(results, 'result', { signal })
          await program.send({ increment })
          return (await reply)[0]
        },
      }
    }
    try {
      const [first, second] = await Promise.all([start(), start()])
      assert.notEqual(first.program.containerId, second.program.containerId)
      assert.equal(await remaining(['volume', 'ls', '-q']), 2)
      assert.deepEqual(await first.add(3), { value: 3, uid: 1000 })
      assert.deepEqual(await first.add(2), { value: 5, uid: 1000 })
      assert.deepEqual(await second.add(7), { value: 7, uid: 1000 })
      first.revoke()
      await assert.rejects(first.program.send({ increment: 1 }))
      assert.equal(first.program.closed, true)
      assert.equal(await remaining(['volume', 'ls', '-q']), 1)
      assert.deepEqual(await second.add(1), { value: 8, uid: 1000 })
      await second.program.close()
      assert.equal(await remaining(['volume', 'ls', '-q']), 0)
    } finally {
      await driver.dispose()
    }
    assert.equal(await remaining(['container', 'ls', '-aq']), 0)
  },
)
