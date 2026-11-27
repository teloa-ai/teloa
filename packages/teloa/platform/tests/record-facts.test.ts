import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { once } from 'node:events'
import { mkdtemp, mkdir, rename, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { buffer } from 'node:stream/consumers'
import { test } from 'node:test'
import { PostgreSqlContainer } from '@testcontainers/postgresql'
import type { SourcePage, SourceReading, TeamDetail } from '@teloa/protocol'
import { sha256 } from '@teloa/protocol/node'
import { cookieFrom, launch } from './platform-fixture.ts'

test(
  'source and plan see the same immutable facts, independently of arrival time and duplicate delivery',
  { timeout: 100000 },
  async (t) => {
    const pg = await new PostgreSqlContainer('postgres:16.15-alpine').start()
    const directory = await mkdtemp(join(tmpdir(), 'teloa-record-facts-'))
    const contentDirectory = join(directory, 'content')
    const platform = launch(pg.getConnectionUri(), { contentDirectory })
    t.after(async () => {
      try {
        await (await platform).stop()
      } finally {
        await Promise.all([pg.stop(), rm(directory, { recursive: true, force: true })])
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
    const dashboardPath =
      prefix + '/dashboards/' + team.resources.find((r) => r.resource.kind === 'dashboard')!.id
    const snapshots = await json(dashboardPath)
    const viewPath = prefix + '/views/' + snapshots.cards[0].view.viewId
    const detailAtStart = viewPath + '?through=' + snapshots.through
    const board = snapshots.cards[0].view
    assert.equal(board.count, 2)
    assert.equal(board.coverage.state, 'unknown')
    assert.equal(snapshots.cards[1].view.count, null)
    assert.equal(snapshots.cards[1].view.rows.length, 0)
    const details = await json(detailAtStart)
    assert.deepEqual(
      new Set(details.rows.map((row: { recordId: string }) => row.recordId)),
      new Set([first.recordId, second.recordId]),
    )
    const pageOne = await json(detailAtStart + '&limit=1')
    const pageTwo = await json(detailAtStart + '&limit=1&before=' + pageOne.nextBefore)
    assert.notEqual(pageOne.rows[0].recordId, pageTwo.rows[0].recordId)
    assert.equal(pageTwo.nextBefore, null)
    const employee = team.employees[0]!.id
    const grants = prefix + '/employees/' + employee + '/record-grants'
    const grantInput = { recordTypeId: first.recordTypeId, sourceId: a.id, evidence: false }
    const asEmployee = 'asEmployee=' + employee
    assert.equal((await json(viewPath + '?' + asEmployee)).count, null)
    const grant = await json(grants, 'POST', grantInput)
    assert.equal((await json(dashboardPath + '?' + asEmployee)).cards[0].view.count, 1)
    assert.equal((await json(detailAtStart + '&' + asEmployee)).rows[0].recordId, first.recordId)
    assert.equal(
      (
        await request(
          prefix + '/records/' + second.recordId + '?' + asEmployee,
          'GET',
          undefined,
          cookie,
        )
      ).status,
      404,
    )
    assert.equal(
      (
        await request(
          dashboardPath + '?asEmployee=' + other.employees[0]!.id,
          'GET',
          undefined,
          cookie,
        )
      ).status,
      404,
    )
    const evidencePath =
      prefix + '/records/' + first.recordId + '/versions/' + first.recordVersionId + '/evidence'
    const text = 'Synthetic observation pinned to the original record.'
    const evidenceInput = {
      requestId: randomUUID(),
      title: 'Original excerpt',
      digest: sha256(text),
      content: { kind: 'excerpt', text },
    }
    const denied = async (path: string) =>
      assert.equal((await request(path, 'GET', undefined, cookie)).status, 404)
    await denied(evidencePath + '?' + asEmployee)
    assert.equal(
      (
        await request(
          evidencePath,
          'POST',
          { ...evidenceInput, digest: sha256('different') },
          cookie,
        )
      ).status,
      409,
    )
    // Leave metadata reserved while the persistent directory is unavailable.
    await writeFile(contentDirectory, 'temporarily unavailable')
    const interrupted = await request(evidencePath, 'POST', evidenceInput, cookie)
    assert.ok(interrupted.status >= 500)
    const originalEvidenceScope = {
      teamId: team.id,
      recordId: first.recordId,
      recordVersionId: first.recordVersionId,
      employeeId: null,
    }
    assert.deepEqual(await json(evidencePath), { ...originalEvidenceScope, evidence: [] })
    await rename(contentDirectory, join(directory, 'interrupted'))
    await mkdir(contentDirectory)
    const [pinned, repeatedEvidence] = await Promise.all([
      json(evidencePath, 'POST', evidenceInput),
      json(evidencePath, 'POST', evidenceInput),
    ])
    assert.deepEqual(pinned, repeatedEvidence)
    assert.equal(
      (await request(evidencePath, 'POST', { ...evidenceInput, title: 'Different title' }, cookie))
        .status,
      409,
    )
    assert.equal((await json(evidencePath)).evidence.length, 1)
    const download = prefix + '/evidence/' + pinned.id + '/content'
    await denied(download + '?' + asEmployee)
    const allowEvidence = await json(grants, 'POST', { ...grantInput, evidence: true })
    assert.equal(allowEvidence.id, grant.id)
    const bytes = await request(download + '?' + asEmployee, 'GET', undefined, cookie)
    assert.equal(bytes.status, 200)
    assert.equal(await bytes.text(), text)
    assert.deepEqual(await json(evidencePath + '?' + asEmployee), {
      ...originalEvidenceScope,
      employeeId: employee,
      evidence: [pinned],
    })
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
    assert.equal((await json(viewPath)).count, 1)
    assert.equal((await json(detailAtStart)).count, 2)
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
    assert.equal((await json(evidencePath)).evidence[0].recordVersionId, first.recordVersionId)
    const stored = join(contentDirectory, pinned.id, 'content')
    await writeFile(stored, Buffer.alloc(Buffer.byteLength(text), 127))
    assert.equal((await request(download, 'GET', undefined, cookie)).status, 409)
    await writeFile(stored, text)
    assert.equal((await json(viewPath + '?' + asEmployee)).coverage.state, 'partial')
    assert.equal((await json(viewPath + '?' + asEmployee)).count, null)
    await json(grants + '/' + grant.id, 'DELETE')
    assert.equal((await json(detailAtStart + '&' + asEmployee)).rows.length, 0)
    await denied(download + '?' + asEmployee)
    await denied(evidencePath + '?' + asEmployee)
    const period = { from: '2026-01-15T00:00:00Z', to: '2026-01-16T00:00:00Z' }
    await json(grants, 'POST', { ...grantInput, sourceId: b.id })
    await commit(b, {
      ...next('known gap', 'page-1', 'missing', []),
      gaps: [{ period, reason: 'incomplete-range' }],
    })
    const gapView = await json(viewPath + '?' + asEmployee)
    assert.equal(gapView.coverage.state, 'partial')
    await commit(b, { ...next('recovered gap', 'missing', 'recovered', []), coverage: period })
    assert.equal((await json(viewPath + '?' + asEmployee)).coverage.state, 'covered')
    assert.equal(
      (await json(viewPath + '?' + asEmployee + '&through=' + gapView.through)).coverage.state,
      'partial',
    )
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
    assert.equal(info.cursor, 'recovered')
    await t.test(
      'verification and an interrupted download release their handles and preserve the verified version',
      async () => {
        const files = ctx.files.content
        for (const size of [0, 256 * 1024 + 3]) {
          const bytes = Buffer.alloc(size, 23)
          const file = { id: randomUUID(), bytes: bytes.length, digest: sha256(bytes) }
          await files.publish(file, bytes)
          await files.verify(file)
          await assert.rejects(
            files.verify({ ...file, digest: sha256('different') }),
            /stored_digest_mismatch/,
          )
          await assert.rejects(files.verify({ ...file, bytes: size + 1 }), /stored_digest_mismatch/)
          const cancelled = await files.verifiedStream(file)
          const closed = once(cancelled, 'close')
          cancelled.destroy()
          await closed
          const reader = await files.verifiedStream(file)
          const replacement = Buffer.from('replacement')
          await files.publish(
            { ...file, bytes: replacement.length, digest: sha256(replacement) },
            replacement,
          )
          assert.deepEqual(await buffer(reader), bytes)
          await assert.rejects(files.verify(file), /stored_digest_mismatch/)
        }
      },
    )
  },
)
