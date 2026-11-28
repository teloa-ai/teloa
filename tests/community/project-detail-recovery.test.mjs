import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { join, resolve } from 'node:path'
import { mkdir } from 'node:fs/promises'
import test from 'node:test'
import { firefox } from 'playwright'
import { workbenchPlugin } from '../../packages/teloa/platform/lib/domains/workbench/index.js'
import { openWorkbenchPage } from './open-workbench-page.mjs'
import { protocolFixture } from './protocol-fixture.mjs'

test(
  'the original project toolbar retries only the selected detail and returns to the filtered directory',
  { timeout: 90000 },
  async (t) => {
    const { ctx, base, json } = await protocolFixture(t, { pairAssistant: false })
    ctx.plugin(workbenchPlugin, { directory: resolve('packages/teloa/workbench/dist') })
    await ctx.lifecycle.flush()
    const project = (title) =>
      json('POST', '/api/projects', {
        requestId: randomUUID(),
        fields: { title, goal: '核对交接清单', employeeIds: [] },
      })
    const selected = await project('春季交接'),
      other = await project('冬季盘点')
    const root = '/api/projects/' + selected.id
    const otherDetail = await json('GET', '/api/projects/' + other.id)
    const browser = await firefox.launch()
    t.after(() => browser.close())
    const page = await browser.newPage({ locale: 'zh-CN', viewport: { width: 1366, height: 860 } })
    assert.equal(
      (
        await page.request.post(base + '/api/session/login', {
          data: { password: 'synthetic owner' },
        })
      ).status(),
      200,
    )
    let mode = 'offline'
    let unexpectedWrites = 0
    page.on('request', (request) => {
      if (request.method() === 'POST' && new URL(request.url()).pathname.endsWith('/changes'))
        unexpectedWrites++
    })
    await page.route(base + root, (route) => {
      if (mode === 'offline')
        return route.fulfill({ status: 503, json: { error: 'temporarily_unavailable' } })
      if (mode === 'other') return route.fulfill({ json: otherDetail })
      return route.continue()
    })
    const selectedPage =
      base +
      '/#projects?' +
      new URLSearchParams({ project: selected.id, state: 'planning', q: '春季' })
    await openWorkbenchPage(page, selectedPage, 'signed-in')
    const toolbar = page.getByRole('toolbar', { name: '项目', exact: true })
    const refresh = toolbar.getByRole('button', { name: '刷新', exact: true })
    const back = toolbar.getByRole('button', { name: '返回项目目录', exact: true })
    const projectView = page.getByRole('region', { name: '项目', exact: true })
    const detailRead = () =>
      page.waitForResponse((r) => r.url() === base + root && r.request().method() === 'GET')
    await projectView.getByRole('alert').waitFor()
    mode = 'other'
    const [wrong] = await Promise.all([detailRead(), refresh.press('Enter')])
    assert.equal((await wrong.json()).id, other.id)
    await projectView.getByRole('alert').waitFor()
    assert.equal(await projectView.getByRole('heading', { name: otherDetail.title }).count(), 0)
    assert.equal(await projectView.getByRole('button', { name: '归档项目' }).count(), 0)
    assert.equal(page.url(), selectedPage)
    mode = 'selected'
    const [right] = await Promise.all([detailRead(), page.keyboard.press('Enter')])
    assert.equal((await right.json()).id, selected.id)
    await projectView.getByRole('heading', { name: '春季交接', exact: true }).waitFor()
    assert.ok(await refresh.evaluate((el) => el === el.ownerDocument.activeElement))
    if (process.env.TELOA_UI_EVIDENCE) {
      await mkdir(process.env.TELOA_UI_EVIDENCE, { recursive: true })
      for (const [view, width, height] of [
        ['desktop', 1366, 860],
        ['narrow', 390, 844],
      ]) {
        await page.setViewportSize({ width, height })
        await toolbar.screenshot({
          path: join(
            process.env.TELOA_UI_EVIDENCE,
            'current-project-detail-toolbar-' + view + '.png',
          ),
          animations: 'disabled',
        })
      }
    }
    mode = 'offline'
    await refresh.press('Enter')
    await projectView.getByRole('alert').waitFor()
    await back.press('Enter')
    await projectView.locator('[data-project-card="' + selected.id + '"]').waitFor()
    assert.equal(await projectView.locator('[data-project-card="' + other.id + '"]').count(), 0)
    const filters = new URLSearchParams(new URL(page.url()).hash.split('?')[1])
    assert.equal(filters.get('state'), 'planning')
    assert.equal(filters.get('q'), '春季')
    assert.equal(filters.has('project'), false)
    assert.equal(unexpectedWrites, 0)
  },
)
