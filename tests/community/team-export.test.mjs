import { importTeamPackage, openTeamPage } from './team-directory-actions.mjs'
import assert from 'node:assert/strict'
import { createHash, randomUUID } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { test } from 'node:test'
import { firefox } from 'playwright'
import { workbenchPlugin } from '../../packages/teloa/platform/lib/domains/workbench/index.js'
import { protocolFixture } from './protocol-fixture.mjs'
import { recordTeam, recordSource, publishRecords } from './business-fixture.mjs'

const official = { kind: 'official', source: 'teloa', key: 'security-operations', version: '1.1.0' }
const material = (title, body) => ({
  title,
  format: 'markdown',
  body,
  source: { kind: 'authored' },
  requestId: randomUUID(),
})
async function edition(f, team, title, body, permitted = true) {
  const saved = await f.json('POST', '/api/materials', material(title, body))
  const path = '/api/materials/' + saved.documentId + '/versions'
  const use = '/api/teams/' + team + '/materials/' + saved.documentId + '/use'
  await f.json('PUT', use, { expectedRevision: 0, use: { mode: 'follow', searchable: false } })
  if (permitted)
    await f.json('PUT', path + '/1/distribution', { expectedRevision: 0, allowed: true })
  return { ref: { documentId: saved.documentId, version: 1 }, digest: saved.digest, path, use }
}
async function signedIn(browser, f) {
  f.ctx.plugin(workbenchPlugin, { directory: resolve('packages/teloa/workbench/dist') })
  await f.ctx.lifecycle.flush()
  const context = await browser.newContext({
    locale: 'zh-CN',
    viewport: { width: 1366, height: 900 },
  })
  const page = await context.newPage()
  await page.goto(f.base)
  await page.locator('header').getByRole('button', { name: '登录', exact: true }).click()
  await page.getByLabel('密码', { exact: true }).fill('synthetic owner')
  await page.getByRole('dialog').getByRole('button', { name: '登录', exact: true }).click()
  await page.locator('[data-composer-input]').waitFor()
  return page
}

test(
  'export checks publication rights again at download and binds all selected definitions to the preview',
  { timeout: 120000 },
  async (t) => {
    const f = await protocolFixture(t, { pairAssistant: false }),
      a = await recordTeam(f.json, '合成导出甲', official),
      b = await recordTeam(f.json, '合成导出乙', official)
    const one = await edition(f, a.id, '合成手册', '手册 v1\n'),
      two = await edition(f, a.id, '仅阅读', '留在本地', false)
    const request = {
      version: '1.0.0',
      title: '可分发定义',
      description: '合成包',
      materials: [one.ref],
    }
    const root = '/api/teams/' + a.id + '/exports',
      other = '/api/teams/' + b.id + '/exports'
    assert.equal((await f.api('GET', root + '/options', undefined, '')).status, 401)
    assert.deepEqual(
      (await f.json('GET', root + '/options')).items.map((r) => r.documentId),
      [one.ref.documentId],
    )
    assert.deepEqual((await f.json('GET', other + '/options')).items, [])
    assert.equal((await f.api('POST', other + '/preview', request)).status, 404)
    assert.equal(
      (await f.api('POST', root + '/preview', { ...request, materials: [two.ref] })).status,
      403,
    )
    assert.equal(
      (await f.api('POST', root + '/preview', { ...request, materials: [one.ref, one.ref] }))
        .status,
      422,
    )
    const p = await f.json('POST', root + '/preview', request)
    const withPath = { ...request, description: '请查阅 /home/synthetic-reviewer/notes' }
    for (const [endpoint, input] of [
      ['/preview', withPath],
      ['/download', { ...withPath, digest: p.digest }],
    ]) {
      const blocked = await f.api('POST', root + endpoint, input)
      assert.equal(blocked.status, 422)
      assert.deepEqual(await blocked.json(), { error: 'share_contains_local_path' })
      assert.equal(blocked.headers.get('content-disposition'), null)
    }
    assert.equal(
      (await f.api('POST', root + '/download', { ...request, digest: '0'.repeat(64) })).status,
      409,
    )
    assert.equal(
      (await f.api('POST', root + '/download', { ...request, title: 'changed', digest: p.digest }))
        .status,
      409,
    )
    const fallback = await f.json('POST', root + '/preview', { ...request, materials: [] })
    assert.equal(fallback.resources.filter((r) => r.source === 'community-materials').length, 0)

    const lock = await f.ctx.database.pool.connect()
    try {
      await lock.query('BEGIN')
      await lock.query('SELECT id FROM material_documents WHERE id=$1 FOR UPDATE', [
        one.ref.documentId,
      ])
      const downloading = f.api('POST', root + '/download', { ...request, digest: p.digest })
      await t.waitFor(
        async () =>
          assert.ok(
            (
              await f.ctx.database.pool.query(
                "SELECT 1 FROM pg_stat_activity WHERE $1=ANY(pg_blocking_pids(pid)) AND query LIKE 'SELECT id,head,source%FOR SHARE'",
                [lock.processID],
              )
            ).rowCount,
          ),
        { timeout: 5000, interval: 25 },
      )
      await f.ctx.materials.distribution(
        lock,
        await f.json('GET', '/api/session'),
        one.ref.documentId,
        1,
        { expectedRevision: 1, allowed: false },
      )
      await lock.query('COMMIT')
      const refused = await downloading
      assert.equal(refused.status, 403)
      assert.equal(refused.headers.get('content-disposition'), null)
    } finally {
      await lock.query('ROLLBACK')
      lock.release()
    }
    await f.json('PUT', one.path + '/1/distribution', { expectedRevision: 2, allowed: true })
    await f.json('PUT', one.use, { expectedRevision: 1, use: { mode: 'remove' } })
    assert.equal(
      (await f.api('POST', root + '/download', { ...request, digest: p.digest })).status,
      404,
    )
    const largeBody = '\\'.repeat(302000) + '\n'
    const large = await edition(f, a.id, '合成转义文本', largeBody)
    const largeRequest = { ...request, materials: [large.ref] },
      largePreview = await f.json('POST', root + '/preview', largeRequest)
    const downloaded = await f.api('POST', root + '/download', {
      ...largeRequest,
      digest: largePreview.digest,
    })
    assert.equal(downloaded.status, 200)
    const source = { kind: 'file', document: await downloaded.text() },
      target = { mode: 'new-team', name: '可接收转义文本' }
    assert.ok(
      Buffer.byteLength(source.document) < 900000 &&
        Buffer.byteLength(JSON.stringify({ source, target })) > 1024 * 1024,
    )
    const imported = await f.json('POST', '/api/team-preparations/preview', { source, target })
    const largeReceipt = await f.json('POST', '/api/team-preparations', {
      source,
      target,
      digest: imported.digest,
      requestId: randomUUID(),
    })
    assert.equal(
      largeReceipt.team.resources.find((r) => r.resource.source === 'community-materials').resource
        .definition.body,
      largeBody,
    )
  },
)

test(
  'Firefox exports the supported team resources with a selected edition and imports them into an empty deployment',
  { timeout: 180000 },
  async (t) => {
    const sender = await protocolFixture(t, { pairAssistant: false }),
      receiver = await protocolFixture(t, { pairAssistant: false })
    const created = await recordTeam(sender.json, '仅属发送方的合成团队', official)
    assert.equal(new Set(created.resources.map((r) => r.resource.kind)).size, 11)
    const addon = {
      kind: 'extension',
      key: 'sample',
      source: 'fixture-extension',
      version: '1.0.0',
      title: '合成扩展声明',
      description: '验证可分发的扩展定义',
      dependencies: [],
      definition: {
        runtime: 'dsh',
        artifact: 'fixture-extension',
        artifactVersion: '1.0.0',
        digest: createHash('sha256').update('synthetic extension descriptor').digest('hex'),
      },
    }
    const file = {
      kind: 'file',
      document: JSON.stringify({
        format: 'teloa.team/v1',
        key: 'sample',
        source: 'fixture-extension',
        version: '1.0.0',
        title: addon.title,
        description: addon.description,
        resources: [addon],
      }),
    }
    const target = {
      mode: 'add-resources',
      teamId: created.id,
      selected: [
        { kind: addon.kind, key: addon.key, source: addon.source, version: addon.version },
      ],
    }
    const preparation = await sender.json('POST', '/api/team-preparations/preview', {
      source: file,
      target,
    })
    assert.deepEqual(preparation.unavailablePlugins, target.selected)
    const blocked = await sender.api('POST', '/api/team-preparations', {
      source: file,
      target,
      requestId: randomUUID(),
      digest: preparation.digest,
    })
    assert.equal(blocked.status, 422)
    assert.equal((await blocked.json()).error, 'team_dsh_plugin_unavailable')
    const dependent = {
      ...addon,
      kind: 'material',
      key: 'manual',
      title: '合成手册',
      dependencies: [{ name: 'viewer', required: true, resource: target.selected[0] }],
      definition: { format: 'markdown', body: '阅读步骤。' },
    }
    const dependentRef = {
      source: dependent.source,
      key: dependent.key,
      version: dependent.version,
      kind: dependent.kind,
    }
    const sourceWithoutPlugin = {
      ...file,
      document: JSON.stringify({ ...JSON.parse(file.document), resources: [dependent] }),
    }
    const single = { ...target, selected: [dependentRef] }
    const missing = await sender.json('POST', '/api/team-preparations/preview', {
      source: sourceWithoutPlugin,
      target: single,
    })
    assert.deepEqual(missing.unavailablePlugins, target.selected)
    assert.equal(
      (
        await sender.api('POST', '/api/team-preparations', {
          source: sourceWithoutPlugin,
          target: single,
          requestId: randomUUID(),
          digest: missing.digest,
        })
      ).status,
      422,
    )
    const team = await sender.json('GET', '/api/teams/' + created.id)
    assert.deepEqual(team.resources, created.resources)
    const source = await recordSource(sender.json, team, '仅属发送方的合成绑定')
    const [fact] = await publishRecords(sender.ctx, sender.json, team, source, [
      {
        externalId: 'local-only-fact',
        fields: { title: '仅属发送方的告警', severity: 'high', status: 'open' },
      },
    ])
    const secret = 'synthetic-only-local-credential'
    const credential = await sender.json('POST', '/api/credentials', {
      teamId: team.id,
      name: '合成测试凭据',
      value: secret,
    })
    const body = '\uFEFF  可分发的合成手册。\r\n\r\n'
    const chosen = await edition(sender, team.id, '附带的操作说明', body)
    await edition(sender, team.id, '来自发送方的可选资料', '阅读者没有选择该正文')
    await edition(sender, team.id, '来自发送方的内部资料', '禁止分发的正文', false)
    await sender.json('POST', chosen.path, {
      requestId: randomUUID(),
      expectedVersion: 1,
      title: '仅在本地的下一版',
      format: 'markdown',
      body: '未选择的第二版',
    })
    const recipientBefore = await receiver.json('GET', '/api/teams')
    assert.equal(recipientBefore.teams.filter((r) => !r.isGeneral).length, 0)
    const browser = await firefox.launch()
    t.after(() => browser.close())
    const page = await signedIn(browser, sender),
      receivingPage = await signedIn(browser, receiver)
    const errors = []
    for (const p of [page, receivingPage]) p.on('pageerror', (e) => errors.push(e.message))
    await openTeamPage(page, team.id, 'staff')
    await page.locator('summary').filter({ hasText: '导出模板' }).click()
    const sheet = page.getByRole('region', { name: '导出模板' })
    await sheet.getByLabel('对外显示的包名').fill('可分享的合成团队')
    await sheet.getByLabel('包版本').fill('1.2.3')
    await sheet.getByRole('checkbox', { name: /附带的操作说明/ }).check()
    assert.equal(await sheet.getByRole('checkbox', { name: /来自发送方的内部资料/ }).count(), 0)
    const previewed = page.waitForResponse((r) => r.url().endsWith('/exports/preview') && r.ok())
    await sheet.getByRole('button', { name: '预览导出清单' }).click()
    const preview = await (await previewed).json()
    assert.equal(new Set(preview.resources.map((r) => r.kind)).size, 11)
    await sheet.getByText('提交官方审核', { exact: true }).click()
    assert.equal(
      await sheet.getByRole('link', { name: '查看官方投稿指南' }).getAttribute('href'),
      'https://github.com/teloa-ai/marketplace/blob/main/CONTRIBUTING.md',
    )
    assert.equal(preview.resources.length, team.resources.length + 1)
    await sheet.getByRole('option', { name: /附带的操作说明/ }).click()
    await sheet.locator('summary').filter({ hasText: '查看定义和依赖' }).click()
    assert.equal(await sheet.locator('pre').textContent(), body)
    const started = page.waitForEvent('download')
    await sheet.getByRole('button', { name: '下载团队包' }).click()
    const downloaded = await started,
      bytes = await readFile(await downloaded.path()),
      document = bytes.toString('utf8')
    assert.equal(downloaded.suggestedFilename(), preview.filename)
    assert.equal(bytes.length, preview.bytes)
    assert.equal(createHash('sha256').update(bytes).digest('hex'), preview.digest)
    for (const privateValue of [
      team.name,
      team.id,
      team.environmentId,
      source.id,
      fact.recordId,
      credential.id,
      secret,
      chosen.ref.documentId,
      '仅属发送方的合成绑定',
      'local-only-fact',
      '仅属发送方的告警',
      '阅读者没有选择该正文',
      '未选择的第二版',
      '禁止分发的正文',
    ])
      assert.ok(!document.includes(privateValue), privateValue)
    const manifest = JSON.parse(document),
      portable = manifest.resources.find((r) => r.source === 'community-materials')
    assert.equal(portable.definition.body, body)
    assert.equal(portable.definition.digest, chosen.digest)
    const tampered = structuredClone(manifest)
    tampered.resources.find((r) => r.source === 'community-materials').definition.body += 'tampered'
    assert.equal(
      (
        await receiver.api('POST', '/api/team-preparations/preview', {
          source: { kind: 'file', document: JSON.stringify(tampered) },
          target: { mode: 'new-team', name: '合成预检' },
        })
      ).status,
      422,
    )
    await receivingPage
      .getByRole('navigation')
      .getByRole('button', { name: '市场', exact: true })
      .click()
    await importTeamPackage(receivingPage, {
      name: 'sample-extension.json',
      mimeType: 'application/json',
      buffer: Buffer.from(file.document),
    })
    await receivingPage.getByRole('tab', { name: '准备团队' }).click()
    await receivingPage
      .getByRole('alert')
      .filter({ hasText: '当前版本无法采用以下团队 DSH 插件' })
      .waitFor()
    const createTeam = receivingPage.getByRole('button', { name: '确认创建团队' })
    await receivingPage.getByLabel('团队名称').fill('合成预检')
    assert.equal(await createTeam.isDisabled(), true)
    await receivingPage.getByRole('button', { name: '返回市场', exact: true }).click()
    await importTeamPackage(receivingPage, {
      name: downloaded.suggestedFilename(),
      mimeType: 'application/json',
      buffer: bytes,
    })
    await receivingPage.getByRole('tab', { name: '准备团队' }).click()
    await receivingPage.getByLabel('团队名称').fill('接收端的团队')
    await receivingPage.getByRole('button', { name: '确认创建团队' }).click()
    await receivingPage.getByRole('heading', { name: '接收端的团队' }).waitFor()
    const newId = (await receiver.json('GET', '/api/teams')).teams.find(
      (r) => r.name === '接收端的团队',
    ).id
    const dest = await receiver.json('GET', '/api/teams/' + newId)
    assert.notEqual(dest.environmentId, team.environmentId)
    assert.equal(dest.resources.length, manifest.resources.length)
    assert.equal(
      dest.resources.find((r) => r.resource.source === 'community-materials').resource.definition
        .body,
      body,
    )
    assert.equal(
      dest.resources.some((r) => r.resource.kind === 'extension'),
      false,
    )
    assert.ok(
      dest.resources
        .filter((r) => r.resource.kind === 'employee-template' || r.resource.kind === 'plan')
        .every((r) => !r.enabled),
    )
    assert.equal(
      (await receiver.json('GET', '/api/teams/' + newId + '/accounts')).accounts.length,
      0,
    )
    const counts = (
      await receiver.ctx.database.pool.query(
        'SELECT (SELECT count(*)::int FROM business_sources) AS sources,(SELECT count(*)::int FROM team_resource_bindings) AS bindings,(SELECT count(*)::int FROM platform_credentials) AS credentials,(SELECT count(*)::int FROM work_assignments) AS tasks,(SELECT count(*)::int FROM employee_tool_grants) AS grants,(SELECT count(*)::int FROM business_evidence) AS evidence',
      )
    ).rows[0]
    assert.deepEqual(counts, {
      sources: 0,
      bindings: 0,
      credentials: 0,
      tasks: 0,
      grants: 0,
      evidence: 0,
    })
    const type = dest.resources.find((r) => r.resource.kind === 'record-type')
    assert.deepEqual(
      (await receiver.json('GET', '/api/teams/' + newId + '/record-types/' + type.id)).rows,
      [],
    )
    await receivingPage.getByRole('button', { name: '返回市场' }).click()
    const companion = {
      ...manifest,
      key: 'materials-only',
      title: '仅资料包',
      resources: [portable],
    }
    await importTeamPackage(receivingPage, {
      name: 'materials-only.json',
      mimeType: 'application/json',
      buffer: Buffer.from(JSON.stringify(companion)),
    })
    await receivingPage.getByRole('tab', { name: '准备团队' }).click()
    await receivingPage.getByLabel('团队名称').fill('无数据源团队')
    await receivingPage.getByRole('button', { name: '确认创建团队' }).click()
    await receivingPage.getByRole('heading', { name: '无数据源团队' }).waitFor()
    const simple = (await receiver.json('GET', '/api/teams')).teams.find(
      (r) => r.name === '无数据源团队',
    )
    await receivingPage.goto(receiver.base + '/#business?team=' + simple.id)
    const business = receivingPage.locator('[data-business-workspace]')
    await business.getByRole('heading', { name: '这个团队尚未采用台账、看板或数据源。' }).waitFor()
    const navigation = business.getByRole('navigation')
    assert.deepEqual(await navigation.getByRole('button').allTextContents(), ['协作群'])
    await navigation.getByRole('button', { name: '协作群', exact: true }).click()
    await business.getByText('还没有协作群', { exact: true }).waitFor()
    assert.deepEqual(
      (await receiver.json('GET', '/api/teams/' + simple.id + '/sources')).sources,
      [],
    )
    assert.deepEqual(errors, [])
  },
)
