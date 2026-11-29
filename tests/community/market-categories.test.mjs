import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { mkdir, readFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { test } from 'node:test'
import { launchLoopbackFirefox } from './loopback-browser.mjs'
import { canonicalJson, sha256 } from '../../packages/teloa/protocol/lib/node/index.js'
import { projectMarketDirectory } from '../../packages/teloa/platform/lib/domains/catalog/market-directory.js'
import { workbenchPlugin } from '../../packages/teloa/platform/lib/domains/workbench/index.js'
import { protocolFixture } from './protocol-fixture.mjs'
import { until } from './compose-project.mjs'

const path = '/api/settings/market-categories'
const request = (expectedRevision, changes) => ({
  requestId: randomUUID(),
  expectedRevision,
  changes,
})
const save = (category, dimension = 'functions') => ({ kind: 'save', category, dimension })
const remove = (key, dimension = 'functions') => ({ kind: 'remove', key, dimension })
const category = (key, label) => ({
  key,
  label,
  labels: {},
  description: '',
  order: 0,
  enabled: true,
})

test('the release pins the publisher classifications separately from an editable directory', async () => {
  const snapshot = JSON.parse(await readFile('team-packages/market-directory.json', 'utf8'))
  const release = JSON.parse(await readFile('team-packages/index.json', 'utf8'))
  assert.equal(sha256(canonicalJson(snapshot)), release.marketSnapshotDigest)
  assert.ok(snapshot.entries.some((e) => e.taxonomy?.industries.some((k) => k.includes('/'))))
  const entry = {
    format: 'teloa.market-catalog-entry/v1',
    kind: 'skill',
    id: 'example.skill',
    version: '1',
    skill: { title: { en: 'Example' }, summary: { en: 'Sample resource' } },
    review: { status: 'approved' },
  }
  const project = (e) =>
    projectMarketDirectory(
      { format: 'teloa.market-index/v2', catalogVersion: '1', entries: [e] },
      'f'.repeat(64),
    ).entries[0]
  assert.equal(project(entry).taxonomy, undefined)
  const marked = {
    ...entry,
    taxonomy: { functions: ['custom-purpose'], industries: ['research/papers'] },
  }
  assert.deepEqual(project(marked).taxonomy, marked.taxonomy)
  assert.equal(project(marked).digest, sha256(canonicalJson(marked)))
  assert.throws(
    () => project({ ...entry, taxonomy: { functions: ['custom-purpose', 'custom-purpose'] } }),
    /invalid_market_directory/,
  )
  assert.throws(
    () => project({ ...entry, taxonomy: { functions: ['secret/invalid'] } }),
    /invalid_market_directory/,
  )
})

test(
  'the workspace owner saves one revision for a whole batch, checks receipts before retry and keeps publisher metadata intact',
  { timeout: 110000 },
  async (t) => {
    const f = await protocolFixture(t, { pairAssistant: false })
    const read = () => f.json('GET', path),
      put = (v) => f.api('PUT', path, v)
    const original = await f.json('GET', '/api/catalog/teams')
    assert.equal((await read()).revision, 0)
    assert.equal((await f.api('GET', path, undefined, '')).status, 401)
    for (const method of ['GET', 'PUT'])
      assert.equal(
        (
          await f.api(
            method,
            path + '?asEmployee=' + randomUUID(),
            method === 'PUT' ? {} : undefined,
          )
        ).status,
        403,
      )
    const a = category('proof-reading', '校对'),
      b = category('research/papers', '研究论文')
    const initial = request(0, [save(a), save(b, 'industries')])
    assert.deepEqual(await (await put(initial)).json(), { revision: 1 })
    const second = request(1, [save({ ...a, label: '二校' })]),
      rival = request(1, [save({ ...a, label: '复核' })])
    const responses = await Promise.all([put(second), put(rival)])
    assert.deepEqual(responses.map((r) => r.status).sort(), [200, 409])
    assert.deepEqual(await (await put(initial)).json(), { revision: 1 })
    assert.equal((await put({ ...initial, changes: [remove(a.key)] })).status, 409)
    for (const changes of [
      [save(a), remove('other')],
      [save({ ...a, key: 'other', enabled: false })],
      [save(a), remove(a.key)],
      [save(b)],
      [save({ ...a, key: 'unclassified' })],
    ]) {
      assert.equal((await put(request(2, changes))).status, 422)
    }
    let current = await read()
    assert.equal(current.revision, 2)
    assert.ok(current.industries.some((v) => v.key === b.key))
    assert.deepEqual(
      await (await put(request(2, [remove(a.key), remove(b.key, 'industries')]))).json(),
      { revision: 3 },
    )
    current = await read()
    assert.equal(
      current.functions.some((v) => v.key === a.key),
      false,
    )
    assert.equal(
      current.industries.some((v) => v.key === b.key),
      false,
    )
    assert.deepEqual(await f.json('GET', '/api/catalog/teams'), original)
  },
)

test(
  'two Firefox tabs reclassify the same signed publication, preserve a conflicting draft and recover a lost receipt after reload',
  { timeout: 135000 },
  async (t) => {
    const f = await protocolFixture(t, { pairAssistant: false })
    f.ctx.plugin(workbenchPlugin, { directory: resolve('packages/teloa/workbench/dist') })
    await f.ctx.lifecycle.flush()
    const browser = await launchLoopbackFirefox()
    t.after(() => browser.close())
    const context = await browser.newContext({
      locale: 'zh-CN',
      viewport: { width: 1366, height: 900 },
      colorScheme: 'light',
      reducedMotion: 'reduce',
    })
    assert.ok(
      (
        await context.request.post(f.base + '/api/session/login', {
          data: { password: 'synthetic owner' },
        })
      ).ok(),
    )
    const directory = await context.newPage(),
      editor = await context.newPage(),
      errors = [],
      catalogReads = []
    for (const p of [directory, editor]) {
      p.setDefaultTimeout(12000)
      p.on('pageerror', (e) => errors.push(e.message))
    }
    directory.on('request', (r) => {
      if (new URL(r.url()).pathname === '/api/catalog/teams') catalogReads.push(r.url())
    })
    const official = (await f.json('GET', '/api/catalog/teams')).market.entries
    const target = official.find(
      (e) => e.kind === 'solution' && e.taxonomy?.industries.includes('software/product'),
    )
    assert.ok(target.taxonomy.functions.includes('business-ops'))
    const card = directory.locator('[data-catalog-row="' + target.id + '"]')
    const purposes = directory.getByRole('group', { name: '功能筛选', exact: true }),
      industries = directory.getByRole('group', { name: '行业筛选', exact: true })
    await directory.goto(f.base + '/#market')
    await purposes.getByRole('button', { name: /商务运营/ }).click()
    await industries.getByRole('button', { name: /软件研发/ }).click()
    await card.waitFor()
    assert.equal(await directory.locator('[data-catalog-row]').count(), 1)
    assert.equal(
      await purposes
        .getByRole('button', { name: /商务运营/ })
        .innerText()
        .then((v) => v.replace(/\s+/g, '')),
      '商务运营1',
    )
    await card.click()
    await directory.getByRole('heading', { name: target.title['zh-CN'], exact: true }).waitFor()
    await directory.getByRole('button', { name: /返回/ }).click()
    await card.waitFor()
    assert.equal(
      await purposes.getByRole('button', { name: /商务运营/ }).getAttribute('aria-pressed'),
      'true',
    )
    const editorUrl = await directory
      .getByRole('link', { name: '管理市场分类' })
      .getAttribute('href')
    await editor.goto(f.base + '/' + editorUrl)
    const panel = editor.getByRole('region', { name: '市场分类' }),
      name = panel.getByLabel('显示名称', { exact: true })
    const row = () => panel.getByRole('listitem').filter({ hasText: /business-ops/ })
    await row().waitFor()
    async function picture(locator, file) {
      if (!process.env.TELOA_UI_EVIDENCE) return
      await mkdir(process.env.TELOA_UI_EVIDENCE, { recursive: true })
      await locator.evaluate((el) => {
        for (let parent = el; parent; parent = parent.parentElement)
          if (parent.scrollHeight > parent.clientHeight) parent.scrollTop = 0
      })
      await editor.screenshot({
        path: resolve(process.env.TELOA_UI_EVIDENCE, file),
        animations: 'disabled',
      })
    }
    await picture(panel, 'current-market-categories-desktop.png')
    await editor.setViewportSize({ width: 390, height: 844 })
    await picture(panel, 'current-market-categories-narrow.png')
    assert.ok(
      await editor.evaluate(
        () => globalThis.document.documentElement.scrollWidth <= globalThis.innerWidth,
      ),
    )
    await editor.setViewportSize({ width: 1366, height: 900 })
    await row().getByRole('button', { name: '编辑' }).click()
    await name.fill('我的运营草稿')
    const config = await f.json('GET', path),
      original = config.functions.find((v) => v.key === 'business-ops')
    const reads = catalogReads.length
    const competing = await f.json(
      'PUT',
      path,
      request(config.revision, [save({ ...original, label: '已在另一端保存' })]),
    )
    await panel.getByText('已在另一端保存', { exact: true }).waitFor()
    assert.equal(await name.inputValue(), '我的运营草稿')
    assert.ok(await panel.getByRole('button', { name: '保存', exact: true }).isDisabled())
    await purposes.getByRole('button', { name: /已在另一端保存/ }).waitFor()
    await panel.getByRole('button', { name: '使用当前修订继续编辑' }).click()
    await panel.getByLabel('排序（数值小的在前）').fill('0')
    const writes = []
    await editor.route('**' + path, async (route) => {
      if (route.request().method() !== 'PUT') return route.continue()
      writes.push(route.request().postDataJSON())
      if (writes.length !== 1) return route.continue()
      const result = await route.fetch()
      assert.ok(result.ok())
      await route.abort('failed')
    })
    await panel.getByRole('button', { name: '保存', exact: true }).click()
    await panel.getByRole('button', { name: '重试保存' }).waitFor()
    await editor.reload()
    await name.waitFor()
    assert.equal(await name.inputValue(), '我的运营草稿')
    await panel.getByRole('button', { name: '重试保存' }).click()
    await panel.getByText('分类已保存。', { exact: true }).waitFor()
    assert.equal(writes.length, 2)
    assert.deepEqual(writes[0], writes[1])
    const next = await f.json('GET', path)
    assert.equal(next.revision, competing.revision + 1)
    assert.equal(next.functions[0].key, 'business-ops')
    await purposes.getByRole('button', { name: /我的运营草稿/ }).waitFor()
    assert.equal(await card.count(), 1)
    await row().getByRole('checkbox').check()
    await panel.getByRole('button', { name: '停用所选' }).click()
    await purposes.getByRole('button', { name: /其[它他]/, pressed: true }).waitFor()
    await row().getByRole('checkbox').check()
    await panel.getByRole('button', { name: '启用所选' }).click()
    await purposes.getByRole('button', { name: /我的运营草稿/, pressed: true }).waitFor()
    await row().getByRole('checkbox').check()
    await panel.getByRole('button', { name: '删除所选' }).click()
    await until(
      () => f.json('GET', path),
      (v) => !v.functions.some((r) => r.key === 'business-ops'),
      'category removed',
    )
    await purposes.getByRole('button', { name: /其[它他]/, pressed: true }).waitFor()
    await card.waitFor()
    await panel.getByRole('button', { name: '新增分类' }).click()
    await panel.getByLabel('稳定标识').fill('all')
    await name.fill('恢复的用途')
    await panel.getByRole('button', { name: '保存', exact: true }).click()
    await panel.getByRole('alert').filter({ hasText: '请检查分类标识' }).waitFor()
    assert.equal(await name.inputValue(), '恢复的用途')
    await panel.getByLabel('稳定标识').fill('business-ops')
    await name.fill('恢复的用途')
    await panel.getByRole('button', { name: '保存', exact: true }).click()
    await purposes.getByRole('button', { name: /恢复的用途/, pressed: true }).waitFor()
    assert.equal(catalogReads.length, reads)
    await panel.getByRole('link', { name: '返回市场目录' }).click()
    await editor
      .getByRole('group', { name: '功能筛选' })
      .getByRole('button', { name: /恢复的用途/, pressed: true })
      .waitFor()
    await editor.locator('[data-catalog-row="' + target.id + '"]').waitFor()
    assert.equal(await editor.locator('[data-catalog-row]').count(), 1)
    assert.equal(
      (await f.json('GET', '/api/catalog/teams')).market.entries.find(
        (e) => e.id === target.id && e.version === target.version,
      ).digest,
      target.digest,
    )
    assert.deepEqual(errors, [])
  },
)
