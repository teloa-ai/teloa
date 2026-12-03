import assert from 'node:assert/strict'
import { mkdir, truncate, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import test from 'node:test'
import { launchLoopbackFirefox } from './loopback-browser.mjs'
import { workbenchPlugin } from '../../packages/teloa/platform/lib/domains/workbench/index.js'
import { pairedEnvironments } from './conversation-environment-fixture.mjs'

// Build a two-page PDF with an actual cross-reference table and a selectable text layer.
function samplePdf(title) {
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R 5 0 R] /Count 2 >>',
  ]
  for (const [index, caption] of [title, 'Second page'].entries()) {
    const stream =
      '0.15 0.28 0.45 rg 28 184 216 24 re f\nBT /F1 16 Tf 28 150 Td (' + caption + ') Tj ET\n'
    objects.push(
      '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 280 225] /Resources << /Font << /F1 7 0 R >> >> /Contents ' +
        (4 + index * 2) +
        ' 0 R >>',
      '<< /Length ' + stream.length + ' >>\nstream\n' + stream + 'endstream',
    )
  }
  objects.push('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>')
  let document = '%PDF-1.4\n'
  const offsets = []
  for (const [index, body] of objects.entries()) {
    offsets.push(document.length)
    document += index + 1 + ' 0 obj\n' + body + '\nendobj\n'
  }
  const start = document.length
  document += 'xref\n0 ' + (objects.length + 1) + '\n0000000000 65535 f \n'
  for (const offset of offsets) document += String(offset).padStart(10, '0') + ' 00000 n \n'
  return Buffer.from(
    document +
      'trailer\n<< /Size ' +
      (objects.length + 1) +
      ' /Root 1 0 R >>\nstartxref\n' +
      start +
      '\n%%EOF\n',
    'ascii',
  )
}

test(
  'verified Node PDFs render in a local worker, retain tab zoom and withdraw with the original environment',
  { timeout: 100000 },
  async (t) => {
    const { ctx, personal, json, base, conversation, turns } = await pairedEnvironments(t)
    ctx.plugin(workbenchPlugin, { directory: resolve('packages/teloa/workbench/dist') })
    await ctx.lifecycle.flush()
    const large = join(personal.directory, 'large.pdf')
    await Promise.all([
      writeFile(join(personal.directory, 'report.pdf'), samplePdf('Release review')),
      writeFile(join(personal.directory, 'second.pdf'), samplePdf('Other document')),
      writeFile(join(personal.directory, 'damaged.pdf'), '%PDF-1.7\nIncomplete synthetic sample'),
      writeFile(large, '%PDF-1.7\n'),
    ])
    await truncate(large, 8 * 1024 * 1024 + 1)
    const browser = await launchLoopbackFirefox()
    t.after(() => browser.close())
    const page = await browser.newPage({ locale: 'zh-CN', viewport: { width: 1366, height: 900 } })
    page.setDefaultTimeout(12000)
    const errors = [],
      outside = [],
      pdfChunks = [],
      workers = [],
      closed = []
    page.on('pageerror', (e) => errors.push(e.message))
    page.on('worker', (w) => {
      workers.push(w)
      w.on('close', () => closed.push(w))
    })
    page.on('request', (req) => {
      const url = new URL(req.url())
      if (['http:', 'https:'].includes(url.protocol) && url.origin !== new URL(base).origin)
        outside.push(url.origin)
      if (/\/assets\/PdfBody-[^/]+\.js$/.test(url.pathname)) pdfChunks.push(url.pathname)
    })
    assert.ok(
      (
        await page.request.post(base + '/api/session/login', {
          data: { password: 'synthetic owner' },
        })
      ).ok(),
    )
    await page.addInitScript(() => {
      const NativeIntersectionObserver = globalThis.IntersectionObserver
      globalThis.pdfObservationCount = 0
      globalThis.document.addEventListener(
        'click',
        (event) => {
          const target = event.target
          if (!(target instanceof globalThis.Element)) return
          const tab = target.closest('[data-dockkit-tab]')
          if (!tab) return
          globalThis.pdfTabClick = {
            name: tab.getAttribute('aria-label'),
            close: Boolean(target.closest('[data-dockkit-tab-close]')),
          }
        },
        true,
      )
      globalThis.IntersectionObserver = class extends NativeIntersectionObserver {
        observe(target) {
          if (target.closest('[data-pdf-page]')) globalThis.pdfObservationCount++
          super.observe(target)
        }
      }
    })
    await page.goto(base + '/#conversation=' + conversation.id)
    await page.getByRole('button', { name: '工具侧栏', exact: true }).click()
    await page.getByRole('button', { name: '工作区文件', exact: true }).click()
    const panel = page.getByRole('complementary', { name: '工具侧栏' })
    const open = async (name) => {
      await panel.getByRole('tab', { name: '文件', exact: true }).click()
      await panel.getByRole('button', { name, exact: true }).click()
    }
    assert.equal(pdfChunks.length, 0)
    const notice = await page.request.get(base + '/assets/pdfjs-dist-6.3.289-licenses.txt')
    assert.ok(notice.ok())
    assert.match(await notice.text(), /Apache License[\s\S]+standard_fonts\/LICENSE/u)
    await open('report.pdf')
    const reader = panel.locator('[data-document-zoom-frame]'),
      first = reader.locator('[data-pdf-page="1"]')
    const title = first.locator('[data-pdf-text]').getByText('Release review', { exact: true })
    await title.waitFor()
    // A placeholder can switch to its canvas once. An idle page should not start observing each frame.
    const newObservations = await page.evaluate(async () => {
      const start = globalThis.pdfObservationCount
      for (let frame = 0; frame < 24; frame++) await new Promise(globalThis.requestAnimationFrame)
      return globalThis.pdfObservationCount - start
    })
    assert.ok(
      newObservations < 8,
      'a settled preview attached ' + newObservations + ' page observers in 24 frames',
    )
    assert.equal(await reader.getAttribute('data-document-zoom-mode'), 'fit-width')
    assert.equal(await reader.locator('[data-pdf-page]').count(), 2)
    assert.equal(
      await first.getByRole('img', { name: 'PDF 第 1 页' }).evaluate((canvas) => {
        const { data } = canvas.getContext('2d').getImageData(0, 0, canvas.width, canvas.height)
        for (let index = 0; index < data.length; index += 4)
          if (data[index + 2] > data[index] + 40 && data[index + 3] === 255) return true
        return false
      }),
      true,
    )
    assert.equal(
      await title.evaluate((span) => {
        const range = span.ownerDocument.createRange()
        range.selectNodeContents(span)
        const selection = span.ownerDocument.getSelection()
        selection.removeAllRanges()
        selection.addRange(range)
        const text = selection.toString()
        selection.removeAllRanges()
        return text
      }),
      'Release review',
    )
    assert.equal(pdfChunks.length, 1)
    assert.ok(workers.some((w) => w.url().startsWith('blob:')))
    if (process.env.TELOA_UI_EVIDENCE) {
      await mkdir(process.env.TELOA_UI_EVIDENCE, { recursive: true })
      for (const [view, width, height] of [
        ['desktop', 1366, 900],
        ['narrow', 390, 844],
      ]) {
        await page.setViewportSize({ width, height })
        await page.mouse.move(0, 0)
        await first.screenshot({
          path: resolve(process.env.TELOA_UI_EVIDENCE, 'current-pdf-preview-' + view + '.png'),
        })
      }
      await page.setViewportSize({ width: 1366, height: 900 })
    }
    const menu = reader.getByRole('button', { name: '选择缩放比例' })
    const returnToReport = async (from) => {
      const reportTab = panel.getByRole('tab', { name: 'report.pdf', exact: true })
      await reportTab.getByText('report.pdf', { exact: true }).click()
      try {
        await title.waitFor()
      } catch (cause) {
        const state = await panel
          .evaluate(
            (element) => ({
              click: globalThis.pdfTabClick,
              tabs: Array.from(element.querySelectorAll('[role="tab"]'), (tab) => ({
                name: tab.getAttribute('aria-label'),
                selected: tab.getAttribute('aria-selected') === 'true',
              })),
              alerts: Array.from(element.querySelectorAll('[role="alert"]'), (alert) =>
                alert.textContent.trim(),
              ),
              pages: Array.from(element.querySelectorAll('[data-pdf-page]'), (page) => {
                const surface = page.querySelector('[data-document-zoom-surface]')
                return {
                  number: page.getAttribute('data-pdf-page'),
                  hidden: surface?.hasAttribute('hidden'),
                  width: surface?.getBoundingClientRect().width,
                  text: page.querySelector('[data-pdf-text]')?.textContent.length,
                }
              }),
            }),
            null,
            { timeout: 1000 },
          )
          .catch(() => ({ panel: 'unavailable' }))
        throw new Error(
          'Report preview after returning from ' +
            from +
            ' ' +
            JSON.stringify({ ...state, workers: workers.length, closed: closed.length, errors }),
          { cause },
        )
      }
      assert.equal(await reportTab.getAttribute('aria-selected'), 'true')
      assert.equal(await reader.getAttribute('data-document-zoom-mode'), 'fixed')
      assert.equal(await menu.textContent(), '150%')
    }
    await menu.focus()
    await menu.click()
    await page.getByRole('menuitem', { name: '150%', exact: true }).click()
    await reader
      .locator('[data-document-zoom-controls]')
      .getByRole('button', { name: '选择缩放比例' })
      .getByText('150%')
      .waitFor()
    await open('second.pdf')
    await reader.locator('[data-pdf-text]').getByText('Other document', { exact: true }).waitFor()
    assert.equal(await reader.getAttribute('data-document-zoom-mode'), 'fit-width')
    await returnToReport('second.pdf')
    await open('damaged.pdf')
    await panel
      .getByRole('alert')
      .filter({ hasText: /无法显示 PDF/ })
      .waitFor()
    const before = workers.length
    await panel.getByRole('button', { name: '重试', exact: true }).click()
    await panel
      .getByRole('alert')
      .filter({ hasText: /无法显示 PDF/ })
      .waitFor()
    assert.ok(workers.length > before)
    const after = workers.length
    await open('large.pdf')
    await panel.getByText('PDF 预览需要完整文件内容', { exact: true }).waitFor()
    assert.equal(workers.length, after)
    await page.setViewportSize({ width: 390, height: 844 })
    await returnToReport('large.pdf')
    await json('DELETE', '/api/nodes/' + personal.nodeId)
    await panel
      .getByRole('tabpanel', { name: 'report.pdf', exact: true })
      .getByRole('status')
      .filter({ hasText: /^已解除配对$/ })
      .waitFor()
    assert.equal(await reader.count(), 0)
    assert.ok(closed.length >= 3)
    assert.equal(turns.length, 0)
    assert.deepEqual(errors, [])
    assert.deepEqual(outside, [])
  },
)
