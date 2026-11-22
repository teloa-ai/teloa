import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { once } from 'node:events'
import { mkdtemp, rm } from 'node:fs/promises'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { test } from 'node:test'
import { PostgreSqlContainer } from '@testcontainers/postgresql'
import type { TeamDetail } from '@teloa/protocol'
import { cookieFrom, launch } from './platform-fixture.ts'

test(
  'read-only HTTP history resumes at the committed cursor with the scoped service credential',
  { timeout: 90000 },
  async (t) => {
    const dir = await mkdtemp(join(tmpdir(), 'teloa-collection-')),
      pg = await new PostgreSqlContainer('postgres:16.15-alpine').start()
    const secret = 'synthetic-' + randomUUID(),
      requests: { path: string; cursor: string | null; valid: boolean }[] = []
    let mode: 'first' | 'broken' | 'resume' | 'redirect' | 'unknown' | 'withdrawn' = 'first'
    const remote = createServer((req, res) => {
      const url = new URL(req.url ?? '/', 'http://fixture.invalid')
      requests.push({
        path: url.pathname,
        cursor: url.searchParams.get('cursor'),
        valid: req.method === 'GET' && req.headers.authorization === 'Bearer ' + secret,
      })
      if (!requests.at(-1)!.valid) {
        res.writeHead(401)
        res.end()
        return
      }
      if (mode === 'broken') {
        res.writeHead(200, { 'content-type': 'application/json', 'content-length': '4096' })
        res.write('{"items":')
        res.destroy()
        return
      }
      if (mode === 'redirect') {
        res.writeHead(302, { location: '/different' })
        res.end()
        return
      }
      const first = mode === 'first',
        withdrawn = mode === 'withdrawn'
      const item = {
        eventKey: mode,
        revision: mode,
        order: first ? '1' : withdrawn ? '3' : '2',
        record: {
          id: '123',
          title: 'Synthetic event',
          severity: first ? 'high' : 'medium',
          status: 'open',
          withdrawn,
          ...(first ? {} : { 'changed-at': '2026-01-02T10:00:00Z' }),
          unselected: 'source-only',
        },
      }
      res.setHeader('content-type', 'application/json')
      res.end(
        JSON.stringify({
          format: 'teloa.changes/v1',
          batchKey: mode,
          nextCursor: mode,
          hasMore: false,
          coverage: { from: '2026-01-01T00:00:00Z', to: '2026-01-03T00:00:00Z' },
          items: mode === 'unknown' ? [] : [item],
          gaps: mode === 'unknown' ? [{ period: null, reason: 'incomplete-range' }] : [],
        }),
      )
    }).listen(0, '127.0.0.1')
    await once(remote, 'listening')
    const address = remote.address()
    assert.ok(address && typeof address !== 'string')
    const app = launch(pg.getConnectionUri(), { credentialMasterFile: join(dir, 'master') })
    t.after(async () => {
      try {
        await (await app).stop()
      } finally {
        remote.closeAllConnections()
        await new Promise((done) => remote.close(done))
        await pg.stop()
        await rm(dir, { recursive: true, force: true })
      }
    })
    const { request } = await app
    const cookie = cookieFrom(
      await request('/api/session/initialize', 'POST', {
        setupCode: await (await app).ctx.identity.createSetupCode(),
        password: 'synthetic stream owner',
      }),
    )
    const json = async (path: string, method = 'GET', body?: unknown) => {
      const res = await request(path, method, body, cookie)
      assert.equal(res.status, 200, await res.clone().text())
      return res.json()
    }
    const source = {
        kind: 'official',
        source: 'teloa',
        key: 'security-operations',
        version: '1.0.0',
      },
      target = { mode: 'new-team', name: 'Synthetic collection team' }
    const preview = await json('/api/team-preparations/preview', 'POST', { source, target })
    const team: TeamDetail = (
      await json('/api/team-preparations', 'POST', {
        requestId: randomUUID(),
        source,
        target,
        digest: preview.digest,
      })
    ).team
    const prefix = '/api/teams/' + team.id,
      def = team.resources.find((r) => r.resource.kind === 'data-source')!
    const credential = await json('/api/credentials', 'POST', {
      teamId: team.id,
      name: 'Synthetic collector',
      value: secret,
    })
    const connector = await json('/api/accounts', 'POST', {
      teamId: team.id,
      kind: 'connection',
      name: 'Synthetic endpoint',
      settings: { url: 'http://127.0.0.1:' + address.port + '/history', secret: { mode: 'none' } },
    })
    const collector = await json('/api/accounts', 'POST', {
      teamId: team.id,
      kind: 'collector',
      name: 'Reader',
      settings: {
        principal: 'read',
        readOnly: true,
        secret: { mode: 'platform', credentialId: credential.id },
      },
    })
    const binding = {
      definitionId: def.id,
      connectionId: connector.id,
      collectorId: collector.id,
      target: { kind: 'platform' },
    }
    const a = await json(prefix + '/sources', 'POST', {
        ...binding,
        requestId: randomUUID(),
        name: 'A',
      }),
      b = await json(prefix + '/sources', 'POST', {
        ...binding,
        requestId: randomUUID(),
        name: 'B',
      })
    const route = (r: typeof a) => prefix + '/sources/' + r.id + '/rules/' + r.ruleId
    const sync = (r: typeof a) => json(route(r) + '/sync', 'POST'),
      progress = (r: typeof a) => json(route(r) + '/progress')
    const [one, other] = await Promise.all([sync(a), sync(b)])
    assert.notEqual(one.factIds[0], other.factIds[0])
    assert.ok(requests.every((r) => r.valid && r.cursor === null))
    const original = await json(prefix + '/sources/' + a.id + '/facts/' + one.factIds[0])
    assert.equal(original.occurredAt, null)
    assert.equal(original.fields.unselected, undefined)
    mode = 'broken'
    assert.equal((await request(route(a) + '/sync', 'POST', {}, cookie)).status, 503)
    assert.equal((await progress(a)).rule.cursor, 'first')
    mode = 'redirect'
    assert.equal((await request(route(a) + '/sync', 'POST', {}, cookie)).status, 503)
    assert.equal(
      requests.some((r) => r.path === '/different'),
      false,
    )
    mode = 'resume'
    const newer = await sync(a)
    assert.equal(requests.at(-1)?.cursor, 'first')
    assert.equal((await progress(b)).rule.cursor, 'first')
    const changed = await json(prefix + '/sources/' + a.id + '/facts/' + newer.factIds[0])
    assert.equal(changed.recordId, original.recordId)
    assert.equal(changed.fields.severity, 'medium')
    assert.equal(changed.occurredAt, '2026-01-02T10:00:00.000Z')
    mode = 'unknown'
    await sync(a)
    assert.equal((await progress(a)).batches[0].gaps.length, 1)
    assert.equal((await json(prefix + '/records/' + original.recordId)).current.withdrawn, false)
    mode = 'withdrawn'
    await sync(a)
    assert.equal((await json(prefix + '/records/' + original.recordId)).current.withdrawn, true)
    assert.deepEqual(await json(prefix + '/sources/' + a.id + '/facts/' + one.factIds[0]), original)
    await t.test(
      'a schedule revision and a repeated Temporal activity cause one scoped read',
      async () => {
        const routeB = route(b) + '/schedule'
        const config = { enabled: true, everySeconds: 30, expectedRevision: 0 }
        assert.equal((await progress(b)).schedule, null)
        assert.equal((await request(routeB, 'PUT', config)).status, 401)
        assert.equal(
          (await request(routeB, 'PUT', { ...config, everySeconds: 0 }, cookie)).status,
          422,
        )
        assert.equal((await json(routeB, 'PUT', config)).revision, 1)
        assert.equal((await json(routeB, 'PUT', config)).revision, 1)
        assert.equal(
          (await request(routeB, 'PUT', { ...config, everySeconds: 40 }, cookie)).status,
          409,
        )
        const { ctx } = await app,
          schedules = ctx.sourceCollection.schedules
        const claim = await schedules.claimUpdate()
        assert.ok(claim)
        const newerConfig = { ...config, everySeconds: 45, expectedRevision: 1 }
        await json(routeB, 'PUT', newerConfig)
        const published: number[] = []
        await schedules.reconcile(claim, async (row) => {
          published.push(row.revision)
        })
        await schedules.reconcile(claim, async (row) => {
          published.push(row.revision)
        })
        assert.deepEqual(published, [2])
        assert.equal((await progress(b)).schedule.appliedRevision, 2)
        const before = requests.length,
          workflow = 'source-test-' + randomUUID(),
          run = randomUUID()
        assert.equal(
          await schedules.fire(b.ruleId, 1, 'superseded-' + randomUUID(), randomUUID()),
          'skipped',
        )
        mode = 'resume'
        await Promise.all([
          schedules.fire(b.ruleId, 2, workflow, run),
          schedules.fire(b.ruleId, 2, workflow, run),
        ])
        const deadline = Date.now() + 8000
        let state = await progress(b)
        while (state.lastTick?.state !== 'complete' && Date.now() < deadline) {
          await delay(65)
          state = await progress(b)
        }
        assert.equal(state.lastTick?.workflowId, workflow)
        assert.equal(state.lastTick.state, 'complete', state.lastTick.reason)
        assert.equal(state.lastTick.receipt.cursor, 'resume')
        assert.equal(await schedules.fire(b.ruleId, 2, workflow, run), 'complete')
        assert.equal(requests.length, before + 1)
        assert.equal(
          (await json(routeB, 'PUT', { ...newerConfig, enabled: false, expectedRevision: 2 }))
            .revision,
          3,
        )
        assert.equal(
          await schedules.fire(b.ruleId, 2, 'late-' + randomUUID(), randomUUID()),
          'skipped',
        )
        assert.equal((await progress(a)).rule.cursor, 'withdrawn')
      },
    )
    const count = requests.length
    await json('/api/credentials/' + credential.id + '/change', 'POST', {
      action: 'revoke',
      version: 1,
    })
    assert.equal((await request(route(a) + '/sync', 'POST', {}, cookie)).status, 403)
    assert.equal(requests.length, count)
  },
)
