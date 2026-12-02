import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { test } from 'node:test'
import { launchLoopbackFirefox } from './loopback-browser.mjs'
import { workbenchPlugin } from '../../packages/teloa/platform/lib/domains/workbench/index.js'
import { NodeJournal, TeloaNode, listenForPlatform } from '../../packages/teloa/node/lib/index.js'
import {
  chatCapability,
  mcpDiscoveryCapability,
  teamActionCapability,
} from '../../packages/teloa/protocol/lib/node/index.js'
import { protocolFixture } from './protocol-fixture.mjs'
import { openPeer } from './scripted-node.mjs'
import { activateTeamEmployee, recordTeam } from './business-fixture.mjs'
import { collectAlerts } from './collection/alert-source.mjs'
import { teamTurnWorker } from './background/team-turn-worker.mjs'
import { mcpActionTarget } from './background/mcp-action-target.mjs'
import { until } from './compose-project.mjs'
import { openWorkbenchPage } from './open-workbench-page.mjs'

test(
  'a team MCP operation requires its approved definition and reconciles through the original lookup after disconnection',
  { timeout: 150000 },
  async (t) => {
    const f = await protocolFixture(t, { pairAssistant: false }),
      { api, json } = f
    const runtime = await teamTurnWorker(f.ctx.database.pool.options.connectionString)
    f.ctx.plugin(workbenchPlugin, { directory: resolve('packages/teloa/workbench/dist') })
    await f.ctx.lifecycle.flush()
    const inventoryKey = randomUUID(),
      employeeKey = randomUUID()
    const target = await mcpActionTarget(t, inventoryKey, employeeKey),
      { write, lookup } = target.names
    const document = JSON.parse(
      await readFile('team-packages/teams/teloa/security-operations/1.0.0/team.json', 'utf8'),
    )
    const application = document.resources.find((r) => r.key === 'investigation-tickets')
    application.title = '备注应用'
    application.definition = {
      transport: 'mcp',
      mcpTransport: 'streamable-http',
      authentication: 'bearer',
      tools: [
        { key: write, title: '登记备注', action: 'write', lookup },
        { key: lookup, title: '核对备注', action: 'read' },
      ],
    }
    document.resources.find((r) => r.key === 'request-ticket').definition.tool = write
    const team = await recordTeam(json, '合成备注团队', {
        kind: 'file',
        document: JSON.stringify(document),
      }),
      root = '/api/teams/' + team.id
    const journal = new NodeJournal(join(f.dir, 'mcp-work.sqlite'))
    let peer, node, connection, listener, browser
    f.closePeers(async () => {
      try {
        await browser?.close()
        await peer?.stop()
        await node?.stop()
        await listener?.close()
        await connection
      } finally {
        journal.close()
        await runtime.close()
      }
    })
    const employeeSetup = await activateTeamEmployee(json, team, f.endpoint, journal.key, {
      provider: 'openai-compatible',
      model: 'fixture',
      url: 'http://127.0.0.1:9/v1',
      secret: { mode: 'none' },
    })
    await employeeSetup.peer.stop()
    const employee = employeeSetup.employee,
      app = team.resources.find((r) => r.resource.key === application.key).id,
      plan = team.resources.find((r) => r.resource.kind === 'plan').id,
      actionId = team.resources.find((r) => r.resource.key === 'request-ticket').id
    const edge = '/api/nodes/' + employeeSetup.pairing.binding.nodeId + '/connection'
    async function connect(listening = false) {
      node = new TeloaNode(journal, employeeSetup.pairing, async (turn) => {
        const data = JSON.parse(turn.text.split('\nWork context: ')[1])
        return JSON.stringify({
          action: 'submit',
          ...(data.source.externalId === 'accepted' &&
          data.availableActions?.some((action) => action.id === actionId)
            ? {
                request: {
                  actionId,
                  parameters: { subject: '员工申请的备注', description: '按本次来源登记' },
                },
              }
            : {}),
          report: {
            title: '合成读数',
            body: '按来源核对。',
            basis: data.source.basis,
            evidence: [],
            gaps: [],
          },
        })
      })
      const ready = Promise.withResolvers()
      if (listening) {
        listener = await listenForPlatform(node, new URL('ws://127.0.0.1:0/node/control'), {
          onReady: ready.resolve,
        })
        await json('PUT', edge, { endpoint: listener.endpoint.href })
        await ready.promise
        assert.ok(f.ctx.nodes.supportsMcpActions(employeeSetup.pairing.binding.nodeId))
        return
      }
      connection = node.connect(f.endpoint, ready.resolve)
      await Promise.race([ready.promise, connection])
    }
    await connect()
    const credentials = (name, value) =>
      json('POST', '/api/credentials', { teamId: team.id, name, value })
    const discovery = await credentials('读清单账号', inventoryKey),
      staff = await credentials('经办账号', employeeKey)
    const account = (kind, name, settings) =>
      json('POST', '/api/accounts', { teamId: team.id, kind, name, settings })
    const address = async (path) =>
      account('connection', path, {
        url: target.url(path),
        secret: { mode: 'platform', credentialId: discovery.id },
      })
    const original = await address('original'),
      other = await address('other')
    const caller = await account('account', '备注员', {
      principal: 'reviewer',
      secret: { mode: 'platform', credentialId: staff.id },
    })
    const bind = (id, type, reference) =>
      json('PUT', root + '/resources/' + id + '/bindings', { type, reference })
    await bind(employee.resourceId, 'account', caller.id)
    await bind(app, 'connection', original.id)
    const directory = root + '/applications/' + app + '/mcp-tools'
    async function verify(connectionId) {
      const { id } = await json('POST', directory + '/checks', {
        requestId: randomUUID(),
        ...(connectionId && { connectionId }),
      })
      return until(
        () =>
          json(
            'GET',
            directory +
              (connectionId ? '?' + new URLSearchParams({ connection: connectionId }) : ''),
          ),
        (r) => r.lastCheck?.id === id && r.lastCheck.state === 'complete',
        'MCP definition',
      )
    }
    const grants = root + '/employees/' + employee.id + '/grants'
    const grant = (catalog, tool) =>
      json('POST', grants, {
        applicationId: app,
        accountId: caller.id,
        tool,
        mcp: {
          nodeId: catalog.nodeId,
          connectionId: catalog.connectionId,
          digest: catalog.tools.find((t) => t.name === tool).digest,
        },
      })
    const catalog = await verify()
    let writeGrant = await grant(catalog, write)
    const { source, facts } = await collectAlerts(t, json, team, [
      'held',
      'modified',
      'wrong',
      'accepted',
      'waiting-for-upgrade',
      'withdraw-during-list',
      'listening-team',
      'explicit-mcp-destination',
    ])
    await json('POST', root + '/employees/' + employee.id + '/record-grants', {
      recordTypeId: facts[0].recordTypeId,
      sourceId: source.id,
      evidence: true,
    })
    async function assign(fact) {
      const { taskId } = await json('POST', root + '/assignments', {
        action: 'assign',
        requestId: randomUUID(),
        planId: plan,
        factId: fact.id,
      })
      return root + '/assignments/' + taskId + '/actions'
    }
    const heldPath = await assign(facts[0])
    const body = () => ({
      requestId: randomUUID(),
      actionId,
      parameters: { subject: '本次备注', description: '合成验收内容' },
    })
    assert.equal((await api('POST', heldPath, body())).status, 403)
    const lookupGrant = await grant(catalog, lookup)
    const unused = (await json('GET', root + '/accounts')).accounts.find(
      (a) => a.kind === 'account' && a.id !== caller.id,
    )
    await bind(employee.resourceId, 'account', unused.id)
    for (const tool of [write, lookup])
      await json('POST', grants, {
        applicationId: app,
        accountId: unused.id,
        tool,
        mcp: {
          nodeId: catalog.nodeId,
          connectionId: catalog.connectionId,
          digest: catalog.tools.find((row) => row.name === tool).digest,
        },
      })
    assert.equal(
      (await json('GET', heldPath)).actions[0].reason,
      'mcp_employee_credential_required',
    )
    await bind(employee.resourceId, 'account', caller.id)
    const upgradePath = await assign(facts[4]),
      upgrade = await json('POST', upgradePath, body())
    await node.stop()
    await connection
    peer = await openPeer(f.endpoint, employeeSetup.pairing, journal.key, {
      capabilities: [chatCapability, mcpDiscoveryCapability, teamActionCapability],
    })
    assert.equal((await json('GET', heldPath)).actions[0].reason, 'team_mcp_action_node_required')
    await json('POST', '/api/approvals/' + upgrade.approvalId + '/decisions', {
      decision: 'approved',
      digest: upgrade.digest,
    })
    const command = async () =>
      (
        await f.ctx.database.pool.query(
          'SELECT first_dispatch,payload FROM execution_commands WHERE execution_id=$1',
          [upgrade.executionId],
        )
      ).rows[0]
    assert.equal(
      (await until(command, Boolean, 'approved command waiting for an updated Node')).payload.action
        .route,
      'team-mcp',
    )
    await f.ctx.nodes.dispatch(catalog.nodeId, upgrade.executionId)
    assert.equal((await command()).first_dispatch, null)
    assert.equal(
      (
        await f.ctx.database.pool.query('SELECT review_reason FROM executions WHERE id=$1', [
          upgrade.executionId,
        ])
      ).rows[0].review_reason,
      'team_mcp_action_node_required',
    )
    assert.deepEqual(target.calls(upgrade.operationId), [])
    browser = await launchLoopbackFirefox()
    const context = await browser.newContext({
      locale: 'zh-CN',
      viewport: { width: 390, height: 844 },
    })
    const page = await context.newPage()
    assert.equal(
      (
        await page.request.post(f.base + '/api/session/login', {
          data: { password: 'synthetic owner' },
        })
      ).status(),
      200,
    )
    const [queuedHistory] = await Promise.all([
      page.waitForResponse(
        (r) => r.ok() && r.url() === f.base + '/api/work/tasks/' + upgrade.taskId + '/executions',
      ),
      openWorkbenchPage(
        page,
        f.base + '/#tasks?' + new URLSearchParams({ team: team.id, item: upgrade.taskId }),
        'signed-in',
      ),
    ])
    assert.ok((await queuedHistory.json()).items.some((entry) => entry.id === upgrade.executionId))
    const queued = page.locator('[data-execution-id="' + upgrade.executionId + '"]')
    await queued.getByText('已排队', { exact: true }).waitFor()
    await queued.click()
    await page.getByText('更新团队 Node 后，这项已批准的操作会继续。', { exact: false }).waitFor()
    await page.getByText('尚未发出执行许可', { exact: true }).waitFor()
    await peer.stop()
    peer = undefined
    await connect()
    const send = (path, b = body()) => json('POST', path, b)
    const approve = (record) =>
      json('POST', '/api/approvals/' + record.approvalId + '/decisions', {
        decision: 'approved',
        digest: record.digest,
      })
    const wait = (path, id, predicate) =>
      until(
        async () => (await json('GET', path)).calls.find((c) => c.operationId === id),
        predicate,
        'MCP action outcome',
      )
    assert.equal(
      (await wait(upgradePath, upgrade.operationId, (r) => !!r?.receipt)).receipt,
      target.receipt(upgrade.operationId).receipt,
    )
    assert.deepEqual(
      target.calls(upgrade.operationId).map((c) => c.name),
      [write, lookup],
    )
    const extraGrant = (grant) => grants + '/' + grant.id + '/connections/' + other.id
    assert.equal((await api('PUT', extraGrant(writeGrant), { allowed: true })).status, 409)
    const alternateCatalog = await verify(other.id)
    assert.equal(alternateCatalog.connectionId, other.id)
    assert.equal((await json('GET', directory)).connectionId, original.id)
    await json('PUT', extraGrant(writeGrant), { allowed: true })
    await json('PUT', extraGrant(lookupGrant), { allowed: true })
    const selectedPath = await assign(facts[7]),
      taskId = selectedPath.split('/').at(-2)
    await f.ctx.database.pool.query(
      'INSERT INTO assignment_application_connections(task_id,application_id,connection_id) VALUES($1,$2,$3)',
      [taskId, app, other.id],
    )
    const alternate = await send(selectedPath)
    assert.equal(alternate.source.connection, other.name)
    await approve(alternate)
    await wait(selectedPath, alternate.operationId, (row) => !!row?.receipt)
    assert.deepEqual(
      target.calls(alternate.operationId).map(({ path, name }) => ({ path, name })),
      [
        { path: '/other', name: write },
        { path: '/other', name: lookup },
      ],
    )
    target.edition('changed alternate definition')
    await verify(other.id)
    target.edition('initial')
    assert.equal((await json('GET', selectedPath)).actions[0].available, false)
    const activeDefault = await json('GET', directory)
    assert.deepEqual(activeDefault.tools, catalog.tools)
    const successful = await assign(facts[3])
    const done = await until(
      async () => (await json('GET', successful)).calls[0],
      Boolean,
      'employee proposed its MCP action',
    )
    assert.equal(done.source.requestedBy.kind, 'employee')
    assert.deepEqual(target.calls(done.operationId), [])
    const [attention] = await Promise.all([
      page.waitForResponse((r) => r.ok() && r.url() === f.base + '/workbench/attention'),
      page.goto(f.base + '/#attention'),
    ])
    assert.ok((await attention.json()).items.some((entry) => entry.id === done.approvalId))
    await page
      .locator('[data-attention-id="' + done.approvalId + '"]')
      .getByRole('button')
      .click()
    const panel = page.getByRole('dialog')
    await panel.getByRole('button', { name: '允许一次' }).waitFor()
    assert.ok((await panel.innerText()).includes(done.digest))
    assert.ok((await panel.innerText()).includes('备注应用'))
    await panel.getByRole('button', { name: '允许一次' }).click()
    const received = await wait(successful, done.operationId, (r) => !!r?.receipt)
    assert.equal(received.receipt, target.receipt(done.operationId).receipt)
    assert.deepEqual(
      target.calls(done.operationId).map((c) => c.name),
      [write, lookup],
    )
    assert.deepEqual(target.calls(done.operationId)[0].args.parameters, done.parameters)
    await page.goto(f.base + '/#tasks?' + new URLSearchParams({ team: team.id, item: done.taskId }))
    await page.locator('[data-execution-id="' + done.executionId + '"]').click()
    const verified = page.locator('[data-execution-detail="' + done.executionId + '"]')
    await verified.getByText('已完成', { exact: true }).waitFor()
    await verified.getByText('已核验', { exact: true }).waitFor()
    await page.getByText(received.receipt, { exact: false }).waitFor()
    const wrongPath = await assign(facts[2]),
      wrong = await send(wrongPath)
    target.fault(wrong.operationId, 'wrong-receipt')
    await approve(wrong)
    await wait(wrongPath, wrong.operationId, (r) => r?.state === 'needs-review')
    const outcome = await json('GET', '/api/approvals/' + wrong.approvalId)
    assert.equal(outcome.approval, 'approved')
    assert.equal(outcome.operationState, 'unverified')
    assert.equal(outcome.receipt, null)
    await page.goto(
      f.base + '/#tasks?' + new URLSearchParams({ team: team.id, item: wrong.taskId }),
    )
    await page.reload()
    const check = page.locator('[data-execution-id="' + wrong.executionId + '"]')
    await check.getByText('待核对', { exact: true }).waitFor()
    await check.press('Enter')
    const detail = page.locator('[data-execution-detail="' + wrong.executionId + '"]')
    await detail.getByText('已批准', { exact: true }).waitFor()
    await detail.getByText('效果未知', { exact: true }).waitFor()
    assert.equal(await detail.getByText('已核验', { exact: true }).count(), 0)
    assert.deepEqual(
      target.calls(wrong.operationId).map((c) => c.name),
      [write, lookup],
    )
    const changedPath = await assign(facts[1]),
      changed = await send(changedPath)
    target.edition('new description')
    await approve(changed)
    await wait(changedPath, changed.operationId, (r) => r?.state === 'needs-review')
    assert.deepEqual(
      target.calls(changed.operationId).map((c) => c.name),
      [lookup],
    )
    target.edition('initial')
    const duringPath = await assign(facts[5]),
      during = await send(duringPath)
    const reading = target.holdEmployeeList()
    try {
      await approve(during)
      await reading.incoming
      await json('DELETE', grants + '/' + writeGrant.id)
    } finally {
      reading.release()
    }
    await wait(duringPath, during.operationId, (r) => r?.state === 'needs-review')
    assert.deepEqual(
      target.calls(during.operationId).map((c) => c.name),
      [lookup],
    )
    writeGrant = await grant(catalog, write)
    const request = body()
    const [held, retry] = await Promise.all([send(heldPath, request), send(heldPath, request)])
    assert.equal(held.operationId, retry.operationId)
    target.fault(held.operationId, 'hold')
    const observer = await context.newPage()
    await openWorkbenchPage(observer, f.base + '/#attention?item=' + held.approvalId, 'signed-in')
    const observing = observer.getByRole('dialog')
    await observing.getByRole('button', { name: '允许一次' }).waitFor()
    await approve(held)
    await until(
      () => target.receipt(held.operationId),
      Boolean,
      'note committed at original service',
    )
    const issued = await json('GET', '/api/approvals/' + held.approvalId)
    assert.equal(issued.operationState, 'issued')
    assert.equal(issued.receipt, null)
    await observing.getByText('执行许可已发出', { exact: true }).waitFor()
    assert.equal(await observing.getByText('已核验', { exact: true }).count(), 0)
    await page.goto(f.base + '/#tasks?' + new URLSearchParams({ team: team.id, item: held.taskId }))
    await page.locator('[data-execution-id="' + held.executionId + '"]').click()
    const issuedDetail = page.locator('[data-execution-detail="' + held.executionId + '"]')
    await issuedDetail.getByText('执行许可已发出', { exact: true }).waitFor()
    assert.equal(await issuedDetail.getByText('已核验', { exact: true }).count(), 0)
    await node.stop()
    await connection
    await wait(heldPath, held.operationId, (r) => r?.state === 'needs-review')
    await observing.getByText('连接已断开，等待核对原操作。', { exact: true }).waitFor()
    await json('DELETE', grants + '/' + writeGrant.id)
    await connect(true)
    assert.equal(
      (await wait(heldPath, held.operationId, (r) => !!r?.receipt)).receipt,
      target.receipt(held.operationId).receipt,
    )
    await observing.getByText('已核验', { exact: true }).waitFor()
    await observing.getByText(target.receipt(held.operationId).receipt, { exact: true }).waitFor()
    await observer.close()
    assert.deepEqual(
      target.calls(held.operationId).map((c) => [c.path, c.name]),
      [
        ['/original', write],
        ['/original', lookup],
      ],
    )
    await grant(catalog, write)
    const listeningPath = await assign(facts[6])
    const proposed = await send(listeningPath)
    assert.equal(proposed.approval, 'pending')
    assert.equal(target.calls(proposed.operationId).length, 0)
    await approve(proposed)
    assert.equal(
      (await wait(listeningPath, proposed.operationId, (r) => !!r?.receipt)).receipt,
      target.receipt(proposed.operationId).receipt,
    )
    assert.deepEqual(
      target.calls(proposed.operationId).map((c) => [c.path, c.name]),
      [
        ['/original', write],
        ['/original', lookup],
      ],
    )
    await bind(app, 'connection', other.id)
    await grant(await verify(), lookup)
    assert.equal(
      (
        await f.ctx.database.pool.query(
          'SELECT may_inspect FROM work_action_rights WHERE operation_id=$1',
          [held.operationId],
        )
      ).rows[0].may_inspect,
      false,
    )
    target.edition('incompatible')
    const incompatible = await verify()
    await grant(incompatible, write)
    assert.equal((await json('GET', heldPath)).actions[0].reason, 'mcp_action_receipt_unavailable')
  },
)
