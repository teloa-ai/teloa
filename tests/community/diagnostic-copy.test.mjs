import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { mkdir, readFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { test } from 'node:test'
import { launchLoopbackFirefox } from './loopback-browser.mjs'
import { diagnosticRow } from '../../packages/teloa/protocol/lib/index.js'
import {
  chatCapability,
  executionTeamCapability,
} from '../../packages/teloa/protocol/lib/node/index.js'
import { workbenchPlugin } from '../../packages/teloa/platform/lib/domains/workbench/index.js'
import { openWorkbenchPage } from './open-workbench-page.mjs'
import { protocolFixture } from './protocol-fixture.mjs'
import { openPeer } from './scripted-node.mjs'
import { until } from './compose-project.mjs'

const decode = (body) =>
  body
    .trimEnd()
    .split('\n')
    .map((l) => diagnosticRow.parse(JSON.parse(l)))
const content = 'SYNTHETIC_PRIVATE_CONTENT_NOT_FOR_DIAGNOSTICS'
const checklist = {
  kind: 'executionTeam',
  view: {
    members: [{ id: 'lead', name: content, status: 'running' }],
    tasks: [
      {
        id: 'task-1',
        subject: content,
        description: content,
        status: 'pending',
        ready: true,
        blockedBy: [],
        writeScopes: [],
        writeScopeWarnings: [],
      },
    ],
  },
}
async function setup(t) {
  const f = await protocolFixture(t)
  const conversation = (await f.json('POST', '/conversations/assistant')).id,
    path = '/conversations/' + conversation
  const peer = await openPeer(f.endpoint, f.pairing, f.journal.key, {
    capabilities: [chatCapability, executionTeamCapability],
  })
  let stopped = false
  const stop = async () => {
    if (!stopped) {
      stopped = true
      await peer.stop()
    }
  }
  f.closePeers(stop)
  const { executionId } = await f.json('POST', path + '/messages', {
    requestId: randomUUID(),
    text: content,
  })
  const command = await peer.receive('command')
  assert.equal(f.journal.admit(f.pairing.binding, command), 'accepted')
  const emit = (data) => f.journal.append(f.pairing.binding, executionId, data)
  const send = async (frame, expected) => {
    peer.send(frame)
    assert.equal((await peer.receive('received')).through, expected)
  }
  const copy = async (subject = path + '/diagnostic') => {
    const response = await f.api('GET', subject)
    assert.equal(response.status, 200)
    assert.match(response.headers.get('content-type'), /^application\/x-ndjson/)
    assert.equal(response.headers.get('cache-control'), 'no-store')
    const body = await response.text()
    assert.ok(!body.includes(content))
    return { body, rows: decode(body) }
  }
  return { ...f, conversation, path, executionId, emit, send, stop, copy }
}
test(
  'diagnostics on a disconnected Node contain confirmed event metadata, bounded history and the selected scope',
  { timeout: 100000 },
  async (t) => {
    const f = await setup(t),
      url = f.path + '/diagnostic',
      single = '/executions/' + f.executionId + '/diagnostic'
    const first = f.emit({ kind: 'started' }),
      second = f.emit({ kind: 'progress', summary: content })
    await f.send(second, 0)
    let rows = (await f.copy()).rows
    assert.equal(rows[0].conversationId, f.conversation)
    assert.equal(rows[1].nodeConnection, 'online')
    assert.equal(rows[1].hasLaterEvents, true)
    assert.equal(rows.at(-1).events, 0)
    assert.deepEqual(new Set(rows.at(-1).reasons), new Set(['eventGap', 'inFlight']))
    await f.send(first, 2)
    await f.send(f.emit(checklist), 3)
    await f.send(f.emit({ kind: 'failed', reason: content }), 4)
    await f.stop()
    await until(
      () => Promise.resolve(f.ctx.nodes.online(f.pairing.binding.nodeId)),
      (v) => v === false,
      'node offline',
    )
    rows = (await f.copy(single)).rows
    assert.equal(rows[0].executionId, f.executionId)
    assert.equal(rows[1].nodeConnection, 'offline')
    assert.equal(rows[1].issue, 'executionFailed')
    assert.deepEqual(
      rows.filter((v) => v.kind === 'event').map((v) => v.type),
      ['started', 'progress', 'executionTeam', 'failed'],
    )
    assert.equal(rows.at(-1).complete, true)
    assert.equal(
      (await f.copy(url + '?until=' + encodeURIComponent('2001-01-01T00:00:00Z'))).rows.at(-1)
        .executions,
      0,
    )
    assert.equal((await f.api('GET', url + '?from=bad')).status, 422)
    assert.equal(
      (await f.api('GET', url + '?from=2020-01-01T00:00:00Z&until=2010-01-01T00:00:00Z')).status,
      422,
    )
    assert.equal((await f.api('GET', url + '?asEmployee=' + randomUUID())).status, 403)
    assert.equal((await f.api('GET', single, undefined, '')).status, 401)
    assert.equal((await f.api('GET', '/executions/' + randomUUID() + '/diagnostic')).status, 404)
    const side = randomUUID()
    await f.ctx.database.pool.query(
      'INSERT INTO conversations(id,owner_id,workspace_id,is_side) SELECT $1,owner_id,workspace_id,true FROM conversations WHERE id=$2',
      [side, f.conversation],
    )
    assert.equal((await f.api('GET', '/conversations/' + side + '/diagnostic')).status, 404)
    const other = (await f.json('POST', '/conversations', { requestId: randomUUID() })).id
    assert.equal(
      (await f.copy('/conversations/' + other + '/diagnostic')).rows.at(-1).executions,
      0,
    )
    await f.ctx.database.pool.query(
      `INSERT INTO execution_events(execution_id,seq,id,payload)
      SELECT $1,seq,gen_random_uuid(),jsonb_build_object('data',jsonb_build_object('kind',$2::text,'text',$2::text))
      FROM generate_series(5,1250) seq`,
      [f.executionId, content],
    )
    await f.ctx.database.pool.query('UPDATE executions SET through_seq=1250 WHERE id=$1', [
      f.executionId,
    ])
    rows = (await f.copy()).rows
    assert.ok(rows.find((v) => v.type === 'unknown'))
    assert.equal(rows.at(-1).events, 1200)
    assert.equal(rows.at(-1).complete, false)
    assert.equal(rows.at(-1).truncated, true)
    assert.deepEqual(new Set(rows.at(-1).reasons), new Set(['eventLimit', 'unknownRecord']))
  },
)

test(
  'the original conversation menu downloads a local diagnostic copy, cancels a pending read and refuses an unrelated response',
  { timeout: 105000 },
  async (t) => {
    const f = await setup(t)
    await f.send(f.emit({ kind: 'started' }), 1)
    await f.send(f.emit(checklist), 2)
    await f.stop()
    const body = (await f.copy()).body
    f.ctx.plugin(workbenchPlugin, { directory: resolve('packages/teloa/workbench/dist') })
    await f.ctx.lifecycle.flush()
    const browser = await launchLoopbackFirefox()
    t.after(() => browser.close())
    const context = await browser.newContext({
      locale: 'zh-CN',
      viewport: { width: 1366, height: 900 },
      colorScheme: 'light',
      reducedMotion: 'reduce',
    })
    assert.ok(
      (
        await context.request.post(f.base + '/api/session/login', {
          data: { password: 'synthetic owner' },
        })
      ).ok(),
    )
    const page = await context.newPage(),
      errors = [],
      downloads = [],
      external = []
    page.on('pageerror', (e) => errors.push(e.message))
    page.on('download', (d) => downloads.push(d))
    page.on('request', (r) => {
      if (/^https?:/.test(r.url()) && new URL(r.url()).origin !== f.base)
        external.push(new URL(r.url()).origin)
    })
    const historyPath = (url) => url.pathname === f.path + '/messages'
    const historyGate = Promise.withResolvers()
    await page.route(
      historyPath,
      async (route) => {
        await historyGate.promise
        await route.continue()
      },
      { times: 1 },
    )
    const trigger = page.getByLabel('会话选项', { exact: true })
    const item = page.getByRole('menuitem', { name: '下载诊断副本', exact: true })
    try {
      await Promise.all([
        page.waitForRequest((r) => r.method() === 'GET' && historyPath(new URL(r.url()))),
        openWorkbenchPage(page, f.base + '/#conversation=' + f.conversation, 'signed-in'),
      ])
      page.setDefaultTimeout(11000)
      await trigger.focus()
      await trigger.press('Enter')
      await item.waitFor()
      assert.equal(
        await page.locator('[data-conversation-scroll] [data-composer-seat]').isVisible(),
        false,
        'a conversation with unread history must not show the empty-chat layout',
      )
    } finally {
      historyGate.resolve()
    }
    for (const [width, height, suffix] of [
      [1366, 900, ''],
      [390, 844, '-mobile'],
    ]) {
      await page.setViewportSize({ width, height })
      const dock = page.locator('[data-conversation-scroll] [data-composer-seat]').first()
      await dock.waitFor()
      const gap = await dock.evaluate(
        (el) =>
          el.closest('[data-conversation-scroll]').getBoundingClientRect().bottom -
          el.getBoundingClientRect().bottom,
      )
      assert.ok(
        Math.abs(gap) <= 2,
        'The original conversation input should rest at the bottom, got ' + gap,
      )
      if (process.env.TELOA_UI_EVIDENCE) {
        await mkdir(process.env.TELOA_UI_EVIDENCE, { recursive: true })
        await page.screenshot({
          path: resolve(process.env.TELOA_UI_EVIDENCE, 'current-diagnostic-menu' + suffix + '.png'),
          animations: 'disabled',
        })
      }
    }
    const got = page.waitForEvent('download')
    await item.click()
    const download = await got
    assert.equal(
      download.suggestedFilename(),
      'teloa-conversation-diagnostic-' + f.conversation + '.ndjson',
    )
    const text = await readFile(await download.path(), 'utf8')
    assert.ok(!text.includes(content))
    assert.equal(decode(text)[0].conversationId, f.conversation)
    assert.ok(decode(text).at(-1).reasons.includes('awaitingNode'))
    const request = '**' + f.path + '/diagnostic',
      received = Promise.withResolvers(),
      release = Promise.withResolvers()
    const stalled = async (route) => {
      received.resolve()
      await release.promise
      await route.fulfill({ contentType: 'application/x-ndjson', body }).catch(() => {})
    }
    await page.route(request, stalled)
    await trigger.click()
    await item.click()
    await received.promise
    await trigger.click()
    await page.getByRole('menuitem', { name: '取消诊断下载' }).click()
    await page.getByText('诊断下载已取消。', { exact: true }).waitFor()
    release.resolve()
    await page.unroute(request, stalled)
    const wrong = decode(body)
    wrong[0].conversationId = randomUUID()
    await page.route(request, (route) =>
      route.fulfill({
        contentType: 'application/x-ndjson',
        body: wrong.map((v) => JSON.stringify(v)).join('\n') + '\n',
      }),
    )
    await trigger.click()
    await item.click()
    await page.getByText('诊断副本暂时无法下载，请重试。', { exact: true }).waitFor()
    await page.unroute(request)
    const entered = Promise.withResolvers(),
      switchover = Promise.withResolvers(),
      ended = Promise.withResolvers()
    await page.route(request, async (route) => {
      entered.resolve()
      try {
        await switchover.promise
        await route.fulfill({ contentType: 'application/x-ndjson', body }).catch(() => {})
      } finally {
        ended.resolve()
      }
    })
    const next = (await f.json('POST', '/conversations', { requestId: randomUUID() })).id
    await trigger.click()
    await item.click()
    await entered.promise
    await page.evaluate((id) => {
      globalThis.location.hash = 'conversation=' + id
    }, next)
    await page
      .locator('[data-teloa-conversation-options][data-conversation-id="' + next + '"]')
      .waitFor()
    switchover.resolve()
    await ended.promise
    assert.equal(downloads.length, 1)
    const current = page.waitForEvent('download')
    await trigger.click()
    await item.click()
    assert.equal(
      (await current).suggestedFilename(),
      'teloa-conversation-diagnostic-' + next + '.ndjson',
    )
    assert.equal(downloads.length, 2)
    assert.deepEqual(errors, [])
    assert.deepEqual(external, [])
  },
)
