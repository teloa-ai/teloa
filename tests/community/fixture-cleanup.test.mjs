import assert from 'node:assert/strict'
import test from 'node:test'
import { stopFixtureDatabase } from './protocol-fixture.mjs'
import { startFixtureDatabase } from './database-fixture.mjs'

test('transient Docker startup failures are retried only after cleaning up the named database attempt', async () => {
  const missing = new Error('No host port found for host IP')
  const disconnected = new Error('Failed to connect to Reaper')
  const unrelated = new Error('database initialization failed')
  for (const { errors, expected } of [
    { errors: [missing, null] },
    { errors: [disconnected, null] },
    { errors: [disconnected, missing, disconnected], expected: disconnected },
    { errors: [missing, missing, missing], expected: missing },
    { errors: [unrelated], expected: unrelated },
  ]) {
    const names = [],
      removed = []
    const start = async (name) => {
      assert.deepEqual(removed, names)
      assert.match(name, /^teloa-test-postgres-[a-f0-9-]+$/)
      assert.ok(!names.includes(name))
      names.push(name)
      const error = errors[names.length - 1]
      if (error) throw error
      return { name }
    }
    const result = startFixtureDatabase(start, async (name) => {
      removed.push(name)
    })
    if (expected) await assert.rejects(result, (error) => error === expected)
    else assert.deepEqual(await result, { name: names.at(-1) })
    assert.equal(names.length, errors.length)
    assert.deepEqual(
      removed,
      names.filter((_, i) => errors[i] === missing || errors[i] === disconnected),
    )
  }
})

test('database fixture cleanup only retries a running-container conflict and finishes on removal', async () => {
  const running = Object.assign(new Error('cannot remove container: container is running'), {
    statusCode: 409,
  })
  const missing = Object.assign(new Error('no such container'), { statusCode: 404 })
  const unrelated = Object.assign(new Error('volume is in use'), { statusCode: 409 })
  for (const { errors, expected } of [
    { errors: [running, null] },
    { errors: [missing] },
    { errors: [unrelated], expected: unrelated },
    { errors: [running, running, running], expected: running },
  ]) {
    let calls = 0
    const database = {
      async stop(options) {
        assert.deepEqual(options, { timeout: 5 })
        const error = errors[calls++]
        if (error) throw error
      },
    }
    if (expected) await assert.rejects(stopFixtureDatabase(database), (error) => error === expected)
    else await stopFixtureDatabase(database)
    assert.equal(calls, errors.length)
  }
})
