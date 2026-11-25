import assert from 'node:assert/strict'
import { generateKeyPairSync, randomUUID } from 'node:crypto'
import { publicIdentity } from '../../packages/teloa/protocol/lib/node/index.js'
import { openPeer } from './scripted-node.mjs'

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

export async function recordSource(
  json,
  team,
  name,
  url = 'https://example.invalid/history',
  collectorSecret = { mode: 'none' },
) {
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
    settings: { principal: 'fixture-reader', secret: collectorSecret, readOnly: true },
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
      readings: rows.map(({ externalId, fields, occurredAt = from }) => ({
        externalId,
        eventKey: 'created',
        revision: '1',
        order: '1',
        occurredAt,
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

export async function activateTeamEmployee(
  json,
  team,
  endpoint,
  key = generateKeyPairSync('ed25519').privateKey,
  modelSettings = {
    provider: 'dsh-default',
    model: 'default',
    secret: { mode: 'environment', variable: 'SYNTHETIC_MODEL_TOKEN' },
  },
) {
  const employee = team.employees[0],
    root = '/api/teams/' + team.id
  const pairing = await json('POST', '/api/nodes', {
    teamId: team.id,
    nodeKey: publicIdentity(key),
  })
  const peer = await openPeer(endpoint, pairing, key)
  try {
    const account = await json('POST', '/api/accounts', {
      teamId: team.id,
      kind: 'account',
      name: 'Synthetic analyst',
      settings: { principal: 'analyst', secret: { mode: 'none' } },
    })
    const model = await json('POST', '/api/accounts', {
      teamId: team.id,
      kind: 'model',
      name: 'Offline model',
      settings: modelSettings,
    })
    for (const [role, id] of [
      ['account', account.id],
      ['model', model.id],
    ])
      await json('PUT', root + '/resources/' + employee.resourceId + '/bindings', {
        type: role,
        reference: id,
      })
    await json('PUT', root + '/resources/' + employee.resourceId + '/enabled', { enabled: true })
    return { peer, employee, pairing, key }
  } catch (error) {
    await peer.stop()
    throw error
  }
}

export async function checkPinnedAttachment(ctx, api, json, file, content, endpoint) {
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
  const { peer } = await activateTeamEmployee(json, team, endpoint)
  let reportPath
  try {
    const plan = team.resources.find((r) => r.resource.kind === 'plan')
    const task = await json('POST', root + '/assignments', {
      requestId: randomUUID(),
      action: 'assign',
      planId: plan.id,
      factId: fact.id,
    })
    reportPath = root + '/assignments/' + task.taskId + '/delivery'
    const command = (input) =>
      json('POST', reportPath + '/commands', { requestId: randomUUID(), ...input })
    await command({ action: 'take-over' })
    const ref = { id: receipt.id, digest: file.digest, recordVersionId: fact.recordVersionId }
    const submitted = await command({
      action: 'submit',
      expectedVersion: 0,
      report: {
        title: 'Review of transferred evidence',
        body: 'Confirmed the received bytes.',
        basis: { factId: fact.id, recordVersionId: fact.recordVersionId },
        evidence: [ref],
        gaps: [],
      },
    })
    await command({
      action: 'review',
      decision: 'accept',
      reportId: submitted.reportId,
      version: 1,
      reason: 'Matched the digest of the Node attachment.',
    })
    const formal = await json('GET', reportPath + '/versions/1' + audience)
    assert.equal(formal.status, 'accepted')
    assert.deepEqual(formal.report.evidence, [ref])
  } finally {
    await peer.stop()
  }
  await json('DELETE', grantPath + '/' + grant.id)
  assert.equal((await api('GET', contentPath)).status, 404)
  assert.equal((await api('GET', reportPath + '/versions/1' + audience)).status, 404)
  assert.deepEqual(await json('POST', path, submission), receipt)
}
