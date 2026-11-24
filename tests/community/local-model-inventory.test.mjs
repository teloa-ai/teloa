import assert from 'node:assert/strict'
import { once } from 'node:events'
import { createServer } from 'node:http'
import { randomUUID } from 'node:crypto'
import { resolve } from 'node:path'
import { test } from 'node:test'
import { firefox } from 'playwright'
import { pairedEnvironments } from './conversation-environment-fixture.mjs'
import { workbenchPlugin } from '../../packages/teloa/platform/lib/domains/workbench/index.js'

async function modelService(t, prefix, count = 1) {
  const calls = [],
    digest = 'a'.repeat(64)
  const models = Array.from({ length: count }, (_, i) => ({
    name: prefix + '-' + String(i + 1).padStart(2, '0'),
    size: 4096,
    digest,
    details: { parameter_size: '2B', quantization_level: 'Q4' },
  }))
  let pending = null,
    ps = 200,
    redirect = null
  const server = createServer(async (req, res) => {
    calls.push({
      method: req.method,
      path: req.url,
      authorization: req.headers.authorization ?? null,
    })
    if (pending && req.url === '/api/tags') {
      const gate = pending
      pending = null
      gate.started.resolve()
      await gate.finish.promise
    }
    if (redirect) {
      res.writeHead(302, { Location: redirect })
      res.end()
      return
    }
    const status = req.url === '/api/ps' ? ps : 200
    res.writeHead(status, { 'Content-Type': 'application/json' })
    res.end(
      JSON.stringify(
        req.url === '/api/version'
          ? { version: '0.15.1' }
          : req.url === '/api/tags'
            ? { models: models.toReversed() }
            : { models: [{ name: models[0].name, digest, context_length: 8192 }] },
      ),
    )
  })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  t.after(async () => {
    server.closeAllConnections()
    await new Promise((done) => server.close(done))
  })
  return {
    calls,
    url: 'http://127.0.0.1:' + server.address().port,
    hold() {
      const value = { started: Promise.withResolvers(), finish: Promise.withResolvers() }
      pending = value
      return value
    },
    ps(status) {
      ps = status
    },
    redirect(url) {
      redirect = url
    },
  }
}
const paths = (peer) => {
  const root = '/api/environments/' + peer.id
  return { source: root + '/local-model-source', list: root + '/local-models' }
}
test(
  'paired Nodes read only their configured Ollama origin; revisions, disconnects and grants gate every result',
  { timeout: 95000 },
  async (t) => {
    const f = await pairedEnvironments(t),
      a = await modelService(t, 'local', 26),
      b = await modelService(t, 'remote')
    const x = paths(f.personal),
      y = paths(f.container)
    assert.equal((await f.api('GET', x.source, undefined, '')).status, 401)
    assert.equal(
      (await f.api('GET', '/api/environments/' + randomUUID() + '/local-model-source')).status,
      404,
    )
    assert.deepEqual(await f.json('GET', x.source), {
      address: 'http://127.0.0.1:11434',
      revision: 0,
      custom: false,
    })
    for (const address of [
      'file:///tmp/bad',
      a.url + '/api/tags',
      a.url + '?token=value',
      'http://user@localhost:11434',
    ])
      assert.equal((await f.api('PUT', x.source, { address, expectedRevision: 0 })).status, 422)
    const change = { address: a.url, expectedRevision: 0 }
    const [s1, s2] = await Promise.all([
      f.json('PUT', x.source, change),
      f.json('PUT', x.source, change),
    ])
    assert.deepEqual(s1, s2)
    assert.equal(s2.revision, 1)
    assert.equal(
      (await f.json('PUT', y.source, { address: b.url, expectedRevision: 0 })).revision,
      1,
    )
    assert.deepEqual(a.calls, [])
    assert.deepEqual(b.calls, [])
    const first = await f.json('GET', x.list + '?revision=1')
    assert.ok(first.nodeMemory.bytes > 0)
    assert.equal(first.models.length, 24)
    assert.equal(first.next, 'local-24')
    assert.equal(first.models[0].contextLength, 8192)
    assert.equal(first.models[0].loaded, true)
    assert.equal(first.models[1].loaded, false)
    const next = await f.json('GET', x.list + '?revision=1&after=' + first.next)
    assert.deepEqual(
      next.models.map((row) => row.name),
      ['local-25', 'local-26'],
    )
    assert.equal(next.next, null)
    assert.deepEqual(b.calls, [])
    b.ps(404)
    assert.equal((await f.json('GET', y.list + '?revision=1')).models[0].loaded, null)
    assert.equal(
      (await f.api('PUT', x.source, { address: b.url, expectedRevision: 0 })).status,
      409,
    )
    const held = a.hold(),
      late = f.api('GET', x.list + '?revision=1')
    await held.started.promise
    await f.json('PUT', x.source, { address: b.url, expectedRevision: 1 })
    held.finish.resolve()
    const changed = await late
    assert.equal(changed.status, 409)
    assert.equal((await changed.json()).error, 'model_source_changed')
    assert.equal((await f.api('GET', x.list + '?revision=1')).status, 409)
    b.redirect(a.url + '/unrelated')
    const invalid = await f.api('GET', x.list + '?revision=2')
    assert.equal(invalid.status, 502)
    assert.equal((await invalid.json()).error, 'invalid_model_inventory')
    assert.ok(!a.calls.some((row) => row.path === '/unrelated'))
    assert.ok(
      [...a.calls, ...b.calls].every((row) => row.method === 'GET' && row.authorization === null),
    )
    await f.container.stop()
    assert.equal((await f.json('GET', y.source)).address, b.url)
    assert.equal((await f.api('GET', y.list + '?revision=1')).status, 503)
    await f.json('DELETE', '/api/nodes/' + f.container.nodeId)
    assert.equal((await f.api('GET', y.source)).status, 404)
  },
)

test(
  'model settings follow the selected Node, page the real inventory and keep the saved address available offline',
  { timeout: 100000 },
  async (t) => {
    const f = await pairedEnvironments(t),
      personal = await modelService(t, 'personal', 26),
      other = await modelService(t, 'other')
    await f.json('PUT', paths(f.personal).source, { address: personal.url, expectedRevision: 0 })
    await f.json('PUT', paths(f.container).source, { address: other.url, expectedRevision: 0 })
    f.ctx.plugin(workbenchPlugin, { directory: resolve('packages/teloa/workbench/dist') })
    await f.ctx.lifecycle.flush()
    const browser = await firefox.launch()
    t.after(() => browser.close())
    const page = await browser.newPage({ locale: 'zh-CN', viewport: { width: 390, height: 810 } })
    assert.ok(
      (
        await page.request.post(f.base + '/api/session/login', {
          data: { password: 'synthetic owner' },
        })
      ).ok(),
    )
    const external = [],
      errors = []
    page.on('request', (r) => {
      if (new URL(r.url()).origin !== new URL(f.base).origin) external.push(r.url())
    })
    page.on('pageerror', (e) => errors.push(e.message))
    await page.goto(f.base + '/#settings?section=models')
    await page.locator('#settings-entry-teloa-local-models').click()
    const pane = page.getByRole('region', { name: '本地模型', exact: true }),
      picker = page.getByRole('combobox', { name: '执行环境', exact: true })
    await pane.getByText('personal-01', { exact: true }).waitFor()
    await pane.getByText(/当前上下文 8,192/).waitFor()
    await page.getByRole('button', { name: '下一页', exact: true }).click()
    await pane.getByText('personal-26', { exact: true }).waitFor()
    assert.equal(await pane.getByText('personal-01', { exact: true }).count(), 0)
    await page.getByRole('button', { name: '上一页', exact: true }).click()
    await pane.getByText('personal-01', { exact: true }).waitFor()
    const held = personal.hold()
    await pane.getByRole('button', { name: '刷新', exact: true }).click()
    await held.started.promise
    await picker.selectOption(f.container.id)
    await pane.getByText('other-01', { exact: true }).waitFor()
    held.finish.resolve()
    assert.equal(await pane.getByText('personal-01', { exact: true }).count(), 0)
    await pane.getByText('自定义地址（高级）', { exact: true }).click()
    const address = pane.getByRole('textbox', { name: 'Ollama 地址' })
    assert.equal(await address.inputValue(), other.url)
    await address.fill(personal.url)
    await pane.getByRole('button', { name: '保存', exact: true }).click()
    await pane.getByText('personal-01', { exact: true }).waitFor()
    assert.equal((await f.json('GET', paths(f.container).source)).revision, 2)
    await f.container.stop()
    await pane.getByRole('alert').filter({ hasText: '离线' }).waitFor()
    assert.equal(await pane.getByText('personal-01', { exact: true }).count(), 0)
    await pane.getByText('自定义地址（高级）', { exact: true }).click()
    assert.equal(await address.inputValue(), personal.url)
    assert.deepEqual(external, [])
    assert.deepEqual(errors, [])
  },
)
