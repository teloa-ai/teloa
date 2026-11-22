import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { test } from 'node:test'
import { PostgreSqlContainer } from '@testcontainers/postgresql'
import type { SourcePage, SourceReading, TeamDetail } from '@teloa/protocol'
import { cookieFrom, launch } from './platform-fixture.ts'

test(
  'source and plan see the same immutable facts, independently of arrival time and duplicate delivery',
  { timeout: 100000 },
  async (t) => {
    const pg = await new PostgreSqlContainer('postgres:16.15-alpine').start()
    const platform = launch(pg.getConnectionUri())
    t.after(async () => {
      try {
        await (await platform).stop()
      } finally {
        await pg.stop()
      }
    })
    const { ctx, request } = await platform
    const cookie = cookieFrom(
      await request('/api/session/initialize', 'POST', {
        setupCode: await ctx.identity.createSetupCode(),
        password: 'synthetic facts owner',
      }),
    )
    const json = async (path: string, method = 'GET', body?: unknown) => {
      const response = await request(path, method, body, cookie)
      assert.equal(response.status, 200, path + ' ' + (await response.clone().text()))
      return response.json()
    }
    const owner = await json('/api/session')
    const pack = { kind: 'official', source: 'teloa', key: 'security-operations', version: '1.0.0' }
    const add = async (name: string, createAnother: boolean): Promise<TeamDetail> => {
      const target = { mode: 'new-team', name },
        preview = await json('/api/team-preparations/preview', 'POST', { source: pack, target })
      return (
        await json('/api/team-preparations', 'POST', {
          requestId: randomUUID(),
          source: pack,
          target,
          digest: preview.digest,
          createAnother,
        })
      ).team
    }
    const team = await add('Synthetic records', false),
      other = await add('Separate team', true)
    const prefix = '/api/teams/' + team.id,
      definition = team.resources.find((r) => r.resource.kind === 'data-source')!,
      plan = team.resources.find((r) => r.resource.kind === 'plan')!
    assert.deepEqual((await json(prefix + '/sources')).sources, [])
    const secret = { mode: 'none' },
      connection = await json('/api/accounts', 'POST', {
        kind: 'connection',
        name: 'Synthetic feed',
        teamId: team.id,
        settings: { url: 'https://example.invalid/changes', secret },
      })
    const collector = await json('/api/accounts', 'POST', {
      kind: 'collector',
      name: 'Read-only synthetic account',
      teamId: team.id,
      settings: { principal: 'reader', secret, readOnly: true },
    })
    const binding = {
      requestId: randomUUID(),
      name: 'Source A',
      definitionId: definition.id,
      connectionId: connection.id,
      collectorId: collector.id,
      target: { kind: 'platform' },
    }
    const [a, repeated] = await Promise.all([
      json(prefix + '/sources', 'POST', binding),
      json(prefix + '/sources', 'POST', binding),
    ])
    assert.equal(a.id, repeated.id)
    assert.equal(
      (await request(prefix + '/sources', 'POST', { ...binding, name: 'Changed request' }, cookie))
        .status,
      409,
    )
    const b = await json(prefix + '/sources', 'POST', {
      ...binding,
      requestId: randomUUID(),
      name: 'Source B',
    })
    assert.notEqual(a.id, b.id)
    assert.notEqual(a.ruleId, b.ruleId)
    const fields = { title: 'Synthetic record', severity: 'high', status: 'open' }
    const item: SourceReading = {
      externalId: '123',
      eventKey: 'initial',
      revision: 'first',
      order: '5',
      occurredAt: null,
      withdrawn: false,
      fields,
    }
    const page: SourcePage = {
      batchKey: 'initial page',
      cursor: null,
      nextCursor: 'page-1',
      coverage: null,
      gaps: [],
      readings: [item, item],
    }
    const commit = (source: { id: string; ruleId: string }, batch: SourcePage) =>
      ctx.businessRecords.commitPage(
        owner,
        team.id,
        source.id,
        source.ruleId,
        { kind: 'platform' },
        batch,
      )
    const [l, r] = await Promise.all([commit(a, page), commit(b, page)])
    assert.equal(l.factIds.length, 1)
    assert.deepEqual(await commit(a, page), l)
    const factUrl = (id: string) => prefix + '/sources/' + a.id + '/facts/' + id
    const readPlan = (id: string) => json(prefix + '/plans/' + plan.id + '/inputs/' + id)
    const first = await json(factUrl(l.factIds[0]!)),
      second = await json(prefix + '/sources/' + b.id + '/facts/' + r.factIds[0])
    assert.deepEqual(await readPlan(first.id), first)
    assert.equal(first.occurredAt, null)
    assert.ok(Date.parse(first.observedAt))
    assert.equal(
      first.recordTypeVersionId,
      team.resources.find((x) => x.resource.kind === 'record-type')!.versionId,
    )
    assert.notEqual(first.recordId, second.recordId)
    assert.notEqual(first.recordVersionId, second.recordVersionId)
    assert.equal((await request(factUrl(second.id), 'GET', undefined, cookie)).status, 404)
    assert.equal(
      (
        await request(
          '/api/teams/' +
            other.id +
            '/plans/' +
            other.resources.find((x) => x.resource.kind === 'plan')!.id +
            '/inputs/' +
            first.id,
          'GET',
          undefined,
          cookie,
        )
      ).status,
      404,
    )
    assert.equal((await request(factUrl(first.id))).status, 401)
    const next = (
      batchKey: string,
      cursor: string,
      nextCursor: string,
      readings: SourceReading[],
    ): SourcePage => ({ batchKey, cursor, nextCursor, readings, coverage: null, gaps: [] })
    await assert.rejects(commit(a, { ...page, nextCursor: 'changed' }), /source_batch_changed/)
    await assert.rejects(
      commit(a, next('stale', 'not-current', 'new', [])),
      /source_cursor_changed/,
    )
    const change = {
      ...item,
      eventKey: 'change',
      revision: 'second',
      order: '7',
      occurredAt: '2026-01-15T12:00:00Z',
      fields: { ...fields, severity: 'medium' },
    }
    await assert.rejects(
      commit(
        a,
        next('broken', 'page-1', 'page-2', [
          change,
          {
            ...change,
            eventKey: 'broken',
            revision: 'third',
            fields: { title: 'missing required fields' },
          },
        ]),
      ),
      /required_record_field_missing/,
    )
    let info = (await json(prefix + '/sources')).sources.find(
      (row: { id: string }) => row.id === a.id,
    )
    assert.equal(info.cursor, 'page-1')
    assert.equal((await json(prefix + '/records/' + first.recordId)).history.length, 1)
    const updated = await commit(a, next('updated', 'page-1', 'page-2', [change]))
    const changed = await readPlan(updated.factIds[0]!)
    assert.equal(changed.recordId, first.recordId)
    assert.notEqual(changed.recordVersionId, first.recordVersionId)
    const late = {
      ...item,
      eventKey: 'older',
      revision: 'previous',
      order: '3',
      fields: { ...fields, severity: 'low' },
    }
    const alias = { ...change, eventKey: 'another notification' }
    const sameFields = { ...change, eventKey: 'new source revision', revision: 'third', order: '9' }
    const backfill = await commit(
      a,
      next('later batch', 'page-2', 'page-3', [late, alias, sameFields]),
    )
    assert.equal(backfill.factIds[1], changed.id)
    const history = await json(prefix + '/records/' + first.recordId)
    assert.equal(history.current.recordVersionId, changed.recordVersionId)
    assert.equal(history.current.sourceRevision, 'third')
    assert.equal((await readPlan(backfill.factIds[0]!)).disposition, 'historical')
    await commit(a, {
      ...next('range missing', 'page-3', 'page-4', []),
      gaps: [{ period: null, reason: 'incomplete-range' }],
    })
    assert.equal((await json(prefix + '/records/' + first.recordId)).current.withdrawn, false)
    const withdrawn = {
      ...change,
      revision: 'withdrawn',
      eventKey: 'withdrawn',
      withdrawn: true,
      order: '10',
      fields: {},
    }
    await commit(a, next('withdrawal', 'page-4', 'page-5', [withdrawn]))
    assert.equal((await json(prefix + '/records/' + first.recordId)).current.withdrawn, true)
    assert.equal((await json(prefix + '/records/' + second.recordId)).current.withdrawn, false)
    const newest = await json(prefix + '/records/' + first.recordId + '?limit=1'),
      older = await json(
        prefix + '/records/' + first.recordId + '?limit=1&before=' + newest.nextBefore,
      )
    assert.equal(older.current.id, newest.current.id)
    assert.notEqual(older.history[0].id, newest.history[0].id)
    assert.equal(
      (
        await request(
          prefix + '/records/' + first.recordId + '?before=invalid',
          'GET',
          undefined,
          cookie,
        )
      ).status,
      400,
    )
    assert.deepEqual(await json(factUrl(first.id)), first)
    info = (await json(prefix + '/sources')).sources.find((row: { id: string }) => row.id === b.id)
    assert.equal(info.cursor, 'page-1')
  },
)
