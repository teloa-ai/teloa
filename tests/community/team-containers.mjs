import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { mkdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { promisify, parseArgs } from 'node:util'
import { isolatedCompose, until } from './compose-project.mjs'
import { watchMemory } from './background/memory.mjs'
import { terminalClient } from './terminal-client.mjs'

const { values } = parseArgs({ options: { evidence: { type: 'string' } } })
const deploy = isolatedCompose({
  platform: process.env.TELOA_PLATFORM_IMAGE,
  node: process.env.TELOA_NODE_IMAGE,
  worker: process.env.TELOA_WORKER_IMAGE,
})
const { compose, docker, project } = deploy
const prepare = async (team) =>
  JSON.parse(
    (
      await promisify(execFile)(process.execPath, [
        'deploy/community/prepare-team-environment.mjs',
        '--project',
        project,
        '--team',
        team,
      ])
    ).stdout,
  )
let monitor
try {
  await compose(['up', '-d', '--no-build', '--pull', 'never'])
  const base = await deploy.address('platform', 3000)
  const setupCode = await compose(['exec', '-T', 'platform', 'node', 'lib/server.js', 'setup-code'])
  let cookie = ''
  async function request(path, method = 'GET', body) {
    const response = await fetch(base + path, {
      method,
      headers: { cookie, 'content-type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body),
    })
    if (response.headers.has('set-cookie'))
      cookie = response.headers.get('set-cookie').split(';')[0]
    assert.equal(response.status, 200, path)
    return response.json()
  }
  await request('/api/session/initialize', 'POST', {
    setupCode,
    password: 'isolated acceptance ' + randomUUID(),
  })
  const unknown = randomUUID()
  await assert.rejects(prepare(unknown), /team_not_found/)
  assert.equal(
    await docker(['volume', 'ls', '-q', '--filter', 'label=ai.teloa.team=' + unknown]),
    '',
  )
  const source = { kind: 'official', source: 'teloa', key: 'security-operations', version: '1.0.0' }
  async function addTeam(name, another) {
    const target = { mode: 'new-team', name }
    const preview = await request('/api/team-preparations/preview', 'POST', { source, target })
    return (
      await request('/api/team-preparations', 'POST', {
        source,
        target,
        requestId: randomUUID(),
        digest: preview.digest,
        createAnother: another,
      })
    ).team
  }
  const a = await addTeam('Synthetic team A', false),
    b = await addTeam('Synthetic team B', true)
  assert.notEqual(a.environmentId, b.environmentId)
  const [left, right] = await Promise.all([prepare(a.id), prepare(b.id)])
  assert.equal(left.environmentId, a.environmentId)
  assert.equal(right.environmentId, b.environmentId)
  assert.deepEqual(await prepare(a.id), left)
  const online = await until(
    () => request('/api/nodes'),
    (x) => x.nodes.filter((n) => n.online).length === 3,
    'three independent Node control sessions',
  )
  const assistant = await compose(['ps', '-q', 'assistant']),
    targets = [assistant, left.container, right.container]
  const inspections = await Promise.all(
    targets.map((name) => docker(['inspect', name]).then((x) => JSON.parse(x)[0])),
  )
  const environmentIds = online.nodes.map((n) => n.environmentId)
  assert.equal(new Set(environmentIds).size, 3)
  assert.equal(new Set(online.nodes.map((n) => n.nodeId)).size, 3)
  const connections = []
  for (const team of [a, b]) {
    const prefix = '/api/teams/' + team.id
    const resources = team.resources
    const employee = team.employees[0]
    const dataSource = resources.find((r) => r.resource.key === 'historical-alerts')
    const reader = resources.find((r) => r.resource.key === 'alert-history')
    assert.ok(dataSource && reader)
    const settings = {
      account: { principal: 'employee-' + team.id },
      model: { provider: 'dsh-default', model: 'default' },
      connection: { url: 'https://example.invalid/' + team.id },
      collector: { principal: 'read-' + team.id, readOnly: true },
    }
    for (const [kind, params] of Object.entries(settings)) {
      const created = await request('/api/accounts', 'POST', {
        kind,
        name: 'Synthetic ' + kind,
        teamId: team.id,
        settings: { ...params, secret: { mode: 'none' } },
      })
      const boundTo =
        kind === 'collector'
          ? dataSource.id
          : kind === 'connection'
            ? reader.id
            : employee.resourceId
      await request(prefix + '/resources/' + boundTo + '/bindings', 'PUT', {
        type: kind,
        reference: created.id,
      })
      if (kind === 'connection') connections.push(created.id)
    }
    const ready = await request(prefix + '/readiness')
    assert.deepEqual(ready.resources.find((r) => r.id === dataSource.id).missing, [])
    const change = prefix + '/resources/' + employee.resourceId + '/enabled'
    assert.equal((await request(change, 'PUT', { enabled: true })).enabled, true)
    assert.equal((await request(change, 'PUT', { enabled: false })).enabled, false)
  }
  assert.notEqual(connections[0], connections[1])
  const allMounts = new Set()
  for (const [i, container] of inspections.entries()) {
    assert.equal(container.HostConfig.Privileged, false)
    assert.equal(container.HostConfig.ReadonlyRootfs, true)
    if (i === 0) assert.equal(container.Config.User, 'node')
    else {
      assert.equal(container.Config.User, '0:0')
      assert.deepEqual(container.Config.Cmd, [
        '/opt/teloa/node/lib/terminals/team-container.js',
        'connect',
      ])
    }
    assert.deepEqual(Object.keys(container.NetworkSettings.Networks), [project + '_control'])
    assert.equal(
      container.Mounts.some((m) => m.Type === 'bind' || m.Destination.includes('docker.sock')),
      false,
    )
    assert.equal(
      container.Config.Env.some((v) =>
        /^(TELOA_DATABASE|TELOA_MASTER|DEEPSEEK_API_KEY|DOCKER_HOST|POSTGRES_PASSWORD)/.test(v),
      ),
      false,
    )
    for (const m of container.Mounts.filter((m) => m.Type === 'volume')) {
      assert.equal(allMounts.has(m.Name), false)
      allMounts.add(m.Name)
    }
    if (i > 0)
      assert.deepEqual(
        container.Mounts.filter((m) => m.Type === 'volume')
          .map((m) => m.Destination)
          .sort(),
        ['/var/lib/teloa/node', '/work'],
      )
  }
  monitor = await watchMemory(deploy, {
    services: ['database', 'platform', 'worker', 'temporal', 'assistant'],
    teamContainers: { 'team-a': left.container, 'team-b': right.container },
    model: 'no model requests',
  })
  await until(
    () => monitor.samples.length,
    (n) => n >= 1,
    'idle container memory',
  )
  monitor.setStage('concurrent workspace access')
  const markers = ['private-assistant', 'team-a', 'team-b']
  const run = (where, script, args = [], user = 'node') =>
    docker(['exec', '--user', user, where, 'node', '-e', script, ...args])
  await Promise.all(
    targets.map((id, i) =>
      run(
        id,
        `const fs=require('node:fs');fs.mkdirSync('/var/lib/teloa/node/dsh',{recursive:true});fs.writeFileSync('/var/lib/teloa/node/dsh/'+process.argv[1],process.argv[1],{mode:0o600});fs.writeFileSync('/work/current-team',process.argv[1])`,
        [markers[i]],
      ),
    ),
  )
  for (const [i, name] of targets.entries()) {
    const accessible = JSON.parse(
      await run(
        name,
        `const fs=require('node:fs');console.log(JSON.stringify({uid:process.getuid(),work:fs.readFileSync('/work/current-team','utf8'),native:process.argv.slice(1).filter(x=>fs.existsSync('/var/lib/teloa/node/dsh/'+x)),host:['/var/run/docker.sock','/run/teloa/db/business-url','/var/lib/teloa/platform','/var/lib/postgresql/data'].filter(x=>fs.existsSync(x))}))`,
        markers,
        '0',
      ),
    )
    assert.deepEqual(accessible, { uid: 0, work: markers[i], native: [markers[i]], host: [] })
  }
  await request('/api/background-control', 'POST', {
    requestId: randomUUID(),
    action: 'pause',
    expectedVersion: (await request('/api/background-control')).version,
  })
  const conversations = [(await request('/conversations/assistant', 'POST', {})).id]
  for (const team of [a, b]) {
    const employee = team.employees[0]
    await request(
      '/api/teams/' + team.id + '/resources/' + employee.resourceId + '/enabled',
      'PUT',
      { enabled: true },
    )
    const project = await request('/api/projects', 'POST', {
      requestId: randomUUID(),
      fields: {
        title: 'Terminal acceptance',
        goal: 'Review synthetic marker',
        employeeIds: [employee.id],
      },
    })
    const task = await request('/api/projects/' + project.id + '/tasks', 'POST', {
      requestId: randomUUID(),
      expectedRevision: 0,
      employeeId: employee.id,
      title: 'Read team marker',
      goal: 'Review only this environment',
      criteria: 'Confirm its marker',
    })
    conversations.push(
      (await request('/api/teams/' + team.id + '/assignments/' + task.taskId)).conversationId,
    )
  }
  const service = {
    base,
    api: (method, path, data, login) =>
      fetch(base + path, {
        method,
        headers: { cookie: login, 'content-type': 'application/json' },
        ...(data === undefined ? {} : { body: JSON.stringify(data) }),
      }),
  }
  const terminalUids = []
  for (const [i, id] of conversations.entries()) {
    const parent = '/conversations/' + id
    const context = await until(
      () => request(parent + '/context'),
      (p) => p.environments.some((e) => e.id === p.environmentId && e.profile && e.online),
      'ordinary Agent identity',
    )
    assert.equal(
      context.environments.find((e) => e.id === context.environmentId).profile.account,
      'node',
    )
    const owner = await terminalClient(service, parent, cookie),
      tab = await owner.open(context.environmentId, context.revision),
      pty = await owner.attach(tab.id)
    try {
      await pty.message('ready')
      pty.credit(65536)
      pty.write(
        'printf \'terminal-uid=%s marker=%s cwd=%s\\n\' "$(id -u)" "$(cat current-team)" "$PWD"\r',
      )
      const uid = i === 0 ? '1000' : '0'
      await until(
        () => pty.output(),
        (s) => s.includes('terminal-uid=' + uid + ' marker=' + markers[i] + ' cwd=/work'),
        'human terminal identity in ' + markers[i],
      )
      terminalUids.push(Number(uid))
    } finally {
      pty.close()
      await owner.request('DELETE', '/' + tab.id)
    }
  }
  // Two independent processes sharing team A's volume see the same work. Team B uses its own volume.
  await run(
    left.container,
    "require('node:fs').writeFileSync('/work/employee-handoff','synthetic note')",
    [],
    '0',
  )
  assert.equal(
    await run(
      left.container,
      "console.log(require('node:fs').readFileSync('/work/employee-handoff','utf8'))",
    ),
    'synthetic note',
  )
  assert.equal(
    await run(
      right.container,
      "console.log(require('node:fs').existsSync('/work/employee-handoff'))",
      [],
      '0',
    ),
    'false',
  )
  await until(
    () => monitor.samples,
    (n) => n.some((s) => s.stage === 'concurrent workspace access'),
    'workspace memory sample',
  )
  const usage = await monitor.stop()
  monitor = undefined
  await docker(['stop', '-t', '4', right.container])
  assert.equal(await docker(['inspect', '--format', '{{.State.ExitCode}}', right.container]), '0')
  await until(
    () => request('/api/teams/' + b.id + '/readiness'),
    (x) => !x.online,
    'team B offline',
  )
  assert.equal((await request('/api/teams/' + a.id + '/readiness')).nodeId, left.nodeId)
  assert.deepEqual(await prepare(b.id), right)
  await until(
    () => request('/api/teams/' + b.id + '/readiness'),
    (x) => x.online,
    'team B resumed',
  )
  assert.equal(
    await run(
      right.container,
      "console.log(require('node:fs').readFileSync('/work/current-team','utf8'))",
    ),
    'team-b',
  )
  await request('/api/nodes/' + right.nodeId, 'DELETE')
  await assert.rejects(prepare(b.id), /node_pairing_revoked/)
  const result = {
    terminalUids,
    workContainers: 3,
    teams: 2,
    independentEnvironments: 3,
    sharedTeamFile: true,
    crossTeamFilesVisible: 0,
    revokedEnrollment: 'rejected',
    idleBytes: usage.samples[0].total,
    peakBytes: Math.max(...usage.samples.map((s) => s.total)),
  }
  if (values.evidence) {
    await mkdir(values.evidence, { recursive: true })
    await writeFile(
      join(values.evidence, 'team-environments.json'),
      JSON.stringify({ result, usage }, null, 2) + '\n',
    )
  }
  console.log(JSON.stringify(result))
} finally {
  if (monitor) await monitor.stop().catch(() => {})
  const filter = 'label=ai.teloa.project=' + project
  const containers = (await docker(['ps', '-aq', '--filter', filter])).split(/\s+/).filter(Boolean)
  if (containers.length) await docker(['rm', '-f', ...containers])
  const volumes = (await docker(['volume', 'ls', '-q', '--filter', filter]))
    .split(/\s+/)
    .filter(Boolean)
  if (volumes.length) await docker(['volume', 'rm', ...volumes])
  await compose(['down', '-v', '--remove-orphans'])
}
