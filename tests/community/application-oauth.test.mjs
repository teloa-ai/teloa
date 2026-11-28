import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { test } from 'node:test'
import { setTimeout as delay } from 'node:timers/promises'
import { NodeJournal, TeloaNode } from '../../packages/teloa/node/lib/index.js'
import { protocolFixture } from './protocol-fixture.mjs'
import { activateTeamEmployee } from './business-fixture.mjs'
import { until } from './compose-project.mjs'
import { consent, localServer, oauthTeam, syntheticIssuer } from './application-oauth-fixture.mjs'

test(
  'platform consent binds the session, issuer, resource and calling identity and consumes each rotating credential once',
  { timeout: 100000 },
  async (t) => {
    const f = await protocolFixture(t, { pairAssistant: false }),
      auth = await syntheticIssuer(t)
    const endpoint = 'https://instrument.example.invalid/mcp'
    const app = await oauthTeam(f, '授权仪表甲', endpoint),
      other = await oauthTeam(f, '授权仪表乙', endpoint)
    const owner = await f.json('GET', '/api/session')
    const selection = {
      team: app.team.id,
      app: app.app,
      connection: app.connection,
      identity: app.employee,
    }
    const access = () => f.ctx.applicationOAuth.access(owner, selection, endpoint)
    const expire = () =>
      f.ctx.database.pool.query(
        'UPDATE team_application_oauth SET expires_at=clock_timestamp() WHERE team_id=$1 AND identity_id=$2',
        [app.team.id, app.employee],
      )
    const consentState = async () =>
      (await f.json('GET', app.path)).identities.find((v) => v.identityId === app.employee)
    const revoke = (revision) =>
      f.json('POST', app.path + '/revoke', {
        connectionId: app.connection,
        identityId: app.employee,
        expectedRevision: revision,
      })
    assert.equal((await f.api('GET', app.path, undefined, '')).status, 401)
    assert.equal(
      (await f.api('POST', '/api/application-oauth/redirect', { issuer: 'invalid origin' })).status,
      422,
    )
    assert.deepEqual(
      (await f.json('GET', '/api/application-oauth/apps')).items.map((i) => i.applicationId).sort(),
      [app.app, other.app].sort(),
    )
    assert.equal((await f.api('GET', app.path + '?asEmployee=' + randomUUID())).status, 403)
    assert.equal(
      (await f.api('GET', other.root + '/applications/' + app.app + '/oauth')).status,
      404,
    )
    assert.equal((await consentState()).state, 'unconfigured')
    assert.equal(
      (
        await f.api('POST', app.path + '/logins', {
          connectionId: app.connection,
          identityId: other.employee,
          expectedRevision: 0,
          config: auth.config,
          clientSecret: auth.state.secret,
        })
      ).status,
      404,
    )
    const { begin, callback, ack } = await consent(f, auth, app)
    assert.equal(
      (await f.json('POST', '/api/application-oauth/redirect', { issuer: auth.issuer }))
        .redirectUri,
      begin.redirectUri,
    )
    const otherSession = (
      await f.api('POST', '/api/session/login', { password: 'synthetic owner' })
    ).headers
      .get('set-cookie')
      .split(';')[0]
    assert.equal((await f.api('GET', callback, undefined, otherSession)).status, 400)
    assert.equal((await f.api('GET', callback.replace('/callback/', '/callback/x'))).status, 400)
    assert.equal(auth.state.exchanges, 0)
    assert.equal((await f.api('GET', callback)).status, 200, JSON.stringify(await ack()))
    assert.deepEqual(await ack(), { state: 'saved' })
    assert.equal((await f.api('GET', callback)).status, 400)
    assert.equal(auth.state.exchanges, 1)
    const v = await consentState(),
      first = await access()
    assert.equal(v.subject, 'person-72')
    assert.equal(v.revision, 1)
    assert.ok(auth.issued.has(first))
    const stored = (
      await f.ctx.database.pool.query(
        "SELECT encrypted FROM platform_credentials WHERE purpose='application-oauth'",
      )
    ).rows[0].encrypted.toString()
    for (const secret of [first, auth.state.secret, ...auth.refreshTokens.keys()]) {
      assert.ok(!JSON.stringify(v).includes(secret))
      assert.ok(!stored.includes(secret))
    }
    assert.deepEqual((await f.json('GET', '/api/credentials')).credentials, [])
    await assert.rejects(
      f.ctx.applicationOAuth.access(owner, { ...selection, identity: app.connection }, endpoint),
      /oauth_login_required/,
    )
    await assert.rejects(
      f.ctx.applicationOAuth.access(owner, selection, endpoint + '-other'),
      /oauth_login_required/,
    )
    await expire()
    const gate = { started: Promise.withResolvers(), release: Promise.withResolvers() }
    auth.state.gate = gate
    const renewal = access()
    let concurrent
    try {
      await gate.started.promise
      concurrent = access()
    } finally {
      gate.release.resolve()
    }
    const second = await renewal
    assert.notEqual(second, first)
    assert.equal(auth.state.refreshes, 1)
    assert.equal(await concurrent, second)
    assert.equal(await access(), second)
    const occupied = Promise.withResolvers()
    let held = 0
    const callers = Array.from({ length: f.ctx.database.pool.options.max }, () =>
      f.ctx.database.transaction(async () => {
        if (++held === f.ctx.database.pool.options.max) occupied.resolve()
        await occupied.promise
        let timer
        try {
          return await Promise.race([
            access(),
            new Promise((_, reject) => {
              timer = setTimeout(
                () => reject(Error('credential checkout waited on its own business pool')),
                4000,
              )
            }),
          ])
        } finally {
          clearTimeout(timer)
        }
      }),
    )
    assert.deepEqual(
      await Promise.all(callers),
      callers.map(() => second),
    )
    auth.state.gate = null
    auth.state.subject = 'other-account'
    await expire()
    await assert.rejects(access(), /oauth_subject_changed/)
    assert.equal((await consentState()).state, 'login-required')
    await assert.rejects(access(), /oauth_login_required/)
    const different = await consent(f, auth, app, app.employee, 1)
    assert.equal((await f.api('GET', different.callback)).status, 400)
    assert.equal((await different.ack()).reason, 'oauth_subject_changed')
    await revoke(1)
    await revoke(1)
    assert.equal((await consentState()).state, 'revoked')
    for (const lifetime of [3601, undefined, '2 hours', [300], 1.5, null]) {
      auth.state.lifetime = lifetime
      const refused = await consent(f, auth, app, app.employee, 2)
      assert.equal((await f.api('GET', refused.callback)).status, 400)
      assert.equal((await refused.ack()).reason, 'oauth_short_token_required')
      assert.equal((await consentState()).state, 'revoked')
    }
    auth.state.lifetime = '3600'
    const retry = await consent(f, auth, app, app.employee, 2)
    assert.equal((await f.api('GET', retry.callback)).status, 200)
    auth.state.lifetime = 300
    assert.equal((await consentState()).subject, 'other-account')
    await expire()
    auth.state.gate = { started: Promise.withResolvers(), release: Promise.withResolvers() }
    const rotating = access()
    try {
      await auth.state.gate.started.promise
      await revoke(3)
    } finally {
      auth.state.gate.release.resolve()
    }
    await assert.rejects(rotating, /oauth_identity_changed/)
    assert.equal((await consentState()).state, 'revoked')
  },
)

test(
  'a token that expires while its rotated credentials are being saved never reaches the caller',
  { timeout: 60000 },
  async (t) => {
    const f = await protocolFixture(t, { pairAssistant: false })
    const auth = await syntheticIssuer(t)
    const endpoint = 'https://instrument.example.invalid/mcp'
    const app = await oauthTeam(f, '短期设备账号', endpoint)
    const login = await consent(f, auth, app)
    assert.equal((await f.api('GET', login.callback)).status, 200)
    const owner = await f.json('GET', '/api/session')
    const access = () =>
      f.ctx.applicationOAuth.access(
        owner,
        {
          team: app.team.id,
          app: app.app,
          connection: app.connection,
          identity: app.employee,
        },
        endpoint,
      )
    const account = [app.team.id, app.employee]
    await f.ctx.database.pool.query(
      'UPDATE team_application_oauth SET expires_at=clock_timestamp() WHERE team_id=$1 AND identity_id=$2',
      account,
    )
    const gate = { started: Promise.withResolvers(), release: Promise.withResolvers() }
    auth.state.gate = gate
    auth.state.lifetime = 4
    const pending = access()
    void pending.catch(() => {})
    const lock = await f.ctx.database.pool.connect()
    let wallClock
    try {
      await gate.started.promise
      await lock.query('BEGIN')
      const {
        rows: [holder],
      } = await lock.query(
        'SELECT pg_backend_pid() AS pid FROM team_application_oauth WHERE team_id=$1 AND identity_id=$2 FOR UPDATE',
        account,
      )
      gate.release.resolve()
      await until(
        async () =>
          (
            await f.ctx.database.pool.query(
              'SELECT EXISTS (SELECT FROM pg_stat_activity WHERE $1=ANY(pg_blocking_pids(pid))) AS waiting',
              [holder.pid],
            )
          ).rows[0].waiting,
        Boolean,
        'refreshed credential waiting for its own account row',
        8000,
      )
      // The VM's wall clock can stall or move backwards while the database lock is held.
      const atLock = Date.now()
      wallClock = t.mock.method(Date, 'now', () => atLock)
      await delay(auth.state.lifetime * 1000)
    } finally {
      gate.release.resolve()
      await lock.query('ROLLBACK')
      lock.release()
    }
    try {
      await assert.rejects(pending, /oauth_short_token_required/)
      const { rows } = await f.ctx.database.pool.query(
        'SELECT expires_at FROM team_application_oauth WHERE team_id=$1 AND identity_id=$2',
        account,
      )
      assert.ok(rows[0].expires_at.getTime() <= Date.now(), 'stored access is already expired')
    } finally {
      wallClock?.mock.restore()
    }
    assert.equal(auth.state.refreshes, 1)
    auth.state.lifetime = 300
    assert.ok(auth.issued.has(await access()))
    assert.equal(auth.state.refreshes, 2)
  },
)

test(
  'a paired team Node discovers the protected MCP catalog using only the connection’s short bearer',
  { timeout: 85000 },
  async (t) => {
    const f = await protocolFixture(t, { pairAssistant: false }),
      auth = await syntheticIssuer(t),
      used = []
    const endpoint = await localServer(t, async (req, res) => {
      const bearer = req.headers.authorization?.replace(/^Bearer /u, '')
      if (!auth.issued.has(bearer)) return res.writeHead(401).end()
      used.push(bearer)
      const chunks = []
      for await (const chunk of req) chunks.push(chunk)
      const input = JSON.parse(Buffer.concat(chunks))
      if (input.method === 'notifications/initialized') return res.writeHead(202).end()
      const result =
        input.method === 'initialize'
          ? {
              protocolVersion: input.params.protocolVersion,
              capabilities: { tools: {} },
              serverInfo: { name: 'synthetic meter', version: '1' },
            }
          : { tools: [{ name: 'read.meter', inputSchema: { type: 'object' } }] }
      res
        .writeHead(200, { 'content-type': 'application/json' })
        .end(JSON.stringify({ jsonrpc: '2.0', id: input.id, result }))
    })
    const app = await oauthTeam(f, '已配对仪表', endpoint),
      view = app.root + '/applications/' + app.app + '/mcp-tools'
    const journal = new NodeJournal(':memory:')
    let peer, node, running
    f.closePeers(async () => {
      try {
        await peer?.stop()
        await node?.stop()
        await running
      } finally {
        journal.close()
      }
    })
    const enabled = await activateTeamEmployee(f.json, app.team, f.endpoint, journal.key)
    peer = enabled.peer
    await peer.stop()
    peer = undefined
    node = new TeloaNode(journal, enabled.pairing, async () => {
      throw Error('No agent execution required')
    })
    const ready = Promise.withResolvers()
    running = node.connect(f.endpoint, ready.resolve)
    void running.catch(() => {})
    await Promise.race([running, ready.promise])
    const verify = async (state) => {
      const { id } = await f.json('POST', view + '/checks', { requestId: randomUUID() })
      return until(
        () => f.json('GET', view),
        (v) => v.lastCheck?.id === id && v.lastCheck.state === state,
        'OAuth MCP inventory ' + state,
        16000,
      )
    }
    const employee = await consent(f, auth, app)
    assert.equal((await f.api('GET', employee.callback)).status, 200)
    assert.equal((await verify('failed')).lastCheck.reason, 'runtime_credential_missing')
    assert.deepEqual(used, [])
    const own = await consent(f, auth, app, app.connection)
    assert.equal((await f.api('GET', own.callback)).status, 200)
    assert.deepEqual(
      (await verify('complete')).tools.map((t) => t.name),
      ['read.meter'],
    )
    assert.ok(used.length >= 2 && used.every((token) => auth.issued.has(token)))
    assert.equal(new Set(used).size, 1)
    assert.ok(
      !used.includes(auth.state.secret) && !used.some((token) => auth.refreshTokens.has(token)),
    )
    const callsBeforeExpiry = used.length
    await f.ctx.database.pool.query(
      'UPDATE team_application_oauth SET expires_at=clock_timestamp() WHERE team_id=$1 AND identity_id=$2',
      [app.team.id, app.connection],
    )
    auth.state.lifetime = '2 hours'
    assert.equal((await verify('failed')).lastCheck.reason, 'runtime_credential_missing')
    assert.equal(used.length, callsBeforeExpiry)
    const { identities } = await f.json('GET', app.path)
    assert.equal(
      identities.find((i) => i.identityId === app.connection).loginHint,
      'oauth_short_token_required',
    )
    assert.equal(identities.find((i) => i.identityId === app.employee).loginHint, undefined)
    const renewals = auth.state.refreshes
    await verify('failed')
    assert.equal(auth.state.refreshes, renewals)
    assert.equal(used.length, callsBeforeExpiry)
    auth.state.lifetime = 3600
    const corrected = await consent(f, auth, app, app.connection, 1)
    assert.equal((await f.api('GET', corrected.callback)).status, 200)
    const restored = (await f.json('GET', app.path)).identities.find(
      (i) => i.identityId === app.connection,
    )
    assert.equal(restored.state, 'active')
    assert.equal(restored.loginHint, undefined)
    await verify('complete')
    assert.ok(used.length > callsBeforeExpiry)
    await f.json('POST', app.path + '/revoke', {
      connectionId: app.connection,
      identityId: app.connection,
      expectedRevision: 2,
    })
    const count = used.length
    assert.equal((await verify('failed')).lastCheck.reason, 'runtime_credential_missing')
    assert.equal(used.length, count)
  },
)

test(
  'only the scopes declared by the adopted application may reach an employee, including after a refresh',
  { timeout: 65000 },
  async (t) => {
    const f = await protocolFixture(t, { pairAssistant: false }),
      auth = await syntheticIssuer(t)
    const required = ['records.read', 'cases.read']
    const endpoint = 'https://instrument.example.invalid/mcp'
    const app = await oauthTeam(f, '权限声明', endpoint, { scopes: required })
    assert.deepEqual((await f.json('GET', app.path)).scopes, required)
    for (const invalid of [
      'records.read',
      'records.read cases.read extra',
      'records.read records.read',
    ]) {
      const result = await f.api('POST', app.path + '/logins', {
        identityId: app.employee,
        connectionId: app.connection,
        expectedRevision: 0,
        config: { ...auth.config, scopes: invalid },
        clientSecret: auth.state.secret,
      })
      assert.equal(result.status, 409)
      assert.match(await result.text(), /oauth_scope_changed/)
    }
    assert.equal(auth.state.exchanges, 0)
    auth.config.scopes = required.toReversed().join(' ')
    for (const actual of [
      'records.read',
      'records.read cases.read extra',
      'records.read records.read',
    ]) {
      auth.state.returnedScopes = actual
      const login = await consent(f, auth, app)
      assert.equal(new URL(login.begin.startUrl).searchParams.get('scope'), required.join(' '))
      assert.equal((await f.api('GET', login.callback)).status, 400)
      assert.equal((await login.ack()).reason, 'oauth_scope_changed')
    }
    assert.equal(auth.state.profileReads, 0)
    auth.state.returnedScopes = auth.config.scopes
    const accepted = await consent(f, auth, app)
    assert.equal((await f.api('GET', accepted.callback)).status, 200)
    const owner = await f.json('GET', '/api/session')
    const selection = {
      team: app.team.id,
      app: app.app,
      identity: app.employee,
      connection: app.connection,
    }
    assert.ok(auth.issued.has(await f.ctx.applicationOAuth.access(owner, selection, endpoint)))
    await f.ctx.database.pool.query(
      'UPDATE team_application_oauth SET expires_at=clock_timestamp() WHERE identity_id=$1',
      [app.employee],
    )
    auth.state.returnedScopes = 'records.read cases.read extra'
    await assert.rejects(
      f.ctx.applicationOAuth.access(owner, selection, endpoint),
      /oauth_scope_changed/,
    )
    const current = (await f.json('GET', app.path)).identities.find(
      (i) => i.identityId === app.employee,
    )
    assert.equal(current.state, 'login-required')
    assert.equal(auth.state.profileReads, 1)
    await assert.rejects(
      f.ctx.applicationOAuth.access(owner, selection, endpoint),
      /oauth_login_required/,
    )
  },
)
