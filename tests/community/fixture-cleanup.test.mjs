import assert from 'node:assert/strict'
import { once } from 'node:events'
import { createServer, get } from 'node:http'
import test from 'node:test'
import { holdResponses, stopFixtureDatabase } from './protocol-fixture.mjs'
import { startFixtureDatabase } from './database-fixture.mjs'

test('transient Docker startup failures are retried only after cleaning up the named database attempt', async () => {
  const missing = new Error('No host port found for host IP')
  const disconnected = new Error('Failed to connect to Reaper')
  const unmapped = new Error('Expected Reaper to map exposed port 8080')
  const unrelated = new Error('database initialization failed')
  const retryable = new Set([missing, disconnected, unmapped])
  for (const { errors, expected, delays } of [
    { errors: [unmapped, unmapped, unmapped, null], delays: [1000, 2000, 4000] },
    {
      errors: [unmapped, unmapped, unmapped, unmapped],
      expected: unmapped,
      delays: [1000, 2000, 4000],
    },
    { errors: [missing, null], delays: [250] },
    { errors: [disconnected, null], delays: [250] },
    { errors: [disconnected, missing, disconnected], expected: disconnected, delays: [250, 500] },
    { errors: [missing, missing, missing], expected: missing, delays: [250, 500] },
    { errors: [unrelated], expected: unrelated, delays: [] },
  ]) {
    const names = [],
      removed = [],
      paused = []
    const start = async (name) => {
      assert.deepEqual(removed, names)
      assert.match(name, /^teloa-test-postgres-[a-f0-9-]+$/)
      assert.ok(!names.includes(name))
      names.push(name)
      const error = errors[names.length - 1]
      if (error) throw error
      return { name }
    }
    const result = startFixtureDatabase(
      start,
      async (name) => {
        removed.push(name)
      },
      async (milliseconds) => {
        assert.deepEqual(removed, names)
        paused.push(milliseconds)
      },
    )
    if (expected) await assert.rejects(result, (error) => error === expected)
    else assert.deepEqual(await result, { name: names.at(-1) })
    assert.equal(names.length, errors.length)
    assert.deepEqual(paused, delays)
    assert.deepEqual(
      removed,
      names.filter((_, i) => retryable.has(errors[i])),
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

test('a browser disconnect before a late successful response still counts as a cancelled read', async (t) => {
  const server = createServer()
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  t.after(() => new Promise((resolve) => server.close(resolve)))
  const held = holdResponses(server, 'GET', '/', true)
  t.after(held.release)
  const pending = once(server, 'request')
  const request = get('http://127.0.0.1:' + server.address().port + '/')
  const failed = once(request, 'error')
  const [, response] = await pending
  const closed = once(response, 'close')
  request.destroy()
  await Promise.all([failed, closed])
  response.writeHead(200)
  response.end('synthetic file')
  assert.equal(await held.received, 200)
  assert.equal(held.count(), 1)
  assert.ok(held.wasCancelled())
})
