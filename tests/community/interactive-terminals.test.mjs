import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { once } from 'node:events'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { test } from 'node:test'
import { setTimeout as delay } from 'node:timers/promises'
import { pairedEnvironments } from './conversation-environment-fixture.mjs'
import { terminalClient } from './terminal-client.mjs'
import { until } from './compose-project.mjs'
import { TeloaNode, listenForPlatform } from '../../packages/teloa/node/lib/index.js'
import { controlPath } from '../../packages/teloa/protocol/lib/node/index.js'
import { protocolFixture } from './protocol-fixture.mjs'

test(
  'manual PTY sticks to its original account and directory, with one writer and no input replay',
  { timeout: 50000 },
  async (t) => {
    const f = await pairedEnvironments(t),
      client = await terminalClient(f, f.root)
    const change = (revision, change) =>
      f.json('POST', f.root + '/context', {
        requestId: randomUUID(),
        expectedRevision: revision,
        change,
      })
    await change(0, { kind: 'directory', environmentId: f.personal.id, path: f.personal.project })
    const tab = await client.open(f.personal.id, 1),
      first = await client.attach(tab.id)
    t.after(() => first.ws.terminate())
    assert.equal((await first.message('ready')).writable, true)
    first.credit(65536)
    const receipt = join(f.personal.project, 'once.txt')
    first.write("printf 'one\\n' >> once.txt; pwd; id -u; printf 'first-%s\\n' finished\r")
    await until(
      () => first.output(),
      (s) => s.includes('first-finished'),
      'human terminal output',
    )
    assert.equal(await readFile(receipt, 'utf8'), 'one\n')
    assert.ok(first.output().includes(f.personal.project))
    assert.match(first.output(), new RegExp('\\r?\\n' + process.getuid() + '\\r?\\n'))
    const second = await client.attach(tab.id)
    t.after(() => second.ws.terminate())
    assert.equal((await second.message('ready')).writable, false)
    second.ws.send(JSON.stringify({ type: 'takeControl' }))
    await second.message('writable', (m) => m.value)
    await first.message('writable', (m) => !m.value)
    first.ws.send(JSON.stringify({ type: 'takeControl' }))
    await first.message('writable', (m) => m.value)
    await second.message('writable', (m) => !m.value)
    second.events.length = 0
    await change(1, { kind: 'environment', environmentId: f.container.id })
    first.ws.terminate()
    assert.equal((await second.message('writable')).value, true)
    second.credit(65536)
    await until(
      () => second.output(),
      (s) => s.includes('first-finished'),
      'same retained screen',
    )
    second.write("pwd; printf 'same-%s\\n' terminal\r")
    await until(
      () => second.output(),
      (s) => s.includes('same-terminal'),
      'original PTY after changing environments',
    )
    assert.ok(second.output().includes(f.personal.project))
    assert.equal(await readFile(receipt, 'utf8'), 'one\n')
    const side = {
      requestId: randomUUID(),
      source: { kind: 'terminal', terminalId: tab.id, environmentId: f.personal.id },
      quote: 'same-terminal',
    }
    const opened = await f.json('POST', f.root + '/side-chats', side)
    assert.equal(opened.environmentId, f.personal.id)
    assert.equal(
      (
        await f.api('POST', f.root + '/side-chats', {
          ...side,
          requestId: randomUUID(),
          quote: 'never rendered in this PTY',
        })
      ).status,
      409,
    )
    assert.equal(
      (
        await f.api('POST', f.root + '/side-chats', {
          ...side,
          requestId: randomUUID(),
          source: { ...side.source, environmentId: f.container.id },
        })
      ).status,
      404,
    )
    await client.request('DELETE', '/' + tab.id)
    assert.equal(
      (await f.json('GET', f.root + '/side-chats/' + opened.id)).chat.quote,
      'same-terminal',
    )
    assert.equal((await f.api('POST', f.root + '/terminals/' + tab.id + '/attach', {})).status, 409)
  },
)

test(
  'a slow browser owns a bounded byte window, while a revoked browser or pairing loses its dedicated channel',
  { timeout: 50000 },
  async (t) => {
    const f = await pairedEnvironments(t),
      client = await terminalClient(f, f.root)
    const tab = await client.open(f.personal.id),
      grant = await client.ticket(tab.id)
    for (const opts of [{ origin: 'http://unrelated.invalid' }, { session: '' }]) {
      const ws = client.raw(opts)
      await assert.rejects(once(ws, 'open'))
    }
    const first = await client.attach(tab.id, { grant })
    t.after(() => first.ws.terminate())
    await first.message('ready')
    first.credit(512)
    const replay = await client.attach(tab.id, { grant })
    await replay.message('problem')
    first.write("printf '%08000d' 0; printf 'end-%s\\n' credit\r")
    await until(
      () => first.bytes(),
      (n) => n === 512,
      'first byte window exactly consumed',
    )
    await delay(120)
    assert.equal(first.bytes(), 512)
    first.credit(16000)
    await until(
      () => first.output(),
      (s) => s.includes('end-credit'),
      'more output after rendering',
    )
    const lost = once(first.ws, 'close')
    await f.api('POST', '/api/session/logout', {}, client.cookie)
    await lost
    assert.equal(
      (await f.api('POST', f.root + '/terminals/' + tab.id + '/attach', {}, client.cookie)).status,
      401,
    )
    const next = await terminalClient(f, f.root),
      renewed = await next.attach(tab.id)
    t.after(() => renewed.ws.terminate())
    assert.equal((await renewed.message('ready')).restored, true)
    const disconnected = once(renewed.ws, 'close')
    await f.json('DELETE', '/api/nodes/' + f.personal.nodeId)
    await disconnected
    assert.equal((await f.api('POST', f.root + '/terminals/' + tab.id + '/attach', {})).status, 404)
  },
)
test(
  'the platform can initiate both WS connections to a Node which cannot call the platform HTTP origin',
  { timeout: 35000 },
  async (t) => {
    const f = await protocolFixture(t),
      node = new TeloaNode(
        f.journal,
        f.pairing,
        async () => {
          throw Error('unexpected model')
        },
        undefined,
        { directory: f.dir, kind: 'server' },
      )
    const listener = await listenForPlatform(node, new URL('ws://127.0.0.1:0' + controlPath))
    f.closePeers(async () => {
      await listener.close()
      await node.stop()
    })
    await f.json('PUT', '/api/nodes/' + f.pairing.binding.nodeId + '/connection', {
      endpoint: listener.endpoint.href,
    })
    const conversation = await f.json('POST', '/conversations/assistant'),
      parent = '/conversations/' + conversation.id
    await until(
      () => f.json('GET', parent + '/context'),
      (p) => p.environments[0]?.online && p.environments[0].profile,
      'reverse Node directory',
    )
    const client = await terminalClient(f, parent),
      tab = await client.open(f.pairing.binding.environmentId),
      attached = await client.attach(tab.id)
    try {
      await attached.message('ready')
      attached.credit(8192)
      attached.write("printf 'reverse-%s\\n' working\r")
      await until(
        () => attached.output(),
        (s) => s.includes('reverse-working'),
        'reverse WS terminal',
      )
    } finally {
      attached.close()
      await client.request('DELETE', '/' + tab.id)
    }
  },
)
