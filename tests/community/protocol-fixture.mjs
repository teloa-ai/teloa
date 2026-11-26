import assert from 'node:assert/strict'
import { generateKeyPairSync } from 'node:crypto'
import { once } from 'node:events'
import { mkdtemp, rm } from 'node:fs/promises'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { startFixtureDatabase } from './database-fixture.mjs'
import { createPlatform } from '../../packages/teloa/platform/lib/index.js'
import { NodeJournal } from '../../packages/teloa/node/lib/index.js'
import { publicIdentity, controlPath } from '../../packages/teloa/protocol/lib/node/index.js'

export async function stopFixtureDatabase(database) {
  for (let attempt = 1; ; attempt++) {
    try {
      await database.stop({ timeout: 5 })
      return
    } catch (error) {
      if (error.statusCode === 404) return
      // Docker can acknowledge stop while the same container is still finishing its exit.
      if (
        attempt >= 3 ||
        error.statusCode !== 409 ||
        !error.message.includes('container is running')
      )
        throw error
      await delay(250 * attempt)
    }
  }
}

export async function protocolFixture(
  t,
  { catalog, pairAssistant = true, toolAssessmentFile, manualFeedback } = {},
) {
  const dir = await mkdtemp(join(tmpdir(), 'teloa-protocol-'))
  const journal = new NodeJournal(join(dir, 'node.sqlite'))
  let database, ctx, server
  let cleanup = async () => {}
  t.after(async () => {
    try {
      await cleanup()
    } finally {
      ctx?.nodes.closeConnections()
      if (server) {
        server.closeAllConnections()
        await new Promise((done) => server.close(done))
      }
      if (ctx) await ctx.stop()
      journal.close()
      try {
        if (database) await stopFixtureDatabase(database)
      } finally {
        await rm(dir, { recursive: true, force: true })
      }
    }
  })
  database = await startFixtureDatabase()
  ctx = await createPlatform({
    catalog,
    manualFeedback,
    toolAssessmentFile,
    connectionString: database.getConnectionUri(),
    nodeSigningKey: generateKeyPairSync('ed25519').privateKey,
    contentDirectory: join(dir, 'sealed'),
    credentialMasterFile: join(dir, 'credential-master.key'),
  })
  server = createServer((req, res) => void ctx.http.handle(req, res))
  ctx.http.attachUpgrades(server)
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const base = 'http://127.0.0.1:' + server.address().port
  const endpoint = base.replace('http:', 'ws:') + controlPath
  let cookie = ''
  const api = (method, path, data, session = cookie) =>
    fetch(base + path, {
      method,
      headers: { cookie: session, 'content-type': 'application/json' },
      ...(data === undefined ? {} : { body: JSON.stringify(data) }),
    })
  const json = async (method, path, data) => {
    const response = await api(method, path, data)
    assert.equal(response.status, 200)
    return response.json()
  }
  const setup = await api('POST', '/api/session/initialize', {
    password: 'synthetic owner',
    setupCode: await ctx.identity.createSetupCode(),
  })
  assert.equal(setup.status, 200)
  cookie = setup.headers.get('set-cookie').split(';')[0]
  const pairing = pairAssistant
    ? await json('POST', '/api/nodes', { nodeKey: publicIdentity(journal.key) })
    : null
  return {
    dir,
    journal,
    ctx,
    endpoint,
    base,
    api,
    json,
    pairing,
    /** Keep one real response pending so a test can observe the client closing its connection. */
    holdNextResponse(method, path) {
      const ready = Promise.withResolvers(),
        gate = Promise.withResolvers()
      let cancelled = false
      const intercept = (request, response) => {
        if (request.method !== method || request.url !== path) return
        server.off('request', intercept)
        // A streamed Content-Length response can finish in the browser before end() is called.
        response.cork()
        void gate.promise.then(() => {
          if (!response.destroyed) response.uncork()
        })
        const writeHead = response.writeHead
        response.writeHead = function (...args) {
          const result = writeHead.apply(this, args)
          // The stream may be waiting for drain before it can reach end().
          ready.resolve(this.statusCode)
          return result
        }
        response.once('close', () => {
          cancelled = !response.writableFinished
        })
        const end = response.end
        response.end = function (...args) {
          ready.resolve(response.statusCode)
          void gate.promise.then(() => {
            if (!response.destroyed) end.apply(response, args)
          })
          return response
        }
      }
      server.prependListener('request', intercept)
      return {
        received: ready.promise,
        wasCancelled: () => cancelled,
        release: () => {
          server.off('request', intercept)
          gate.resolve()
        },
      }
    },
    /** Close a committed JSON response after one byte so the browser cannot replay it as an unopened connection. */
    dropNextResponse(method, path) {
      return new Promise((resolve) => {
        const intercept = (request, response) => {
          if (request.method !== method || request.url !== path) return
          server.off('request', intercept)
          const end = response.end
          response.end = function (...args) {
            resolve(response.statusCode)
            if (response.statusCode !== 200) return end.apply(this, args)
            const body = Buffer.from(args[0])
            this.setHeader('content-length', body.length)
            this.setHeader('connection', 'close')
            return end.call(this, body.subarray(0, 1))
          }
        }
        server.prependListener('request', intercept)
      })
    },
    closePeers(cb) {
      cleanup = cb
    },
  }
}
