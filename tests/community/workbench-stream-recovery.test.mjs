import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { resolve } from 'node:path'
import { test } from 'node:test'
import { firefox } from 'playwright'
import { workbenchPlugin } from '../../packages/teloa/platform/lib/domains/workbench/index.js'
import { pairedEnvironments } from './conversation-environment-fixture.mjs'
import { until } from './compose-project.mjs'
import { findSharedStream, observeBrowserStreams } from './workbench-stream-fixture.mjs'

test(
  'six plain-HTTP tabs catch up one confirmed reply and approval after their stream holder disappears',
  { timeout: 120_000 },
  async (t) => {
    const reply = '接手期间已确认的唯一回复'
    const f = await pairedEnvironments(t, () => reply)
    f.ctx.plugin(workbenchPlugin, { directory: resolve('packages/teloa/workbench/dist') })
    await f.ctx.lifecycle.flush()
    const other = await f.json('POST', '/conversations')
    const grant = await f.json('POST', '/api/tool-grants', {
      environmentId: f.personal.id,
      tool: 'inventory',
      action: 'review',
      target: 'sample',
      account: 'owner',
    })
    const work = await f.json('POST', '/conversations/' + other.id + '/work', {
      requestId: randomUUID(),
      grantId: grant.id,
      title: '接手期间的审批',
      parameters: { sample: 1 },
    })
    const active = new Map()
    f.server.prependListener('request', (req, res) => {
      const url = new URL(req.url, f.base)
      if (url.pathname !== '/workbench/events') return
      assert.equal(req.httpVersion, '1.1')
      active.set(res, url.searchParams.get('subscription'))
      res.once('close', () => active.delete(res))
    })
    const browser = await firefox.launch({
      firefoxUserPrefs: {
        'network.dns.localDomains': 'teloa-workbench.test',
        'network.proxy.type': 0,
      },
    })
    let snapshots
    try {
      const context = await browser.newContext({ locale: 'zh-CN' })
      await context.addInitScript(observeBrowserStreams)
      const errors = []
      context.on('page', (page) => page.on('pageerror', (error) => errors.push(error.message)))
      const origin = f.base.replace('127.0.0.1', 'teloa-workbench.test')
      const first = await context.newPage()
      await first.goto(origin + '/api/session')
      const login = await first.evaluate(async () => ({
        secure: globalThis.isSecureContext,
        locks: typeof navigator.locks,
        status: (
          await fetch('/api/session/login', {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ password: 'synthetic owner' }),
          })
        ).status,
      }))
      assert.deepEqual(login, { secure: false, locks: 'undefined', status: 200 })
      const primary = '#conversation=' + f.conversation.id
      const routes = [
        primary,
        primary,
        primary,
        '#attention',
        '#attention',
        '#conversation=' + other.id,
      ]
      const pendingRow = '[data-attention-id="' + work.approvalId + '"]'
      const tabs = await Promise.all(
        routes.map(async (route, i) => {
          const tab = i === 0 ? first : await context.newPage()
          await tab.goto(origin + '/' + route, { waitUntil: 'domcontentloaded' })
          const marker =
            route === '#attention'
              ? pendingRow
              : '[data-conversation-session="' + route.slice('#conversation='.length) + '"]'
          await tab.locator(marker).waitFor()
          return tab
        }),
      )
      const holder = await findSharedStream(tabs, active)
      // Stop the replacement snapshot after PostgreSQL chose its cursor and before Firefox can open SSE.
      snapshots = f.holdSuccessfulResponses('POST', '/workbench/subscriptions')
      await holder.tab.evaluate(() => {
        globalThis.dropWorkbenchDeparture = true
      })
      await holder.tab.close()
      await until(
        () => snapshots.count(),
        (n) => n > 0,
        'the successor takes a snapshot',
        15_000,
      )
      assert.equal(active.size, 0)
      const prompt = '在两个订阅之间提交'
      const sent = await f.json('POST', f.root + '/messages', {
        requestId: randomUUID(),
        text: prompt,
      })
      const approved = await f.json('POST', '/api/approvals/' + work.approvalId + '/decisions', {
        decision: 'approved',
        digest: work.digest,
      })
      assert.equal(approved.approval, 'approved')
      assert.equal(approved.approvalId, work.approvalId)
      const history = await until(
        () => f.json('GET', f.root + '/messages'),
        (r) => r.messages.some((m) => m.body === reply),
        'the platform confirms the reply before the replacement SSE opens',
      )
      assert.deepEqual(
        history.messages.map((message) => [message.body, message.executionId]),
        [
          [prompt, sent.executionId],
          [reply, sent.executionId],
        ],
      )
      assert.equal(active.size, 0)
      snapshots.release()
      const survivors = tabs.filter((tab) => tab !== holder.tab)
      await findSharedStream(survivors, active, holder.id)
      await Promise.all(
        tabs.map(async (tab, i) => {
          if (tab === holder.tab) return
          if (routes[i] === '#attention') {
            await tab.locator(pendingRow).waitFor({ state: 'detached' })
          } else if (routes[i] === primary) {
            for (const message of history.messages) {
              const row = tab.locator('[data-message-id="' + message.id + '"] [data-message-body]')
              await row.getByText(message.body, { exact: true }).waitFor()
              assert.equal(await row.count(), 1)
            }
            assert.equal(await tab.locator('[data-message-id]').count(), 2)
          } else assert.equal(await tab.getByText(reply, { exact: true }).count(), 0)
        }),
      )
      assert.equal(f.turns.length, 1)
      assert.equal(f.turns[0].name, 'personal')
      assert.deepEqual(errors, [])
    } finally {
      snapshots?.release()
      await browser.close()
    }
  },
)
