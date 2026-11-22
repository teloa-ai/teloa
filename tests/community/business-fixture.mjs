import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'

export const officialTeam = {
  kind: 'official',
  source: 'teloa',
  key: 'security-operations',
  version: '1.0.0',
}

/** Independent field types, mapping and display labels exercise the same shipped API as the official team. */
export function inventoryPackage() {
  const source = 'test-fixtures',
    version = '1.0.0'
  const resource = (kind, key, title, definition, dependencies = []) => ({
    kind,
    key,
    title,
    source,
    version,
    description: title,
    definition,
    dependencies,
  })
  const dependency = (name, { kind, key }) => ({
    name,
    required: true,
    resource: { source, version, kind, key },
  })
  const record = resource('record-type', 'equipment', '设备读数', {
    fields: [
      { key: 'temperature', title: '温度', type: 'number', required: true },
      { key: 'code', title: '设备编号', type: 'text', required: true },
    ],
  })
  const reader = resource('application', 'inventory-reader', '设备读取器', {
    transport: 'http',
    authentication: 'none',
    tools: [{ key: 'read', title: '读取设备', action: 'read' }],
  })
  const feed = resource(
    'data-source',
    'inventory-history',
    '设备来源',
    {
      application: 'reader',
      recordType: 'record',
      readTool: 'read',
      history: 'queryable',
      externalId: 'id',
      changedAt: 'when',
      withdrawn: 'withdrawn',
      mapping: { temperature: 'temp', code: 'tag' },
    },
    [dependency('reader', reader), dependency('record', record)],
  )
  const view = resource(
    'business-view',
    'warm-items',
    '选定温度的设备',
    {
      recordType: 'record',
      columns: ['code', 'temperature'],
      distinctBy: 'record',
      filters: [{ field: 'temperature', operator: 'in', value: [25, 30] }],
    },
    [dependency('record', record)],
  )
  const dashboard = resource(
    'dashboard',
    'equipment-board',
    '设备看板',
    { cards: [{ title: '匹配设备', view: 'warm', display: 'count' }] },
    [dependency('warm', view)],
  )
  return {
    kind: 'file',
    document: JSON.stringify({
      format: 'teloa.team/v1',
      source,
      version,
      key: 'inventory',
      title: '设备团队',
      description: '合成验收数据',
      resources: [reader, record, feed, view, dashboard],
    }),
  }
}

export async function recordTeam(json, name, source = officialTeam) {
  const target = { mode: 'new-team', name }
  const preview = await json('POST', '/api/team-preparations/preview', { source, target })
  return (
    await json('POST', '/api/team-preparations', {
      requestId: randomUUID(),
      digest: preview.digest,
      target,
      source,
      createAnother: true,
    })
  ).team
}

export async function recordSource(json, team, name, url = 'https://example.invalid/history') {
  const secret = { mode: 'none' },
    teamId = team.id
  const connection = await json('POST', '/api/accounts', {
    teamId,
    kind: 'connection',
    name,
    settings: { url, secret },
  })
  const collector = await json('POST', '/api/accounts', {
    teamId,
    kind: 'collector',
    name,
    settings: { principal: 'fixture-reader', secret, readOnly: true },
  })
  return json('POST', '/api/teams/' + teamId + '/sources', {
    requestId: randomUUID(),
    name,
    definitionId: team.resources.find((r) => r.resource.kind === 'data-source').id,
    connectionId: connection.id,
    collectorId: collector.id,
    target: { kind: 'platform' },
  })
}

export async function publishRecords(ctx, json, team, source, rows) {
  const owner = await json('GET', '/api/session')
  const from = '2026-01-01T00:00:00Z',
    to = '2026-01-31T00:00:00Z'
  const batch = await ctx.businessRecords.commitPage(
    owner,
    team.id,
    source.id,
    source.ruleId,
    { kind: 'platform' },
    {
      batchKey: 'history',
      cursor: null,
      nextCursor: 'end',
      coverage: { from, to },
      gaps: [],
      readings: rows.map(({ externalId, fields }) => ({
        externalId,
        eventKey: 'created',
        revision: '1',
        order: '1',
        occurredAt: from,
        withdrawn: false,
        fields,
      })),
    },
  )
  return Promise.all(
    batch.factIds.map((id) =>
      json('GET', '/api/teams/' + team.id + '/sources/' + source.id + '/facts/' + id),
    ),
  )
}

export async function checkPinnedAttachment(ctx, api, json, file, content) {
  const team = await recordTeam(json, 'Synthetic evidence team')
  const source = await recordSource(json, team, 'Evidence source')
  const [fact] = await publishRecords(ctx, json, team, source, [
    {
      externalId: '123',
      fields: { title: 'Synthetic evidence', severity: 'high', status: 'open' },
    },
  ])
  const root = '/api/teams/' + team.id
  const path =
    root + '/records/' + fact.recordId + '/versions/' + fact.recordVersionId + '/evidence'
  const submission = {
    requestId: randomUUID(),
    title: 'Synthetic evidence.bin',
    digest: file.digest,
    content: { kind: 'attachment', fileId: file.id },
  }
  const receipt = await json('POST', path, submission)
  const employee = team.employees[0].id
  const audience = '?asEmployee=' + employee
  const contentPath = root + '/evidence/' + receipt.id + '/content' + audience
  assert.equal((await api('GET', contentPath)).status, 404)
  const grantPath = root + '/employees/' + employee + '/record-grants'
  const grant = await json('POST', grantPath, {
    recordTypeId: fact.recordTypeId,
    sourceId: source.id,
    evidence: true,
  })
  const pinned = (await json('GET', path + audience)).evidence
  assert.deepEqual(
    pinned.map((item) => [item.id, item.recordVersionId, item.digest]),
    [[receipt.id, fact.recordVersionId, file.digest]],
  )
  const response = await api('GET', contentPath)
  assert.equal(response.status, 200)
  assert.deepEqual(Buffer.from(await response.arrayBuffer()), content)
  await json('DELETE', grantPath + '/' + grant.id)
  assert.equal((await api('GET', contentPath)).status, 404)
  assert.deepEqual(await json('POST', path, submission), receipt)
}
