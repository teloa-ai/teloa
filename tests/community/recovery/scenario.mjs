import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { recordTeam } from '../business-fixture.mjs'
import { until } from '../compose-project.mjs'

const exec = promisify(execFile)
export const password = 'synthetic recovery ' + randomUUID()
export const registryIdentity = {
  tool: 'synthetic-registry',
  action: 'register',
  target: 'acceptance-registry',
  account: 'test-account',
}
export async function owner(deploy, initialize = false) {
  const url = await deploy.address('platform', 3000)
  const post = async (path, value, cookie) =>
    fetch(url + path, {
      method: 'POST',
      headers: { 'content-type': 'application/json', cookie: cookie ?? '' },
      body: JSON.stringify(value),
    })
  const response = initialize
    ? await post('/api/session/initialize', {
        password,
        setupCode: await deploy.compose([
          'exec',
          '-T',
          'platform',
          'node',
          'lib/server.js',
          'setup-code',
        ]),
      })
    : await post('/api/session/login', { password })
  assert.equal(response.status, 200)
  const cookie = response.headers.get('set-cookie').split(';')[0]
  const api = (method, path, input) =>
    fetch(url + path, {
      method,
      headers: { cookie, 'content-type': 'application/json' },
      ...(input === undefined ? {} : { body: JSON.stringify(input) }),
    })
  const json = async (method, path, value) => {
    const res = await api(method, path, value)
    const body = await res.json()
    assert.equal(res.status, 200, method + ' ' + path + ' ' + (body.error ?? ''))
    return body
  }
  return { api, json }
}
export async function prepareTeam(deploy, id, ...flags) {
  const { stdout } = await exec(process.execPath, [
    'deploy/community/prepare-team-environment.mjs',
    '--team',
    id,
    '--project',
    deploy.project,
    ...flags,
  ])
  return JSON.parse(stdout)
}
export async function completedReport(deploy, json, model) {
  const team = await recordTeam(json, '恢复用例团队'),
    employee = team.employees[0]
  const binding = await prepareTeam(deploy, team.id, '--executor-ipc')
  await until(
    () => json('GET', '/api/nodes'),
    (r) => r.nodes.some((n) => n.nodeId === binding.nodeId && n.online),
    'team Node',
  )
  const account = await json('POST', '/api/accounts', {
    kind: 'account',
    name: '合成恢复账号',
    teamId: team.id,
    settings: { principal: 'recovery', secret: { mode: 'none' } },
  })
  const resource = '/api/teams/' + team.id + '/resources/' + employee.resourceId
  for (const [type, reference] of [
    ['account', account.id],
    ['model', model.id],
  ])
    await json('PUT', resource + '/bindings', { type, reference })
  await json('PUT', resource + '/enabled', { enabled: true })
  const project = await json('POST', '/api/projects', {
    requestId: randomUUID(),
    fields: { title: '核对留存报告', goal: '恢复后找到原版本', employeeIds: [employee.id] },
  })
  const task = await json('POST', '/api/projects/' + project.id + '/tasks', {
    requestId: randomUUID(),
    expectedRevision: 0,
    employeeId: employee.id,
    title: '核对交付',
    goal: '保存原版本',
    criteria: '逐版验收',
  })
  const root = '/api/teams/' + team.id + '/assignments/' + task.taskId
  const command = (input) =>
    json('POST', root + '/delivery/commands', { requestId: randomUUID(), ...input })
  await command({ action: 'take-over' })
  const { brief } = await json('GET', root)
  const version = await command({
    action: 'submit',
    expectedVersion: 0,
    report: {
      title: '归档前定稿',
      body: '独立恢复后的固定报告版本。',
      basis: { briefId: brief.id },
      gaps: [],
      evidence: [],
    },
  })
  await command({
    action: 'review',
    decision: 'accept',
    version: version.version,
    reportId: version.reportId,
    reason: '按原稿验收',
  })
  const path = root + '/delivery/versions/1'
  const report = await json('GET', path)
  assert.equal(report.status, 'accepted')
  await deploy.docker(
    ['exec', '-i', binding.container, 'sh', '-ec', 'cat >/work/team-proof.txt'],
    'team-work-proof',
  )
  return { team, binding, path, root, report }
}
export async function modelAccount(json, token) {
  const credential = await json('POST', '/api/credentials', {
    name: '合成恢复模型凭据',
    value: token,
  })
  const model = await json('POST', '/api/accounts', {
    kind: 'model',
    name: '独立验收模型',
    teamId: null,
    settings: {
      provider: 'openai-compatible',
      model: 'recovery-fixture',
      url: 'http://recovery-model:9084/v1',
      secret: { mode: 'platform', credentialId: credential.id },
    },
  })
  const prev = await json('GET', '/api/settings/models')
  await json('PUT', '/api/settings/models', {
    expectedRevision: prev.revision,
    preferences: { ...prev.preferences, primaryId: model.id, suggestions: false },
  })
  return { model, credential }
}
export const pg = (deploy, database, sql) =>
  deploy.compose([
    'exec',
    '-T',
    'database',
    'psql',
    '-XAt',
    '-U',
    'postgres',
    '-d',
    database,
    '-v',
    'ON_ERROR_STOP=1',
    '-c',
    sql,
  ])
export async function describeRun(deploy, work) {
  const info = JSON.parse(
    await deploy.compose([
      'run',
      '--rm',
      '--no-deps',
      '--entrypoint',
      'temporal',
      'temporal-namespace',
      '--address',
      'temporal:7233',
      '--namespace',
      'teloa',
      '--output',
      'json',
      'workflow',
      'describe',
      '--workflow-id',
      work.workflowId,
      '--run-id',
      work.runId,
    ]),
  )
  const execution = info.workflowExecutionInfo
  assert.equal(execution.execution.runId, work.runId)
  return execution.status
}
export function workLookup(json, path, id) {
  return async () => (await json('GET', path)).work.find((w) => w.operationId === id)
}
export async function conversationTurn(json, conversation, text) {
  const path = '/conversations/' + conversation + '/messages'
  const run = await json('POST', path, { requestId: randomUUID(), text })
  const execution = await until(
    () => json('GET', '/executions/' + run.executionId),
    (r) => ['completed', 'failed'].includes(r.state),
    'DSH execution',
    110000,
  )
  assert.equal(execution.state, 'completed')
  const { messages } = await json('GET', path)
  return { run, messages }
}
export async function nativeSession(deploy, conversation) {
  const script =
    'const {DatabaseSync}=require("node:sqlite");const j=new DatabaseSync(process.env.TELOA_NODE_DATABASE,{readOnly:true});process.stdout.write(j.prepare("select native_id from sessions where conversation_id=?").get(process.argv[1]).native_id);j.close()'
  return deploy.compose(['exec', '-T', 'assistant', 'node', '-e', script, conversation])
}
