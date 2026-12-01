import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { parseArgs } from 'node:util'
import { watchMemory } from '../background/memory.mjs'
import { recordTeam } from '../business-fixture.mjs'
import { isolatedCompose, until } from '../compose-project.mjs'
import { conversationTurn, owner, pg, prepareTeam } from '../recovery/scenario.mjs'

const { values } = parseArgs({
  options: {
    platform: { type: 'string' },
    node: { type: 'string' },
    worker: { type: 'string' },
    evidence: { type: 'string' },
  },
})
for (const option of ['platform', 'node', 'worker', 'evidence']) {
  if (!values[option]) throw Error('Provide --' + option)
}

const network = 'teloa-capacity-fixture-' + randomUUID().slice(0, 10)
const modelContainer = network + '-model'
const deployment = isolatedCompose({
  ...values,
  files: [resolve(import.meta.dirname, '../recovery/compose.yaml')],
  environment: {
    TELOA_RECOVERY_TEST_NETWORK: network,
    TELOA_RECOVERY_TEST_TOOLS: resolve(import.meta.dirname, '../background/tools.json'),
  },
})
const { docker, compose, project } = deployment

async function modelRequest(path, method = 'GET') {
  const body = await docker([
    'exec',
    modelContainer,
    'node',
    '-e',
    `fetch('http://127.0.0.1:8080' + process.argv[1], { method: process.argv[2] }).then(async response => {
      if (!response.ok) throw new Error(String(response.status))
      console.log(await response.text())
    })`,
    path,
    method,
  ])
  return JSON.parse(body)
}

async function executionStates() {
  const query = `SELECT coalesce(json_object_agg(status, count), '{}')
    FROM (SELECT status, count(*) FROM work_turns GROUP BY status) AS states`
  return JSON.parse(await pg(deployment, 'teloa', query))
}

async function cleanUp() {
  const ofProject = ['--filter', 'label=ai.teloa.project=' + project]
  const namedModel = ['--filter', 'name=^/' + modelContainer + '$']
  const containers = [
    await docker(['ps', '-aq', ...ofProject]),
    await docker(['ps', '-aq', ...namedModel]),
  ].flatMap((ids) => ids.split('\n').filter(Boolean))
  if (containers.length) await docker(['rm', '-f', ...containers])
  await compose(['down', '-v', '--remove-orphans', '-t', '8'])
  const volumes = (await docker(['volume', 'ls', '-q', ...ofProject])).split('\n').filter(Boolean)
  if (volumes.length) await docker(['volume', 'rm', ...volumes])
  const networks = await docker(['network', 'ls', '-q', '--filter', 'name=^' + network + '$'])
  if (networks) await docker(['network', 'rm', network])
}

let memory
try {
  await docker(['network', 'create', '--internal', network])
  await docker([
    'run',
    '-d',
    '--name',
    modelContainer,
    '--pull',
    'never',
    '--network',
    network,
    '--read-only',
    '--cap-drop',
    'ALL',
    '--security-opt',
    'no-new-privileges:true',
    '--user',
    'node',
    '--tmpfs',
    '/tmp',
    '--mount',
    'type=bind,source=' +
      join(import.meta.dirname, 'model.mjs') +
      ',target=/srv/model.mjs,readonly',
    '--entrypoint',
    'node',
    'node:24-bookworm@sha256:9d266751ca3d7fdbe651c878ffd5ad0a42fed49a18c283509267c97f025b7496',
    '/srv/model.mjs',
  ])
  await compose(['up', '-d', '--wait', '--no-build', '--pull', 'never'])
  await docker([
    'network',
    'connect',
    '--alias',
    'capacity-model',
    project + '_control',
    modelContainer,
  ])
  await until(() => modelRequest('/load').catch(() => null), Boolean, 'synthetic model ready')

  const { api, json } = await owner(deployment, true)
  const nodes = () => json('GET', '/api/nodes')
  await until(nodes, ({ nodes }) => nodes.some((n) => !n.teamId && n.online), 'assistant ready')
  const account = (teamId, name, kind, settings) =>
    json('POST', '/api/accounts', { teamId, name, kind, settings })
  const model = (teamId, name) =>
    account(teamId, name, 'model', {
      provider: 'openai-compatible',
      model: name,
      url: 'http://capacity-model:8080/v1',
      secret: { mode: 'none' },
    })
  const assistant = await model(null, 'capacity-assistant')
  const settings = await json('GET', '/api/settings/models')
  await json('PUT', '/api/settings/models', {
    expectedRevision: settings.revision,
    preferences: { ...settings.preferences, primaryId: assistant.id, suggestions: false },
  })

  const teamContainers = {}
  const participants = []
  for (const index of [1, 2]) {
    const team = await recordTeam(json, '容量实测团队 ' + index)
    const employee = team.employees[0]
    const binding = await prepareTeam(deployment, team.id)
    await until(
      nodes,
      ({ nodes }) => nodes.some((n) => n.nodeId === binding.nodeId && n.online),
      'team ready: ' + index,
    )
    teamContainers['team' + index] = binding.container
    const analyst = await account(team.id, '合成经办账号 ' + index, 'account', {
      principal: 'capacity-' + index,
      secret: { mode: 'none' },
    })
    const preferred = await model(team.id, 'capacity-team-' + index)
    const resource = '/api/teams/' + team.id + '/resources/' + employee.resourceId
    await json('PUT', resource + '/bindings', { type: 'account', reference: analyst.id })
    await json('PUT', resource + '/bindings', { type: 'model', reference: preferred.id })
    await json('PUT', resource + '/enabled', { enabled: true })
    const work = await json('POST', '/api/projects', {
      requestId: randomUUID(),
      fields: { title: '容量实测项目 ' + index, goal: '办理合成事项', employeeIds: [employee.id] },
    })
    participants.push({
      teamId: team.id,
      employeeId: employee.id,
      path: '/api/projects/' + work.id + '/tasks',
    })
  }

  const limits = await json('GET', '/api/work-capacity')
  assert.deepEqual([limits.concurrent, limits.perNode, limits.queueLimit], [2, 1, 256])
  const queueLimit = 30
  const chosen = await json('PUT', '/api/work-capacity', {
    expectedVersion: limits.version,
    totalRounds: limits.totalRounds,
    resources: limits.resources,
    concurrent: limits.concurrent,
    perNode: limits.perNode,
    queueLimit,
  })
  assert.equal(chosen.queueLimit, queueLimit)
  memory = await watchMemory(deployment, {
    services: ['platform', 'database', 'temporal', 'worker', 'assistant'],
    teamContainers,
    model: 'synthetic container, excluded from memory sum',
  })
  await until(
    () => memory.samples,
    (samples) => samples.length >= 2,
    'two idle memory samples',
  )

  const input = (employeeId, title) => ({
    requestId: randomUUID(),
    expectedRevision: 0,
    employeeId,
    title,
    goal: '核对合成记录，并按原交付简报提交报告。',
    criteria: '保持原任务依据。',
  })
  memory.setStage('queue')
  const started = performance.now()
  const work = await Promise.all(
    Array.from({ length: queueLimit }, async (_, index) => {
      const participant = participants[index % participants.length]
      const command = input(participant.employeeId, '容量用例 ' + (index + 1))
      const { taskId } = await json('POST', participant.path, command)
      return { ...participant, command, taskId }
    }),
  )
  assert.equal(new Set(work.map(({ taskId }) => taskId)).size, queueLimit)
  const saturated = await until(
    async () => ({ turns: await executionStates(), model: await modelRequest('/load') }),
    ({ turns, model }) => model.active === 2 && turns.queued === 28 && turns.running === 2,
    'two running tasks and an occupied queue',
    90000,
  )
  const submitInMs = Math.round(performance.now() - started)
  const first = work[0]
  const excess = await api('POST', first.path, input(first.employeeId, '超出本次队列上限'))
  assert.equal(excess.status, 429)
  assert.equal((await excess.json()).error, 'work_queue_full')
  assert.equal((await json('POST', first.path, first.command)).taskId, first.taskId)

  const { id: conversation } = await json('POST', '/conversations/assistant', {})
  const probeStart = performance.now()
  const reply = await conversationTurn(
    json,
    conversation,
    'While the queue is full, send one synthetic reply.',
  )
  assert.equal(reply.messages.at(-1).body, '已收到服务器验收消息。')
  const interactiveMs = Math.round(performance.now() - probeStart)
  assert.equal((await modelRequest('/load')).active, 2)
  console.log('The assistant replied while two team runs occupied the capped queue.')

  memory.setStage('drain')
  const drainStart = performance.now()
  await modelRequest('/release', 'POST')
  const done = await until(
    executionStates,
    ({ done }) => done === queueLimit,
    'queue drained',
    600000,
  )
  const drainMs = Math.round(performance.now() - drainStart)
  const actual = await modelRequest('/load')
  assert.equal(actual.visits.length, queueLimit)
  assert.equal(new Set(actual.visits.map(({ brief }) => brief)).size, queueLimit)
  assert.equal(actual.peak, 2)
  assert.deepEqual(actual.peaks, { 'capacity-team-1': 1, 'capacity-team-2': 1 })
  assert.ok(actual.interactive >= 1)
  const reports = await Promise.all(
    work.map(({ teamId, taskId }) =>
      json('GET', '/api/teams/' + teamId + '/assignments/' + taskId + '/delivery/versions/1'),
    ),
  )
  assert.equal(new Set(reports.map(({ id }) => id)).size, queueLimit)
  assert.ok(
    reports.every(({ version, report }) => version === 1 && report.title === '服务器验收报告'),
  )
  const sample = await memory.stop()
  memory = undefined
  await writeFile(
    values.evidence,
    JSON.stringify(
      {
        submitInMs,
        saturated: saturated.turns,
        excessStatus: excess.status,
        interactiveMs,
        drainMs,
        done,
        model: {
          peak: actual.peak,
          perTeam: actual.peaks,
          reported: actual.visits.length,
          interactive: actual.interactive,
        },
        reports: reports.length,
        memory: sample,
      },
      null,
      2,
    ) + '\n',
  )
  console.log('All thirty team runs produced one fixed report each.')
} finally {
  try {
    if (memory) await memory.stop()
  } finally {
    await cleanUp()
  }
}
