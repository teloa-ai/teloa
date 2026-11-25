import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { createHash, randomUUID } from 'node:crypto'
import { once, EventEmitter } from 'node:events'
import { test } from 'node:test'
import { promisify } from 'node:util'
import { createContainerExecutor, toolRuntimeImage } from '../lib/index.js'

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
