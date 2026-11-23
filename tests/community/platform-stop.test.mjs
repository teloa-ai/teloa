import assert from 'node:assert/strict'
import { test } from 'node:test'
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
