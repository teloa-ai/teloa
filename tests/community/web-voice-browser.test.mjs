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

// Substitute only the microphone input. Browser permission errors, Web Audio, resampling, upload,
// Node pairing, the recognizer and the workbench's original draft editor still run normally.
function syntheticMicrophone(wav) {
  globalThis.voiceTest = { opened: 0, ended: 0, finishedInputs: [], captured: {}, deny: false }
  const observed = globalThis.voiceTest
  // The synthetic speaker and the real recorder have independent audio clocks. Observe the
  // recorder port without replacing its handler so the test stops after audio reaches it.
  const Worklet = globalThis.AudioWorkletNode
  globalThis.AudioWorkletNode = class extends Worklet {
    constructor(context, name, options) {
      super(context, name, options)
      if (name !== 'teloa-voice-capture') return
      const sample = (observed.captured[observed.opened] = { heard: false, tail: 0 })
      this.port.addEventListener('message', ({ data }) => {
        if (data.some((value) => Math.abs(value) > 0.002)) {
          sample.heard = true
          sample.tail = 0
        } else if (sample.heard) sample.tail += data.length / context.sampleRate
      })
      this.port.start()
    }
  }
  observed.delivered = () =>
    observed.finishedInputs.includes(observed.opened) &&
    observed.captured[observed.opened]?.tail > 0.25
  navigator.mediaDevices.getUserMedia = async () => {
    const inputId = ++observed.opened
    if (observed.deny) throw new DOMException('Denied', 'NotAllowedError')
    const context = new globalThis.AudioContext()
    const output = context.createMediaStreamDestination()
    const room = context.createConstantSource()
    room.offset.value = 0
    room.connect(output)
    room.start()
    const source = context.createBufferSource()
    if (wav) {
      const bytes = Uint8Array.from(atob(wav), (v) => v.charCodeAt(0))
      source.buffer = await context.decodeAudioData(bytes.buffer)
    } else {
      const tone = context.createBuffer(1, 16000, 16000)
      const samples = tone.getChannelData(0)
      for (let i = 0; i < samples.length; i++) samples[i] = 0.4 * Math.sin(i / 10)
      source.buffer = tone
    }
    source.connect(output)
    await context.resume()
    observed.speak = () => source.start()
    source.onended = () => {
      observed.finishedInputs.push(inputId)
    }
    const track = output.stream.getAudioTracks()[0],
      stop = track.stop.bind(track)
    track.stop = () => {
      if (track.readyState === 'ended') return
      stop()
      observed.ended++
      void context.close()
    }
    return output.stream
  }
}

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
      const live = Boolean(process.env.TELOA_TEST_SPEECH_DIR && process.env.TELOA_TEST_SPEECH_WAV)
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
            return real
              ? real.transcribe(bytes, signal)
              : 'Please review the quarterly report before Friday.'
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
      try {
        if (mobile) {
          await adb('reverse', 'tcp:' + port, 'tcp:' + port)
          await adb(
            'shell',
            'am',
            'start',
            '-a',
            'android.intent.action.VIEW',
            '-d',
            'about:blank',
            '-p',
            'com.android.chrome',
          )
          forward = (
            await adb('forward', 'tcp:0', 'localabstract:chrome_devtools_remote')
          ).stdout.trim()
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
        } else {
          browser = await firefox.launch({ firefoxUserPrefs: { 'media.autoplay.default': 0 } })
          context = await browser.newContext({
            locale: 'zh-CN',
            viewport: { width: 1280, height: 850 },
          })
        }
        page = await context.newPage()
        page.setDefaultTimeout(12000)
        const errors = []
        page.on('pageerror', (e) => errors.push(e.message))
        await page.addInitScript(
          syntheticMicrophone,
          live ? (await readFile(process.env.TELOA_TEST_SPEECH_WAV)).toString('base64') : null,
        )
        const login = await context.request.post(f.base + '/api/session/login', {
          data: { password: 'synthetic owner' },
        })
        assert.equal(login.status(), 200)
        await page.goto(f.base + '/#conversation=' + id)
        if (mobile) assert.match(await page.evaluate(() => navigator.userAgent), /Android.*Chrome/)
        const button = (label) => page.getByRole('button', { name: label, exact: true })
        const input = page.locator('[data-composer-input]')
        await page.locator('[data-conversation-place]').waitFor()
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
        assert.match(
          await input.innerText(),
          /Also typed while recording\s+Please review the quarterly report before Friday/i,
        )
        assert.equal(transcribed, 1)
        assert.deepEqual((await f.json('GET', '/conversations/' + id + '/messages')).messages, [])
        await input.fill('Reviewed text from the owner')
        await button(send).click()
        await page.getByText('Confirmed typed message', { exact: true }).waitFor()
        assert.deepEqual(
          (await f.json('GET', '/conversations/' + id + '/messages')).messages.map(
            (row) => row.body,
          ),
          ['Reviewed text from the owner', 'Confirmed typed message'],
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
          assert.match(
            await input.innerText(),
            /Primary draft from before opening settings\s+Please review the quarterly report/i,
          )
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
        if (mobile) {
          if (forward) await adb('forward', '--remove', 'tcp:' + forward)
          await adb('reverse', '--remove', 'tcp:' + port)
        }
      }
    },
  )
}
