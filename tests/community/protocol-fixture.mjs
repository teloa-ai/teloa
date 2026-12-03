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

/** Pause real HTTP responses while allowing the platform to finish its permission checks. */
export function holdResponses(server, method, path, allSuccessful) {
  const ready = Promise.withResolvers(),
    gate = Promise.withResolvers()
  let cancelled = 0
  let held = 0
  const intercept = (request, response) => {
    if (request.method !== method || request.url !== path) return
    if (!allSuccessful) server.off('request', intercept)
    let pending = false
    function hold(status) {
      if (allSuccessful && (status < 200 || status >= 300)) return false
      if (!pending) {
        pending = true
        held++
        // The stream may wait for drain before it reaches end(). Hold the bytes before headers are sent.
        response.cork()
        void gate.promise.then(() => {
          if (!response.destroyed) response.uncork()
        })
        const recordClose = () => {
          if (!response.writableFinished) cancelled++
        }
        if (response.closed) recordClose()
        else response.once('close', recordClose)
        ready.resolve(status)
      }
      return true
    }
    const writeHead = response.writeHead
    response.writeHead = function (...args) {
      hold(args[0])
      return writeHead.apply(this, args)
    }
    const end = response.end
    response.end = function (...args) {
      if (!hold(response.statusCode)) return end.apply(this, args)
      void gate.promise.then(() => {
        if (!response.destroyed) end.apply(response, args)
      })
      return response
    }
  }
  server.prependListener('request', intercept)
  return {
    received: ready.promise,
    count: () => held,
    wasCancelled: () => held > 0 && cancelled === held,
    release: () => {
      server.off('request', intercept)
      gate.resolve()
    },
  }
}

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
  {
    catalog,
    pairAssistant = true,
    toolAssessmentFile,
    manualFeedback,
    embeddingOllamaEndpoint,
  } = {},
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
    embeddingOllamaEndpoint,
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
    server,
    dir,
    journal,
    ctx,
    endpoint,
    base,
    api,
    json,
    pairing,
    holdNextResponse: (method, path) => holdResponses(server, method, path, false),
    holdSuccessfulResponses: (method, path) => holdResponses(server, method, path, true),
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
