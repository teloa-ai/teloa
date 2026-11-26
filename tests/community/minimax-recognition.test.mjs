import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { once } from 'node:events'
import { mkdir } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import test from 'node:test'
import { openVoiceFirefox } from './voice/firefox.mjs'
import { protocolFixture } from './protocol-fixture.mjs'
import { syntheticMicrophone } from './voice/synthetic-microphone.mjs'
import { silentWave } from './voice/synthetic-wave.mjs'
import { workbenchPlugin } from '../../packages/teloa/platform/lib/domains/workbench/index.js'

const settings = '/api/voice/recognition',
  official = 'https://api.minimax.io/v1/speech_to_text'
async function vendor(t) {
  const requests = [],
    fetchOriginal = globalThis.fetch
  let reply = async (_req, res) => {
    res.setHeader('content-type', 'application/json')
    res.end(JSON.stringify({ text: '请核对 742 号记录。', base_resp: { status_code: 0 } }))
  }
  const server = createServer(async (req, res) => {
    try {
      const chunks = []
      for await (const part of req) chunks.push(part)
      const form = await new Response(Buffer.concat(chunks), {
        headers: { 'content-type': req.headers['content-type'] },
      }).formData()
      const audio = form.get('file')
      requests.push({
        method: req.method,
        path: req.url,
        authorization: req.headers.authorization,
        keys: [...form.keys()].sort(),
        model: form.get('model'),
        stream: form.get('stream'),
        format: form.get('response_format'),
        name: audio.name,
        mime: audio.type,
        bytes: Buffer.from(await audio.arrayBuffer()),
      })
      await reply(req, res)
    } catch (error) {
      res.destroy(error)
    }
  })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  globalThis.fetch = (url, options) => {
    if (String(url) !== official) {
      const address = new URL(url instanceof Request ? url.url : url)
      assert.ok(
        ['127.0.0.1', 'localhost', '[::1]'].includes(address.hostname),
        'Only the local test services can receive a request',
      )
      return fetchOriginal(url, options)
    }
    assert.equal(options.redirect, 'error')
    return fetchOriginal(
      'http://127.0.0.1:' + server.address().port + '/v1/speech_to_text',
      options,
    )
  }
  t.after(async () => {
    globalThis.fetch = fetchOriginal
    server.closeAllConnections()
    await new Promise((done) => server.close(done))
  })
  return {
    requests,
    setReply(fn) {
      reply = fn
    },
  }
}
test('MiniMax receives a recording only after the owner has saved a dedicated key and chosen that exact revision', async (t) => {
  const f = await protocolFixture(t, { pairAssistant: false }),
    mock = await vendor(t)
  const { id } = await f.json('POST', '/conversations/assistant', {}),
    path = '/conversations/' + id + '/voice'
  const cookie = (
    await f.api('POST', '/api/session/login', { password: 'synthetic owner' })
  ).headers
    .get('set-cookie')
    .split(';')[0]
  const recording = silentWave(1),
    post = (selection, body = recording, signal) =>
      fetch(f.base + path, {
        method: 'POST',
        headers: {
          cookie,
          'content-type': 'audio/wav',
          ...(selection ? { 'x-teloa-recognition': selection } : {}),
        },
        body,
        signal,
      })
  const write = (input) => f.json('PUT', settings, input)
  assert.deepEqual(await f.json('GET', settings), {
    provider: 'sensevoice-local',
    revision: 0,
    credentialConfigured: false,
  })
  assert.equal((await f.api('GET', settings, undefined, '')).status, 401)
  assert.equal(
    (
      await f.api('PUT', settings + '?asEmployee=other', {
        action: 'save-key',
        revision: 0,
        value: 'denied',
      })
    ).status,
    403,
  )
  assert.equal(
    (await f.api('PUT', settings, { action: 'select', provider: 'minimax', revision: 0 })).status,
    409,
  )
  const key = 'synthetic-test-credential'
  assert.deepEqual(await write({ action: 'save-key', revision: 0, value: key }), {
    provider: 'sensevoice-local',
    revision: 1,
    credentialConfigured: true,
  })
  const stored = (
    await f.ctx.database.pool.query(
      "SELECT id,encrypted FROM platform_credentials WHERE purpose='speech-recognition'",
    )
  ).rows[0]
  assert.equal(stored.encrypted.includes(Buffer.from(key)), false)
  assert.deepEqual((await f.json('GET', '/api/credentials')).credentials, [])
  assert.equal(
    (
      await f.api('POST', '/api/credentials/' + stored.id + '/change', {
        action: 'rotate',
        version: 1,
        value: 'wrong-purpose',
      })
    ).status,
    404,
  )
  assert.equal((await post('minimax.1')).status, 409)
  await write({ action: 'select', provider: 'minimax', revision: 1 })
  const preflight = await f.json('GET', path + '?capture=1')
  assert.deepEqual(preflight, { ready: true, selection: 'minimax.2', provider: 'minimax' })
  assert.equal((await post(undefined)).status, 409)
  assert.equal((await post('sensevoice-local.0')).status, 409)
  assert.equal((await post(preflight.selection, Buffer.from('invalid recording'))).status, 422)
  assert.equal(mock.requests.length, 0)
  const response = await post(preflight.selection)
  assert.deepEqual(await response.json(), { conversationId: id, text: '请核对 742 号记录。' })
  assert.deepEqual(mock.requests, [
    {
      method: 'POST',
      path: '/v1/speech_to_text',
      authorization: 'Bearer ' + key,
      keys: ['file', 'model', 'response_format', 'stream'],
      model: 'asr-1.0',
      stream: 'false',
      format: 'json',
      name: 'recording.wav',
      mime: 'audio/wav',
      bytes: recording,
    },
  ])
  mock.setReply(async (_req, res) => {
    res.end(
      JSON.stringify({
        text: 'do not display',
        base_resp: { status_code: 1004, status_msg: 'confidential vendor response' },
      }),
    )
  })
  const rejected = await post(preflight.selection)
  assert.equal(rejected.status, 503)
  assert.deepEqual(await rejected.json(), { error: 'speech_unavailable' })
  const held = Promise.withResolvers(),
    finish = Promise.withResolvers()
  mock.setReply(async (_req, res) => {
    held.resolve()
    await finish.promise
    res.end(JSON.stringify({ text: 'superseded text' }))
  })
  const inFlight = post(preflight.selection)
  await held.promise
  try {
    await write({ action: 'select', provider: 'sensevoice-local', revision: 2 })
  } finally {
    finish.resolve()
  }
  assert.equal((await inFlight).status, 409)
  assert.equal((await post(preflight.selection)).status, 409)
  await write({ action: 'select', provider: 'minimax', revision: 3 })
  const outdated = await f.json('GET', path + '?capture=1')
  const rotated = await write({ action: 'save-key', revision: 4, value: 'synthetic-new-key' })
  assert.equal(rotated.provider, 'sensevoice-local')
  assert.equal((await post(outdated.selection)).status, 409)
  assert.equal(
    (await f.api('PUT', settings, { action: 'select', provider: 'minimax', revision: 4 })).status,
    409,
  )
  await write({ action: 'select', provider: 'minimax', revision: 5 })
  assert.deepEqual(await write({ action: 'clear-key', revision: 6 }), {
    provider: 'sensevoice-local',
    revision: 7,
    credentialConfigured: false,
  })
  assert.equal(mock.requests.length, 3)
  assert.deepEqual((await f.json('GET', '/conversations/' + id + '/messages')).messages, [])
})

test(
  'Firefox saves the MiniMax key and the recognition choice separately, cancels without upload and returns text only to the originating draft',
  { timeout: 120000 },
  async (t) => {
    const f = await protocolFixture(t, { pairAssistant: false }),
      mock = await vendor(t)
    f.ctx.plugin(workbenchPlugin, { directory: resolve('packages/teloa/workbench/dist') })
    await f.ctx.lifecycle.flush()
    const { id } = await f.json('POST', '/conversations/assistant', {}),
      browser = await openVoiceFirefox(f.base)
    f.closePeers(() => browser.close())
    const context = await browser.newContext({
      locale: 'zh-CN',
      viewport: { width: 1280, height: 880 },
    })
    await context.addInitScript(syntheticMicrophone, null)
    await context.request.post(f.base + '/api/session/login', {
      data: { password: 'synthetic owner' },
    })
    const page = await context.newPage()
    await page.goto(f.base + '/#settings?section=teloa-voice-service')
    const source = page.getByRole('combobox', { name: '识别来源' }),
      key = page.getByLabel('MiniMax 识别 API Key'),
      choose = page.getByRole('button', { name: '保存识别设置', exact: true })
    await source.selectOption('minimax')
    assert.equal(await choose.isDisabled(), true)
    await key.fill('synthetic-ui-key')
    await page.getByRole('button', { name: '保存识别凭据', exact: true }).click()
    await page.getByText('已保存凭据', { exact: true }).waitFor()
    assert.equal((await f.json('GET', settings)).provider, 'sensevoice-local')
    await page.reload()
    await source.waitFor()
    assert.equal(await source.inputValue(), 'sensevoice-local')
    assert.equal(await key.inputValue(), '')
    await source.selectOption('minimax')
    await choose.click()
    await page.getByText('当前使用 MiniMax 云端', { exact: true }).waitFor()
    assert.equal(mock.requests.length, 0)
    const view = page.getByRole('region', { name: '语音服务', exact: true })
    for (const [size, width, height] of [
      ['desktop', 1280, 880],
      ['narrow', 390, 844],
    ]) {
      await page.setViewportSize({ width, height })
      const box = await view.boundingBox()
      assert.ok(box && box.x >= 0 && box.x + box.width <= width + 1)
      if (process.env.TELOA_UI_EVIDENCE) {
        await mkdir(process.env.TELOA_UI_EVIDENCE, { recursive: true })
        await view.screenshot({
          path: join(process.env.TELOA_UI_EVIDENCE, 'minimax-recognition-' + size + '.png'),
        })
      }
    }
    await page.setViewportSize({ width: 1280, height: 880 })
    const other = await context.newPage()
    await other.goto(f.base + '/#settings?section=teloa-voice-service')
    await page.goto(f.base + '/#conversation=' + id)
    const composer = page.locator('[data-composer-input]'),
      button = (name) => page.getByRole('button', { name, exact: true })
    await composer.fill('保留这段原文。')
    await button('语音输入').click()
    await page.evaluate(() => {
      const resume = globalThis.AudioContext.prototype.resume
      globalThis.AudioContext.prototype.resume = () => new Promise(() => {})
      globalThis.voiceTest.restoreClock = () => {
        globalThis.AudioContext.prototype.resume = resume
      }
    })
    try {
      await button('开始录音').click()
      await page.getByRole('alert').filter({ hasText: '原草稿保留' }).waitFor()
      assert.equal(await page.evaluate(() => globalThis.voiceTest.ended), 1)
      assert.equal(await composer.innerText(), '保留这段原文。')
      assert.equal(mock.requests.length, 0)
    } finally {
      await page.evaluate(() => globalThis.voiceTest.restoreClock())
    }
    async function start() {
      await button('开始录音').click()
      await page.getByText('正在录音，最多 15 秒', { exact: true }).waitFor()
      await page.evaluate(() => globalThis.voiceTest.speak())
      await page.waitForFunction(
        () => globalThis.voiceTest.captured[globalThis.voiceTest.opened]?.heard,
      )
    }
    await start()
    await button('取消').click()
    assert.equal(await composer.innerText(), '保留这段原文。')
    assert.equal(mock.requests.length, 0)
    await start()
    const otherSource = other.getByRole('combobox', { name: '识别来源' })
    await otherSource.selectOption('sensevoice-local')
    await other.getByRole('button', { name: '保存识别设置' }).click()
    await other.getByText('当前使用 SenseVoice 本机', { exact: true }).waitFor()
    await button('完成录音').click()
    await page.getByRole('alert').filter({ hasText: '识别来源或凭据已更改' }).waitFor()
    assert.equal(await composer.innerText(), '保留这段原文。')
    assert.equal(mock.requests.length, 0)
    await otherSource.selectOption('minimax')
    await other.getByRole('button', { name: '保存识别设置' }).click()
    await other.getByText('当前使用 MiniMax 云端', { exact: true }).waitFor()
    await start()
    await button('完成录音').click()
    await page.getByText('已添加到原会话草稿，请核对后发送。', { exact: true }).waitFor()
    assert.equal(await composer.innerText(), '保留这段原文。\n请核对 742 号记录。')
    assert.equal(mock.requests.length, 1)
    assert.deepEqual((await f.json('GET', '/conversations/' + id + '/messages')).messages, [])
    await other.getByRole('button', { name: '移除识别凭据' }).click()
    await other.getByText('当前使用 SenseVoice 本机', { exact: true }).waitFor()
    assert.equal((await f.json('GET', settings)).credentialConfigured, false)
  },
)
