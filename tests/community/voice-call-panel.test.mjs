import assert from 'node:assert/strict'
import { mkdir } from 'node:fs/promises'
import { resolve } from 'node:path'
import { test } from 'node:test'
import { firefox } from 'playwright'
import { buildBrowserFixture } from './browser-fixture-bundle.mjs'
import './optional-settings/voice-media-cases.ts'

test(
  'the original call bar retains its employee and assistant targets, returns to the original chat, and only ends a requested call',
  { timeout: 90000 },
  async (t) => {
    const fixture = await buildBrowserFixture(
      'tests/community/optional-settings/voice-call-fixture.tsx',
      'VoiceCallFixture',
    )
    const browser = await firefox.launch()
    t.after(() => browser.close())
    for (const [width, label] of [
      [1366, 'desktop'],
      [390, 'narrow'],
    ]) {
      const page = await browser.newPage({
        viewport: { width, height: 880 },
        locale: 'zh-CN',
        reducedMotion: 'reduce',
      })
      page.setDefaultTimeout(9000)
      const network = [],
        errors = []
      page.on('pageerror', (error) => errors.push(error.message))
      await page.route('https://voice.test/', (route) =>
        route.fulfill({
          contentType: 'text/html',
          body: '<!doctype html><html lang="zh-CN"><meta charset="UTF-8"><style>body{margin:0;font:14px system-ui}</style><div id="root"></div></html>',
        }),
      )
      await page.goto('https://voice.test/')
      page.on('request', (request) => network.push(request.url()))
      page.on('websocket', (socket) => network.push(socket.url()))
      await page.evaluate(() => {
        globalThis.voiceMicReads = 0
        navigator.mediaDevices.getUserMedia = () => {
          globalThis.voiceMicReads += 1
          return Promise.reject(new Error('Unexpected microphone access'))
        }
      })
      await page.addStyleTag({ content: fixture.css })
      await page.addScriptTag({ content: fixture.code })
      const show = (actor, mode) =>
        page.evaluate(([a, m]) => globalThis.voiceCallFixture.show(a, m), [actor, mode])
      const events = () => page.evaluate(() => [...globalThis.voiceCallFixture.events])
      const bar = page.getByRole('region', { name: '语音通话' })
      await show('role', 'unavailable')
      await bar.getByText('值班员工', { exact: true }).waitFor()
      await bar.getByRole('alert').getByText('请在设置的语音服务中配置识别与播报。').waitFor()
      await bar.getByText('通话已结束', { exact: true }).waitFor()
      assert.deepEqual(await events(), ['readiness'])
      const dir = process.env.TELOA_UI_EVIDENCE
      if (dir) {
        await mkdir(dir, { recursive: true })
        await page.evaluate(() => globalThis.document.fonts.ready.then(() => {}))
        await bar.screenshot({
          path: resolve(dir, 'current-voice-call-' + label + '.png'),
          animations: 'disabled',
        })
      }
      const original = await bar.boundingBox()
      await bar.locator('header').press('Shift+ArrowLeft')
      await page.waitForFunction(
        (x) => globalThis.document.querySelector('[role=region]').getBoundingClientRect().left < x,
        original.x,
      )
      const moved = await bar.boundingBox()
      assert.ok(moved.x >= 0 && moved.x + moved.width <= width)
      await bar.getByRole('button', { name: '查看会话' }).click()
      await bar.getByRole('button', { name: '关闭' }).click()
      await bar.waitFor({ state: 'hidden' })
      assert.deepEqual(await events(), ['readiness', 'open:original-dialogue', 'dismiss'])

      await show('assistant', 'wait')
      await bar.getByText('Teloa 助手').waitFor()
      await bar.getByText('正在连接…').waitFor()
      assert.ok(await bar.getByRole('button', { name: '静音' }).isDisabled())
      await bar.getByRole('button', { name: '挂断' }).click()
      await bar.getByText('通话已结束').waitFor()
      await page.evaluate(() => globalThis.voiceCallFixture.resolve())
      await bar.getByRole('button', { name: '关闭' }).click()
      await bar.waitFor({ state: 'hidden' })
      assert.deepEqual(await events(), ['readiness', 'dismiss'])

      await show('role', 'retry-end')
      await page.waitForFunction(() =>
        globalThis.voiceCallFixture.events.some((value) => value.startsWith('start:')),
      )
      await bar.getByRole('button', { name: '挂断' }).click()
      await bar.getByRole('alert').getByText('尚未确认媒体关闭，请重试挂断。').waitFor()
      await bar.getByRole('button', { name: '挂断' }).click()
      await bar.getByText('通话已结束').waitFor()
      assert.deepEqual(
        (await events()).filter((e) => e.startsWith('start:')),
        ['start:original-dialogue:fixture-employee'],
      )
      assert.equal((await events()).filter((e) => e === 'end').length, 2)
      assert.ok(!(await events()).includes('unexpected'))
      assert.equal(await page.evaluate(() => globalThis.voiceMicReads), 0)
      assert.deepEqual(network, [])
      assert.deepEqual(errors, [])
      await page.close()
    }
  },
)
