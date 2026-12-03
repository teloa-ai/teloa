import assert from 'node:assert/strict'
import { mkdir, truncate, writeFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { join, resolve } from 'node:path'
import test from 'node:test'
import { launchLoopbackFirefox } from './loopback-browser.mjs'
import { workbenchPlugin } from '../../packages/teloa/platform/lib/domains/workbench/index.js'
import { pairedEnvironments } from './conversation-environment-fixture.mjs'

const require = createRequire(resolve('packages/teloa/workbench/package.json'))
async function samples(directory) {
  const { Workbook } = require('exceljs')
  const workbook = new Workbook()
  const overview = workbook.addWorksheet('Summary')
  overview.addRows([
    ['Release review', 'Saved value'],
    ['Quarter', { formula: '2+3', result: 17 }],
  ])
  overview.columns.forEach((column) => {
    column.width = 22
  })
  const details = workbook.addWorksheet('Details')
  details.addRow(['Verified on the second sheet'])
  details.getColumn(1).width = 35
  const xlsx = await workbook.xlsx.writeBuffer()
  const binary = require('xlsx')
  const legacy = binary.utils.book_new()
  binary.utils.book_append_sheet(
    legacy,
    binary.utils.aoa_to_sheet([['Legacy label', 42]]),
    'Legacy',
  )
  const csv = 'Code,Caption\r\n0007,"Blue, sky"'
  const outputs = {
    'summary.xlsx': xlsx,
    'history.xls': binary.write(legacy, { type: 'buffer', bookType: 'biff8' }),
    'values.csv': csv,
    'labels.tsv': Buffer.concat([
      Buffer.from([255, 254]),
      Buffer.from('Id\tCaption\r\n0008\tTSV sample', 'utf16le'),
    ]),
    'damaged.xlsx': 'Incomplete synthetic spreadsheet',
    'wide.csv': ('field,'.repeat(500) + 'last\n').repeat(500),
    'large.xlsx': 'Synthetic preview boundary',
  }
  await Promise.all(
    Object.entries(outputs).map(([name, bytes]) => writeFile(join(directory, name), bytes)),
  )
  await truncate(join(directory, 'large.xlsx'), 8 * 1024 * 1024 + 1)
  return { csv, xlsx }
}

test(
  'verified local spreadsheets keep saved values, literal fields and worksheets in a read-only offline preview',
  { timeout: 125000 },
  async (t) => {
    const { ctx, personal, json, base, conversation, turns } = await pairedEnvironments(t)
    ctx.plugin(workbenchPlugin, { directory: resolve('packages/teloa/workbench/dist') })
    await ctx.lifecycle.flush()
    const { csv, xlsx } = await samples(personal.directory)
    const browser = await launchLoopbackFirefox()
    t.after(() => browser.close())
    const page = await browser.newPage({ locale: 'zh-CN', viewport: { width: 1366, height: 900 } })
    page.setDefaultTimeout(15000)
    const external = []
    const chunks = []
    const workers = []
    const scriptRequests = []
    const errors = []
    const fileWrites = []
    page.on('request', (request) => {
      const url = new URL(request.url())
      if (['http:', 'https:'].includes(url.protocol) && url.origin !== new URL(base).origin)
        external.push(url.origin)
      if (/\/assets\/ExcelBody-[^/]+\.js$/.test(url.pathname)) chunks.push(url.pathname)
      if (/\/assets\/worker-[^/]+\.js$/.test(url.pathname)) scriptRequests.push(url.href)
      if (url.pathname.endsWith('/file') && !['GET', 'HEAD'].includes(request.method()))
        fileWrites.push(request.method())
    })
    page.on('pageerror', (error) => errors.push(error.message))
    page.on('worker', (worker) => workers.push(worker.url()))
    // Observe the values painted by the real workbook canvas, including the stored formula result.
    await page.addInitScript(() => {
      const samples = new Set([
        'Release review',
        '17',
        'Verified on the second sheet',
        '0007',
        'Blue, sky',
        '0008',
        'TSV sample',
        'Legacy label',
      ])
      const painted = (globalThis.spreadsheetPainted = new Set())
      const editableFrames = (globalThis.spreadsheetEditableFrames = new Set())
      function inspectInitialFrame() {
        for (const item of globalThis.document.querySelectorAll(
          '[data-excel-preview] [contenteditable="true"]',
        )) {
          if (item.checkVisibility()) editableFrames.add(item.className)
        }
        if (!painted.has('17')) globalThis.requestAnimationFrame(inspectInitialFrame)
      }
      globalThis.requestAnimationFrame(inspectInitialFrame)
      const context = globalThis.CanvasRenderingContext2D.prototype
      const draw = context.fillText
      context.fillText = function (text, ...rest) {
        if (samples.has(String(text))) painted.add(String(text))
        return draw.call(this, text, ...rest)
      }
    })
    assert.ok(
      (
        await page.request.post(base + '/api/session/login', {
          data: { password: 'synthetic owner' },
        })
      ).ok(),
    )
    await page.goto(base + '/#conversation=' + conversation.id)
    await page.getByRole('button', { name: '工具侧栏', exact: true }).click()
    await page.getByRole('button', { name: '工作区文件', exact: true }).click()
    const panel = page.getByRole('complementary', { name: '工具侧栏' })
    const open = async (name) => {
      await panel.getByRole('tab', { name: '文件', exact: true }).click()
      await panel.getByRole('button', { name, exact: true }).click()
    }
    const viewer = panel.locator('[data-excel-preview]')
    const painted = (label) =>
      page.waitForFunction((label) => globalThis.spreadsheetPainted.has(label), label)
    assert.equal(chunks.length, 0)
    const notices = await page.request.get(base + '/assets/spreadsheet-licenses.txt')
    assert.ok(notices.ok())
    assert.match(await notices.text(), /FortuneSheet[\s\S]+exceljs 4\.4\.0[\s\S]+xlsx 0\.20\.3/u)
    await open('summary.xlsx')
    await viewer.locator('.luckysheet-sheets-item-name').filter({ hasText: 'Summary' }).waitFor()
    await painted('Release review')
    await painted('17')
    await viewer.getByRole('button', { name: /此工作簿包含公式/ }).waitFor()
    assert.deepEqual(await page.evaluate(() => [...globalThis.spreadsheetEditableFrames]), [])
    const writable = () =>
      viewer
        .locator('[contenteditable="true"]:visible')
        .evaluateAll((items) => items.map((item) => item.className))
    assert.deepEqual(await writable(), [])
    assert.equal(await viewer.locator('.fortune-fx-input').getAttribute('contenteditable'), 'false')
    const summaryTab = viewer
      .locator('.luckysheet-sheets-item-name')
      .filter({ hasText: /^Summary$/ })
    await summaryTab.dblclick()
    assert.deepEqual(await writable(), [], 'double-clicking a read-only sheet must not rename it')
    await page.keyboard.type('X')
    assert.equal(await summaryTab.textContent(), 'Summary')
    const cells = viewer.locator('.fortune-cell-area')
    await cells.click({ position: { x: 215, y: 31 } })
    await viewer.locator('.fortune-name-box').filter({ hasText: /^B2$/ }).waitFor()
    await viewer.locator('.fortune-fx-input').filter({ hasText: /2\+3/ }).waitFor()
    if (process.env.TELOA_UI_EVIDENCE) {
      const directory = process.env.TELOA_UI_EVIDENCE
      await mkdir(directory, { recursive: true })
      await writeFile(join(directory, 'sample.xlsx'), xlsx)
      for (const [view, width, height] of [
        ['desktop', 1366, 900],
        ['narrow', 390, 844],
      ]) {
        await page.setViewportSize({ width, height })
        await cells.click({ position: { x: 14, y: 10 } })
        await viewer.locator('.fortune-name-box').filter({ hasText: /^A1$/ }).waitFor()
        await page.mouse.move(0, 0)
        await viewer.screenshot({ path: join(directory, 'current-spreadsheet-' + view + '.png') })
      }
      await page.setViewportSize({ width: 1366, height: 900 })
    }
    await viewer.locator('.luckysheet-sheets-item-name').filter({ hasText: 'Details' }).click()
    await painted('Verified on the second sheet')
    assert.equal(chunks.length, 1)
    await open('values.csv')
    await painted('0007')
    await painted('Blue, sky')
    await panel.locator('[data-document-viewer-menu]').click()
    await page.getByRole('menuitem', { name: '纯文本', exact: true }).click()
    assert.equal(await panel.locator('[data-file-plain]').textContent(), csv)
    await open('labels.tsv')
    await painted('0008')
    await painted('TSV sample')
    await open('history.xls')
    await painted('Legacy label')
    await open('damaged.xlsx')
    const invalid = panel.getByRole('alert').filter({ hasText: /无法打开此表格/ })
    await invalid.waitFor()
    const attempts = workers.length
    await Promise.all([
      page.waitForEvent('worker'),
      invalid.getByRole('button', { name: '重试', exact: true }).click(),
    ])
    await invalid.waitFor()
    assert.ok(workers.length > attempts)
    await open('wide.csv')
    await panel.getByRole('alert').filter({ hasText: '此表格超过预览大小限制。' }).waitFor()
    const before = workers.length
    await open('large.xlsx')
    await panel.getByText('此表格超过预览大小限制。', { exact: true }).waitFor()
    assert.equal(workers.length, before)
    await panel
      .getByRole('tab', { name: 'values.csv', exact: true })
      .getByText('values.csv', { exact: true })
      .click()
    assert.equal(await panel.locator('[data-file-plain]').textContent(), csv)
    await panel
      .getByRole('tab', { name: 'summary.xlsx', exact: true })
      .getByText('summary.xlsx', { exact: true })
      .click()
    await viewer.waitFor()
    await json('DELETE', '/api/nodes/' + personal.nodeId)
    await panel
      .getByRole('tabpanel', { name: 'summary.xlsx', exact: true })
      .getByRole('status')
      .filter({ hasText: /^已解除配对$/ })
      .waitFor()
    assert.equal(await viewer.count(), 0)
    assert.ok(workers.length >= 6)
    assert.ok(scriptRequests.some((url) => new URL(url).origin === new URL(base).origin))
    assert.deepEqual(fileWrites, [])
    assert.deepEqual(external, [])
    assert.deepEqual(errors, [])
    assert.equal(turns.length, 0)
  },
)
