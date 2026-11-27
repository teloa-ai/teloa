import assert from 'node:assert/strict'
import { createHash, randomUUID } from 'node:crypto'
import { once } from 'node:events'
import { readFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import { resolve } from 'node:path'
import { test } from 'node:test'
import { firefox } from 'playwright'
import { NodeJournal, TeloaNode } from '../../packages/teloa/node/lib/index.js'
import { createDshDriver } from '../../packages/teloa/node-dsh-adapter/lib/index.js'
import { workbenchPlugin } from '../../packages/teloa/platform/lib/domains/workbench/index.js'
import {
  chatCapability,
  taskSkillCapability,
  teamWorkCapability,
} from '../../packages/teloa/protocol/lib/node/index.js'
import { protocolFixture } from './protocol-fixture.mjs'
import {
  activateTeamEmployee,
  officialTeam,
  publishRecords,
  recordSource,
  recordTeam,
} from './business-fixture.mjs'
import { teamTurnWorker } from './background/team-turn-worker.mjs'
import { answer } from './model-response.mjs'
import { until } from './compose-project.mjs'
import { openPeer } from './scripted-node.mjs'

const root = '/api/skill-library',
  preparations = '/api/team-preparations'
const metadata = {
  id: 'Meter-Notes',
  title: '仪表读数方法',
  version: '1.0.0+sample.1',
  categories: ['读数'],
}
const method = '核对零点，再读取两项仪表读数。'
const binary = Buffer.alloc(3005, 255)
const files = [
  ['SKILL.md', Buffer.from(method)],
  ['empty.txt', Buffer.alloc(0)],
  ['examples/count.bin', binary],
  ['examples/table.md', Buffer.from('🌱'.repeat(4000) + '记录尾数。')],
  ['notes.txt', Buffer.from('配套注释')],
]
async function saveDirectory(f) {
  const login = await f.api('POST', '/api/session/login', { password: 'synthetic owner' })
  const ticket = await f.json('POST', root + '/imports', {
    requestId: randomUUID(),
    metadata,
    files: files.map(([path, b]) => ({
      path,
      bytes: b.length,
      digest: createHash('sha256').update(b).digest('hex'),
    })),
  })
  const res = await fetch(f.base + root + '/imports/' + ticket.id + '/content', {
    method: 'PUT',
    headers: {
      cookie: login.headers.get('set-cookie').split(';')[0],
      'content-type': 'application/octet-stream',
    },
    body: Buffer.concat(files.map(([, b]) => b)),
  })
  assert.equal(res.status, 200)
  return f.json('GET', root + '/' + ticket.id)
}
const adoption = (edition, teamId) => ({
  source: { kind: 'local-skill', id: edition.id, digest: edition.digest },
  target: { mode: 'add-resources', teamId, selected: [edition.resource] },
})
async function adopt(f, edition, teamId) {
  const input = adoption(edition, teamId),
    preview = await f.json('POST', preparations + '/preview', input)
  const body = { ...input, requestId: randomUUID(), digest: preview.digest }
  return f.json('POST', preparations, body)
}
async function readiness(f, teamId, resourceId) {
  return (await f.json('GET', '/api/teams/' + teamId + '/readiness')).resources.find(
    (r) => r.id === resourceId,
  )
}
function directoryResource(team) {
  return team.resources.find((r) => r.resource.kind === 'skill' && r.resource.definition.directory)
}

test(
  'owner reviews a directory for one team and a fresh installation resolves its fixed reference independently',
  { timeout: 95000 },
  async (t) => {
    const f = await protocolFixture(t, { pairAssistant: false })
    const edition = await saveDirectory(f),
      team = await recordTeam(f.json, '合成表计甲', officialTeam),
      other = await recordTeam(f.json, '合成表计乙', officialTeam)
    const input = adoption(edition, team.id)
    assert.equal((await f.api('POST', preparations + '/preview', input, '')).status, 401)
    assert.equal(
      (
        await f.api('POST', preparations + '/preview', {
          ...input,
          source: { ...input.source, digest: '1'.repeat(64) },
        })
      ).status,
      404,
    )
    assert.equal(
      (
        await f.api('POST', preparations + '/preview', {
          ...input,
          target: { mode: 'new-team', name: 'unconfirmed' },
        })
      ).status,
      422,
    )
    f.ctx.plugin(workbenchPlugin, { directory: resolve('packages/teloa/workbench/dist') })
    await f.ctx.lifecycle.flush()
    const browser = await firefox.launch()
    t.after(() => browser.close())
    const page = await browser.newPage({ locale: 'zh-CN', viewport: { width: 390, height: 844 } })
    page.setDefaultTimeout(10000)
    assert.equal(
      (
        await page.request.post(f.base + '/api/session/login', {
          data: { password: 'synthetic owner' },
        })
      ).status(),
      200,
    )
    await page.goto(f.base + '/#market?type=skill&localSkill=' + edition.id)
    const panel = page.getByRole('region', { name: '团队采用' })
    const select = panel.getByLabel('选择团队'),
      preview = panel.getByRole('button', { name: '查看采用差异' })
    assert.equal(await select.inputValue(), '')
    assert.equal(await preview.isDisabled(), true)
    await select.selectOption(other.id)
    await preview.click()
    await panel.getByRole('heading', { name: '采用变更预览' }).waitFor()
    await panel.getByRole('button', { name: '取消预览' }).click()
    assert.equal(directoryResource(await f.json('GET', '/api/teams/' + other.id)), undefined)
    await select.selectOption(team.id)
    await preview.click()
    await panel.getByText('SHA-256 ' + edition.digest, { exact: true }).waitFor()
    const writes = []
    page.on('request', (request) => {
      if (new URL(request.url()).pathname === preparations && request.method() === 'POST')
        writes.push(request.postDataJSON())
    })
    await page.route(
      '**/api/team-preparations',
      async (route) => {
        const sent = await route.fetch()
        assert.equal(sent.status(), 200)
        await route.abort('failed')
      },
      { times: 1 },
    )
    const confirm = panel.getByRole('button', { name: '应用这些变更' })
    await confirm.click()
    await panel.getByRole('alert').filter({ hasText: '请先核对上次提交' }).waitFor()
    assert.equal(writes.length, 1)
    const lookup = f.base + preparations + '/requests/' + writes[0].requestId
    const before = await f.ctx.database.pool.query(
      'SELECT count(*)::int AS n FROM team_preparations WHERE team_id=$1',
      [team.id],
    )
    const catalogUrl = f.base + '/api/catalog/teams'
    const savedSkillUrl = f.base + '/api/skill-library/' + edition.id
    await page.route(
      catalogUrl,
      (route) => route.fulfill({ status: 503, json: { error: 'catalog_temporarily_unavailable' } }),
      { times: 1 },
    )
    const [skillRead, teamRead, catalogRead] = await Promise.all([
      page.waitForResponse(savedSkillUrl),
      page.waitForResponse(f.base + '/api/teams'),
      page.waitForResponse(catalogUrl),
      page.reload({ waitUntil: 'domcontentloaded' }),
    ])
    assert.equal((await skillRead.json()).id, edition.id)
    const teamIds = (await teamRead.json()).teams.map((item) => item.id)
    assert.ok(teamIds.includes(team.id) && teamIds.includes(other.id))
    assert.equal(catalogRead.status(), 503)
    await select.selectOption(team.id)
    await preview.click()
    await panel.getByText('团队已有此版本的定义。').waitFor()
    const committed = await f.json('GET', preparations + '/requests/' + writes[0].requestId)
    const mismatch = panel.getByRole('alert').filter({ hasText: '请先核对上次提交' })
    for (const replacement of [
      { requestId: randomUUID() },
      { teamId: other.id, team: { ...committed.team, id: other.id } },
      { digest: '1'.repeat(64) },
      {
        team: {
          ...committed.team,
          resources: committed.team.resources.filter((row) => row.resource.kind !== 'skill'),
        },
      },
    ]) {
      await page.route(
        lookup,
        (route) => route.fulfill({ json: { ...committed, ...replacement } }),
        {
          times: 1,
        },
      )
      await Promise.all([page.waitForResponse(lookup), confirm.click()])
      await mismatch.waitFor()
      assert.equal(await panel.getByRole('link').count(), 0)
      assert.equal(writes.length, 1)
    }
    await page.route(lookup, (route) => route.fulfill({ status: 503, json: {} }), { times: 1 })
    const [outage] = await Promise.all([page.waitForResponse(lookup), confirm.click()])
    assert.equal(outage.status(), 503)
    await panel.getByRole('alert').waitFor()
    assert.equal(writes.length, 1)
    const [found] = await Promise.all([page.waitForResponse(lookup), confirm.click()])
    const receipt = await found.json()
    assert.equal(receipt.id, committed.id)
    assert.equal(receipt.requestId, writes[0].requestId)
    assert.equal(receipt.teamId, team.id)
    await panel.getByRole('link', { name: new RegExp(team.name) }).click()
    assert.equal(writes.length, 1)
    await page.getByRole('heading', { name: metadata.title, exact: true }).waitFor()
    const link = page.getByRole('link', { name: '查看技能来源' })
    assert.ok((await link.getAttribute('href')).includes(edition.id))
    assert.deepEqual(
      (
        await f.ctx.database.pool.query(
          'SELECT count(*)::int AS n FROM team_preparations WHERE team_id=$1',
          [team.id],
        )
      ).rows,
      before.rows,
    )
    const installed = directoryResource(await f.json('GET', '/api/teams/' + team.id))
    assert.equal((await readiness(f, team.id, installed.id)).skillEditionId, edition.id)
    assert.equal(directoryResource(await f.json('GET', '/api/teams/' + other.id)), undefined)
    assert.equal(
      (await f.ctx.database.pool.query('SELECT 1 FROM employee_tool_grants')).rowCount,
      0,
    )
    const exports = '/api/teams/' + team.id + '/exports',
      req = { version: '1.0.0', title: '接收端读数方法', description: '合成检查', materials: [] }
    const exported = await f.json('POST', exports + '/preview', req)
    const download = await f.api('POST', exports + '/download', { ...req, digest: exported.digest })
    assert.equal(download.status, 200)
    const document = await download.text()
    assert.ok(document.includes(edition.digest))
    for (const privateData of [edition.id, team.id, method, files[2][0], files[3][0]])
      assert.ok(!document.includes(privateData))
    const receiver = await protocolFixture(t, { pairAssistant: false })
    const received = await recordTeam(receiver.json, '接收端甲', { kind: 'file', document })
    const second = await recordTeam(receiver.json, '接收端乙', { kind: 'file', document })
    const id = directoryResource(received).id
    const missing = await readiness(receiver, received.id, id)
    assert.ok(missing.missing.includes('skill:directory') && !missing.skillEditionId)
    const imported = await saveDirectory(receiver)
    assert.equal(imported.digest, edition.digest)
    assert.notEqual(imported.id, edition.id)
    assert.equal(
      (await receiver.api('POST', preparations + '/preview', adoption(edition, received.id)))
        .status,
      404,
    )
    assert.ok((await readiness(receiver, received.id, id)).missing.includes('skill:directory'))
    await adopt(receiver, imported, received.id)
    assert.equal((await readiness(receiver, received.id, id)).skillEditionId, imported.id)
    assert.ok(
      (await readiness(receiver, second.id, directoryResource(second).id)).missing.includes(
        'skill:directory',
      ),
    )
  },
)

test(
  'an employee reads only the files in an adopted task skill through the signed Node tool',
  { timeout: 125000 },
  async (t) => {
    const f = await protocolFixture(t, { pairAssistant: false })
    const edition = await saveDirectory(f)
    const manifest = JSON.parse(
      await readFile('team-packages/teams/teloa/security-operations/1.0.0/team.json', 'utf8'),
    )
    manifest.source = 'directory-fixture'
    for (const r of manifest.resources) {
      r.source = manifest.source
      for (const d of r.dependencies) d.resource.source = manifest.source
    }
    const template = manifest.resources.find(
      (r) => r.key === 'investigate-alert' && r.kind === 'task-template',
    )
    template.dependencies.push({
      name: 'directory-method',
      required: true,
      resource: edition.resource,
    })
    const source = { kind: 'file', document: JSON.stringify(manifest) }
    const a = await recordTeam(f.json, '有目录的团队', source),
      b = await recordTeam(f.json, '独立目录的团队', source)
    const resource = directoryResource((await adopt(f, edition, a.id)).team)
    const foreign = directoryResource((await adopt(f, edition, b.id)).team)
    const current = {
      resourceId: resource.id,
      version: resource.resource.version,
      digest: resource.digest,
    }
    const calls = [
      { resourceId: foreign.id },
      { section: 'file', path: 'not-in-skill.txt' },
      {},
      { section: 'files' },
      { section: 'files', offset: 4 },
      { section: 'file', path: 'examples/table.md', offset: 4000 },
      { section: 'file', path: 'examples/count.bin', offset: 3000 },
      { section: 'file', path: 'empty.txt' },
    ]
    const results = [],
      errors = []
    const statuses = []
    const observedFetch = globalThis.fetch
    t.mock.method(globalThis, 'fetch', async (url, init) => {
      const response = await observedFetch(url, init)
      const address = new URL(url)
      if (address.origin === f.base && /^\/node\/turns\/[^/]+\/skills$/u.test(address.pathname))
        statuses.push(response.status)
      return response
    })
    let basis,
      node,
      worker,
      legacy,
      connection,
      rounds = 0
    const server = createServer(async (req, res) => {
      try {
        const chunks = []
        for await (const part of req) chunks.push(part)
        const input = JSON.parse(Buffer.concat(chunks))
        assert.ok(input.tools.some((t) => t.function.name === 'teloa_skill_read'))
        assert.ok(!input.tools.some((t) => ['bash', 'write', 'pwsh'].includes(t.function.name)))
        const stage = rounds++,
          history = input.messages.filter((m) => m.role === 'tool')
        assert.equal(stage, history.length)
        if (!stage) {
          const first = JSON.stringify(input.messages)
          assert.ok(first.includes(current.resourceId))
          assert.ok(
            !first.includes(foreign.id) &&
              !first.includes(method) &&
              !first.includes('examples/table.md'),
          )
        } else results.push(history.at(-1).content)
        answer(
          res,
          input.model,
          stage < calls.length
            ? { tool: 'teloa_skill_read', args: { ...current, ...calls[stage] } }
            : JSON.stringify({
                action: 'submit',
                report: { title: '核对表计', body: '核对完成', basis, gaps: [], evidence: [] },
              }),
        )
      } catch (e) {
        errors.push(e)
        res.writeHead(400).end()
      }
    }).listen(0, '127.0.0.1')
    await once(server, 'listening')
    const journal = new NodeJournal(':memory:')
    f.closePeers(async () => {
      try {
        await legacy?.stop()
        await node?.stop()
        await connection
      } finally {
        await worker?.close()
        journal.close()
        server.closeAllConnections()
        await new Promise((done) => server.close(done))
      }
    })
    const enabled = await activateTeamEmployee(f.json, a, f.endpoint, journal.key, {
      provider: 'openai-compatible',
      model: 'synthetic-directory',
      url: 'http://127.0.0.1:' + server.address().port + '/v1',
      secret: { mode: 'none' },
    })
    await enabled.peer.stop()
    legacy = await openPeer(f.endpoint, enabled.pairing, journal.key, {
      capabilities: [chatCapability, teamWorkCapability, taskSkillCapability],
    })
    const team = '/api/teams/' + a.id
    const input = await recordSource(f.json, a, '仪表')
    await f.json('POST', team + '/employees/' + enabled.employee.id + '/record-grants', {
      recordTypeId: a.resources.find((r) => r.resource.key === 'alert').id,
      sourceId: input.id,
      evidence: false,
    })
    const [fact] = await publishRecords(f.ctx, f.json, a, input, [
      { externalId: 'reading', fields: { title: '合成读数', severity: 'high', status: 'open' } },
    ])
    basis = { recordVersionId: fact.recordVersionId, factId: fact.id }
    const task = await f.json('POST', team + '/assignments', {
      requestId: randomUUID(),
      action: 'assign',
      planId: a.resources.find((r) => r.resource.key === 'triage-new-alerts').id,
      factId: fact.id,
    })
    const url = team + '/assignments/' + task.taskId
    assert.equal(
      (await f.json('GET', url + '/skills')).items.find((r) => r.resourceId === resource.id).files,
      files.length,
    )
    worker = await teamTurnWorker(f.ctx.database.pool.options.connectionString)
    await until(
      () => f.json('GET', url + '/runs'),
      (r) =>
        r.turns.some((v) => v.status === 'blocked' && v.reason === 'task_skill_reader_required'),
      'directory reader required',
    )
    assert.equal(rounds, 0)
    await legacy.stop()
    legacy = undefined
    node = new TeloaNode(
      journal,
      enabled.pairing,
      createDshDriver({
        home: f.dir,
        workspace: f.dir,
        modelKey: () => {
          throw Error('unexpected host key')
        },
      }),
    )
    const ready = Promise.withResolvers()
    connection = node.connect(f.endpoint, ready.resolve)
    void connection.catch(() => {})
    await Promise.race([connection, ready.promise])
    assert.equal(f.ctx.nodes.supportsTaskSkillDirectories(enabled.pairing.binding.nodeId), true)
    await f.json('POST', url + '/control', {
      requestId: randomUUID(),
      action: 'resume',
      reason: '目录就绪',
    })
    await until(
      async () => {
        if (errors.length) throw errors[0]
        return f.json('GET', url + '/runs')
      },
      (r) => r.task.state === 'awaiting-review',
      'original assignment finishes with directory content',
      80000,
    )
    assert.equal(rounds, 9)
    assert.deepEqual(statuses, [404, 404, 200, 200, 200, 200, 200, 200])
    const texts = results.map((v) =>
      typeof v === 'string' ? v : v.map((x) => x.text ?? '').join(''),
    )
    assert.ok(
      texts.slice(0, 2).every((s) => !s.includes(method) && !s.includes('examples/table.md')),
    )
    const [description, list, tail, text, bin, empty] = texts.slice(2).map((s) => JSON.parse(s))
    assert.equal(description.text, method)
    assert.deepEqual(
      JSON.parse(list.text).map((f) => f.path),
      files.slice(0, 4).map(([p]) => p),
    )
    assert.deepEqual(list.next, { step: 1, offset: 4, section: 'files' })
    assert.equal(JSON.parse(tail.text)[0].path, 'notes.txt')
    assert.equal(text.text, '记录尾数。')
    assert.equal(bin.encoding, 'base64')
    assert.deepEqual(Buffer.from(bin.text, 'base64'), binary.subarray(3000))
    assert.equal(empty.text, '')
    assert.equal(empty.next, null)
    assert.equal((await f.json('GET', url + '/delivery/versions/1')).report.title, '核对表计')
  },
)
