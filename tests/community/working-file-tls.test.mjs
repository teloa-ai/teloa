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
import { controlPath } from '../../packages/teloa/protocol/lib/node/index.js'
import { protocolFixture } from './protocol-fixture.mjs'
import { until } from './compose-project.mjs'
import { terminalClient } from './terminal-client.mjs'

const execute = promisify(execFile),
  certs = process.env.TELOA_TEST_WORKING_FILE_TLS
if (!certs) {
  test(
    'both control directions verify TLS and exchange preview and multi-part execution bytes over HTTPS',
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
      await execute('openssl', [
        'req',
        '-x509',
        '-newkey',
        'rsa:2048',
        '-nodes',
        '-keyout',
        join(dir, 'key.pem'),
        '-out',
        cert,
        '-days',
        '1',
        '-config',
        conf,
      ])
      const env = { ...process.env, NODE_EXTRA_CA_CERTS: cert, TELOA_TEST_WORKING_FILE_TLS: dir }
      delete env.NODE_TEST_CONTEXT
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
      t.after(() => t.diagnostic('TLS check ended while ' + stage))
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
      server = createServer(tls, (req, res) => void ctx.http.handle(req, res))
      ctx.http.attachUpgrades(server)
      server.listen(0, '127.0.0.1')
      await once(server, 'listening')
      if (direction === 'connect') {
        const ready = Promise.withResolvers()
        live = node.connect(
          'wss://127.0.0.1:' + server.address().port + controlPath,
          ready.resolve,
          abort.signal,
        )
        await Promise.race([live, ready.promise])
      } else {
        listener = await listenForPlatform(node, new URL('wss://127.0.0.1:0' + controlPath), {
          tls,
        })
        await json('PUT', '/api/nodes/' + pairing.binding.nodeId + '/connection', {
          endpoint: listener.endpoint.href,
        })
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
      const liveTerminal = await client.attach(tab.id, {
        base: 'https://127.0.0.1:' + server.address().port,
      })
      try {
        await liveTerminal.message('ready')
        stage = 'waiting for the terminal output'
        liveTerminal.credit(65536)
        liveTerminal.write("printf 'verified-%s\\n' terminal\r")
        await until(
          () => liveTerminal.output(),
          (s) => s.includes('verified-terminal'),
          'WSS human terminal with Node ' + direction,
        )
      } finally {
        liveTerminal.close()
        await client.request('DELETE', '/' + tab.id)
      }
      stage = 'closing the fixture after all checks passed'
    })
}
