import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { once } from 'node:events'
import { randomUUID } from 'node:crypto'
import { mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises'
import { createServer } from 'node:https'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'
import { TeloaNode, listenForPlatform } from '../../packages/teloa/node/lib/index.js'
import { terminalWindow } from '../../packages/teloa/protocol/lib/index.js'
import { controlPath } from '../../packages/teloa/protocol/lib/node/index.js'
import { protocolFixture } from './protocol-fixture.mjs'
import { until } from './compose-project.mjs'
import { terminalClient } from './terminal-client.mjs'

const execute = promisify(execFile),
  certs = process.env.TELOA_TEST_WORKING_FILE_TLS
if (!certs) {
  test(
    'both control directions require a trusted certificate and exchange preview and multi-part execution bytes over HTTPS',
    { timeout: 95000 },
    async (t) => {
      const dir = await mkdtemp(join(tmpdir(), 'teloa-preview-tls-'))
      t.after(() => rm(dir, { recursive: true, force: true }))
      const conf = join(dir, 'test.cnf'),
        cert = join(dir, 'test.pem')
      await writeFile(
        conf,
        '[req]\nprompt=no\ndistinguished_name=dn\nx509_extensions=ext\n[dn]\nCN=localhost\n[ext]\nbasicConstraints=critical,CA:TRUE\nsubjectAltName=DNS:localhost,IP:127.0.0.1\n',
      )
      for (const [keyFile, certificateFile] of [
        ['key.pem', 'test.pem'],
        ['untrusted-key.pem', 'untrusted.pem'],
      ]) {
        await execute('openssl', [
          'req',
          '-x509',
          '-newkey',
          'rsa:2048',
          '-nodes',
          '-keyout',
          join(dir, keyFile),
          '-out',
          join(dir, certificateFile),
          '-days',
          '1',
          '-config',
          conf,
        ])
      }
      const env = { ...process.env, NODE_EXTRA_CA_CERTS: cert, TELOA_TEST_WORKING_FILE_TLS: dir }
      delete env.NODE_TEST_CONTEXT
      delete env.NODE_TLS_REJECT_UNAUTHORIZED
      const result = await execute(
        process.execPath,
        ['--test', '--test-reporter=tap', fileURLToPath(import.meta.url)],
        { env, timeout: 80000 },
      ).catch((error) => {
        // node:test writes child assertion failures and timeouts to TAP on stdout.
        if (error.stdout) t.diagnostic(error.stdout)
        throw error
      })
      assert.match(result.stdout, /pass 2/)
    },
  )
} else {
  for (const direction of ['connect', 'listen'])
    test('verified HTTPS file read with Node ' + direction, { timeout: 30000 }, async (t) => {
      let stage = 'starting the platform and database'
      let terminal
      t.after(() => {
        t.diagnostic('TLS check ended while ' + stage)
        if (terminal) {
          const acknowledged = terminal.events.filter((frame) => frame.type === 'ack').length
          t.diagnostic(
            'Terminal input acknowledgements: ' +
              acknowledged +
              ', output bytes: ' +
              terminal.bytes(),
          )
        }
      })
      const f = await protocolFixture(t)
      stage = 'pairing the Node over WSS'
      const { dir, api, json, ctx, journal, pairing, closePeers } = f
      const path = join(await realpath(dir), 'tls-only.txt')
      await writeFile(path, 'verified TLS ' + direction)
      const input = '核对正文📎'.repeat(20000),
        reply = '核对回复📄'.repeat(21000)
      let turns = 0
      const node = new TeloaNode(
        journal,
        pairing,
        async (turn) => {
          assert.ok(turn.text.endsWith(input))
          turns++
          return reply
        },
        undefined,
        { directory: dir, kind: 'server', name: 'tls' },
      )
      const tls = {
        cert: await readFile(join(certs, 'test.pem')),
        key: await readFile(join(certs, 'key.pem')),
      }
      const connection = '/api/nodes/' + pairing.binding.nodeId + '/connection'
      const abort = new AbortController()
      let server, live, listener
      closePeers(async () => {
        abort.abort()
        await live?.catch(() => {})
        await listener?.close()
        await node.stop()
        if (server) {
          server.closeAllConnections()
          await new Promise((done) => server.close(done))
        }
      })
      stage = 'rejecting the untrusted certificate without a plaintext retry'
      const untrusted = createServer({
        cert: await readFile(join(certs, 'untrusted.pem')),
        key: await readFile(join(certs, 'untrusted-key.pem')),
      })
      const rejected = []
      let upgrades = 0
      untrusted.on('tlsClientError', (error) => rejected.push(error.code))
      untrusted.on('upgrade', (_request, socket) => {
        upgrades++
        socket.destroy()
      })
      untrusted.listen(0, '127.0.0.1')
      await once(untrusted, 'listening')
      const endpoint = 'wss://127.0.0.1:' + untrusted.address().port + controlPath
      try {
        if (direction === 'connect') {
          await assert.rejects(node.connect(endpoint, undefined, abort.signal), {
            code: 'DEPTH_ZERO_SELF_SIGNED_CERT',
          })
        } else {
          assert.equal((await json('PUT', connection, { endpoint })).endpoint, endpoint)
          await until(
            () => rejected.length,
            (count) => count >= 2,
            'two rejected TLS connections before switching endpoints',
            14000,
          )
        }
        assert.equal(upgrades, 0)
        assert.ok(!rejected.includes('ERR_SSL_HTTP_REQUEST'))
        assert.ok(!(await json('GET', '/api/nodes')).nodes.some((n) => n.online))
      } finally {
        if (direction === 'listen') await json('PUT', connection, { endpoint: null })
        untrusted.closeAllConnections()
        await new Promise((done) => untrusted.close(done))
      }
      stage = 'pairing the Node over WSS'
      server = createServer(tls, (req, res) => void ctx.http.handle(req, res))
      ctx.http.attachUpgrades(server)
      server.listen(0, '127.0.0.1')
      await once(server, 'listening')
      const connect = async () => {
        const ready = Promise.withResolvers()
        live = node.connect(
          'wss://127.0.0.1:' + server.address().port + controlPath,
          ready.resolve,
          abort.signal,
        )
        await Promise.race([live, ready.promise])
      }
      if (direction === 'connect') await connect()
      else {
        listener = await listenForPlatform(node, new URL('wss://127.0.0.1:0' + controlPath), {
          tls,
        })
        await json('PUT', connection, { endpoint: listener.endpoint.href })
      }
      await until(
        () => json('GET', '/api/nodes'),
        (r) => r.nodes.some((n) => n.online),
        'TLS authenticated pairing',
      )
      stage = 'reading the selected file over HTTPS'
      const r = await api(
        'GET',
        '/api/environments/' +
          pairing.binding.environmentId +
          '/file?' +
          new URLSearchParams({ path }),
      )
      assert.equal(r.status, 200)
      assert.equal(await r.text(), 'verified TLS ' + direction)
      stage = 'exchanging the multipart prompt and reply'
      const chat = await json('POST', '/conversations/assistant'),
        parent = '/conversations/' + chat.id
      const run = await json('POST', parent + '/messages', { requestId: randomUUID(), text: input })
      await until(
        () => json('GET', '/executions/' + run.executionId),
        (r) => r.state === 'completed',
        'fixed reply via TLS file parts',
      )
      const history = await json('GET', parent + '/messages')
      assert.equal(history.messages.find((m) => m.id === run.replyMessageId)?.body, reply)
      assert.equal(turns, 1)
      stage = 'opening the terminal over WSS'
      const client = await terminalClient(f, parent),
        tab = await client.open(pairing.binding.environmentId)
      const marker = 'verified-terminal-' + direction
      // Printable blocks let us compare the stream across PTYs with different newline handling.
      const transcript = Array.from(
        { length: 1024 },
        (_, line) => line + ' ' + '0123456789abcdef'.repeat(6),
      )
        .concat(marker)
        .join('|')
      assert.equal(await realpath(tab.directory), await realpath(dir))
      await writeFile(join(dir, 'terminal-output.txt'), transcript)
      terminal = await client.attach(tab.id, {
        base: 'https://127.0.0.1:' + server.address().port,
      })
      try {
        assert.equal((await terminal.message('ready')).writable, true)
        terminal.credit(terminalWindow)
        terminal.write('cat terminal-output.txt\r')
        stage = 'confirming the terminal input'
        await terminal.message('ack', (frame) => frame.sequence === 1)
        stage = 'consuming the first terminal window'
        const consumed = await until(
          () => terminal.bytes(),
          (n) => n >= terminalWindow,
          stage,
        )
        assert.equal(consumed, terminalWindow)
        assert.ok(!terminal.output().includes(marker))
        stage = 'receiving the remaining terminal output'
        terminal.ws.on('message', (data, binary) => {
          if (binary) terminal.credit(data.length)
        })
        terminal.credit(consumed)
        const received = await until(
          () => terminal.output(),
          (output) => output.includes(marker),
          stage,
        )
        assert.ok(
          received.includes(transcript),
          'the numbered blocks must arrive intact and in order',
        )
      } finally {
        terminal.close()
        await client.request('DELETE', '/' + tab.id)
      }
      if (direction === 'connect') {
        stage = 'rejecting a pending directory read on disconnect'
        const nodeId = pairing.binding.nodeId
        const query = { path: null, after: null, entries: true }
        const rejected = assert.rejects(ctx.nodes.readDirectory(nodeId, query), {
          status: 503,
          message: 'node_offline',
        })
        ctx.nodes.closeConnections()
        await rejected
        await live
        stage = 'reading the directory again after reconnection'
        await connect()
        const directory = await ctx.nodes.readDirectory(nodeId, query)
        assert.ok(directory.entries.some((entry) => entry.name === 'tls-only.txt'))
      }
      stage = 'closing the fixture after all checks passed'
    })
}
