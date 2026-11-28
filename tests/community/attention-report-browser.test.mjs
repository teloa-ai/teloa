import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { resolve } from 'node:path'
import { test } from 'node:test'
import { firefox } from 'playwright'
import { workbenchPlugin } from '../../packages/teloa/platform/lib/domains/workbench/index.js'
import { employeeDialogueFixture } from './employee-dialogue-fixture.mjs'

test(
  'a restored attention drawer reviews only its fixed report, including work assigned from a conversation',
  { timeout: 110000 },
  async (t) => {
    const f = await employeeDialogueFixture(t)
    f.ctx.plugin(workbenchPlugin, { directory: resolve('packages/teloa/workbench/dist') })
    await f.ctx.lifecycle.flush()
    const team = await f.staff('设备组')
    const chat = await f.open(team)
    const message = (await f.send(chat.id, '准备设备交接清单')).reply
    const task = await f.json(
      'POST',
      '/conversations/' + chat.id + '/messages/' + message.id + '/tasks',
      {
        requestId: randomUUID(),
        title: '设备交接',
        goal: '核对清单',
        criteria: '确认编号和数量',
      },
    )
    const projection = await f.json('GET', '/api/work/tasks/' + task.taskId)
    const delivery = '/api/teams/' + team.team.id + '/assignments/' + task.taskId + '/delivery'
    const command = (input) =>
      f.json('POST', delivery + '/commands', { requestId: randomUUID(), ...input })
    await command({ action: 'take-over' })
    const report = (n) => ({
      title: n === 1 ? '交接清单初稿' : '已核对的交接清单',
      body:
        n === 1
          ? '已核对 **两部设备**。\n\n![外部图片](https://testing.invalid/synthetic-pixel)'
          : '已补上编号和数量。',
      basis: { briefId: projection.briefId },
      evidence: [],
      gaps: [],
    })
    const first = await command({ action: 'submit', expectedVersion: 0, report: report(1) })
    const inbox = '/workbench/attention'
    const item = (await f.json('GET', inbox)).items.find((a) => a.sourceId === first.reportId)
    assert.ok(item)
    assert.equal(item.factId, null)
    const original = inbox + '/' + item.id
    assert.equal((await f.api('GET', original, undefined, '')).status, 401)
    for (const url of [inbox, inbox + '/count', original]) {
      assert.equal((await f.api('GET', url + '?asEmployee=' + team.employee.id)).status, 403)
    }
    assert.equal((await f.api('GET', inbox + '/' + randomUUID())).status, 404)
    assert.equal((await f.api('GET', inbox + '/bad-address')).status, 404)
    const browser = await firefox.launch()
    t.after(() => browser.close())
    const external = [],
      writes = []
    async function open(width) {
      const p = await browser.newPage({
        locale: 'zh-CN',
        viewport: { width, height: width < 600 ? 844 : 880 },
      })
      p.setDefaultTimeout(12000)
      await p.route('https://testing.invalid/**', async (r) => {
        external.push(r.request().url())
        await r.abort()
      })
      p.on('request', (r) => {
        if (r.method() === 'POST' && new URL(r.url()).pathname === delivery + '/commands')
          writes.push(r.postDataJSON())
      })
      assert.ok(
        (
          await p.request.post(f.base + '/api/session/login', {
            data: { password: 'synthetic owner' },
          })
        ).ok(),
      )
      return p
    }
    const left = await open(1280),
      right = await open(390)
    const navigation = { waitUntil: 'domcontentloaded' }
    // Cold navigation loads the workbench before the report interaction under test.
    const ready = (p) =>
      p.locator('[data-task-directory-mode="attention"]').waitFor({ timeout: 30000 })
    const card = (p) => p.locator('[id="attention-card-' + item.id + '"]')
    await left.goto(f.base + '/#attention', navigation)
    await ready(left)
    await left
      .locator('[data-attention-id="' + item.id + '"]')
      .getByRole('button')
      .click()
    const address = '#attention?item=' + item.id
    await left.waitForURL(f.base + '/' + address, navigation)
    await right.goto(f.base + '/' + address, navigation)
    await ready(right)
    await card(right).getByRole('button', { name: '验收通过', exact: true }).waitFor()
    await right.reload(navigation)
    await ready(right)
    for (const [p, size] of [
      [left, 'desktop'],
      [right, 'narrow'],
    ]) {
      const c = card(p)
      await c.locator('dd strong').filter({ hasText: '两部设备' }).waitFor()
      await c.getByRole('button', { name: '验收通过', exact: true }).waitFor()
      await c.getByText('核对交付内容与依据，确认通过或退回修改。').waitFor()
      assert.equal(await c.locator('img').count(), 0)
      if (process.env.TELOA_UI_EVIDENCE) {
        await c
          .locator('dl')
          .first()
          .screenshot({
            path: resolve(
              process.env.TELOA_UI_EVIDENCE,
              'current-attention-report-' + size + '.png',
            ),
            animations: 'disabled',
          })
      }
    }
    const stale = card(left).getByLabel('结项说明', { exact: true })
    await stale.fill('保留在本人这边的意见')
    await card(right).getByLabel('结项说明', { exact: true }).fill('请补上编号和数量')
    await card(right).getByRole('button', { name: '退回修改', exact: true }).click()
    await card(left)
      .locator('[data-report-version="1"]')
      .getByText(/请补上编号和数量/)
      .waitFor()
    assert.equal((await f.json('GET', inbox)).pending, 0)
    const next = await command({ action: 'submit', expectedVersion: 1, report: report(2) })
    await left.reload(navigation)
    await ready(left)
    const originalCard = card(left)
    await originalCard.locator('[data-report-version="1"]').waitFor()
    assert.equal(
      await originalCard.getByRole('button', { name: '验收通过', exact: true }).count(),
      0,
    )
    assert.equal(await originalCard.getByText(report(2).title, { exact: false }).count(), 0)
    assert.equal((await f.json('GET', original)).reportVersion, 1)
    assert.ok((await f.json('GET', original)).resolvedAt)
    assert.equal((await f.json('GET', delivery + '/versions/1')).status, 'returned')
    await right.goto(f.base + '/#attention?item=' + next.reportId, navigation)
    const second = right.locator('[id="attention-card-' + next.reportId + '"]')
    await second.getByLabel('结项说明', { exact: true }).fill('已核对修订版')
    await second.getByRole('button', { name: '验收通过', exact: true }).click()
    await second
      .locator('[data-report-version="2"]')
      .getByText(/已核对修订版/)
      .waitFor()
    assert.equal((await f.json('GET', delivery + '/versions/2')).status, 'accepted')
    assert.deepEqual(
      writes.map((v) => [v.reportId, v.version, v.decision]),
      [
        [first.reportId, 1, 'return'],
        [next.reportId, 2, 'accept'],
      ],
    )
    assert.deepEqual(external, [])
  },
)
