import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { once } from 'node:events'
import { createServer } from 'node:http'
import { test } from 'node:test'
import { resolve } from 'node:path'
import { firefox } from 'playwright'
import { workbenchPlugin } from '../../packages/teloa/platform/lib/domains/workbench/index.js'
import { setTimeout as delay } from 'node:timers/promises'
import { captureRetrievalPreparation } from '../../packages/teloa/protocol/lib/index.js'
import { protocolFixture } from './protocol-fixture.mjs'
import { recordTeam, activateTeamEmployee } from './business-fixture.mjs'

const modelName = 'embeddinggemma-2:latest'
const gemma = 'embeddinggemma-2',
  qwen = 'qwen3-embedding-0.6b',
  path = '/api/settings/retrieval-model'
async function waitFor(read, match) {
  for (let n = 0; n < 140; n++) {
    const value = await read()
    if (match(value)) return value
    await delay(70)
  }
  assert.fail('Embedding operation did not reach the expected state')
}
test(
  'platform-local embedding preparation, shared choice, scoped semantic excerpts and keyword fallback',
  { timeout: 90000 },
  async (t) => {
    const calls = [],
      digest = 'sha256:969600645b5240cbf78f46456c819f38bea9f59c3e34a2993a0ae54334e3db04'
    let installed = false,
      holdPull = true,
      unavailable = false
    const host = createServer(async (req, res) => {
      const chunks = []
      for await (const chunk of req) chunks.push(chunk)
      const body = chunks.length ? JSON.parse(Buffer.concat(chunks).toString()) : {}
      calls.push({ path: req.url, body })
      const send = (x) => {
        res.setHeader('Content-Type', 'application/json')
        res.end(JSON.stringify(x))
      }
      if (req.url === '/api/tags')
        return send({ models: installed ? [{ name: modelName, digest }] : [] })
      if (req.url === '/api/version') return send({ version: '0.40.0' })
      if (req.url === '/api/pull') {
        res.setHeader('Content-Type', 'application/x-ndjson')
        res.write(JSON.stringify({ digest, total: 1024, completed: 512 }) + '\n')
        if (holdPull) return
        installed = true
        return res.end('{"status":"success"}\n')
      }
      if (req.url === '/api/embed' && !unavailable) {
        const embeddings = body.input.map((text) => {
          const vector = Array(768).fill(0)
          vector[/失火|烈焰/.test(text) ? 0 : 1] = 1
          return vector
        })
        return send({ model: modelName, embeddings })
      }
      res.writeHead(503).end()
    })
    host.listen(0, '127.0.0.1')
    await once(host, 'listening')
    t.after(() => {
      host.closeAllConnections()
      return new Promise((done) => host.close(done))
    })
    const f = await protocolFixture(t, {
      pairAssistant: false,
      embeddingOllamaEndpoint: 'http://127.0.0.1:' + host.address().port,
    })
    assert.equal((await f.api('GET', path, undefined, '')).status, 401)
    const status = (id) => f.json('GET', path + '?provider=' + id)
    const first = await status(qwen)
    assert.equal(first.provider.variant, 'fp32')
    assert.ok(first.provider.preparationDetails.files.every((f) => f.sha256.length === 64))
    assert.equal(first.provider.preparationDetails.downloadSources.length, 2)
    const row = (
      await waitFor(
        () => status(gemma),
        (s) => s.provider.preparation.phase === 'unprepared',
      )
    ).provider
    assert.equal(
      calls.some((c) => c.path === '/api/pull' || c.path === '/api/embed'),
      false,
    )
    const expected = captureRetrievalPreparation(row)
    assert.equal(
      (
        await f.api('POST', path + '/prepare', {
          provider: gemma,
          expected: { ...expected, profileHash: '0'.repeat(64) },
        })
      ).status,
      409,
    )
    assert.equal(
      (await f.api('POST', path + '/prepare', { provider: gemma, expected, source: 'hf-mirror' }))
        .status,
      422,
    )
    assert.equal(
      (await f.api('PUT', path + '/selection', { provider: gemma, profileHash: row.profileHash }))
        .status,
      409,
    )
    await f.json('POST', path + '/prepare', { provider: gemma, expected })
    await waitFor(
      () => status(gemma),
      (s) =>
        s.provider.preparation.phase === 'downloading' &&
        s.provider.preparation.completedBytes === 512,
    )
    assert.equal(
      (await f.json('POST', path + '/cancel', { provider: gemma })).provider.preparation.phase,
      'cancelled',
    )
    holdPull = false
    await f.json('POST', path + '/prepare', { provider: gemma, expected })
    await waitFor(
      () => status(gemma),
      (s) => s.provider.preparation.phase === 'ready',
    )
    assert.ok(calls.some((c) => c.path === '/api/embed'))
    const team = await recordTeam(f.json, '语义检索组'),
      root = '/api/teams/' + team.id + '/materials'
    const { employee, peer } = await activateTeamEmployee(f.json, team, f.endpoint)
    f.closePeers(() => peer.stop())
    assert.equal((await f.api('GET', path + '?asEmployee=' + employee.id)).status, 403)
    const doc = await f.json('POST', '/api/materials', {
      requestId: randomUUID(),
      source: { kind: 'authored' },
      title: '消防指引',
      format: 'text',
      body: '发现烈焰时疏散人员。',
    })
    await f.json('PUT', root + '/' + doc.documentId + '/use', {
      expectedRevision: 0,
      use: { mode: 'follow', searchable: true },
    })
    const grant = (access, expectedRevision) =>
      f.json('PUT', root + '/' + doc.documentId + '/employees/' + employee.id, {
        access,
        expectedRevision,
      })
    await grant('read', 0)
    const search = async (q, mode) =>
      (
        await f.json(
          'GET',
          root +
            '/search?' +
            new URLSearchParams({ q, asEmployee: employee.id, ...(mode ? { mode } : {}) }),
        )
      ).items.filter((hit) => hit.documentId === doc.documentId)
    assert.deepEqual(await search('失火'), [])
    f.ctx.plugin(workbenchPlugin, { directory: resolve('packages/teloa/workbench/dist') })
    await f.ctx.lifecycle.flush()
    const browser = await firefox.launch()
    t.after(() => browser.close())
    const page = await browser.newPage({ locale: 'zh-CN' })
    assert.ok(
      (
        await page.request.post(f.base + '/api/session/login', {
          data: { password: 'synthetic owner' },
        })
      ).ok(),
    )
    await page.goto(f.base + '/#settings?section=models')
    const settings = page.getByRole('region', { name: '检索模型', exact: true })
    const picker = settings.getByRole('combobox', { name: '检索模型' })
    await picker.selectOption(gemma)
    await settings.getByRole('button', { name: '使用此模型' }).click()
    await settings.getByText('当前使用', { exact: true }).waitFor()
    await page.locator('#settings-entry-teloa-local-models').click()
    await settings.getByText('当前使用', { exact: true }).waitFor()
    assert.equal(await picker.inputValue(), gemma)
    assert.equal((await f.json('GET', path)).provider.id, gemma)
    const [hit] = await waitFor(
      () => search('失火'),
      (hits) => hits.length === 1,
    )
    assert.equal(hit.version, 1)
    assert.equal(hit.digest, doc.digest)
    assert.equal(hit.range.start, 0)
    assert.equal(hit.excerpt, '发现烈焰时疏散人员。')
    // Retained vectors from a previous model must never enter the current ranking.
    const alternate = Array(1024).fill(0)
    alternate[1] = 1
    await f.ctx.database.pool.query(
      `INSERT INTO material_passage_embeddings(document_id,version,ordinal,profile_hash,embedding)
       SELECT document_id,version,ordinal,$3,$4::real[] FROM material_passage_embeddings
       WHERE document_id=$1 AND profile_hash=$2`,
      [doc.documentId, row.profileHash, first.provider.profileHash, alternate],
    )
    assert.deepEqual(await search('登机'), [])

    assert.deepEqual(await search('失火', 'keyword'), [])
    await grant('none', 1)
    assert.deepEqual(await search('失火'), [])
    await grant('read', 2)
    unavailable = true
    assert.deepEqual(await search('失火'), [])
    assert.equal((await search('烈焰')).length, 1)
    const cleared = page.waitForResponse(
      (r) =>
        new URL(r.url()).pathname === path + '/selection' &&
        r.request().method() === 'PUT' &&
        r.ok(),
    )
    await settings.getByRole('button', { name: '切换为关键词检索' }).click()
    await cleared
    assert.equal((await status(gemma)).selectedProviderId, undefined)
    assert.deepEqual(await search('失火'), [])
  },
)
