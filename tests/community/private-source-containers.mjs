import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { writeFile } from 'node:fs/promises'
import { parseArgs, promisify } from 'node:util'
import { isolatedCompose, until } from './compose-project.mjs'
import { officialTeam, recordTeam } from './business-fixture.mjs'
import { verifySchedule } from './collection/schedule.mjs'

const { values } = parseArgs({
  options: {
    evidence: { type: 'string' },
    history: { type: 'string' },
    scheduleEvidence: { type: 'string' },
  },
})
const { compose, docker, project, address } = isolatedCompose({
  files: ['tests/community/collection/compose.yaml'],
  platform: process.env.TELOA_PLATFORM_IMAGE,
  node: process.env.TELOA_NODE_IMAGE,
  worker: process.env.TELOA_WORKER_IMAGE,
})
try {
  await compose(['up', '-d', '--no-build', '--pull', 'never'])
  const base = await address('platform', 3000)
  let cookie = ''
  const json = async (method, path, body) => {
    const res = await fetch(base + path, {
      method,
      headers: { cookie, 'content-type': 'application/json' },
      ...(body ? { body: JSON.stringify(body) } : {}),
    })
    if (res.headers.has('set-cookie')) cookie = res.headers.get('set-cookie').split(';')[0]
    assert.equal(res.status, 200, path + ' ' + (await res.clone().text()))
    return res.json()
  }
  const setupCode = await compose(['exec', '-T', 'platform', 'node', 'lib/server.js', 'setup-code'])
  await json('POST', '/api/session/initialize', {
    setupCode,
    password: 'Synthetic ' + randomUUID(),
  })
  const team = await recordTeam(json, 'Synthetic private-network team', {
    ...officialTeam,
    version: '1.1.0',
  })
  const prepared = JSON.parse(
    (
      await promisify(execFile)(process.execPath, [
        'deploy/community/prepare-team-environment.mjs',
        '--project',
        project,
        '--team',
        team.id,
      ])
    ).stdout,
  )
  const peer = (
    await until(
      () => json('GET', '/api/nodes'),
      (r) => r.nodes.some((n) => n.teamId === team.id && n.online),
      'paired team collector',
    )
  ).nodes.find((n) => n.teamId === team.id)
  const privateNet = project + '_source-private'
  await docker(['network', 'connect', privateNet, prepared.container])
  const sourceHost = 'http://history-source:9083'
  const reachable = await compose([
    'exec',
    '-T',
    'platform',
    'node',
    '-e',
    "fetch('http://history-source:9083/requests',{signal:AbortSignal.timeout(3000)}).then(()=>process.stdout.write('reachable'),()=>process.stdout.write('unreachable'))",
  ])
  assert.equal(reachable, 'unreachable')
  const inspect = await docker(['network', 'inspect', privateNet])
  assert.equal(JSON.parse(inspect)[0].Internal, true)
  const requests = async () =>
    JSON.parse(
      await compose([
        'exec',
        '-T',
        'history-source',
        'node',
        '-e',
        "fetch('http://127.0.0.1:9083/requests').then(r=>r.text()).then(t=>process.stdout.write(t))",
      ]),
    )
  const secret = await json('POST', '/api/credentials', {
    teamId: team.id,
    name: 'Synthetic reader',
    value: 'synthetic-read-only',
  })
  const endpoint = await json('POST', '/api/accounts', {
    teamId: team.id,
    kind: 'connection',
    name: 'Private feed',
    settings: { url: sourceHost + '/changes', secret: { mode: 'none' } },
  })
  const account = await json('POST', '/api/accounts', {
    teamId: team.id,
    kind: 'collector',
    name: 'Private source reader',
    settings: {
      principal: 'reader',
      readOnly: true,
      secret: { mode: 'platform', credentialId: secret.id },
    },
  })
  const root = '/api/teams/' + team.id
  const source = await json('POST', root + '/sources', {
    requestId: randomUUID(),
    name: 'Private feed',
    definitionId: team.resources.find((r) => r.resource.kind === 'data-source').id,
    connectionId: endpoint.id,
    collectorId: account.id,
    target: { kind: 'node', nodeId: peer.nodeId },
  })
  const path = root + '/sources/' + source.id + '/rules/' + source.ruleId
  const start = await json('POST', path + '/sync')
  const checkpoint = await until(
    () => json('GET', path + '/progress'),
    (p) => p.latestJob?.state === 'complete' && p.latestJob.id === start.jobId,
    'initial private source read',
  )
  const initial = await json(
    'GET',
    root + '/sources/' + source.id + '/facts/' + checkpoint.latestJob.receipt.factIds[0],
  )
  await docker(['stop', prepared.container])
  await until(
    () => json('GET', '/api/nodes'),
    (r) => r.nodes.some((n) => n.nodeId === peer.nodeId && !n.online),
    'private collector offline',
  )
  const pending = await json('POST', path + '/sync')
  assert.equal((await json('POST', path + '/sync')).jobId, pending.jobId)
  assert.equal((await json('GET', path + '/progress')).rule.cursor, 'after-initial')
  assert.equal((await requests()).length, 1)
  await docker(['start', prepared.container])
  const resumed = await until(
    () => json('GET', path + '/progress'),
    (p) => p.latestJob?.state === 'complete' && p.latestJob.id === pending.jobId,
    'resume original source cursor',
  )
  const changed = await json(
    'GET',
    root + '/sources/' + source.id + '/facts/' + resumed.latestJob.receipt.factIds[0],
  )
  assert.equal(changed.recordId, initial.recordId)
  assert.notEqual(changed.recordVersionId, initial.recordVersionId)
  const sourceReceipts = await requests()
  assert.deepEqual(sourceReceipts, [
    { method: 'GET', cursor: null },
    { method: 'GET', cursor: 'after-initial' },
  ])
  const report = {
    platformReachable: false,
    privateNetwork: true,
    versions: [initial.version, changed.version],
    sameRecord: true,
    queuedOnce: pending.jobId === resumed.latestJob.id,
    cursorBefore: checkpoint.rule.cursor,
    cursorAfter: resumed.rule.cursor,
    sourceReceipts,
  }
  if (values.evidence) await writeFile(values.evidence, JSON.stringify(report, null, 2) + '\n')
  console.log(JSON.stringify(report))
  const scheduled = await verifySchedule({
    compose,
    docker,
    base,
    cookie,
    teamId: team.id,
    rulePath: path,
    container: prepared.container,
    requests,
    json,
    historyPath: values.history,
  })
  if (values.scheduleEvidence)
    await writeFile(values.scheduleEvidence, JSON.stringify(scheduled, null, 2) + '\n')
  console.log(JSON.stringify(scheduled))
} finally {
  const filter = 'label=ai.teloa.project=' + project
  const containers = (await docker(['ps', '-aq', '--filter', filter])).split(/\s+/).filter(Boolean)
  if (containers.length) await docker(['rm', '-f', ...containers])
  const volumes = (await docker(['volume', 'ls', '-q', '--filter', filter]))
    .split(/\s+/)
    .filter(Boolean)
  if (volumes.length) await docker(['volume', 'rm', ...volumes])
  await compose(['down', '-v', '--remove-orphans'])
}
