import assert from 'node:assert/strict'
import { once } from 'node:events'
import { createServer } from 'node:http'
import { randomUUID } from 'node:crypto'
import { test } from 'node:test'
import { PostgreSqlContainer } from '@testcontainers/postgresql'
import { sessionRoutes, type DeploymentSession } from '@teloa/protocol'
import { createPlatform } from '../src/index.ts'

async function launch(connectionString: string) {
  const ctx = await createPlatform({ connectionString })
  const server = createServer((req, res) => void ctx.http.handle(req, res)).listen(0, '127.0.0.1')
  await once(server, 'listening')
  const binding = server.address()
  assert.ok(binding && typeof binding !== 'string')
  const base = 'http://127.0.0.1:' + binding.port
  async function request(path: string, method = 'GET', value?: unknown, cookie = '') {
    return fetch(base + path, {
      method,
      headers: { 'content-type': 'application/json', cookie },
      ...(value === undefined ? {} : { body: JSON.stringify(value) }),
    })
  }
  async function stop() {
    if (!server.listening) return
    const done = once(server, 'close')
    server.close()
    server.closeAllConnections()
    await done
    await ctx.stop()
  }
  return { ctx, request, stop }
}

function cookieFrom(response: Response) {
  const token = response.headers.get('set-cookie')
  assert.ok(token)
  return token.split(';')[0]!
}

test('a deployment keeps its owner, confirmed history and session revocations across platform restarts', async (t) => {
  const database = await new PostgreSqlContainer('postgres:16.15-alpine').start()
  let platform: Awaited<ReturnType<typeof launch>>
  t.after(async () => {
    try {
      await platform?.stop()
    } finally {
      await database.stop()
    }
  })
  platform = await launch(database.getConnectionUri())
  assert.deepEqual(await (await platform.request(sessionRoutes.current)).json(), {
    status: 'setup-required',
  })
  const invalid = await platform.request(sessionRoutes.initialize, 'POST', {
    password: 'local test account',
    setupCode: 'x'.repeat(43),
  })
  assert.equal(invalid.status, 403)
  const proof = await platform.ctx.identity.createSetupCode()
  const body = { password: 'local test account', setupCode: proof }
  const results = await Promise.all([
    platform.request(sessionRoutes.initialize, 'POST', body),
    platform.request(sessionRoutes.initialize, 'POST', body),
  ])
  assert.deepEqual(results.map((r) => r.status).sort(), [200, 409])
  const created = results.find((r) => r.ok)!
  const firstCookie = cookieFrom(created)
  const owner = (await created.json()) as Extract<DeploymentSession, { status: 'signed-in' }>
  assert.equal(owner.status, 'signed-in')
  await assert.rejects(() => platform.ctx.identity.createSetupCode(), /already_initialized/)
  assert.equal(
    (await platform.request(sessionRoutes.login, 'POST', { password: 'incorrect' })).status,
    401,
  )
  const conversation = await (
    await platform.request('/conversations', 'POST', {}, firstCookie)
  ).json()
  const path = '/conversations/' + conversation.id + '/messages'
  const messageId = randomUUID()
  await platform.ctx.database.pool.query(
    "INSERT INTO conversation_messages(id,conversation_id,role,body) VALUES ($1,$2,'assistant','已确认的回复')",
    [messageId, conversation.id],
  )
  assert.equal((await platform.request(path)).status, 401)
  const teamCount = await platform.ctx.database.pool.query(
    'SELECT (SELECT count(*) FROM teams) teams,(SELECT count(*) FROM workspaces) spaces',
  )
  assert.deepEqual(teamCount.rows, [{ teams: '1', spaces: '1' }])

  await platform.stop()
  platform = await launch(database.getConnectionUri())
  assert.deepEqual(
    await (await platform.request(sessionRoutes.current, 'GET', undefined, firstCookie)).json(),
    owner,
  )
  const history = await (await platform.request(path, 'GET', undefined, firstCookie)).json()
  assert.deepEqual(
    history.messages.map((m: { id: string; body: string }) => [m.id, m.body]),
    [[messageId, '已确认的回复']],
  )
  assert.equal(
    (
      await (
        await platform.request(path + '?after=' + history.cursor, 'GET', undefined, firstCookie)
      ).json()
    ).messages.length,
    0,
  )
  const second = await platform.request(sessionRoutes.login, 'POST', { password: body.password })
  const secondCookie = cookieFrom(second)
  assert.notEqual(firstCookie, secondCookie)
  const devices = await (
    await platform.request(sessionRoutes.sessions, 'GET', undefined, secondCookie)
  ).json()
  assert.equal(devices.length, 2)
  assert.ok(devices.every((d: object) => !('token_hash' in d)))
  assert.equal(
    (
      await platform.request(
        sessionRoutes.sessions + '/' + owner.sessionId,
        'DELETE',
        undefined,
        secondCookie,
      )
    ).status,
    200,
  )
  assert.equal((await platform.request(path, 'GET', undefined, firstCookie)).status, 401)
  assert.equal((await platform.request(path, 'GET', undefined, secondCookie)).status, 200)
  await platform.ctx.identity.resetPassword('new local password')
  assert.equal((await platform.request(path, 'GET', undefined, secondCookie)).status, 401)
  assert.equal(
    (await platform.request(sessionRoutes.login, 'POST', { password: body.password })).status,
    401,
  )
  const next = await platform.request(sessionRoutes.login, 'POST', {
    password: 'new local password',
  })
  const lastCookie = cookieFrom(next)
  assert.equal((await platform.request(sessionRoutes.logout, 'POST', {}, lastCookie)).status, 200)
  assert.equal((await platform.request(path, 'GET', undefined, lastCookie)).status, 401)
})

test('Cordis releases a module route and installs its replacement once', async () => {
  const { Context } = await import('cordis')
  const { httpPlugin } = await import('../src/domains/http/index.ts')
  const ctx = new Context()
  ctx.plugin(httpPlugin)
  let calls = 0
  const consumer = {
    inject: ['http'],
    apply(scope: typeof ctx) {
      scope.http.route(scope, 'GET', '/probe', () => ({ calls: ++calls }))
    },
  }
  const original = ctx.plugin(consumer)
  await ctx.start()
  const server = createServer((req, res) => void ctx.http.handle(req, res)).listen(0, '127.0.0.1')
  await once(server, 'listening')
  try {
    const address = server.address()
    assert.ok(address && typeof address !== 'string')
    const endpoint = 'http://127.0.0.1:' + address.port + '/probe'
    assert.deepEqual(await (await fetch(endpoint)).json(), { calls: 1 })
    original.dispose()
    await ctx.lifecycle.flush()
    assert.equal((await fetch(endpoint)).status, 404)
    ctx.plugin(consumer)
    await ctx.lifecycle.flush()
    assert.deepEqual(await (await fetch(endpoint)).json(), { calls: 2 })
  } finally {
    server.closeAllConnections()
    await new Promise<void>((resolve) => server.close(() => resolve()))
    await ctx.stop()
  }
})
