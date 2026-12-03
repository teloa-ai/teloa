import assert from 'node:assert/strict'
import { mkdir, truncate, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import test from 'node:test'
import { launchLoopbackFirefox } from './loopback-browser.mjs'
import { workbenchPlugin } from '../../packages/teloa/platform/lib/domains/workbench/index.js'
import { pairedEnvironments } from './conversation-environment-fixture.mjs'

test(
  'working HTML has the original static preview, exact source and versioned download on the selected Node',
  { timeout: 90000 },
  async (t) => {
    const { ctx, personal, json, base, conversation, turns } = await pairedEnvironments(t)
    ctx.plugin(workbenchPlugin, { directory: resolve('packages/teloa/workbench/dist') })
    await ctx.lifecycle.flush()
    const sample = [
      '<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><title>值班交接</title>',
      '<link rel="stylesheet" href="quarterly.css">',
      '<style>body{margin:24px;color:#263b43;font:16px/1.65 sans-serif}h1{font-size:26px}th,td{padding:8px 20px 8px 0;text-align:left;border-bottom:1px solid #bbc9cc}</style>',
      '</head><body><h1>值班交接</h1><p>十一月工作摘要</p>',
      '<table><tr><th>工作</th><th>状态</th></tr><tr><td>资料复核</td><td>已签收</td></tr></table>',
      '<p><a href="https://example.invalid/handbook">交接手册</a></p></body></html>',
    ].join('\r\n')
    await Promise.all([
      writeFile(join(personal.directory, 'report.html'), sample),
      writeFile(join(personal.directory, 'broken.htm'), Uint8Array.of(0xff, 0xfe, 0xee)),
      writeFile(join(personal.directory, 'large.html'), sample),
    ])
    await truncate(join(personal.directory, 'large.html'), 8 * 1024 * 1024 + 1)
    const browser = await launchLoopbackFirefox()
    t.after(() => browser.close())
    const page = await browser.newPage({
      locale: 'zh-CN',
      viewport: { width: 1366, height: 900 },
      reducedMotion: 'reduce',
    })
    page.setDefaultTimeout(12000)
    const external = [],
      errors = [],
      related = []
    page.on('pageerror', (error) => errors.push(error.message))
    page.on('request', (req) => {
      const url = new URL(req.url())
      if (['http:', 'https:'].includes(url.protocol) && url.origin !== new URL(base).origin)
        external.push(url.origin)
      if ((url.searchParams.get('path') ?? url.pathname).endsWith('quarterly.css'))
        related.push(url.pathname)
    })
    assert.ok(
      (
        await page.request.post(base + '/api/session/login', {
          data: { password: 'synthetic owner' },
        })
      ).ok(),
    )
    await page.goto(base + '/#conversation=' + conversation.id)
    const notice = await page.request.get(base + '/assets/dompurify-3.4.16-license.txt')
    assert.equal(notice.status(), 200)
    const licenses = await notice.text()
    assert.match(licenses, /Copyright Cure53/)
    assert.match(licenses, /Apache License/)
    assert.match(licenses, /Mozilla Public License Version 2\.0/)
    await page.getByRole('button', { name: '工具侧栏', exact: true }).click()
    await page.getByRole('button', { name: '工作区文件', exact: true }).click()
    const panel = page.getByRole('complementary', { name: '工具侧栏' })
    async function open(name) {
      await panel.getByRole('tab', { name: '文件', exact: true }).click()
      await panel.getByRole('button', { name, exact: true }).click()
    }
    const iframe = panel.locator('iframe[data-html-preview]')
    const frame = iframe.contentFrame()
    const heading = frame.getByRole('heading', { name: '值班交接' })
    await open('report.html')
    await heading.waitFor()
    assert.equal(await iframe.getAttribute('sandbox'), '')
    assert.equal(await iframe.getAttribute('title'), 'HTML 文档预览')
    await frame.getByRole('cell', { name: '已签收' }).waitFor()
    assert.equal(
      await heading.evaluate((h) => h.ownerDocument.defaultView.getComputedStyle(h).fontSize),
      '26px',
    )
    assert.equal(await frame.getByText('交接手册').getAttribute('href'), null)
    const download = panel.getByRole('link', { name: '下载', exact: true })
    const url = new URL(await download.getAttribute('href'), base)
    assert.ok(url.searchParams.get('version'))
    assert.equal(await (await page.request.get(url.href)).text(), sample)
    if (process.env.TELOA_UI_EVIDENCE) {
      const dir = process.env.TELOA_UI_EVIDENCE
      await mkdir(dir, { recursive: true })
      await writeFile(join(dir, 'sample.html'), sample)
      for (const [view, width, height] of [
        ['desktop', 1366, 900],
        ['narrow', 390, 844],
      ]) {
        await page.setViewportSize({ width, height })
        await heading.waitFor()
        await iframe.screenshot({ path: join(dir, 'current-file-html-' + view + '.png') })
      }
      await page.setViewportSize({ width: 1366, height: 900 })
    }
    const choice = panel.locator('[data-document-viewer-menu]')
    await choice.click()
    await page.getByRole('menuitem', { name: '纯文本', exact: true }).click()
    assert.equal(await panel.locator('[data-file-plain]').textContent(), sample)
    assert.equal(await iframe.count(), 0)
    await open('broken.htm')
    await panel.getByRole('alert').filter({ hasText: '无法预览这份 HTML 文档' }).waitFor()
    await writeFile(join(personal.directory, 'broken.htm'), sample)
    await panel.getByRole('button', { name: '重新读取', exact: true }).click()
    await heading.waitFor()
    await open('large.html')
    await panel.getByText('HTML 预览需要完整文件内容', { exact: true }).waitFor()
    assert.equal(await iframe.count(), 0)
    const report = panel.getByRole('tab', { name: 'report.html', exact: true })
    const large = panel.getByRole('tab', { name: 'large.html', exact: true })
    for (let visit = 0; visit < 8; visit++) {
      if (visit > 0) {
        await large.click()
        await panel.getByText('HTML 预览需要完整文件内容', { exact: true }).waitFor()
      }
      await report.click()
      assert.equal(await panel.locator('[data-file-plain]').textContent(), sample)
      assert.equal(await report.getAttribute('aria-selected'), 'true')
    }
    await choice.click()
    await page.getByRole('menuitem', { name: 'HTML', exact: true }).click()
    await heading.waitFor()
    await json('DELETE', '/api/nodes/' + personal.nodeId)
    await panel
      .getByRole('tabpanel', { name: 'report.html', exact: true })
      .getByRole('status')
      .filter({ hasText: /^已解除配对$/ })
      .waitFor()
    assert.equal(await iframe.count(), 0)
    assert.deepEqual(external, [])
    assert.deepEqual(related, [])
    assert.deepEqual(errors, [])
    assert.equal(turns.length, 0)
  },
)
