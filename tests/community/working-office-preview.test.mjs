import assert from 'node:assert/strict'
import { copyFile, mkdir, realpath, truncate, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import test from 'node:test'
import { launchLoopbackFirefox } from './loopback-browser.mjs'
import { TeloaNode, listenForPlatform } from '../../packages/teloa/node/lib/index.js'
import { localOffice } from '../../packages/teloa/node-dsh-adapter/lib/office.js'
import { workbenchPlugin } from '../../packages/teloa/platform/lib/domains/workbench/index.js'
import {
  controlPath,
  officeReadTimeoutMs,
  parseFileInfo,
  sha256,
} from '../../packages/teloa/protocol/lib/node/index.js'
import { until } from './compose-project.mjs'
import { pairedEnvironments } from './conversation-environment-fixture.mjs'
import { protocolFixture } from './protocol-fixture.mjs'
import { slidesSample, wordSample } from './working-office-samples.mjs'

const url = (environment, path, fields = {}) =>
  '/api/environments/' + environment + '/file?' + new URLSearchParams({ path, ...fields })
const info = (response) => parseFileInfo(response.headers.get('x-teloa-file-info'))
const conversionResponseTimeoutMs = officeReadTimeoutMs + 12_000
const browserActionTimeoutMs = 14_000

test(
  'Firefox reads an Office preview from its selected Node, keeps the original download, and retries a replaced file',
  // The whole run includes cold fixture setup, six conversion requests and their browser assertions.
  { timeout: 120_000 + 6 * (conversionResponseTimeoutMs + browserActionTimeoutMs) },
  async (t) => {
    const { ctx, personal, container, base, api, json, conversation, turns } =
      await pairedEnvironments(t, undefined, undefined, (name) =>
        name === 'personal' ? localOffice() : undefined,
      )
    ctx.plugin(workbenchPlugin, { directory: resolve('packages/teloa/workbench/dist') })
    await ctx.lifecycle.flush()
    const path = join(personal.directory, 'review.docx'),
      slide = join(personal.directory, 'slides.pptx'),
      damaged = join(personal.directory, 'draft.docx'),
      font = 'TeloaMissingPreviewFont',
      input = wordSample('Office document review', font)
    await Promise.all([
      writeFile(path, input),
      writeFile(slide, slidesSample('Office slide review')),
      writeFile(damaged, 'Incomplete office document'),
      ...['doc', 'ppt'].map((extension) =>
        copyFile(
          new URL('./fixtures/office/preview.' + extension, import.meta.url),
          join(personal.directory, 'legacy.' + extension),
        ),
      ),
    ])
    const browser = await launchLoopbackFirefox()
    t.after(() => browser.close())
    const page = await browser.newPage({ locale: 'zh-CN', viewport: { width: 1366, height: 900 } })
    page.setDefaultTimeout(browserActionTimeoutMs)
    const origins = new Set(),
      errors = []
    page.on('request', (req) => {
      if (/^https?:/.test(req.url())) origins.add(new URL(req.url()).origin)
    })
    page.on('pageerror', (error) => errors.push(error.message))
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
    const convert = async (name, activate, status = 200) => {
      // The Node has its own conversion deadline. Check the response before timing browser rendering.
      const [response] = await Promise.all([
        page.waitForResponse(
          (candidate) => {
            const address = new URL(candidate.url())
            return (
              address.origin === new URL(base).origin &&
              address.pathname === '/api/environments/' + personal.id + '/file' &&
              address.searchParams.get('path')?.endsWith('/' + name) &&
              address.searchParams.has('officePdfSource') &&
              !address.searchParams.has('officeFontsFor')
            )
          },
          { timeout: conversionResponseTimeoutMs },
        ),
        activate(),
      ])
      assert.equal(response.status(), status)
    }
    const open = async (name, status) => {
      await panel.getByRole('tab', { name: '文件', exact: true }).click()
      await convert(name, () => panel.getByRole('button', { name, exact: true }).click(), status)
    }
    const office = panel.locator('[data-office-preview]'),
      first = office.locator('[data-pdf-page="1"]')
    const interrupted = Promise.withResolvers()
    const reviewConversion = (address) =>
      address.origin === new URL(base).origin &&
      address.pathname === '/api/environments/' + personal.id + '/file' &&
      address.searchParams.get('path') === path &&
      address.searchParams.has('officePdfSource') &&
      !address.searchParams.has('officeFontsFor')
    const reads = []
    const trackRead = (request) => {
      const address = new URL(request.url())
      if (reviewConversion(address)) reads.push(address.searchParams.get('officePdfSource'))
    }
    page.on('request', trackRead)
    await page.route(
      reviewConversion,
      async (route) => {
        interrupted.resolve(new URL(route.request().url()).searchParams.get('officePdfSource'))
        await route.abort('connectionreset')
      },
      { times: 1 },
    )
    await open('review.docx')
    const originalVersion = await interrupted.promise
    assert.ok(originalVersion)
    assert.deepEqual(reads, [originalVersion, originalVersion])
    page.off('request', trackRead)
    await first
      .locator('[data-pdf-text]')
      .getByText('Office document review', { exact: true })
      .waitFor()
    const warn = panel.getByRole('button', { name: '缺失 1 种字体，点击查看' })
    await warn.click()
    const fonts = page.getByRole('dialog', { name: '缺失的字体' })
    await fonts.getByText(font, { exact: true }).waitFor()
    await fonts.press('Escape')
    await fonts.waitFor({ state: 'hidden' })
    assert.ok(await warn.evaluate((el) => el === el.ownerDocument.activeElement))
    if (process.env.TELOA_UI_EVIDENCE) {
      await mkdir(process.env.TELOA_UI_EVIDENCE, { recursive: true })
      for (const [size, width, height] of [
        ['desktop', 1366, 900],
        ['narrow', 390, 844],
      ]) {
        await page.setViewportSize({ width, height })
        await page.mouse.move(0, 0)
        await first.screenshot({
          path: resolve(process.env.TELOA_UI_EVIDENCE, 'current-office-preview-' + size + '.png'),
        })
      }
      await page.setViewportSize({ width: 1366, height: 900 })
    }
    const link = await panel.locator('a[download="review.docx"]').getAttribute('href')
    const download = await api('GET', link)
    assert.equal(download.status, 200)
    assert.deepEqual(Buffer.from(await download.arrayBuffer()), input)
    const source = info(download).version
    const range = await api('GET', url(personal.id, path, { officePdfSource: source, limit: '5' }))
    assert.equal(range.status, 200)
    assert.equal(await range.text(), '%PDF-')
    assert.equal(info(range).officePdfSource, source)
    assert.notEqual(info(range).version, source)
    assert.equal(
      (
        await api(
          'GET',
          url(personal.id, path, { officePdfSource: source, download: '1', version: source }),
        )
      ).status,
      422,
    )
    assert.equal(
      (
        await api(
          'GET',
          url(personal.id, path, { officePdfSource: source, officeFontsFor: '0'.repeat(64) }),
        )
      ).status,
      409,
    )
    assert.equal(
      (await api('GET', url(personal.id, path, { officePdfSource: source }), undefined, '')).status,
      401,
    )
    const oldNode = await api('GET', url(container.id, path, { officePdfSource: source }))
    assert.equal(oldNode.status, 409)
    assert.equal((await oldNode.json()).error, 'office_preview_capability_required')
    await writeFile(path, wordSample('Next revision'))
    assert.equal(
      (await api('GET', url(personal.id, path, { officePdfSource: source }))).status,
      409,
    )
    assert.equal((await api('GET', link)).status, 409)
    await open('slides.pptx')
    await first
      .locator('[data-pdf-text]')
      .getByText('Office slide review', { exact: true })
      .waitFor()
    // Upstream's MIT-licensed Office 97–2003 samples contain the same synthetic caption.
    for (const extension of ['doc', 'ppt']) {
      await open('legacy.' + extension)
      const words = first.locator('[data-pdf-text]')
      await words
        .getByText(/Office preview/)
        .first()
        .waitFor()
      assert.match(await words.textContent(), /中文文档/u)
    }
    await open('draft.docx', 422)
    await panel.getByRole('alert').waitFor()
    await writeFile(damaged, wordSample('Recovered draft'))
    await convert('draft.docx', () =>
      panel.getByRole('button', { name: '重试', exact: true }).click(),
    )
    await first.locator('[data-pdf-text]').getByText('Recovered draft', { exact: true }).waitFor()
    await json('DELETE', '/api/nodes/' + personal.nodeId)
    await panel
      .getByRole('tabpanel', { name: 'draft.docx', exact: true })
      .getByRole('status')
      .filter({ hasText: /^已解除配对$/ })
      .waitFor()
    assert.equal(await office.count(), 0)
    assert.deepEqual([...origins], [new URL(base).origin])
    assert.deepEqual(errors, [])
    assert.equal(turns.length, 0)
  },
)

test(
  'a listening Node verifies Office source and PDF ranges before sending each signed response',
  { timeout: 75000 },
  async (t) => {
    const { json, api, dir, journal, pairing, closePeers } = await protocolFixture(t)
    const directory = await realpath(dir),
      path = join(directory, 'report.docx'),
      source = wordSample('Listening Node')
    await writeFile(path, source)
    const node = new TeloaNode(
      journal,
      pairing,
      async () => {
        throw Error('Unexpected Agent turn')
      },
      undefined,
      { directory, kind: 'server', name: 'Office Node' },
      undefined,
      localOffice(),
    )
    const listener = await listenForPlatform(node, new URL('ws://127.0.0.1:0' + controlPath))
    closePeers(async () => {
      await listener.close()
      await node.stop()
    })
    await json('PUT', '/api/nodes/' + pairing.binding.nodeId + '/connection', {
      endpoint: listener.endpoint.href,
    })
    await until(
      () => json('GET', '/api/nodes'),
      (r) => r.nodes.some((n) => n.nodeId === pairing.binding.nodeId && n.online),
      'authenticated Office Node',
    )
    const read = (fields) => api('GET', url(pairing.binding.environmentId, path, fields))
    const stat = await read({ limit: '1' })
    assert.equal(stat.status, 200)
    const officePdfSource = info(stat).version
    await stat.arrayBuffer()
    const part = await read({ officePdfSource, limit: '5' })
    assert.equal(part.status, 200)
    assert.equal(await part.text(), '%PDF-')
    const version = info(part).version
    const rest = await read({ officePdfSource, version, offset: '5' })
    assert.equal(rest.status, 200)
    const remainder = Buffer.from(await rest.arrayBuffer())
    assert.equal(info(rest).digest, sha256(remainder))
    assert.equal(sha256(Buffer.concat([Buffer.from('%PDF-'), remainder])), version)
    await truncate(path, 51 * 1024 * 1024)
    assert.equal((await read({ officePdfSource, version })).status, 409)
    const oversized = await read({ limit: '1' })
    assert.equal(oversized.status, 200)
    const newSource = info(oversized).version
    await oversized.arrayBuffer()
    const denied = await read({ officePdfSource: newSource })
    assert.equal(denied.status, 413)
    assert.equal((await denied.json()).error, 'office_preview_too_large')
  },
)
