import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { once } from 'node:events'
import { mkdir, readFile, realpath, writeFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import { join, resolve } from 'node:path'
import { test } from 'node:test'
import { createRequire } from 'node:module'
import { createDshDriver } from '../../packages/teloa/node-dsh-adapter/lib/index.js'
import { publicIdentity } from '../../packages/teloa/protocol/lib/node/index.js'
import { NodeJournal, TeloaNode } from '../../packages/teloa/node/lib/index.js'
import { workbenchPlugin } from '../../packages/teloa/platform/lib/domains/workbench/index.js'
import {
  conversationMention,
  conversationMentions,
} from '../../packages/teloa/protocol/lib/index.js'
import { launchLoopbackFirefox } from './loopback-browser.mjs'
import { answer } from './model-response.mjs'
import { protocolFixture } from './protocol-fixture.mjs'
import { until } from './compose-project.mjs'

test('a conversation mention round trips a title containing brackets and backslashes', () => {
  const id = randomUUID(),
    title = '版本 ] 與 \\ 引用'
  const token = conversationMention(id, title)
  assert.deepEqual(conversationMentions('前 ' + token + ' 后'), [
    { start: 2, text: token, id, title },
  ])
})

test(
  'desktop composer resolves native commands and scoped references, then fits a narrow screen',
  { timeout: 180000 },
  async (t) => {
    const f = await protocolFixture(t),
      workspace = await realpath(f.dir)
    const group = 'Release notes'
    await mkdir(join(workspace, group))
    await writeFile(join(workspace, group, 'review notes.txt'), 'workspace sample')
    const requests = []
    const provider = createServer(async (req, res) => {
      const chunks = []
      for await (const bytes of req) chunks.push(bytes)
      const body = JSON.parse(Buffer.concat(chunks))
      requests.push(body)
      const lastUser = body.messages?.filter((m) => m.role === 'user').at(-1)
      let result = 'fixture answer'
      if (JSON.stringify(lastUser).includes('test goal completion')) {
        const last = body.messages.at(-1)
        if (last.role !== 'tool') result = { tool: 'get_goal', args: {} }
        else {
          const value = JSON.parse(last.content)
          if (value.goal?.phase === 'active')
            result = {
              tool: 'update_goal',
              args: { goal_id: value.goal.id, revision: value.goal.revision, action: 'complete' },
            }
        }
      }
      answer(res, body.model, result)
    })
    provider.listen(0, '127.0.0.1')
    await once(provider, 'listening')
    const account = await f.json('POST', '/api/accounts', {
      name: 'Trigger fixture',
      kind: 'model',
      teamId: null,
      settings: {
        provider: 'openai-compatible',
        model: 'fixture',
        url: 'http://127.0.0.1:' + provider.address().port + '/v1',
        secret: { mode: 'none' },
      },
    })
    const settings = await f.json('GET', '/api/settings/models')
    await f.json('PUT', '/api/settings/models', {
      expectedRevision: settings.revision,
      preferences: { ...settings.preferences, primaryId: account.id, suggestions: false },
    })
    const driver = createDshDriver({
      home: join(workspace, 'native'),
      workspace,
      modelKey: async () => '',
    })
    const node = new TeloaNode(f.journal, f.pairing, driver, undefined, {
      directory: workspace,
      kind: 'computer',
      name: 'Demo laptop',
    })
    const secondJournal = new NodeJournal(join(workspace, 'second.sqlite'))
    const secondPairing = await f.json('POST', '/api/nodes', {
      nodeKey: publicIdentity(secondJournal.key),
    })
    const secondNode = new TeloaNode(secondJournal, secondPairing, driver, undefined, {
      directory: workspace,
      kind: 'computer',
      name: 'Second laptop',
    })
    const abort = new AbortController(),
      ready = Promise.withResolvers(),
      secondReady = Promise.withResolvers()
    const connection = node.connect(f.endpoint, ready.resolve, abort.signal)
    const secondConnection = secondNode.connect(f.endpoint, secondReady.resolve, abort.signal)
    void connection.catch(() => {})
    void secondConnection.catch(() => {})
    let browser
    f.closePeers(async () => {
      await browser?.close()
      abort.abort()
      await connection.catch(() => {})
      await secondConnection.catch(() => {})
      await node.stop()
      await secondNode.stop()
      secondJournal.close()
      provider.closeAllConnections()
      await new Promise((done) => provider.close(done))
    })
    await Promise.all([ready.promise, secondReady.promise])
    const chat = await f.json('POST', '/conversations/assistant'),
      path = '/conversations/' + chat.id
    const other = await f.json('POST', '/conversations', { requestId: randomUUID() })
    await f.ctx.database.pool.query('UPDATE conversations SET owner_title=$2 WHERE id=$1', [
      other.id,
      '发布讨论',
    ])
    const send = async (id, text) => {
      const pending = await f.json('POST', '/conversations/' + id + '/messages', {
        requestId: randomUUID(),
        text,
      })
      const feed = await until(
        () => f.json('GET', '/conversations/' + id + '/messages'),
        (r) =>
          r.latestExecution?.id === pending.executionId &&
          ['completed', 'failed'].includes(r.latestExecution.state),
        'native command ' + text,
      )
      assert.equal(feed.latestExecution.state, 'completed', JSON.stringify(feed.latestExecution))
      return feed.messages.at(-1).body
    }
    await send(other.id, '独有引用样例')
    const place = await f.json('GET', path + '/context')
    assert.equal(
      place.environments.find((e) => e.id === place.environmentId).composerCommands,
      true,
    )
    f.ctx.plugin(workbenchPlugin, { directory: resolve('packages/teloa/workbench/dist') })
    await f.ctx.lifecycle.flush()
    browser = await launchLoopbackFirefox()
    const page = await browser.newPage({
      viewport: { width: 1440, height: 900 },
      locale: 'zh-CN',
      colorScheme: 'dark',
    })
    page.setDefaultTimeout(8000)
    const errors = []
    page.on('pageerror', (e) => errors.push(e.message))
    await page.request.post(f.base + '/api/session/login', {
      data: { password: 'synthetic owner' },
    })
    await page.goto(f.base + '/#conversation=' + chat.id)
    const box = page.locator('[data-composer-input]'),
      list = page.getByRole('listbox', { name: '触发候选建议' })
    await box.fill('/')
    for (const name of [
      'file',
      'goal',
      'plan',
      'compact',
      'permission',
      'model',
      'export',
      'rewind',
    ])
      assert.ok(await list.getByRole('option', { name: new RegExp(name, 'i') }).count(), name)
    await list.getByRole('option', { name: /permission/ }).click()
    const rights = page.getByRole('dialog', { name: '权限' })
    await rights.getByText(/个人助手可完全访问/).waitFor()
    assert.equal(await rights.getByRole('combobox').inputValue(), place.environmentId)
    const second = place.environments.find((e) => e.id !== place.environmentId)
    await rights.getByRole('combobox').selectOption(second.id)
    await until(
      () => f.json('GET', path + '/context'),
      (v) => v.environmentId === second.id,
      'permission changes the current environment',
    )
    await rights.waitFor({ state: 'hidden' })
    await box.fill('/permission')
    await list.getByRole('option', { name: /permission/ }).click()
    await rights.getByRole('combobox').selectOption(place.environmentId)
    await until(
      () => f.json('GET', path + '/context'),
      (v) => v.environmentId === place.environmentId,
      'permission restores original environment',
    )
    await rights.waitFor({ state: 'hidden' })
    await box.fill('@Release')
    const folder = list.getByRole('option', { name: 'Release notes/', exact: true })
    await folder.waitFor()
    await box.press('Tab')
    await list.getByRole('option', { name: /review notes\.txt/ }).waitFor()
    await list.getByRole('button', { name: '上一级目录' }).click()
    await list.getByRole('button', { name: '进入 Release notes/' }).click()
    await list.getByRole('option', { name: /review notes\.txt/ }).click()
    await box.locator('[data-composer-chip]').getByText('review notes.txt').waitFor()
    assert.match(await box.innerText(), /review notes.txt/)
    await box.fill('@Release')
    await list.getByRole('option', { name: 'Release notes/', exact: true }).click()
    await box.locator('[data-composer-chip]').getByText('Release notes/').waitFor()
    await box.fill('前 后')
    await box.press('ArrowLeft')
    await page.keyboard.insertText('@review')
    await list.getByRole('option', { name: /review notes\.txt/ }).waitFor()
    await box.press('Enter')
    assert.match(await box.innerText(), /前 .*review notes\.txt.*后/s)
    await box.fill('name@example.org')
    assert.equal(await list.count(), 0)
    await box.fill('@发布')
    await list.getByRole('option', { name: /发布讨论/ }).click()
    await box.locator('[data-composer-chip]').getByText('发布讨论').waitFor()
    await box.press('Enter')
    await until(
      () => f.json('GET', path + '/messages'),
      (r) => r.latestExecution?.state === 'completed',
      'selected conversation submitted',
    )
    assert.ok(
      requests.some((r) =>
        r.messages?.some(
          (m) =>
            m.role === 'user' &&
            JSON.stringify(m).includes('Referenced conversations') &&
            JSON.stringify(m).includes('独有引用样例'),
        ),
      ),
    )
    assert.equal(await page.locator('[data-message-body]').first().innerText(), '发布讨论')
    assert.equal(
      (await f.api('GET', path + '/context-inspection?view=export&asEmployee=' + randomUUID()))
        .status,
      403,
    )
    assert.equal(
      (
        await f.api('POST', path + '/messages', {
          requestId: randomUUID(),
          text: conversationMention(randomUUID(), '失效引用'),
        })
      ).status,
      404,
    )
    await box.fill('/plan')
    await box.press('Enter')
    await box.press('Enter')
    await until(
      () => f.json('GET', path + '/messages'),
      (r) => r.messages.some((m) => m.body.includes('Plan mode on')),
      'plan on from keyboard',
    )
    assert.match(await send(chat.id, '/plan off'), /off|inactive/)
    assert.match(await send(chat.id, '/goal'), /goal/i)
    assert.match(await send(chat.id, '/goal test goal completion'), /Goal created/i)
    assert.match(await send(chat.id, '/goal'), /Status: complete/i)
    assert.match(await send(chat.id, '/goal clear'), /cleared/i)
    assert.match(await send(chat.id, '/compact'), /compact|history|summary/i)
    await box.fill('/export')
    await list.getByRole('option', { name: /export/ }).click()
    const download = page.waitForEvent('download')
    await page.getByRole('button', { name: '下载 ZIP' }).click()
    const require = createRequire(resolve('packages/teloa/workbench/package.json'))
    const { unzipSync, strFromU8 } = require('fflate')
    const archive = unzipSync(await readFile(await (await download).path()))
    assert.ok(JSON.parse(strFromU8(archive['conversation.json'])).length >= 5)
    const records = strFromU8(archive['session.v2.jsonl'])
      .trim()
      .split('\n')
      .map((s) => JSON.parse(s))
    assert.equal(records[0].type, 'session')
    assert.ok(records.some((row) => row.type === 'command/run' && row.data.name === 'plan'))
    await box.fill('/rewind')
    await list.getByRole('option', { name: /rewind/ }).click()
    const fork = page.getByRole('dialog', { name: '回退到此轮' })
    await fork.getByRole('radio', { name: /\/plan off/ }).check()
    await fork.getByRole('button', { name: '从这里另开对话' }).click()
    await page.waitForURL(
      (url) => url.hash.startsWith('#conversation=') && !url.hash.includes(chat.id),
    )
    await until(
      () => box.innerText(),
      (v) => v === '/plan off',
      'fork draft',
    )
    const forkId = new URL(page.url()).hash.split('=')[1]
    const history = await f.json('GET', '/conversations/' + forkId + '/messages')
    assert.ok(history.messages.length)
    assert.equal(
      history.messages.some((m) => m.body === '/plan off'),
      false,
    )
    await page.setViewportSize({ width: 390, height: 844 })
    await box.fill('@')
    await list.getByRole('option', { name: 'Release notes/', exact: true }).waitFor()
    const bounds = await list.boundingBox()
    assert.ok(bounds && bounds.x >= 0 && bounds.x + bounds.width <= 391)
    await page.keyboard.press('Escape')
    await list.waitFor({ state: 'hidden' })
    assert.deepEqual(errors, [])
  },
)
