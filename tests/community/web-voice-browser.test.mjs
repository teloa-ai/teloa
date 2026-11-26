import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { promisify } from 'node:util'
import { test } from 'node:test'
import { firefox, chromium } from 'playwright'
import { localSpeech } from '../../packages/teloa/node-dsh-adapter/lib/speech.js'
import { TeloaNode } from '../../packages/teloa/node/lib/index.js'
import { publicIdentity } from '../../packages/teloa/protocol/lib/node/index.js'
import { workbenchPlugin } from '../../packages/teloa/platform/lib/domains/workbench/index.js'
import { protocolFixture } from './protocol-fixture.mjs'
import { until } from './compose-project.mjs'

import { syntheticMicrophone } from './voice/synthetic-microphone.mjs'
import { releaseAndroidPort } from './voice/android-ports.mjs'

const android = process.env.TELOA_TEST_ANDROID_SERIAL
for (const mobile of [false, true]) {
  test(
    (mobile ? 'Android Chrome' : 'Firefox') +
      ' records into the initiating draft, preserves live edits and clears cancelled audio',
    { timeout: 140000, skip: mobile && !android },
    async (t) => {
      const f = await protocolFixture(t, { pairAssistant: false })
      f.ctx.plugin(workbenchPlugin, { directory: resolve('packages/teloa/workbench/dist') })
      await f.ctx.lifecycle.flush()
      const { id } = await f.json('POST', '/conversations/assistant', {}),
        second = await f.json('POST', '/conversations', {})
      const pair = await f.ctx.nodes.registry.provisionDefault(publicIdentity(f.journal.key))
      const numberedWave = process.env.TELOA_TEST_SPEECH_NUMBER_WAV
      const sample = numberedWave || process.env.TELOA_TEST_SPEECH_WAV
      const live = Boolean(process.env.TELOA_TEST_SPEECH_DIR && sample)
      const numbered = Boolean(numberedWave) || !live
      const editableTicketNumber =
        /\b(?:742|7,42|7[\s-]+4[\s-]+2|seven[\s-]+four[\s-]+two|seven hundred(?: and)? forty[ -]two)\b/i
      let lastRecognition
      function checkDictation(draft, prefix) {
        assert.ok(draft.startsWith(prefix), 'dictation retained the original typed words')
        const words = draft.slice(prefix.length).trim()
        assert.equal(
          words,
          lastRecognition.trim(),
          'the draft contains the Node’s actual transcription, including any recognition error',
        )
        assert.match(words, /before Friday/i)
        assert.match(words, numbered ? editableTicketNumber : /quarterly report/i)
      }
      const real = live ? localSpeech(resolve(process.env.TELOA_TEST_SPEECH_DIR)) : undefined
      let prepared = true,
        transcribed = 0
      const run = async (turn) => {
        turn.onSession(randomUUID())
        return 'Confirmed typed message'
      }
      const node = new TeloaNode(
        f.journal,
        pair,
        run,
        undefined,
        { kind: 'container', directory: f.dir, name: 'Deployment assistant' },
        {
          async ready(signal) {
            return prepared && (real ? await real.ready(signal) : true)
          },
          async transcribe(bytes, signal) {
            transcribed++
            assert.ok(bytes.length > 16000 && bytes.subarray(44).some(Boolean))
            lastRecognition = real
              ? await real.transcribe(bytes, signal)
              : 'Please review ticket number ' +
                (transcribed === 1 ? '7,42' : '742') +
                ' before Friday.'
            return lastRecognition
          },
          async close() {
            await real?.close()
          },
        },
      )
      const online = Promise.withResolvers(),
        disconnected = new AbortController()
      const connection = node.connect(f.endpoint, online.resolve, disconnected.signal)
      void connection.catch(() => {})
      f.closePeers(async () => {
        disconnected.abort()
        await node.stop()
        await connection.catch(() => {})
      })
      await online.promise
      const adb = (...args) =>
        promisify(execFile)(process.env.TELOA_TEST_ADB || 'adb', ['-s', android, ...args])
      let browser, context, page, forward
      const port = new URL(f.base).port
      const landing = f.base + '/api/session?voice-test=' + id
      try {
        if (mobile) {
          t.after(() =>
            releaseAndroidPort(adb, {
              serial: android,
              direction: 'reverse',
              port,
              target: 'tcp:' + port,
            }),
          )
          await adb('reverse', 'tcp:' + port, 'tcp:' + port)
          await adb(
            'shell',
            'am',
            'start',
            '-a',
            'android.intent.action.VIEW',
            '-d',
            landing,
            '-p',
            'com.android.chrome',
          )
          forward = (
            await adb('forward', 'tcp:0', 'localabstract:chrome_devtools_remote')
          ).stdout.trim()
          t.after(() =>
            releaseAndroidPort(adb, {
              serial: android,
              direction: 'forward',
              port: forward,
              target: 'localabstract:chrome_devtools_remote',
            }),
          )
          const address = 'http://127.0.0.1:' + forward
          await until(
            async () => {
              const response = await fetch(address + '/json/version').catch(() => undefined)
              return response?.ok && (await response.json()).webSocketDebuggerUrl
            },
            Boolean,
            'Android Chrome DevTools',
            15000,
          )
          browser = await chromium.connectOverCDP(address)
          context = browser.contexts()[0]
          page = await until(
            () => context.pages().find((candidate) => candidate.url() === landing),
            Boolean,
            'the voice test tab on the paired device',
            15000,
          )
        } else {
          browser = await firefox.launch({ firefoxUserPrefs: { 'media.autoplay.default': 0 } })
          context = await browser.newContext({
            locale: 'zh-CN',
            viewport: { width: 1280, height: 850 },
          })
          page = await context.newPage()
        }
        page.setDefaultTimeout(12000)
        const errors = []
        page.on('pageerror', (e) => errors.push(e.message))
        await page.addInitScript(
          syntheticMicrophone,
          live ? (await readFile(sample)).toString('base64') : null,
        )
        const login = await context.request.post(f.base + '/api/session/login', {
          data: { password: 'synthetic owner' },
        })
        assert.equal(login.status(), 200)
        await page.goto(f.base + '/#conversation=' + id, { waitUntil: 'commit', timeout: 30000 })
        if (mobile) assert.match(await page.evaluate(() => navigator.userAgent), /Android.*Chrome/)
        const button = (label) => page.getByRole('button', { name: label, exact: true })
        const input = page.locator('[data-composer-input]')
        await page.locator('[data-conversation-place="' + id + '"]').waitFor({ timeout: 30000 })
        const chinese =
          (await page.locator('html').getAttribute('lang'))?.startsWith('zh') ||
          (await button('语音输入').count()) > 0
        const words = chinese
          ? [
              '语音输入',
              '开始录音',
              '完成录音',
              '取消',
              '正在录音，最多 15 秒',
              '已添加到原会话草稿，请核对后发送。',
              '发送消息',
            ]
          : [
              'Voice input',
              'Start recording',
              'Finish recording',
              'Cancel',
              'Recording, up to 15 seconds',
              'Added to your original draft. Review and send when ready.',
              'Send message',
            ]
        const [voice, start, stop, cancel, recording, saved, send] = words
        await input.fill('Original notes')
        await button(voice).click()
        prepared = false
        await button(start).click()
        await page
          .getByRole('alert')
          .filter({ hasText: /语音模型|speech model/ })
          .waitFor()
        assert.equal(await page.evaluate(() => globalThis.voiceTest.opened), 0)
        assert.equal(await input.innerText(), 'Original notes')
        prepared = true
        await page.evaluate(() => {
          globalThis.voiceTest.deny = true
        })
        await button(start).click()
        await page
          .getByRole('alert')
          .filter({ hasText: /麦克风权限|microphone access/ })
          .waitFor()
        await page.evaluate(() => {
          globalThis.voiceTest.deny = false
        })
        await button(start).click()
        await page.getByText(recording, { exact: true }).waitFor()
        await button(cancel).click()
        assert.equal(await input.innerText(), 'Original notes')
        assert.equal(transcribed, 0)
        await button(start).click()
        await page.getByText(recording, { exact: true }).waitFor()
        const secondContext = Promise.withResolvers(),
          releaseSecond = Promise.withResolvers()
        await page.route('**/conversations/' + second.id + '/context', async (route) => {
          secondContext.resolve()
          await releaseSecond.promise
          await route.continue()
        })
        await page.evaluate((next) => {
          globalThis.location.hash = 'conversation=' + next
        }, second.id)
        await page.locator('[data-conversation-session="' + second.id + '"]').waitFor()
        await secondContext.promise
        await page.waitForFunction(() => globalThis.voiceTest.ended === 2)
        assert.equal(await input.innerText().then((v) => v.trim()), '')
        const contextRead = Promise.withResolvers(),
          releaseContext = Promise.withResolvers()
        await page.route('**/conversations/' + id + '/context', async (route) => {
          contextRead.resolve()
          await releaseContext.promise
          await route.continue()
        })
        await page.evaluate((next) => {
          globalThis.location.hash = 'conversation=' + next
        }, id)
        await page.locator('[data-conversation-session="' + id + '"]').waitFor()
        await contextRead.promise
        try {
          assert.equal(
            await button(voice).count(),
            0,
            'recording waits for the selected conversation context',
          )
        } finally {
          releaseContext.resolve()
          releaseSecond.resolve()
        }
        await button(voice).click()
        await button(start).click()
        await page.getByText(recording, { exact: true }).waitFor()
        await input.fill('Also typed while recording')
        await page.evaluate(() => globalThis.voiceTest.speak())
        await page.waitForFunction(() => globalThis.voiceTest.delivered())
        await button(stop).click()
        await page.getByText(saved, { exact: true }).waitFor()
        const draft = await input.innerText()
        checkDictation(draft, 'Also typed while recording')
        assert.equal(transcribed, 1)
        assert.deepEqual((await f.json('GET', '/conversations/' + id + '/messages')).messages, [])
        const corrected = numbered
          ? draft.replace(editableTicketNumber, '743').replace(/\s+/gu, ' ').trim()
          : 'Reviewed text from the owner'
        if (numbered) {
          assert.match(corrected, /\b743\b/)
          assert.doesNotMatch(corrected, editableTicketNumber)
        }
        await input.fill(corrected)
        await button(send).click()
        await page.getByText('Confirmed typed message', { exact: true }).waitFor()
        assert.deepEqual(
          (await f.json('GET', '/conversations/' + id + '/messages')).messages.map(
            (row) => row.body,
          ),
          [corrected, 'Confirmed typed message'],
        )
        assert.equal(
          (await f.ctx.database.pool.query('SELECT count(*)::int AS count FROM execution_files'))
            .rows[0].count,
          0,
        )
        assert.deepEqual(errors, [])
        if (!mobile) {
          await input.fill('Primary draft from before opening settings')
          await page.goto(f.base + '/#conversation=' + second.id)
          await page.locator('[data-conversation-session="' + second.id + '"]').waitFor()
          await input.fill('Separate conversation draft')
          await button('设置').click()
          await button('显示 Teloa 助手悬浮入口').click()
          await button('语音留言').click()
          await button(start).click()
          await page.getByText(recording, { exact: true }).waitFor()
          await page.evaluate(() => globalThis.voiceTest.speak())
          await page.waitForFunction(() => globalThis.voiceTest.delivered())
          await button(stop).click()
          await page.getByText(saved, { exact: true }).waitFor()
          await button('关闭设置').click()
          await page.goto(f.base + '/#conversation=' + second.id)
          await page.locator('[data-conversation-session="' + second.id + '"]').waitFor()
          assert.equal(await input.innerText(), 'Separate conversation draft')
          await page.goto(f.base + '/#conversation=' + id)
          await page.locator('[data-conversation-session="' + id + '"]').waitFor()
          checkDictation(await input.innerText(), 'Primary draft from before opening settings')
          assert.equal(
            (await f.json('GET', '/conversations/' + id + '/messages')).messages.length,
            2,
          )
          assert.equal(transcribed, 2)
        }
      } finally {
        await page?.close()
        if (!mobile) await context?.close()
        await browser?.close()
        // CDP may fail before Playwright can claim the tab opened by this test.
        if (mobile && forward && !page) {
          const devtools = 'http://127.0.0.1:' + forward
          const targets = await fetch(devtools + '/json/list', {
            signal: AbortSignal.timeout(3000),
          })
            .then((response) => response.json())
            .catch(() => [])
          for (const target of targets.filter(
            (tab) => tab.type === 'page' && tab.url === landing,
          )) {
            await fetch(devtools + '/json/close/' + encodeURIComponent(target.id), {
              signal: AbortSignal.timeout(3000),
            }).catch(() => {})
          }
        }
      }
    },
  )
}
