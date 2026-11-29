import assert from 'node:assert/strict'
import { createHash, randomUUID } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { test } from 'node:test'
import { launchLoopbackFirefox } from './loopback-browser.mjs'
import { openWorkbenchPage } from './open-workbench-page.mjs'
import { workbenchPlugin } from '../../packages/teloa/platform/lib/domains/workbench/index.js'
import { inventoryPackage } from './business-fixture.mjs'
import { protocolFixture } from './protocol-fixture.mjs'

const ref = ({ source, kind, key, version }) => ({ source, kind, key, version })
const sha = (value) => createHash('sha256').update(value).digest('hex')

function sample() {
  const base = JSON.parse(inventoryPackage().document)
  const material = {
    source: base.source,
    version: base.version,
    kind: 'material',
    key: 'shift-notes',
    title: '当班说明',
    description: '交班时核对设备编号',
    dependencies: [],
    definition: { format: 'markdown', body: '按编号核对设备。' },
  }
  const skill = {
    ...material,
    kind: 'skill',
    key: 'verify-shift',
    title: '交班核对',
    dependencies: [{ name: 'notes', required: true, resource: ref(material) }],
    definition: { steps: ['查看当班说明，再核对编号。'] },
  }
  const employee = {
    ...material,
    kind: 'employee-template',
    key: 'lead',
    title: '当班负责人',
    definition: { duties: '核对交接记录。', scope: '本团队交接。', needsModel: true },
  }
  const [, record, , view] = base.resources
  return {
    ...base,
    title: '设备交接',
    description: '核对当班设备与交接记录。',
    resources: [skill, material, employee, record, view],
    presentations: [
      {
        resource: ref(view),
        settings: { kind: 'business-view', columns: ['code'], filters: [], distinctBy: 'record' },
      },
    ],
    handoffs: [
      {
        key: 'review',
        title: '交由同事复核',
        description: '请接收方核对本次记录。',
        sender: ref(employee),
        target: { team: { source: 'example', key: 'reviewers' }, employee: ref(employee) },
        when: { recordType: ref(record), conditions: [] },
        sharing: { fields: ['code'], report: 'reference', evidence: false },
        reviewer: 'sender',
      },
    ],
  }
}
function draftInput(pkg) {
  return {
    requestId: randomUUID(),
    teamId: null,
    origin: 'work',
    title: '仅本人可见的草稿名',
    source: { kind: 'manual', document: JSON.stringify(pkg) },
  }
}
async function counts(f) {
  return (
    await f.ctx.database.pool.query(
      'SELECT (SELECT COUNT(*) FROM teams) AS teams,(SELECT COUNT(*) FROM team_employees) AS employees,(SELECT COUNT(*) FROM team_resources) AS resources,(SELECT COUNT(*) FROM work_plan_schedules) AS schedules',
    )
  ).rows[0]
}

test(
  'draft exports pin owner, edition, actual contents and selection; omitted dependencies and display settings are visible before download',
  { timeout: 120000 },
  async (t) => {
    const f = await protocolFixture(t, { pairAssistant: false }),
      pkg = sample()
    const before = await counts(f)
    const receipt = await f.json('POST', '/api/resource-drafts', draftInput(pkg))
    const path = '/api/resource-drafts/' + receipt.id,
      root = path + '/editions/1/exports'
    const [skill, material, employee, record, view] = pkg.resources.map(ref)
    const selected = [material, skill],
      args = { selected }
    assert.equal((await f.api('POST', root + '/preview', args, '')).status, 401)
    assert.equal(
      (
        await f.api('POST', root + '/download?asEmployee=' + randomUUID(), {
          ...args,
          digest: '0'.repeat(64),
        })
      ).status,
      403,
    )
    for (const invalid of [[], [skill, skill], [{ ...skill, key: 'unknown' }]])
      assert.equal((await f.api('POST', root + '/preview', { selected: invalid })).status, 422)
    const single = await f.json('POST', root + '/preview', { selected: [skill] })
    assert.deepEqual(single.missing, [{ resource: material, neededBy: skill, required: true }])
    assert.deepEqual(single.omittedHandoffs, ['交由同事复核'])
    const viewOnly = await f.json('POST', root + '/preview', { selected: [view] })
    assert.deepEqual(viewOnly.omittedPresentations, [view])
    assert.equal(viewOnly.presentations, undefined)
    const mixed = await f.json('POST', root + '/preview', { selected: [view, record, employee] })
    assert.deepEqual(mixed.presentations, pkg.presentations)
    assert.deepEqual(mixed.handoffs, pkg.handoffs)
    const full = await f.json('POST', root + '/preview', { selected: pkg.resources.map(ref) })
    assert.equal(full.key, pkg.key)
    assert.equal(full.source, pkg.source)
    const preview = await f.json('POST', root + '/preview', args)
    assert.deepEqual(preview.resources.map(ref), [skill, material])
    assert.deepEqual(preview.missing, [])
    assert.equal(preview.source, 'community')
    assert.notEqual(preview.key, full.key)
    assert.equal(
      (await f.json('POST', root + '/preview', { selected: [skill, material] })).digest,
      preview.digest,
    )
    assert.equal(
      (await f.api('POST', root + '/download', { selected: [skill], digest: preview.digest }))
        .status,
      409,
    )
    const revised = sample()
    revised.resources[1].definition.body = '第二版只在编辑后出现。'
    await f.json('PUT', path, {
      requestId: randomUUID(),
      expectedRevision: 1,
      title: '已改草稿',
      source: { kind: 'manual', document: JSON.stringify(revised) },
    })
    assert.notEqual(
      (await f.json('POST', path + '/editions/2/exports/preview', args)).digest,
      preview.digest,
    )
    const file = await f.api('POST', root + '/download', { ...args, digest: preview.digest })
    assert.equal(file.status, 200)
    assert.equal(file.headers.get('cache-control'), 'no-store')
    assert.equal(
      file.headers.get('content-disposition'),
      'attachment; filename="' + preview.filename + '"',
    )
    const bytes = Buffer.from(await file.arrayBuffer()),
      content = bytes.toString('utf8')
    assert.equal(bytes.length, preview.bytes)
    assert.equal(sha(bytes), preview.digest)
    assert.deepEqual(JSON.parse(content).resources, pkg.resources.slice(0, 2))
    for (const forbidden of [receipt.id, '交由同事复核', '仅本人可见', '当班负责人', '第二版'])
      assert.equal(content.includes(forbidden), false)
    assert.deepEqual(await counts(f), before)
  },
)

test(
  'the reviewed portable fields reject private paths and recognizable credentials without reporting the matched value',
  { timeout: 120000 },
  async (t) => {
    const f = await protocolFixture(t, { pairAssistant: false }),
      pkg = sample(),
      material = pkg.resources[1]
    const dirty = [
      ['https://example.invalid/home/guide', 'ok'],
      ['/home/synthetic-reviewer/notes', 'share_contains_local_path'],
      [String.raw`C:\Users\synthetic-reviewer\notes`, 'share_contains_local_path'],
      ['https://user:example-only@fixture.invalid/item', 'share_contains_credential'],
      ['-----BEGIN ' + 'PRIVATE KEY-----\nsynthetic text only', 'share_contains_credential'],
      ['Bearer ' + randomUUID().replaceAll('-', ''), 'share_contains_credential'],
    ]
    for (const [body, expected] of dirty) {
      material.definition.body = body
      const receipt = await f.json('POST', '/api/resource-drafts', draftInput(pkg))
      const path = '/api/resource-drafts/' + receipt.id + '/editions/1/exports'
      const args = { selected: [ref(material)] }
      const res = await f.api('POST', path + '/preview', args)
      if (expected === 'ok') {
        assert.equal(res.status, 200)
        continue
      }
      assert.equal(res.status, 422)
      assert.deepEqual(await res.json(), { error: expected })
      const blocked = await f.api('POST', path + '/download', { ...args, digest: '0'.repeat(64) })
      assert.equal(blocked.headers.get('content-disposition'), null)
      assert.deepEqual(await blocked.json(), { error: expected })
      const allowed = await f.json('POST', path + '/preview', { selected: [ref(pkg.resources[0])] })
      assert.equal(allowed.resources.length, 1)
      assert.equal(JSON.stringify(allowed).includes(body), false)
    }
  },
)

test(
  'Firefox previews, cancels and downloads a saved draft without adopting it; an independent recipient reviews the exact file',
  { timeout: 150000 },
  async (t) => {
    const f = await protocolFixture(t, { pairAssistant: false }),
      target = await protocolFixture(t, { pairAssistant: false })
    f.ctx.plugin(workbenchPlugin, { directory: resolve('packages/teloa/workbench/dist') })
    await f.ctx.lifecycle.flush()
    const pkg = sample(),
      before = await counts(f),
      receiverBefore = await counts(target)
    const draft = await f.json('POST', '/api/resource-drafts', draftInput(pkg))
    const browser = await launchLoopbackFirefox()
    f.closePeers(() => browser.close())
    const session = await browser.newContext({
      locale: 'zh-CN',
      viewport: { width: 1280, height: 880 },
    })
    assert.equal(
      (
        await session.request.post(f.base + '/api/session/login', {
          data: { password: 'synthetic owner' },
        })
      ).status(),
      200,
    )
    const page = await session.newPage()
    page.setDefaultTimeout(12000)
    await openWorkbenchPage(
      page,
      f.base + '/#business?section=builder&origin=work&build=new&draft=' + draft.id,
      'signed-in',
    )
    const opener = page.getByRole('button', { name: '预览并分享', exact: true })
    await opener.click()
    const modal = page.getByRole('dialog', { name: '预览并分享' }),
      review = modal.getByRole('button', { name: '模板预览', exact: true })
    const addFile = modal.getByRole('button', { name: '导出离线模板' })
    const skill = modal.getByRole('checkbox', { name: /交班核对/ }),
      notes = modal.getByRole('checkbox', { name: /当班说明/ })
    await skill.waitFor()
    assert.equal(await review.isDisabled(), true)
    await skill.check()
    await review.click()
    await modal.getByText(/verify-shift → .*shift-notes/).waitFor()
    const card = modal.locator('[data-draft-file-card]')
    await card.getByRole('heading', { name: '设备交接' }).waitFor()
    const external = []
    await session.route('https://github.com/**', async (route) => {
      const request = route.request()
      external.push({
        url: request.url(),
        method: request.method(),
        body: request.postData(),
        referer: await request.headerValue('referer'),
      })
      await route.fulfill({
        contentType: 'text/html',
        body: '<!doctype html><meta charset="utf-8"><h1>投稿指南测试页</h1>',
      })
    })
    await modal.getByText('提交官方审核', { exact: true }).click()
    const guide = modal.getByRole('link', { name: '查看官方投稿指南' })
    assert.deepEqual(external, [])
    const openGuide = session.waitForEvent('page')
    await guide.click()
    const tab = await openGuide
    await tab.getByRole('heading', { name: '投稿指南测试页' }).waitFor()
    assert.deepEqual(external, [
      {
        url: 'https://github.com/teloa-ai/marketplace/blob/main/CONTRIBUTING.md',
        method: 'GET',
        body: null,
        referer: null,
      },
    ])
    assert.equal(await tab.evaluate(() => globalThis.opener === null), true)
    await tab.close()
    assert.equal(await modal.getByText('审核中', { exact: true }).count(), 0)
    await modal.getByText('提交官方审核', { exact: true }).click()
    if (process.env.TELOA_UI_EVIDENCE) {
      for (const [width, height, label] of [
        [1280, 880, 'desktop'],
        [390, 844, 'narrow'],
      ]) {
        await page.setViewportSize({ width, height })
        await card.screenshot({
          path: join(process.env.TELOA_UI_EVIDENCE, 'current-draft-share-' + label + '.png'),
          animations: 'disabled',
        })
        const box = await card.boundingBox()
        assert.ok(box.x >= 0 && box.x + box.width <= width + 1)
      }
    }
    await page.keyboard.press('Escape')
    await modal.waitFor({ state: 'hidden' })
    assert.deepEqual(await counts(f), before)
    await opener.click()
    await skill.waitFor()
    assert.equal(await skill.isChecked(), false)
    await modal.getByRole('button', { name: '全选', exact: true }).click()
    assert.equal(await modal.locator('input:checked').count(), pkg.resources.length)
    await modal.getByRole('button', { name: '清空选择', exact: true }).click()
    await notes.check()
    await review.click()
    await addFile.waitFor()
    await skill.check()
    assert.equal(await addFile.count(), 0)
    await review.click()
    const preview = await f.json(
      'POST',
      '/api/resource-drafts/' + draft.id + '/editions/1/exports/preview',
      { selected: pkg.resources.slice(0, 2).map(ref) },
    )
    await modal.getByText(preview.digest).waitFor()
    const next = sample()
    next.resources[1].definition.body = '另一标签页修订的交班说明。'
    const change = await f.json('PUT', '/api/resource-drafts/' + draft.id, {
      requestId: randomUUID(),
      expectedRevision: 1,
      title: '已更新的团队草稿',
      source: { kind: 'manual', document: JSON.stringify(next) },
    })
    assert.equal(change.revision, 2)
    let saves = 0
    page.on('download', () => saves++)
    await page.route('**/exports/download', async (route) => {
      const original = await route.fetch()
      const body = Buffer.from(await original.body())
      body[0] ^= 1
      await route.fulfill({ response: original, body })
    })
    await addFile.click()
    await modal.getByRole('alert').filter({ hasText: '请重新预览' }).waitFor()
    assert.equal(saves, 0)
    await page.unroute('**/exports/download')
    await review.click()
    const received = page.waitForEvent('download')
    await addFile.click()
    const file = await received
    assert.equal(file.suggestedFilename(), preview.filename)
    const bytes = await readFile(await file.path())
    assert.equal(sha(bytes), preview.digest)
    assert.equal(saves, 1)
    await modal.getByRole('button', { name: '关闭', exact: true }).click()
    await opener.click()
    await modal.getByText(/v2/).waitFor()
    assert.deepEqual(await counts(f), before)
    const source = { kind: 'file', document: bytes.toString('utf8') },
      destination = { mode: 'new-team', name: '收件人的团队' }
    const imported = await target.json('POST', '/api/team-preparations/preview', {
      source,
      target: destination,
    })
    assert.equal(imported.digest, preview.digest)
    assert.deepEqual(await counts(target), receiverBefore)
    const accepted = await target.json('POST', '/api/team-preparations', {
      requestId: randomUUID(),
      digest: imported.digest,
      source,
      target: destination,
    })
    assert.deepEqual(
      accepted.team.resources.map((r) => r.resource).sort((a, b) => a.key.localeCompare(b.key)),
      pkg.resources.slice(0, 2).sort((a, b) => a.key.localeCompare(b.key)),
    )
    assert.equal(accepted.team.employees.length, 0)
  },
)
