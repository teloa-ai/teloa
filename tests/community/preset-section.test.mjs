import assert from 'node:assert/strict'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { resolve } from 'node:path'
import { test } from 'node:test'
import { pathToFileURL } from 'node:url'
import { firefox } from 'playwright'
import { buildBrowserFixture } from './browser-fixture-bundle.mjs'

test(
  'the original preset cards distinguish the environment roster, manuals, draft entry and broken modes',
  { timeout: 90000 },
  async (t) => {
    let phase = 'building the fixture'
    t.after(() => {
      if (phase) t.diagnostic('Preset check ended while ' + phase)
    })
    const bundle = await buildBrowserFixture(
      'tests/community/optional-settings/preset-fixture.tsx',
      'PresetSettings',
    )
    phase = 'writing the local test page'
    const fixture = await mkdtemp(resolve(tmpdir(), 'teloa-preset-page-'))
    t.after(() => rm(fixture, { recursive: true, force: true }))
    const htmlPath = resolve(fixture, 'index.html')
    await Promise.all([
      writeFile(resolve(fixture, 'presets.css'), bundle.css),
      writeFile(resolve(fixture, 'presets.js'), bundle.code),
      writeFile(
        htmlPath,
        '<!doctype html><html lang="zh-CN"><meta charset="utf-8"><style>body{margin:0;font:14px system-ui}</style><link rel="stylesheet" href="presets.css"><script src="presets.js" defer></script><body><div id="root"></div></body></html>',
      ),
    ])
    phase = 'starting Firefox'
    const browser = await firefox.launch()
    t.after(() => browser.close())
    for (const [screen, width] of [
      ['desktop', 1366],
      ['narrow', 390],
    ]) {
      phase = 'creating the Firefox tab for ' + screen
      const p = await browser.newPage({
        viewport: { width, height: 880 },
        reducedMotion: 'reduce',
        locale: 'zh-CN',
      })
      const errors = [],
        requests = []
      p.on('pageerror', (e) => errors.push(e.message))
      phase = 'registering the network check on ' + screen
      await p.route(/^https?:/, (route) => {
        requests.push(route.request().url())
        return route.abort()
      })
      phase = 'loading the local fixture document and assets on ' + screen
      await p.goto(pathToFileURL(htmlPath).href, { waitUntil: 'domcontentloaded' })
      const show = (v) => p.evaluate((variant) => globalThis.presetFixture.show(variant), v)
      const calls = () => p.evaluate(() => [...globalThis.presetFixture.calls])
      const card = (id) => p.locator('[data-agent-preset-id="' + id + '"]')
      const creator = p.getByRole('button', { name: '让 Agent 帮我创建预设模式' })
      phase = 'rendering the ready preset roster on ' + screen
      await show('ready')
      await creator.waitFor()
      const built = p
        .locator('section')
        .filter({ has: p.getByRole('heading', { level: 3, name: '内置', exact: true }) })
        .last()
      assert.equal(await built.locator('[data-agent-preset-id="teloa-standard"]').count(), 1)
      assert.equal(await built.locator('[data-agent-preset-id="review"]').count(), 0)
      assert.equal(await card('ptc').count(), 0)
      if (process.env.TELOA_UI_EVIDENCE) {
        const dir = resolve(process.env.TELOA_UI_EVIDENCE)
        await mkdir(dir, { recursive: true })
        await p
          .locator('#root > section')
          .screenshot({ path: resolve(dir, 'current-preset-' + screen + '.png') })
      }
      const manual = card('standard').getByRole('button', { name: /模式说明/ })
      phase = 'checking the manuals and default on ' + screen
      await manual.click()
      const dialog = p.getByRole('dialog')
      await dialog.getByRole('tab', { name: '模式说明' }).waitFor()
      await dialog.getByRole('tab', { name: '模式说明' }).press('ArrowRight')
      await dialog.getByRole('tab', { name: '如何使用', selected: true }).waitFor()
      await dialog.getByRole('tab', { name: '如何使用' }).press('Escape')
      await dialog.waitFor({ state: 'detached' })
      const inspect = card('review').getByRole('button', { name: /查看配置/ })
      await inspect.click()
      await dialog.getByText('- id: review', { exact: true }).waitFor()
      await dialog.getByRole('button', { name: '关闭' }).last().press('Escape')
      await p.waitForFunction(() =>
        globalThis.document.activeElement?.getAttribute('aria-label')?.includes('复核草稿'),
      )
      const selectReview = card('review').getByRole('button', {
        name: '设为新任务默认: 复核草稿',
        pressed: false,
      })
      await selectReview.press('Enter')
      const current = card('review').getByRole('button', {
        name: '新任务默认: 复核草稿',
        pressed: true,
      })
      await current.waitFor()
      assert.ok(await current.evaluate((el) => el === el.ownerDocument.activeElement))
      await current.press('Space')
      await current.click()
      await creator.click()
      assert.deepEqual(await calls(), ['view:review', 'default:review', 'creator', 'close'])
      phase = 'checking available and broken presets on ' + screen
      for (const mode of ['custom', 'broken', 'no-creator']) {
        await show(mode)
        await creator.waitFor({ state: 'hidden' })
        if (mode === 'broken') {
          await card('cordis').getByRole('alert').waitFor()
          const unavailable = card('cordis').getByRole('button', {
            name: /加载失败/,
            pressed: false,
          })
          assert.equal(await unavailable.getAttribute('aria-disabled'), 'true')
          await unavailable.press('Enter')
        }
        if (mode === 'custom')
          assert.equal(
            await card('cordis')
              .getByRole('button', { name: /模式说明/ })
              .count(),
            0,
          )
      }
      await show('saving')
      assert.ok(await selectReview.isDisabled())
      await selectReview.press('Space')
      await show('developer')
      await card('ptc').waitFor()
      assert.deepEqual(await calls(), ['view:review', 'default:review', 'creator', 'close'])
      await show('reference')
      const originalGroup = card('cordis').locator('xpath=ancestor::section[1]')
      await originalGroup
        .getByRole('button', { name: '新任务默认: 标准模式', pressed: true })
        .waitFor()
      assert.deepEqual(
        await originalGroup
          .locator('li')
          .evaluateAll((cards) => cards.map((c) => c.getAttribute('data-agent-preset-id'))),
        ['teloa-standard', 'ptc', 'minimal', 'cordis'],
      )
      assert.equal(Math.round((await originalGroup.boundingBox()).width), width === 390 ? 350 : 720)
      if (process.env.TELOA_UI_EVIDENCE) {
        await p.evaluate(async () => {
          await globalThis.document.fonts.ready
        })
        await originalGroup.screenshot({
          path: resolve(process.env.TELOA_UI_EVIDENCE, 'current-preset-builtin-' + screen + '.png'),
          animations: 'disabled',
        })
      }
      const conversation = (variant) =>
        p.evaluate((v) => globalThis.presetFixture.conversation(v), variant)
      phase = 'checking the main and side conversations on ' + screen
      const beforeConversation = (await calls()).length
      await conversation('side')
      await p.locator('header').waitFor({ state: 'attached' })
      assert.equal(await p.locator('button').count(), 0)
      assert.deepEqual((await calls()).slice(beforeConversation), [])
      await conversation('main')
      const seat = p.getByRole('button', { name: '标准模式', exact: true })
      await seat.click()
      await p.getByRole('menuitem', { name: /^创造模式/ }).press('Enter')
      await p.getByRole('button', { name: '创造模式', exact: true }).waitFor()
      assert.equal(await p.locator('header').innerText(), '业务标准')
      assert.equal(await p.locator('header button').count(), 0)
      const add = p.getByRole('menuitem', { name: /让 Agent 创建插件/ })
      await add.click()
      assert.deepEqual((await calls()).slice(beforeConversation), [
        'load:offer',
        'load:header',
        'load:add-menu',
        'select:cordis',
        'dismiss',
        'creator',
      ])
      for (const variant of ['custom', 'unavailable', 'no-creator', 'broken']) {
        await conversation(variant)
        await p.waitForFunction(
          () => globalThis.document.querySelector('[aria-label="插件"] button')?.disabled,
        )
        assert.equal(await add.isDisabled(), true)
      }
      await seat.click()
      await p.getByRole('menuitem', { name: /^创造模式/ }).click()
      await p
        .getByRole('alert')
        .getByText(/无法切换到「创造模式」：依赖尚未就绪/)
        .waitFor()
      assert.equal(await seat.isVisible(), true)
      assert.deepEqual(errors, [])
      assert.deepEqual(requests, [])
      phase = 'closing the Firefox tab for ' + screen
      await p.close()
    }
    phase = ''
  },
)
