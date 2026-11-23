import assert from 'node:assert/strict'
import { test } from 'node:test'
import { once } from 'node:events'
import { createServer } from 'node:http'
import { PostgreSqlContainer } from '@testcontainers/postgresql'
import { createPlatform } from '../../packages/teloa/platform/lib/index.js'

test(
  'concurrent platform stops drain pending plugin work and an acquired PostgreSQL transaction',
  { timeout: 45000 },
  async (t) => {
    const postgres = await new PostgreSqlContainer('postgres:16.15-alpine').start()
    t.after(() => postgres.stop())
    const ctx = await createPlatform({ connectionString: postgres.getConnectionUri() })
    const db = ctx.database,
      entered = Promise.withResolvers(),
      release = Promise.withResolvers()
    const writing = db.transaction(async (c) => {
      await c.query('CREATE TABLE shutdown_receipt(id integer)')
      entered.resolve()
      await release.promise
      await c.query('INSERT INTO shutdown_receipt VALUES(1)')
    })
    await entered.promise
    const preparing = Promise.withResolvers(),
      finish = Promise.withResolvers()
    ctx.on('platform-stopping', async () => {
      preparing.resolve()
      await finish.promise
    })
    let stopped = false
    const stopping = Promise.all([ctx.stop(), ctx.stop()]).then(() => {
      stopped = true
    })
    await preparing.promise
    assert.equal(stopped, false)
    finish.resolve()
    await new Promise(setImmediate)
    assert.equal(stopped, false)
    release.resolve()
    await writing
    await stopping
    assert.equal(db.pool.totalCount, 0)
    const restarted = await createPlatform({ connectionString: postgres.getConnectionUri() })
    try {
      assert.deepEqual(
        (await restarted.database.pool.query('SELECT id FROM shutdown_receipt')).rows,
        [{ id: 1 }],
      )
    } finally {
      await restarted.stop()
    }
  },
)

test(
  'stopping with a connected workbench closes SSE and removes the original execution listener',
  { timeout: 45000 },
  async (t) => {
    const postgres = await new PostgreSqlContainer('postgres:16.15-alpine').start()
    let ctx, server
    t.after(async () => {
      try {
        await ctx?.stop()
      } finally {
        if (server) {
          server.closeAllConnections()
          await new Promise((done) => server.close(done))
        }
        await postgres.stop()
      }
    })
    ctx = await createPlatform({ connectionString: postgres.getConnectionUri() })
    const updates = ctx.executions.updates,
      baseline = updates.listenerCount('update')
    server = createServer((req, res) => void ctx.http.handle(req, res))
    server.listen(0, '127.0.0.1')
    await once(server, 'listening')
    const base = 'http://127.0.0.1:' + server.address().port
    const initialized = await fetch(base + '/api/session/initialize', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        password: 'synthetic owner',
        setupCode: await ctx.identity.createSetupCode(),
      }),
    })
    assert.equal(initialized.status, 200)
    const cookie = initialized.headers.get('set-cookie').split(';')[0]
    await initialized.arrayBuffer()
    const sub = await fetch(base + '/workbench/subscriptions', {
      method: 'POST',
      headers: { cookie, 'content-type': 'application/json' },
      body: JSON.stringify({ conversations: [] }),
    })
    assert.equal(sub.status, 200)
    const { subscriptionId, cursor } = await sub.json()
    const stream = await fetch(
      base + '/workbench/events?' + new URLSearchParams({ subscription: subscriptionId, cursor }),
      { headers: { cookie } },
    )
    assert.equal(stream.status, 200)
    assert.equal(updates.listenerCount('update'), baseline + 1)
    const [body] = await Promise.all([stream.text(), ctx.stop()])
    assert.match(body, /: Teloa workbench/)
    assert.ok(updates.listenerCount('update') <= baseline)
  },
)
