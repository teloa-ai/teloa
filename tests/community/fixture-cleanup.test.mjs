import assert from 'node:assert/strict'
import test from 'node:test'
import { stopFixtureDatabase } from './protocol-fixture.mjs'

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
