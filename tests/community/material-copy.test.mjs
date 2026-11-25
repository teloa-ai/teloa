import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { mkdir } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { test } from 'node:test'
import { firefox } from 'playwright'
import { workbenchPlugin } from '../../packages/teloa/platform/lib/domains/workbench/index.js'
import { canonicalJson, sha256 } from '../../packages/teloa/protocol/lib/node/index.js'
import { protocolFixture } from './protocol-fixture.mjs'
import { recordTeam } from './business-fixture.mjs'

test('an owner copies one checked original edition and can recover that same independent document after later changes', async (t) => {
  const { api, json } = await protocolFixture(t, { pairAssistant: false })
  const team = await recordTeam(json, '资料团队')
  const first = await json('POST', '/api/materials', {
    requestId: randomUUID(),
    source: { kind: 'file-import', name: 'source.md' },
    title: '第一版',
    body: '# 合成原文',
    format: 'markdown',
  })
  const root = '/api/materials/' + first.documentId
  await json('POST', root + '/versions', {
    requestId: randomUUID(),
    expectedVersion: 1,
    title: '第二版',
    body: '改变后的原文',
    format: 'markdown',
  })
  const source = {
    kind: 'edition-copy',
    documentId: first.documentId,
    version: 1,
    digest: first.digest,
  }
  const command = {
    requestId: randomUUID(),
    source,
    format: 'markdown',
    title: '独立资料',
    body: '单独维护的正文',
  }
  const proof = sha256(canonicalJson({ id: null, input: command }))
  const query = '/api/materials/copies/' + command.requestId + '?proof=' + proof
  assert.deepEqual(await json('GET', query), { state: 'missing' })
  assert.equal((await api('POST', '/api/materials', command, '')).status, 401)
  assert.equal(
    (await api('POST', '/api/materials?asEmployee=' + team.employees[0].id, command)).status,
    403,
  )
  assert.equal(
    (await api('POST', '/api/materials', { ...command, source: { ...source, title: '伪造名称' } }))
      .status,
    422,
  )
  assert.equal(
    (
      await api('POST', '/api/materials', {
        ...command,
        requestId: randomUUID(),
        source: { ...source, digest: 'f'.repeat(64) },
      })
    ).status,
    409,
  )
  const [left, right] = await Promise.all([
    json('POST', '/api/materials', command),
    json('POST', '/api/materials', command),
  ])
  assert.deepEqual(left, right)
  assert.notEqual(left.documentId, first.documentId)
  assert.equal(left.digest, sha256(command.body))
  assert.deepEqual(await json('GET', query), { state: 'received', ...left })
  assert.equal((await api('GET', query + '&asEmployee=' + team.employees[0].id)).status, 403)
  assert.equal((await api('GET', query.replace(proof, '0'.repeat(64)))).status, 409)
  const copyRoot = '/api/materials/' + left.documentId
  const history = await json('GET', copyRoot + '/versions')
  assert.deepEqual(history.source, {
    ...source,
    title: '第一版',
    bytes: Buffer.byteLength('# 合成原文'),
    location: 'source.md',
  })
  assert.equal(history.versions[0].distributable, false)
  assert.equal((await json('GET', copyRoot + '/versions/1')).body, command.body)
  const teamPath = '/api/teams/' + team.id + '/materials/' + left.documentId
  assert.equal((await api('GET', teamPath + '/versions/1')).status, 404)
  await json('PUT', teamPath + '/use', {
    expectedRevision: 0,
    use: { mode: 'fixed', version: 1, searchable: false },
  })
  const shared = await json('GET', teamPath + '/versions/1')
  assert.ok(!JSON.stringify(shared).includes('source.md'))
  assert.equal(shared.body, command.body)
  const edit = await json('POST', teamPath + '/versions', {
    requestId: randomUUID(),
    expectedVersion: 1,
    title: '团队修订',
    body: '团队正文',
    format: 'markdown',
  })
  assert.equal(
    (
      await api('POST', '/api/materials', {
        ...command,
        requestId: randomUUID(),
        source: {
          ...source,
          documentId: left.documentId,
          version: edit.version,
          digest: edit.digest,
        },
      })
    ).status,
    404,
  )
  await json('POST', copyRoot + '/versions', {
    requestId: randomUUID(),
    expectedVersion: 1,
    title: '独立资料更新',
    body: '更新副本',
    format: 'markdown',
  })
  assert.deepEqual(await json('POST', '/api/materials', command), left)
  assert.equal((await api('POST', '/api/materials', { ...command, body: '同号改参' })).status, 409)
  assert.deepEqual(await json('GET', query), { state: 'received', ...left })
  assert.equal((await json('GET', root + '/versions')).head, 2)
  assert.equal((await json('GET', root + '/versions/1')).digest, first.digest)
})

test(
  'Firefox copies an older edition, restores its edited draft and resubmits only after an empty receipt check',
  { timeout: 100000 },
  async (t) => {
    const { ctx, json, base, closePeers } = await protocolFixture(t, { pairAssistant: false })
    ctx.plugin(workbenchPlugin, { directory: resolve('packages/teloa/workbench/dist') })
    await ctx.lifecycle.flush()
    const initial = {
      source: { kind: 'file-import', name: 'handbook.md' },
      title: '交接说明',
      body: '# 交接说明\n\n核对本周记录。',
      format: 'markdown',
    }
    const first = await json('POST', '/api/materials', { ...initial, requestId: randomUUID() })
    await json('POST', '/api/materials/' + first.documentId + '/versions', {
      requestId: randomUUID(),
      expectedVersion: 1,
      title: '已更新的说明',
      format: 'markdown',
      body: '新的一版。',
    })
    const browser = await firefox.launch()
    closePeers(() => browser.close())
    const context = await browser.newContext({
      locale: 'zh-CN',
      viewport: { width: 1366, height: 900 },
    })
    await context.request.post(base + '/api/session/login', {
      data: { password: 'synthetic owner' },
    })
    const page = await context.newPage()
    page.setDefaultTimeout(12000)
    const errors = []
    page.on('pageerror', (e) => errors.push(e.message))
    await page.goto(
      base + '/#materials?' + new URLSearchParams({ id: first.documentId, version: '1' }),
    )
    const start = page.getByRole('button', { name: '复制一份再改' }),
      name = page.getByRole('textbox', { name: '副本名称' }),
      editor = page.getByRole('tabpanel').locator('textarea')
    await start.click()
    assert.equal(await name.inputValue(), initial.title)
    const copy = page.locator('[data-material-copy]')
    const screenshots = resolve('.runtime/material-copy')
    await mkdir(screenshots, { recursive: true })
    for (const [label, width, height] of [
      ['desktop', 1366, 900],
      ['narrow', 390, 844],
    ]) {
      await page.setViewportSize({ width, height })
      await copy.screenshot({
        path: join(screenshots, 'current-material-copy-' + label + '.png'),
        animations: 'disabled',
      })
    }
    await name.fill('个人交接稿')
    await editor.fill('# 个人交接稿\n\n只在这份修改。')
    await copy.getByRole('tab', { name: '预览' }).click()
    await copy.getByRole('heading', { name: '个人交接稿' }).waitFor()
    await page.reload()
    await start.click()
    assert.equal(await name.inputValue(), '个人交接稿')
    assert.equal(await editor.inputValue(), '# 个人交接稿\n\n只在这份修改。')
    const attempts = []
    const writes = (url) => url.pathname === '/api/materials' && !url.search
    await page.route(writes, async (route) => {
      if (route.request().method() !== 'POST') return route.continue()
      attempts.push(route.request().postDataJSON())
      return attempts.length === 1 ? route.abort() : route.continue()
    })
    await copy.getByRole('button', { name: '保存副本' }).click()
    await copy.getByRole('alert').filter({ hasText: '尚未确认是否保存成功' }).waitFor()
    await copy.getByRole('button', { name: '核对原复制请求' }).click()
    const resend = copy.getByRole('button', { name: '按原内容重新提交复制' })
    await resend.waitFor()
    assert.equal(attempts.length, 1)
    assert.equal((await json('GET', '/api/materials?q=个人交接稿')).items.length, 0)
    await resend.click()
    await page.getByRole('heading', { name: '个人交接稿', exact: true }).first().waitFor()
    assert.deepEqual(attempts, [attempts[0], attempts[0]])
    const saved = (await json('GET', '/api/materials?q=个人交接稿')).items
    assert.equal(saved.length, 1)
    assert.equal(saved[0].source.version, 1)
    await page.locator('summary').filter({ hasText: '锁定的来源版本' }).click()
    await page.getByRole('link', { name: '交接说明 · v1' }).click()
    await start.waitFor()
    await start.click()
    assert.equal(await name.inputValue(), '交接说明')
    assert.deepEqual(errors, [])
  },
)
