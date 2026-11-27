import assert from 'node:assert/strict'
import { fork } from 'node:child_process'
import { once } from 'node:events'
import test from 'node:test'

test('an idle DSH child lives until each scoped read receives its reply or times out', async (t) => {
  const child = fork(
    new URL('./fixtures/scoped-tool-caller.mjs', import.meta.url),
    ['first', 'second', 'timeout'],
    {
      env: {},
      execArgv: [],
      stdio: ['ignore', 'ignore', 'ignore', 'ipc'],
    },
  )
  const calls = new Map(),
    completed = new Map(),
    cancelled = []
  let secondReply
  t.after(() => {
    clearTimeout(secondReply)
    if (child.exitCode === null && child.signalCode === null) child.kill()
  })
  function reply(name) {
    if (child.connected)
      child.send({ type: name + ':reply', id: calls.get(name), value: name }, () => {})
  }
  child.on('message', (message) => {
    if (message.name) completed.set(message.name, message.value ?? message.error)
    else if (message.type.endsWith(':cancel')) cancelled.push(message.id)
    else {
      calls.set(message.call.name, message.id)
      if (calls.size === 3) {
        reply('first')
        secondReply = setTimeout(() => reply('second'), 500)
      }
    }
  })
  const [code, signal] = await once(child, 'exit', { signal: AbortSignal.timeout(10000) })
  assert.deepEqual([code, signal], [0, null])
  assert.deepEqual(Object.fromEntries(completed), {
    first: 'first',
    second: 'second',
    timeout: 'Read unavailable',
  })
  assert.deepEqual(cancelled, [calls.get('timeout')])
})
