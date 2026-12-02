import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { once } from 'node:events'
import { createServer } from 'node:http'
import { join, resolve } from 'node:path'
import { test } from 'node:test'
import { firefox } from 'playwright'
import { createDshDriver } from '../../packages/teloa/node-dsh-adapter/lib/index.js'
import { scopedKey } from '../../packages/teloa/protocol/lib/node/index.js'
import { workbenchPlugin } from '../../packages/teloa/platform/lib/domains/workbench/index.js'
import { appendWorkbenchChange } from '../../packages/teloa/platform/lib/domains/events/index.js'
import { employeeDialogueFixture as fixture } from './employee-dialogue-fixture.mjs'
import { until } from './compose-project.mjs'

test(
  'direct employee and project turns use independent histories, current employee sources and only the bound team Node',
  { timeout: 120000 },
  async (t) => {
    const f = await fixture(t),
      a = await f.staff('First delivery team'),
      b = await f.staff('Second delivery team')
    const p = await f.json('POST', '/api/projects', {
      requestId: randomUUID(),
      fields: {
        title: 'Quarterly project',
        goal: 'Check project recipients',
        leaderId: a.employee.id,
        employeeIds: [a.employee.id, b.employee.id],
      },
    })
    const [one, same] = await Promise.all([f.open(a), f.open(a)])
    assert.deepEqual(one, same)
    const request = randomUUID(),
      other = await f.open(b),
      project = await f.open(a, p.id, 'recent', request)
    assert.equal((await f.open(a, p.id, 'recent', request)).id, project.id)
    assert.equal((await f.api('POST', b.root, { requestId: request, projectId: p.id })).status, 409)
    assert.equal(new Set([one.id, other.id, project.id]).size, 3)
    const create = await f.open(a, undefined, 'new')
    assert.notEqual(create.id, one.id)
    assert.equal((await f.open(a)).id, create.id)
    assert.equal((await f.api('POST', a.root, { requestId: randomUUID() }, '')).status, 401)
    assert.equal(
      (await f.api('POST', a.root + '?asEmployee=' + a.employee.id, { requestId: randomUUID() }))
        .status,
      403,
    )
    const doc = await f.json('POST', '/api/materials', {
      requestId: randomUUID(),
      source: { kind: 'authored' },
      format: 'text',
      title: 'Granted notebook',
      body: 'Previously authorized source phrase',
    })
    const material = '/api/teams/' + a.team.id + '/materials/' + doc.documentId
    await f.json('PUT', material + '/use', {
      expectedRevision: 0,
      use: { mode: 'follow', searchable: true },
    })
    const acl = material + '/employees/' + a.employee.id
    await f.json('PUT', acl, { expectedRevision: 0, access: 'read' })
    const { r, reply } = await f.send(one.id, 'read source')
    assert.equal(reply.body, 'Previously authorized source phrase')
    assert.equal(r.nodeId, a.node)
    assert.equal(f.seen.at(-1).model, a.model)
    assert.deepEqual(f.seen.at(-1).docs, ['Granted notebook'])
    assert.equal(f.seen.at(-1).native, undefined)
    assert.equal(f.seen.at(-1).tools, undefined)
    const two = await f.send(one.id, 'continue in this thread')
    assert.ok(f.seen.at(-1).text.includes(reply.body))
    assert.equal((await f.open(a)).id, one.id)
    await f.send(other.id, 'different employee')
    assert.ok(!f.seen.at(-1).text.includes(reply.body))
    assert.deepEqual(f.seen.at(-1).docs, [])
    await f.send(project.id, 'project conversation')
    assert.match(f.seen.at(-1).text, /Quarterly project/)
    assert.ok(!f.seen.at(-1).text.includes(two.reply.body))
    assert.equal(
      (await f.json('GET', '/conversations/' + project.id + '/context')).environmentId,
      a.environment,
    )
    assert.equal(
      (
        await f.api('POST', '/conversations/' + project.id + '/messages', {
          requestId: randomUUID(),
          text: 'wrong environment',
          environmentId: b.environment,
        })
      ).status,
      409,
    )
    const list = '/conversations/' + one.id + '/side-chats'
    const side = await f.json('POST', list, {
      requestId: randomUUID(),
      source: { kind: 'message', messageId: reply.id },
      quote: 'authorized source',
    })
    const thread = list + '/' + side.id
    await f.json('POST', thread + '/questions', {
      requestId: randomUUID(),
      text: 'Private question only',
    })
    const answered = await until(
      () => f.json('GET', thread),
      (v) => v.latest?.state === 'completed',
      'employee side answer',
    )
    await f.json('POST', thread + '/return', {
      requestId: randomUUID(),
      messageId: answered.messages.at(-1).id,
      text: 'Public excerpt.',
    })
    await f.send(one.id, 'use my excerpt')
    assert.match(f.seen.at(-1).text, /Public excerpt/)
    assert.doesNotMatch(f.seen.at(-1).text, /Internal-only note|Private question only/)
    await f.json('PUT', acl, { expectedRevision: 1, access: 'none' })
    await f.send(one.id, 'after withdrawal')
    assert.deepEqual(f.seen.at(-1).docs, [])
    assert.ok(!f.seen.at(-1).text.includes(reply.body))
    assert.doesNotMatch(f.seen.at(-1).text, /Public excerpt/)
    const cap = await scopedKey()
    assert.equal(
      (await f.api('POST', '/node/employee-dialogues/' + r.executionId + '/input', cap.publicKey))
        .status,
      403,
    )
    const active = await f.json('GET', '/api/projects/' + p.id)
    await f.json('POST', '/api/projects/' + p.id + '/changes', {
      requestId: randomUUID(),
      expectedRevision: active.revision,
      change: {
        kind: 'settings',
        fields: {
          title: active.title,
          goal: active.goal,
          leaderId: b.employee.id,
          employeeIds: [b.employee.id],
        },
      },
    })
    assert.equal(
      (await f.json('GET', '/conversations/' + project.id + '/context')).employee.available,
      false,
    )
    assert.equal(
      (
        await f.api('POST', '/conversations/' + project.id + '/messages', {
          requestId: randomUUID(),
          text: 'outside the project',
        })
      ).status,
      403,
    )
    assert.equal(
      (await f.json('GET', '/conversations/' + project.id + '/messages')).messages.length,
      2,
    )
    await a.stop()
    assert.equal(
      (
        await f.api('POST', '/conversations/' + one.id + '/messages', {
          requestId: randomUUID(),
          text: 'offline',
        })
      ).status,
      503,
    )
    assert.equal(
      (await f.json('GET', '/api/work/conversations?kind=employee&query=Previously')).items[0].id,
      one.id,
    )
    assert.deepEqual(
      (await f.json('GET', '/api/work/conversations?kind=assistant&query=Previously')).items,
      [],
    )
    assert.equal(
      Number((await f.ctx.database.pool.query('SELECT count(*) AS n FROM work_tasks')).rows[0].n),
      0,
    )
    assert.equal(f.privateRuns.length, 0)
  },
)

test(
  'Firefox enters employee and project conversations from the original roster and member list',
  { timeout: 110000 },
  async (t) => {
    const f = await fixture(t),
      a = await f.staff('工作台员工团队')
    const project = await f.json('POST', '/api/projects', {
      requestId: randomUUID(),
      fields: { title: '本周评审', goal: '核对验收依据', employeeIds: [a.employee.id] },
    })
    f.ctx.plugin(workbenchPlugin, { directory: resolve('packages/teloa/workbench/dist') })
    await f.ctx.lifecycle.flush()
    const browser = await firefox.launch()
    t.after(() => browser.close())
    const context = await browser.newContext({
      viewport: { width: 1366, height: 900 },
      locale: 'zh-CN',
      colorScheme: 'light',
    })
    assert.ok(
      (
        await context.request.post(f.base + '/api/session/login', {
          data: { password: 'synthetic owner' },
        })
      ).ok(),
    )
    const page = await context.newPage()
    page.setDefaultTimeout(12000)
    await page.goto(f.base + '/#home')
    await page.locator('aside nav').getByRole('button', { name: '团队', exact: true }).click()
    await page
      .locator('[data-team-directory]')
      .getByRole('button', { name: '按员工列', exact: true })
      .click()
    await page
      .locator('[data-directory-employee="' + a.employee.id + '"]')
      .getByText(a.employee.name, { exact: true })
      .click()
    const button = page.getByRole('button', { name: '与' + a.employee.name + '对话', exact: true })
    await button.click()
    const header = page
      .locator('header')
      .getByRole('heading', { name: a.employee.name, exact: true })
    await header.waitFor()
    const direct = new URLSearchParams(new URL(page.url()).hash.slice(1)).get('conversation')
    assert.ok(direct)
    const editor = page.locator('[data-composer-input]')
    await editor.fill('办理本人交代的事')
    await page.getByRole('button', { name: '发送消息' }).click()
    await page.getByText('Employee reply 办理本人交代的事', { exact: true }).waitFor()
    const folder = page.locator('[data-teloa-pane=directory]')
    assert.equal(
      await folder.getByRole('button', { name: '员工', exact: true }).getAttribute('aria-pressed'),
      'true',
    )
    await page.goto(f.base + '/#projects?project=' + project.id)
    await button.click()
    await header.waitFor()
    await page.locator('header').getByText('本周评审', { exact: true }).waitFor()
    const scoped = new URLSearchParams(new URL(page.url()).hash.slice(1)).get('conversation')
    assert.notEqual(scoped, direct)
    await editor.fill('只在项目里讨论')
    await page.getByRole('button', { name: '发送消息' }).click()
    await page.getByText('Employee reply 只在项目里讨论', { exact: true }).waitFor()
    assert.equal(
      await page.getByText('Employee reply 办理本人交代的事', { exact: true }).count(),
      0,
    )
    if (process.env.TELOA_UI_EVIDENCE)
      await folder.screenshot({
        path: resolve(process.env.TELOA_UI_EVIDENCE, 'current-employee-dialogues.png'),
        animations: 'disabled',
      })
    await folder.getByRole('button', { name: '添加对话', exact: true }).click()
    await folder.getByRole('button', { name: '新建工作会话', exact: true }).click()
    await page.waitForURL(
      (url) => url.hash.startsWith('#conversation=') && url.hash !== '#conversation=' + scoped,
    )
    await header.waitFor()
    await page.locator('header').getByText('本周评审', { exact: true }).waitFor()
    assert.equal(await page.getByText('Employee reply 只在项目里讨论', { exact: true }).count(), 0)
    await page.goto(f.base + '/#conversation=' + scoped)
    await a.stop()
    await page.reload()
    await header.waitFor()
    await page.getByText('Employee reply 只在项目里讨论', { exact: true }).waitFor()
    await page.setViewportSize({ width: 390, height: 844 })
    await page.goto(f.base + '/#employees?team=' + a.team.id)
    await button.click()
    await page.waitForURL((url) => url.hash === '#conversation=' + direct)
    await page.getByText('Employee reply 办理本人交代的事', { exact: true }).waitFor()
    assert.equal(f.privateRuns.length, 0)
  },
)

test(
  'pinned DSH uses the employee model, writes a team copy once after a lost receipt and records direct-chat usage',
  { timeout: 100000 },
  async (t) => {
    const f = await fixture(t)
    const doc = await f.json('POST', '/api/materials', {
      requestId: randomUUID(),
      source: { kind: 'authored' },
      format: 'text',
      title: 'Shared notes',
      body: 'Synthetic source text',
    })
    const failures = [],
      calls = [],
      receipts = []
    const server = createServer(async (req, res) => {
      try {
        const parts = []
        for await (const p of req) parts.push(p)
        const input = JSON.parse(Buffer.concat(parts))
        const replies = input.messages.filter((m) => m.role === 'tool')
        const allowed = input.tools.map((v) => v.function.name).sort()
        assert.deepEqual(allowed, [
          'spawn_teammate',
          'team_task_create',
          'team_task_list',
          'team_task_update',
          ...['list', 'read', 'references', 'revise', 'search'].map((s) => 'teloa_material_' + s),
        ])
        assert.equal(input.model, staff.model)
        calls.push(replies.length)
        let next
        if (!replies.length) {
          assert.match(JSON.stringify(input.messages), /Use the assigned material/)
          next = { name: 'read', args: { ...doc, offset: 0 } }
        } else if (replies.length === 1) {
          assert.match(JSON.stringify(replies.at(-1).content), /Synthetic source text/)
          next = {
            name: 'revise',
            args: {
              ...doc,
              title: 'Shared notes',
              format: 'text',
              body: 'Review by this employee',
            },
          }
        } else {
          assert.equal(replies.length, 2)
          assert.match(JSON.stringify(replies.at(-1).content), /saved/)
        }
        const delta = next
          ? {
              role: 'assistant',
              tool_calls: [
                {
                  index: 0,
                  type: 'function',
                  id: 'tool-' + calls.length,
                  function: {
                    name: 'teloa_material_' + next.name,
                    arguments: JSON.stringify(next.args),
                  },
                },
              ],
            }
          : { role: 'assistant', content: 'The team copy is ready.' }
        res.writeHead(200, { 'content-type': 'text/event-stream' })
        const base = {
          id: 'synthetic-' + calls.length,
          object: 'chat.completion.chunk',
          model: input.model,
          created: 1,
        }
        for (const [value, finish] of [
          [delta, null],
          [{}, next ? 'tool_calls' : 'stop'],
        ]) {
          res.write(
            'data: ' +
              JSON.stringify({
                ...base,
                choices: [{ index: 0, delta: value, finish_reason: finish }],
              }) +
              '\n\n',
          )
        }
        res.end(
          'data: ' +
            JSON.stringify({
              ...base,
              choices: [],
              usage: { prompt_tokens: 9, completion_tokens: 3, total_tokens: 12 },
            }) +
            '\n\ndata: [DONE]\n\n',
        )
      } catch (error) {
        failures.push(error)
        res.writeHead(400)
        res.end()
      }
    })
    server.listen(0, '127.0.0.1')
    await once(server, 'listening')
    t.after(async () => {
      server.closeAllConnections()
      await new Promise((done) => server.close(done))
    })
    const staff = await f.staff('Employee model verification', {
      modelUrl: 'http://127.0.0.1:' + server.address().port + '/v1',
      driver: createDshDriver({
        home: join(f.dir, 'agent-home'),
        workspace: f.dir,
        modelKey: async () => {
          throw Error('unexpected private model')
        },
      }),
    })
    const root = '/api/teams/' + staff.team.id + '/materials/' + doc.documentId
    await f.json('PUT', root + '/use', {
      expectedRevision: 0,
      use: { mode: 'follow', searchable: true },
    })
    await f.json('PUT', root + '/employees/' + staff.employee.id, {
      expectedRevision: 0,
      access: 'edit',
    })
    const original = globalThis.fetch
    t.mock.method(globalThis, 'fetch', async (url, init) => {
      if (
        new URL(url).pathname.match(/^\/node\/employee-dialogues\/[^/]+\/materials$/) &&
        init?.body
      ) {
        const body = JSON.parse(init.body)
        if (body.call.kind === 'revise') {
          receipts.push(body.callId)
          const response = await original(url, init)
          if (receipts.length === 1 && response.ok) {
            await response.arrayBuffer()
            throw new TypeError('Lost test receipt')
          }
          return response
        }
      }
      return original(url, init)
    })
    const opened = await f.open(staff)
    let response
    try {
      response = await f.send(opened.id, 'Use the assigned material')
    } finally {
      assert.deepEqual(failures, [])
    }
    assert.equal(response.reply.body, 'The team copy is ready.')
    const originalTurn = '/conversations/' + opened.id
    const cited = await f.json(
      'GET',
      originalTurn +
        '/material-sources?from=' +
        response.reply.cursor +
        '&through=' +
        response.reply.cursor,
    )
    assert.equal(cited.items.length, 1)
    const [source] = cited.items
    assert.equal(source.documentId, doc.documentId)
    assert.equal(source.version, 1)
    const details = await f.json(
      'GET',
      originalTurn + '/messages/' + response.reply.id + '/material-sources/' + source.id,
    )
    assert.equal(details.items.length, 1)
    assert.match(details.items[0].text, /Synthetic source text/)

    assert.deepEqual(calls, [0, 1, 2])
    assert.equal(receipts.length, 2)
    assert.equal(receipts[0], receipts[1])
    const saved = await f.json('GET', root + '/current')
    assert.equal(saved.version, 2)
    assert.equal(saved.author.kind, 'employee')
    assert.equal(saved.author.id, staff.employee.id)
    assert.equal(saved.author.turnId, response.r.executionId)
    assert.equal(saved.teamId, staff.team.id)
    assert.equal(saved.body, 'Review by this employee')
    assert.equal((await f.json('GET', '/api/materials/' + doc.documentId + '/versions')).head, 1)
    const usage = await f.json('GET', '/conversations/' + opened.id + '/model-usage')
    assert.deepEqual(
      usage.attempts.map((x) => [x.purpose, x.executionId, x.status]),
      Array.from({ length: 3 }, () => ['employee', response.r.executionId, 'completed']),
    )
    assert.equal(f.privateRuns.length, 0)

    await staff.stop()
    await until(
      () => f.ctx.nodes.online(staff.node),
      (online) => !online,
      'team Node offline',
    )
    const collection = originalTurn + '/material-edits?from=1&through=' + response.reply.cursor
    const detail =
      originalTurn +
      '/messages/' +
      response.reply.id +
      '/material-edits/' +
      saved.documentId +
      '/versions/2'
    const activityPath = originalTurn + '/tool-activity?from=1&through=' + response.reply.cursor
    const activity = (await f.json('GET', activityPath)).items
    const editedCall = activity.find(
      (row) =>
        row.executionId === response.r.executionId && row.call.name === 'teloa_material_revise',
    )
    assert.equal(editedCall.call.state, 'succeeded')
    assert.equal(editedCall.call.id, 2)
    const card = {
      toolPosition: editedCall.call.id,
      conversationId: opened.id,
      messageId: response.reply.id,
      executionId: response.r.executionId,
      employeeId: staff.employee.id,
      teamId: staff.team.id,
      documentId: doc.documentId,
      version: 2,
      title: saved.title,
      digest: saved.digest,
    }
    assert.deepEqual(await f.json('GET', collection), {
      conversationId: opened.id,
      items: [card],
      next: null,
    })
    assert.deepEqual(await f.json('GET', detail), { card, body: saved.body, bytes: saved.bytes })
    assert.equal((await f.api('GET', collection + '&asEmployee=' + staff.employee.id)).status, 403)
    assert.equal((await f.api('GET', detail + '?asEmployee=' + staff.employee.id)).status, 403)
    assert.equal((await f.api('GET', detail, undefined, '')).status, 401)
    assert.equal((await f.api('GET', collection + '&after=invalid')).status, 400)
    assert.equal((await f.api('GET', detail.replace(response.reply.id, randomUUID()))).status, 404)
    assert.equal((await f.api('GET', detail.replace('/versions/2', '/versions/1'))).status, 404)
    assert.deepEqual(
      (await f.json('GET', collection + '&after=' + card.documentId + '.' + card.messageId)).items,
      [],
    )

    await t.test(
      'Firefox opens the saved edition from the original tool row and reply',
      async (t) => {
        f.ctx.plugin(workbenchPlugin, { directory: resolve('packages/teloa/workbench/dist') })
        await f.ctx.lifecycle.flush()
        // This isolated deployment listens only on loopback. Use a direct browser connection.
        const browser = await firefox.launch({ firefoxUserPrefs: { 'network.proxy.type': 0 } })
        t.after(() => browser.close())
        const context = await browser.newContext({
          locale: 'zh-CN',
          viewport: { width: 390, height: 844 },
        })
        assert.ok(
          (
            await context.request.post(f.base + '/api/session/login', {
              data: { password: 'synthetic owner' },
            })
          ).ok(),
        )
        const page = await context.newPage()
        page.setDefaultTimeout(12000)
        page.setDefaultNavigationTimeout(30000)
        const editsPage = (url) => url.pathname === originalTurn + '/material-edits'
        const cursor = card.documentId + '.' + card.messageId
        let repeated = 0
        let conflicting = false
        let holdRefresh = false
        const refreshStarted = Promise.withResolvers(),
          releaseRefresh = Promise.withResolvers()
        await page.route(editsPage, async (route) => {
          if (holdRefresh) {
            refreshStarted.resolve()
            await releaseRefresh.promise
          }
          const response = await route.fetch()
          const data = await response.json()
          if (new URL(route.request().url()).searchParams.get('after') === cursor) {
            assert.deepEqual(data.items, [])
            data.items = [conflicting ? { ...card, version: card.version + 1 } : card]
            repeated++
          } else if (data.items.some((item) => item.documentId === card.documentId)) {
            data.next = cursor
          }
          await route.fulfill({ response, json: data })
        })
        const groupReceipt = page.waitForResponse(
          (response) =>
            response.ok() && new URL(response.url()).pathname === originalTurn + '/tool-activity',
          { timeout: 45000 },
        )
        await page.goto(f.base + '/#conversation=' + opened.id, { waitUntil: 'commit' })
        const received = await (await groupReceipt).json()
        assert.ok(
          received.items.some(
            (item) =>
              item.executionId === editedCall.executionId && item.call.id === editedCall.call.id,
          ),
        )
        const group = page.locator(
          '[data-chat-group-key="' + editedCall.executionId + ':' + editedCall.call.group + '"]',
        )
        const toggle = group.locator('button[aria-expanded]').first()
        await toggle.click()
        const inline = group.locator('[data-tool-material-edit="' + editedCall.call.id + '"]')
        const inlineButton = inline.getByRole('button', { name: /Shared notes/ })
        const toolRow = group.locator('[data-tool-call="' + editedCall.call.id + '"]')
        const { workspace } = await f.json('GET', '/api/session')
        await inlineButton.focus()
        holdRefresh = true
        try {
          await f.ctx.database.transaction((client) =>
            appendWorkbenchChange(client, workspace.id, { kind: 'workChanged' }),
          )
          await refreshStarted.promise
          await inline.waitFor({ state: 'hidden' })
          assert.equal(await toolRow.evaluate((el) => el === el.ownerDocument.activeElement), true)
        } finally {
          holdRefresh = false
          releaseRefresh.resolve()
        }
        await inlineButton.waitFor()
        await page.keyboard.press('Tab')
        assert.equal(
          await inlineButton.evaluate((el) => el === el.ownerDocument.activeElement),
          true,
        )
        await page.keyboard.press('Enter')
        await page.getByRole('dialog').getByText(saved.body, { exact: true }).waitFor()
        await page.keyboard.press('Escape')
        const savedCard = page.locator('[data-object-id="' + doc.documentId + '"]')
        conflicting = true
        const conflictingPage = page.waitForResponse((response) => {
          const url = new URL(response.url())
          return response.ok() && editsPage(url) && url.searchParams.get('after') === cursor
        })
        await f.ctx.database.transaction((client) =>
          appendWorkbenchChange(client, workspace.id, { kind: 'workChanged' }),
        )
        assert.equal((await (await conflictingPage).json()).items[0].version, card.version + 1)
        const retryEdition = page
          .getByRole('alert')
          .filter({ hasText: '团队使用的版本' })
          .getByRole('button', { name: '重试' })
        await retryEdition.waitFor()
        assert.equal(await inline.count(), 0)
        assert.equal(await savedCard.count(), 0)
        await toolRow.waitFor()
        conflicting = false
        await retryEdition.press('Enter')
        await inlineButton.waitFor()
        await inlineButton.press('Enter')
        await page.getByRole('dialog').getByText(saved.body, { exact: true }).waitFor()
        await page.keyboard.press('Escape')
        await toggle.click()
        assert.ok(repeated > 0, 'the next page repeated the saved edition')
        assert.equal(await savedCard.count(), 1, 'one document has one card under the reply')
        await page.unroute(editsPage)
        await page.route('**' + detail, async (route) => {
          const original = await route.fetch()
          const data = await original.json()
          // The correct bytes and digest alone do not identify which employee turn saved this edition.
          await route.fulfill({
            response: original,
            json: { ...data, card: { ...data.card, executionId: randomUUID() } },
          })
        })
        await savedCard.getByRole('button').click()
        const drawer = page.getByRole('dialog')
        await drawer.getByRole('button', { name: '重试' }).waitFor()
        assert.equal(await drawer.getByText(saved.body, { exact: true }).count(), 0)
        await page.unroute('**' + detail)
        await drawer.getByRole('button', { name: '重试' }).click()
        await drawer.getByText(saved.body, { exact: true }).waitFor()
        const link = drawer.getByRole('link', { name: '打开已保存的资料' })
        const target = new URLSearchParams((await link.getAttribute('href')).split('?')[1])
        assert.deepEqual(Object.fromEntries(target), {
          team: staff.team.id,
          employee: staff.employee.id,
          id: doc.documentId,
          version: '2',
        })
        await link.click()
        await page.getByText(saved.body, { exact: true }).waitFor()
        await f.json('PUT', root + '/employees/' + staff.employee.id, {
          expectedRevision: 1,
          access: 'none',
        })
        assert.deepEqual((await f.json('GET', collection)).items, [])
        assert.equal((await f.api('GET', detail)).status, 404)
        const reloaded = page.waitForResponse(
          (r) =>
            new URL(r.url()).pathname === originalTurn + '/material-edits' && r.status() === 200,
        )
        await page.goto(f.base + '/#conversation=' + opened.id, { waitUntil: 'commit' })
        assert.deepEqual((await (await reloaded).json()).items, [])
        await toggle.waitFor()
        if ((await toggle.getAttribute('aria-expanded')) !== 'true') await toggle.click()
        await group.locator('[data-tool-call="' + editedCall.call.id + '"]').waitFor()
        assert.equal(await inline.count(), 0)
        assert.equal(await savedCard.count(), 0)
        await f.json('PUT', root + '/employees/' + staff.employee.id, {
          expectedRevision: 2,
          access: 'read',
        })
        assert.equal((await f.json('GET', detail)).card.version, 2)
        const newer = await f.json('POST', root + '/versions', {
          requestId: randomUUID(),
          expectedVersion: 2,
          format: 'text',
          title: saved.title,
          body: 'Later team revision by the owner',
        })
        assert.equal(newer.version, 3)
        assert.deepEqual((await f.json('GET', collection)).items, [])
        assert.equal((await f.api('GET', detail)).status, 404)
      },
    )
    assert.equal(receipts.length, 2)
  },
)
