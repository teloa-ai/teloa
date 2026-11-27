import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { once } from 'node:events'
import { readFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import { resolve } from 'node:path'
import { test } from 'node:test'
import { firefox } from 'playwright'
import { NodeJournal, TeloaNode } from '../../packages/teloa/node/lib/index.js'
import { workbenchPlugin } from '../../packages/teloa/platform/lib/domains/workbench/index.js'
import { createDshDriver } from '../../packages/teloa/node-dsh-adapter/lib/index.js'
import { chatCapability, teamWorkCapability } from '../../packages/teloa/protocol/lib/node/index.js'
import {
  activateTeamEmployee,
  publishRecords,
  recordSource,
  recordTeam,
} from './business-fixture.mjs'
import { protocolFixture } from './protocol-fixture.mjs'
import { teamTurnWorker } from './background/team-turn-worker.mjs'
import { until } from './compose-project.mjs'
import { answer } from './model-response.mjs'
import { listenForWork } from './background/listening-worker.mjs'
import { openPeer } from './scripted-node.mjs'

function assignedSkill(direction) {
  return async (t) => {
    const { ctx, endpoint, base, api, json, dir, closePeers } = await protocolFixture(t, {
      pairAssistant: false,
    })
    const manifest = JSON.parse(
      await readFile('team-packages/teams/teloa/security-operations/1.0.0/team.json', 'utf8'),
    )
    manifest.source = 'method-fixture'
    for (const row of manifest.resources) {
      row.source = manifest.source
      for (const d of row.dependencies) d.resource.source = manifest.source
    }
    const method = manifest.resources.find((r) => r.kind === 'skill')
    method.definition.steps = ['🌱'.repeat(4000) + '步骤一末尾', '核对仪器读数并记录所用版本。']
    const hidden = {
      ...method,
      key: 'not-selected',
      title: '另一份技能',
      definition: { steps: ['只属于另一项工作的方法正文'] },
    }
    const program = {
      ...method,
      key: 'with-program',
      title: '需要程序的技能',
      definition: {
        steps: ['尚未准备程序的内容'],
        program: { artifact: 'sample', digest: '3'.repeat(64) },
      },
    }
    manifest.resources.push(hidden, program)
    const template = manifest.resources.find(
      (r) => r.kind === 'task-template' && r.key === 'investigate-alert',
    )
    template.dependencies.push({
      name: 'optional-program',
      required: false,
      resource: {
        source: manifest.source,
        kind: 'skill',
        key: program.key,
        version: program.version,
      },
    })
    const source = { kind: 'file', document: JSON.stringify(manifest) }
    const team = await recordTeam(json, '合成读数团队', source),
      other = await recordTeam(json, '另一读数团队', source)
    const resource = (group, key) => group.resources.find((r) => r.resource.key === key)
    const reference = (group, key) => {
      const r = resource(group, key)
      return { resourceId: r.id, version: r.resource.version, digest: r.digest }
    }
    const current = reference(team, method.key),
      elsewhere = reference(other, method.key)
    const calls = [],
      failures = [],
      admissions = []
    let basis, replay, worker, node, connection, listener, legacy, browser
    const journal = new NodeJournal(':memory:')
    const actions = [
      { ...current, resourceId: elsewhere.resourceId },
      reference(team, hidden.key),
      reference(team, program.key),
      { ...current, digest: 'a'.repeat(64) },
      current,
      { ...current, step: 1, offset: 4000 },
      { ...current, step: 2 },
    ]
    const server = createServer(async (req, res) => {
      try {
        const chunks = []
        for await (const part of req) chunks.push(part)
        const input = JSON.parse(Buffer.concat(chunks))
        const tools = input.tools.map(({ function: tool }) => tool.name)
        assert.ok(tools.includes('teloa_skill_read'))
        assert.ok(
          !tools.some((name) =>
            ['bash', 'pwsh', 'read', 'write', 'edit', 'teloa_material_revise'].includes(name),
          ),
        )
        const history = input.messages.filter((m) => m.role === 'tool')
        const stage = calls.length
        assert.equal(stage, history.length)
        const contents = JSON.stringify(history.at(-1)?.content ?? '')
        if (stage === 0) {
          const prompt = JSON.stringify(input.messages.filter((m) => m.role === 'user'))
          assert.ok(prompt.includes(current.resourceId) && prompt.includes(current.digest))
          for (const denied of [
            elsewhere.resourceId,
            hidden.title,
            program.title,
            method.definition.steps[1],
            '步骤一末尾',
          ])
            assert.ok(!prompt.includes(denied))
        } else if (stage <= 4) {
          assert.ok(
            !contents.includes(method.definition.steps[1]) &&
              !contents.includes('🌱') &&
              !contents.includes('另一项工作的方法正文') &&
              !contents.includes('尚未准备程序的内容'),
          )
        } else if (stage === 5) {
          assert.equal(Array.from(contents).filter((c) => c === '🌱').length, 4000)
          assert.ok(!contents.includes('步骤一末尾'))
        } else if (stage === 6) {
          assert.ok(
            contents.includes('步骤一末尾') && !contents.includes(method.definition.steps[1]),
          )
        } else {
          assert.equal(stage, 7)
          assert.ok(contents.includes(method.definition.steps[1]))
        }
        calls.push(stage)
        answer(
          res,
          input.model,
          stage < actions.length
            ? { tool: 'teloa_skill_read', args: actions[stage] }
            : JSON.stringify({
                action: 'submit',
                report: {
                  title: '读数核对',
                  body: '已核对当前技能的末步。',
                  basis,
                  gaps: [],
                  evidence: [],
                },
              }),
        )
      } catch (error) {
        failures.push(error)
        res.writeHead(400).end()
      }
    }).listen(0, '127.0.0.1')
    await once(server, 'listening')
    closePeers(async () => {
      try {
        await browser?.close()
        await legacy?.stop()
        await node?.stop()
        await connection
        await listener?.close()
      } finally {
        journal.close()
        await worker?.close()
        server.closeAllConnections()
        await new Promise((resolve) => server.close(resolve))
      }
    })
    const enabled = await activateTeamEmployee(json, team, endpoint, journal.key, {
      provider: 'openai-compatible',
      model: 'synthetic-method',
      url: 'http://127.0.0.1:' + server.address().port + '/v1',
      secret: { mode: 'none' },
    })
    await enabled.peer.stop()
    node = new TeloaNode(
      journal,
      enabled.pairing,
      createDshDriver({
        home: dir,
        workspace: dir,
        modelKey: () => {
          throw Error('unexpected host key')
        },
      }),
    )
    if (direction === 'listener') {
      listener = await listenForWork(json, node, enabled.pairing.binding.nodeId)
      assert.equal(ctx.nodes.supportsTaskSkills(enabled.pairing.binding.nodeId), true)
      assert.equal(ctx.nodes.supportsTaskSkillDirectories(enabled.pairing.binding.nodeId), true)
    } else {
      const ready = Promise.withResolvers()
      connection = node.connect(endpoint, ready.resolve)
      void connection.catch(() => {})
      await Promise.race([connection, ready.promise])
    }
    const root = '/api/teams/' + team.id
    const input = await recordSource(json, team, '合成读数')
    await json('POST', root + '/employees/' + enabled.employee.id + '/record-grants', {
      recordTypeId: resource(team, 'alert').id,
      sourceId: input.id,
      evidence: false,
    })
    const facts = await publishRecords(
      ctx,
      json,
      team,
      input,
      ['initial', 'older-node'].map((externalId) => ({
        externalId,
        fields: { title: '合成读数', severity: 'high', status: 'open' },
      })),
    )
    const assign = (fact) =>
      json('POST', root + '/assignments', {
        requestId: randomUUID(),
        action: 'assign',
        planId: resource(team, 'triage-new-alerts').id,
        factId: fact.id,
      })
    const task = await assign(facts[0])
    basis = { recordVersionId: facts[0].recordVersionId, factId: facts[0].id }
    const skillsPath = root + '/assignments/' + task.taskId + '/skills'
    const directory = await json('GET', skillsPath)
    assert.deepEqual(
      directory.items.map((r) => r.resourceId),
      [current.resourceId],
    )
    assert.equal(directory.needsNodeUpdate, false)
    assert.deepEqual(
      directory.unavailable.map((r) => [r.title, r.required, r.reason]),
      [[program.title, false, 'skill_program_unavailable']],
    )
    assert.equal((await api('GET', skillsPath, undefined, '')).status, 401)
    assert.equal(
      (await api('GET', '/api/teams/' + other.id + '/assignments/' + task.taskId + '/skills'))
        .status,
      404,
    )
    const originalFetch = globalThis.fetch
    let callbacks = 0,
      requests = 0,
      delivered = 0
    t.mock.method(globalThis, 'fetch', async (url, init) => {
      const { origin, pathname } = new URL(url)
      if (direction === 'listener') {
        if (origin === base && pathname.startsWith('/node/')) {
          callbacks++
          throw Error('No return route from the team')
        }
        if (pathname.includes('/request-parts/')) requests++
        if (init?.method === 'PUT' && /^\/node\/private-inputs\/[a-f0-9-]+$/.test(pathname))
          delivered++
      }
      const response = await originalFetch(url, init)
      if (/^\/node\/turns\/[^/]+\/skills$/u.test(new URL(url).pathname)) {
        admissions.push(response.status)
        if (response.ok) replay = { url, init: { ...init, signal: undefined } }
      }
      return response
    })
    worker = await teamTurnWorker(ctx.database.pool.options.connectionString)
    await until(
      async () => {
        if (failures.length) throw failures[0]
        const run = await json('GET', root + '/assignments/' + task.taskId + '/runs')
        const reason = run.turns.find((u) => u.reason)?.reason
        if (reason) throw Error(reason)
        return run
      },
      (r) => r.task.state === 'awaiting-review',
      'report with the selected skill',
      80000,
    )
    assert.equal(calls.length, 8)
    const report = await json('GET', root + '/assignments/' + task.taskId + '/delivery/versions/1')
    assert.equal(report.report.title, '读数核对')

    if (direction === 'listener') {
      assert.equal(callbacks, 0)
      assert.equal(requests, 7)
      assert.equal(delivered, 4) // Initial task brief and three authorized passages.
      return
    }
    assert.deepEqual(admissions, [404, 404, 404, 404, 200, 200, 200])
    const repeat = await originalFetch(replay.url, replay.init)
    assert.equal(repeat.status, 403)
    await repeat.body.cancel()
    await node.stop()
    await connection
    legacy = await openPeer(endpoint, enabled.pairing, journal.key, {
      capabilities: [chatCapability, teamWorkCapability],
    })
    const second = await assign(facts[1])
    await until(
      () => json('GET', root + '/assignments/' + second.taskId + '/runs'),
      (r) =>
        r.turns.some((u) => u.status === 'blocked' && u.reason === 'task_skill_reader_required'),
      'required method reports an incompatible Node',
    )
    assert.equal(calls.length, 8)
    ctx.plugin(workbenchPlugin, { directory: resolve('packages/teloa/workbench/dist') })
    await ctx.lifecycle.flush()
    browser = await firefox.launch()
    const session = await browser.newContext({ locale: 'zh-CN' })
    const page = await session.newPage()
    await page.goto(base)
    await page.locator('header').getByRole('button', { name: '登录', exact: true }).click()
    await page.getByLabel('密码', { exact: true }).fill('synthetic owner')
    await page.getByRole('dialog').getByRole('button', { name: '登录', exact: true }).click()
    await page.locator('[data-composer-input]').waitFor()
    await page.goto(base + '/#tasks?item=' + second.taskId + '&team=' + team.id)
    await page
      .getByText('请更新本团队的 Teloa Node，再点「继续任务」读取此技能。', { exact: true })
      .waitFor()
    await legacy.stop()
    legacy = undefined
    let resumed = 0
    node = new TeloaNode(journal, enabled.pairing, async (turn) => {
      const passage = await turn.readSkill({ ...current, step: 2, offset: 0 })
      assert.equal(passage.text, method.definition.steps[1])
      resumed++
      return JSON.stringify({
        action: 'submit',
        report: {
          title: '恢复后的核对',
          body: passage.text,
          basis: { recordVersionId: facts[1].recordVersionId, factId: facts[1].id },
          gaps: [],
          evidence: [],
        },
      })
    })
    const reconnected = Promise.withResolvers()
    connection = node.connect(endpoint, reconnected.resolve)
    void connection.catch(() => {})
    await Promise.race([connection, reconnected.promise])
    await page.getByRole('button', { name: '继续任务', exact: true }).click()
    await page.getByLabel('操作原因').fill('原团队环境已提供技能读取')
    await page.locator('form').getByRole('button', { name: '继续任务', exact: true }).click()
    await until(
      () => json('GET', root + '/assignments/' + second.taskId),
      (r) => r.state === 'awaiting-review',
      'same task resumes after updating its Node',
    )
    assert.equal(resumed, 1)
    assert.equal(
      (await json('GET', root + '/assignments/' + second.taskId + '/skills')).needsNodeUpdate,
      false,
    )
    const url = base + '/#tasks?item=' + task.taskId + '&team=' + team.id
    for (const width of [1280, 390]) {
      await page.setViewportSize({ width, height: 820 })
      await page.goto(url)
      const methods = page.locator('dl[aria-label="使用技能"]')
      const link = methods.getByRole('link', { name: method.title + ' · ' + method.version })
      await link.waitFor()
      assert.ok((await methods.innerText()).includes('程序尚未就绪'))
      assert.equal(await methods.getByText(hidden.title, { exact: true }).count(), 0)
      await link.click()
      await page.getByRole('heading', { name: method.title, exact: true }).waitFor()
      await page.getByText(method.definition.steps[1], { exact: true }).waitFor()
      assert.ok(page.url().includes('resource=' + current.resourceId))
      await page.goBack()
      await link.waitFor()
    }
  }
}

test(
  'the assigned template supplies exact skill versions on demand in its own team environment',
  { timeout: 120000 },
  assignedSkill('dial'),
)
test(
  'a listening team reads only the fixed skill steps selected by the assigned template',
  { timeout: 120000 },
  assignedSkill('listener'),
)
