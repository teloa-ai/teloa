import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { readdir, readFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { setTimeout as wait } from 'node:timers/promises'
import { test } from 'node:test'
import { NodeJournal, TeloaNode } from '../../packages/teloa/node/lib/index.js'
import { listenForPlatform } from '../../packages/teloa/node/lib/listener.js'
import { publicIdentity } from '../../packages/teloa/protocol/lib/node/index.js'
import { localSpeech } from '../../packages/teloa/node-dsh-adapter/lib/speech.js'
import { protocolFixture } from './protocol-fixture.mjs'
import { until } from './compose-project.mjs'

export function silentWave(seconds = 3) {
  const bytes = Buffer.alloc(44 + 32000 * seconds)
  bytes.write('RIFF')
  bytes.writeUInt32LE(bytes.length - 8, 4)
  bytes.write('WAVEfmt ', 8)
  bytes.writeUInt32LE(16, 16)
  bytes.writeUInt16LE(1, 20)
  bytes.writeUInt16LE(1, 22)
  bytes.writeUInt32LE(16000, 24)
  bytes.writeUInt32LE(32000, 28)
  bytes.writeUInt16LE(2, 32)
  bytes.writeUInt16LE(16, 34)
  bytes.write('data', 36)
  bytes.writeUInt32LE(bytes.length - 44, 40)
  return bytes
}

test(
  'deployment assistant handles bounded transient speech in both connection directions; no other paired Node or conversation receives the bytes',
  { timeout: 100000 },
  async (t) => {
    const f = await protocolFixture(t, { pairAssistant: false })
    const { id } = await f.json('POST', '/conversations/assistant', {})
    const root = '/conversations/' + id,
      path = root + '/voice'
    const session = await f.api('POST', '/api/session/login', { password: 'synthetic owner' })
    const cookie = session.headers.get('set-cookie').split(';')[0]
    const post = (bytes, url = path, signal) =>
      fetch(f.base + url, {
        method: 'POST',
        headers: { cookie, 'content-type': 'audio/wav' },
        body: bytes,
        signal,
      })
    const unpaired = new NodeJournal(resolve(f.dir, 'other.sqlite'))
    const otherPair = await f.json('POST', '/api/nodes', { nodeKey: publicIdentity(unpaired.key) })
    const unexpected = () => {
      throw Error('unrelated Node received speech')
    }
    let otherCalls = 0
    const other = new TeloaNode(
      unpaired,
      otherPair,
      unexpected,
      undefined,
      { kind: 'computer', name: 'Other computer', directory: f.dir },
      {
        async ready() {
          otherCalls++
          return true
        },
        async transcribe() {
          otherCalls++
          return 'unexpected'
        },
        async close() {},
      },
    )
    const otherReady = Promise.withResolvers(),
      disconnected = new AbortController()
    const second = other.connect(f.endpoint, otherReady.resolve, disconnected.signal)
    void second.catch(() => {})
    let listener, main, online
    f.closePeers(async () => {
      disconnected.abort()
      await other.stop()
      await second.catch(() => {})
      unpaired.close()
      await listener?.close()
      await main?.stop()
      await online?.catch(() => {})
    })
    await otherReady.promise
    assert.equal((await f.api('GET', path)).status, 503)
    const pairing = await f.ctx.nodes.registry.provisionDefault(publicIdentity(f.journal.key))
    const selected = otherPair.binding.environmentId
    const context = await until(
      () => f.json('GET', root + '/context'),
      (value) => value.environments.some((e) => e.id === selected && e.online && e.profile),
      'other computer',
    )
    await f.json('POST', root + '/context', {
      requestId: randomUUID(),
      expectedRevision: context.revision,
      change: { kind: 'environment', environmentId: selected },
    })
    assert.equal((await f.json('GET', root + '/context')).environmentId, selected)
    const recording = silentWave()
    let prepared = true,
      calls = 0,
      retained,
      onStarted
    const recognizer = {
      async ready() {
        return prepared
      },
      async transcribe(bytes, signal) {
        calls++
        retained = bytes
        assert.deepEqual(bytes, recording)
        if (onStarted) {
          onStarted()
          await wait(10000, undefined, { signal })
        }
        return 'Synthetic draft'
      },
      async close() {},
    }
    main = new TeloaNode(f.journal, pairing, unexpected, undefined, undefined, recognizer)
    const ready = Promise.withResolvers()
    const connect = new AbortController()
    online = main.connect(f.endpoint, ready.resolve, connect.signal)
    void online.catch(() => {})
    await ready.promise
    assert.deepEqual(await f.json('GET', path), { ready: true })
    prepared = false
    assert.deepEqual(await f.json('GET', path), { ready: false })
    prepared = true
    assert.equal((await f.api('GET', path, undefined, '')).status, 401)
    assert.equal((await post(recording, '/conversations/' + randomUUID() + '/voice')).status, 404)
    assert.equal((await post(Buffer.alloc(480046))).status, 413)
    assert.equal((await post(Buffer.alloc(100))).status, 422)
    assert.equal((await fetch(f.base + '/node/voice/' + randomUUID())).status, 403)
    const run = async () => {
      const result = await post(recording)
      assert.equal(result.status, 200)
      assert.deepEqual(await result.json(), { conversationId: id, text: 'Synthetic draft' })
      assert.ok(retained.every((byte) => !byte))
    }
    await run()
    assert.equal(calls, 1)
    const started = Promise.withResolvers(),
      abort = new AbortController()
    onStarted = started.resolve
    const pending = post(recording, path, abort.signal)
    await started.promise
    abort.abort()
    await assert.rejects(pending, { name: 'AbortError' })
    for (let i = 0; i < 100 && retained.some(Boolean); i++) await wait(20)
    assert.ok(retained.every((byte) => !byte))
    onStarted = undefined
    connect.abort()
    await online
    assert.equal((await f.api('GET', path)).status, 503)
    const listening = Promise.withResolvers()
    listener = await listenForPlatform(main, new URL('ws://127.0.0.1:0/node/control'), {
      onReady: listening.resolve,
    })
    await f.json('PUT', '/api/nodes/' + pairing.binding.nodeId + '/connection', {
      endpoint: listener.endpoint.href,
    })
    await listening.promise
    await run()
    assert.equal(calls, 3)
    assert.deepEqual((await f.json('GET', root + '/messages')).messages, [])
    assert.equal(
      (await f.ctx.database.pool.query('SELECT count(*)::int AS count FROM execution_files'))
        .rows[0].count,
      0,
    )
    assert.equal(otherCalls, 0)
    await f.json('DELETE', '/api/nodes/' + pairing.binding.nodeId)
    assert.equal((await f.api('GET', path)).status, 503)
  },
)

test('an unprepared local recognizer only inspects disk; no audio or model is created', async () => {
  const { mkdtemp, rm } = await import('node:fs/promises'),
    { tmpdir } = await import('node:os')
  const dir = await mkdtemp(resolve(tmpdir(), 'teloa-speech-'))
  const service = localSpeech(resolve(dir, 'missing'))
  try {
    const signal = AbortSignal.timeout(10000)
    assert.equal(await service.ready(signal), false)
    await assert.rejects(service.transcribe(silentWave(), signal), /speech_unprepared/)
    await assert.rejects(service.transcribe(Buffer.alloc(64), signal), /invalid_recording/)
    assert.deepEqual(await readdir(dir), [])
  } finally {
    await service.close()
    await rm(dir, { recursive: true, force: true })
  }
})

test(
  'prepared pinned SenseVoice recognizes the operator-provided synthetic WAV locally',
  {
    skip: !process.env.TELOA_TEST_SPEECH_DIR || !process.env.TELOA_TEST_SPEECH_WAV,
  },
  async () => {
    const service = localSpeech(resolve(process.env.TELOA_TEST_SPEECH_DIR))
    try {
      const signal = AbortSignal.timeout(60000)
      assert.equal(await service.ready(signal), true)
      const text = await service.transcribe(
        await readFile(process.env.TELOA_TEST_SPEECH_WAV),
        signal,
      )
      assert.match(text, /report/i)
      assert.match(text, /friday/i)
    } finally {
      await service.close()
    }
  },
)
