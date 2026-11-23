import assert from 'node:assert/strict'
import { generateKeyPairSync, randomBytes, randomUUID } from 'node:crypto'
import { once } from 'node:events'
import { createRequire } from 'node:module'
import { realpath, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { test } from 'node:test'
import { TeloaNode, listenForPlatform } from '../../packages/teloa/node/lib/index.js'
import {
  chatCapability,
  connectionNonce,
  controlPath,
  encodeControl,
  parseFileInfo,
  publicIdentity,
  sha256,
  fileInfoHeader,
  requestProof,
  workingFilePath,
  workingFileCapability,
} from '../../packages/teloa/protocol/lib/node/index.js'
import { pairedEnvironments } from './conversation-environment-fixture.mjs'
import { protocolFixture } from './protocol-fixture.mjs'
import { until } from './compose-project.mjs'
import { openPeer } from './scripted-node.mjs'

function fileUrl(id, path, query = {}) {
  return '/api/environments/' + id + '/file?' + new URLSearchParams({ path, ...query })
}
test(
  'a browser reads bounded bytes from the paired environment over HTTP and detects replacement between parts',
  { timeout: 65000 },
  async (t) => {
    const { personal, container, root, api, json, turns, ctx } = await pairedEnvironments(t)
    const bytes = randomBytes(151000),
      file = join(personal.project, 'fixture.bin')
    await writeFile(file, bytes)
    const uri = fileUrl(personal.id, file)
    assert.equal((await api('GET', uri, undefined, '')).status, 401)
    const r = await api('GET', uri)
    assert.equal(r.status, 200)
    assert.equal(r.headers.get('cache-control'), 'no-store')
    assert.match(r.headers.get('content-disposition'), /attachment/)
    const info = parseFileInfo(r.headers.get('x-teloa-file-info'))
    assert.equal(info.bytes, bytes.length)
    assert.equal(info.length, 128 * 1024)
    assert.equal(info.digest, sha256(bytes.subarray(0, info.length)))
    const first = Buffer.from(await r.arrayBuffer())
    const extra = await api(
      'GET',
      fileUrl(personal.id, file, { offset: String(first.length), version: info.version }),
    )
    assert.equal(extra.status, 200)
    assert.deepEqual(Buffer.concat([first, Buffer.from(await extra.arrayBuffer())]), bytes)
    const download = await api(
      'GET',
      fileUrl(personal.id, file, { download: '1', version: info.version }),
    )
    assert.equal(download.status, 200)
    assert.equal(download.headers.get('content-length'), String(bytes.length))
    assert.deepEqual(Buffer.from(await download.arrayBuffer()), bytes)
    assert.equal((await api('GET', fileUrl(personal.id, file, { download: '1' }))).status, 422)
    assert.equal(
      (await api('GET', fileUrl(personal.id, file, { offset: String(bytes.length + 1) }))).status,
      416,
    )
    await writeFile(file, randomBytes(bytes.length))
    assert.equal(
      (await api('GET', fileUrl(personal.id, file, { version: info.version }))).status,
      409,
    )
    assert.equal((await api('GET', fileUrl(personal.id, personal.project))).status, 404)
    assert.equal(
      (await api('GET', fileUrl(personal.id, join(personal.project, 'missing')))).status,
      404,
    )
    await json('POST', root + '/context', {
      requestId: randomUUID(),
      expectedRevision: 0,
      change: { kind: 'environment', environmentId: container.id },
    })
    assert.equal(
      await (await api('GET', fileUrl(personal.id, join(personal.project, 'marker.txt')))).text(),
      'personal project',
    )
    assert.equal(
      await (await api('GET', fileUrl(container.id, join(container.project, 'marker.txt')))).text(),
      'container project',
    )
    assert.equal(
      (await ctx.database.pool.query('SELECT count(*)::int AS n FROM execution_files')).rows[0].n,
      0,
    )
    assert.equal(turns.length, 0)
    await json('DELETE', '/api/nodes/' + personal.nodeId)
    assert.equal((await api('GET', uri)).status, 404)
  },
)

test(
  'a platform-initiated control connection pulls a bounded file from the exact paired Node without a return HTTP route',
  { timeout: 65000 },
  async (t) => {
    const { json, api, dir, journal, pairing, closePeers } = await protocolFixture(t)
    const workspace = await realpath(dir),
      file = join(workspace, 'reverse.txt')
    await writeFile(file, 'paired reverse file')
    const node = new TeloaNode(
      journal,
      pairing,
      async () => {
        throw Error('Preview must not start the model')
      },
      undefined,
      { kind: 'server', name: 'reverse', directory: workspace },
    )
    const listener = await listenForPlatform(node, new URL('ws://127.0.0.1:0' + controlPath))
    closePeers(async () => {
      await listener.close()
      await node.stop()
    })
    const config = '/api/nodes/' + pairing.binding.nodeId + '/connection'
    assert.equal((await api('PUT', config, { endpoint: 'ws://127.0.0.1:80/another' })).status, 422)
    assert.equal((await api('PUT', config, { endpoint: listener.endpoint.href }, '')).status, 401)
    await json('PUT', config, { endpoint: listener.endpoint.href })
    await until(
      () => json('GET', '/api/nodes'),
      (r) => r.nodes.some((n) => n.online && n.nodeId === pairing.binding.nodeId),
      'authenticated reverse connection',
    )
    const result = await api('GET', fileUrl(pairing.binding.environmentId, file))
    assert.equal(result.status, 200)
    assert.equal(await result.text(), 'paired reverse file')
    const direct = new URL(
      workingFilePath(randomUUID()),
      listener.endpoint.origin.replace(/^ws/, 'http'),
    )
    assert.equal((await fetch(direct)).status, 403)
    await json('PUT', config, { endpoint: null })
    await until(
      () => json('GET', '/api/nodes'),
      (r) => r.nodes.every((n) => !n.online),
      'closed owner-removed outbound address',
    )
    assert.equal((await api('GET', fileUrl(pairing.binding.environmentId, file))).status, 503)
  },
)

test(
  'signed working-file reads reject a forged header, corrupted bytes and a response arriving after revocation',
  { timeout: 65000 },
  async (t) => {
    const { api, json, base, journal, pairing, endpoint, closePeers } = await protocolFixture(t)
    const peer = await openPeer(endpoint, pairing, journal.key, {
      capabilities: [chatCapability, workingFileCapability],
    })
    closePeers(() => peer.stop())
    const uri = fileUrl(pairing.binding.environmentId, '/fixture.txt', { limit: '3' }),
      bytes = Buffer.from('abc')
    async function open() {
      const response = api('GET', uri)
      const cmd = await peer.receive('readWorkingFile')
      const path = workingFilePath(cmd.id)
      const header = fileInfoHeader({
        path: '/fixture.txt',
        version: sha256('v1'),
        bytes: 3,
        length: 3,
        offset: 0,
        digest: sha256(bytes),
      })
      const upload = (content, proof) =>
        fetch(base + path, {
          method: 'PUT',
          headers: {
            'content-type': 'application/octet-stream',
            'x-teloa-file-info': header,
            'x-teloa-proof': proof,
          },
          body: content,
        })
      return {
        response,
        upload,
        proof: requestProof(journal.key, cmd.id, 'PUT', path, sha256(header)),
      }
    }
    const a = await open()
    assert.equal((await a.upload(bytes, 'unverified')).status, 403)
    assert.equal((await a.upload(Buffer.from('zzz'), a.proof)).status, 422)
    assert.equal((await a.response).status, 422)
    const b = await open()
    await json('DELETE', '/api/nodes/' + pairing.binding.nodeId)
    assert.ok([403, 404, 503].includes((await b.response).status))
    assert.equal((await b.upload(bytes, b.proof)).status, 403)
  },
)

test(
  'a reverse connection refuses even another enrolled Node at the configured address',
  { timeout: 35000 },
  async (t) => {
    const { api, json, pairing } = await protocolFixture(t)
    const other = await json('POST', '/api/nodes', {
      nodeKey: publicIdentity(generateKeyPairSync('ed25519').privateKey),
    })
    const require = createRequire(
      new URL('../../packages/teloa/node/package.json', import.meta.url),
    )
    const { WebSocketServer } = require('ws')
    const server = new WebSocketServer({ host: '127.0.0.1', port: 0, path: controlPath })
    await once(server, 'listening')
    const closed = Promise.withResolvers()
    server.on('connection', (socket) => {
      socket.on('close', (code, reason) => closed.resolve({ code, reason: reason.toString() }))
      socket.send(
        encodeControl({
          type: 'hello',
          nodeId: other.binding.nodeId,
          nonce: connectionNonce(),
          versions: [1],
          capabilities: [chatCapability, workingFileCapability],
        }),
      )
    })
    t.after(
      () =>
        new Promise((done) => {
          for (const socket of server.clients) socket.terminate()
          server.close(done)
        }),
    )
    const config = '/api/nodes/' + pairing.binding.nodeId + '/connection'
    await json('PUT', config, { endpoint: 'ws://127.0.0.1:' + server.address().port + controlPath })
    assert.deepEqual(await closed.promise, { code: 1008, reason: 'unexpected_node_identity' })
    assert.equal(
      (await json('GET', '/api/nodes')).nodes.some((n) => n.online),
      false,
    )
    assert.equal((await api('GET', fileUrl(pairing.binding.environmentId, '/fixture'))).status, 503)
    await json('PUT', config, { endpoint: null })
  },
)
