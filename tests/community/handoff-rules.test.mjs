import { openTeamPage } from './team-directory-actions.mjs'
import { openWorkbenchPage } from './open-workbench-page.mjs'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { resolve } from 'node:path'
import { test } from 'node:test'
import { firefox } from 'playwright'
import { versionKey } from '../../packages/teloa/protocol/lib/index.js'
import { workbenchPlugin } from '../../packages/teloa/platform/lib/domains/workbench/index.js'
import { protocolFixture } from './protocol-fixture.mjs'
import { recordTeam, activateTeamEmployee, officialTeam } from './business-fixture.mjs'

test(
  'Firefox authors and binds a team rule; a new installation imports its definition without the sender’s local grant',
  { timeout: 120000 },
  async (t) => {
    const { ctx, json, api, endpoint, base, closePeers } = await protocolFixture(t, {
      pairAssistant: false,
    })
    const receiver = await protocolFixture(t, { pairAssistant: false })
    ctx.plugin(workbenchPlugin, { directory: resolve('packages/teloa/workbench/dist') })
    await ctx.lifecycle.flush()
    const pack = { ...officialTeam, version: '1.1.0' },
      a = await recordTeam(json, '规则派出组', pack),
      b = await recordTeam(json, '复核一组', pack),
      c = await recordTeam(json, '复核二组', pack),
      peers = []
    let browser
    closePeers(async () => {
      await browser?.close()
      for (const peer of peers) await peer.stop()
    })
    for (const team of [a, b, c])
      peers.push((await activateTeamEmployee(json, team, endpoint)).peer)
    const root = '/api/teams/' + a.id + '/handoff-rules',
      record = a.resources.find((r) => r.resource.kind === 'record-type').resource
    const role = b.resources.find((r) => r.id === b.employees[0].resourceId).resource
    browser = await firefox.launch()
    const page = await browser.newPage({ locale: 'zh-CN' })
    page.setDefaultTimeout(12000)
    await openWorkbenchPage(page, base, 'signed-out')
    await page.locator('header').getByRole('button', { name: '登录', exact: true }).click()
    await page.getByLabel('密码', { exact: true }).fill('synthetic owner')
    const [loggedIn] = await Promise.all([
      page.waitForResponse(
        (r) => r.url() === base + '/api/session/login' && r.request().method() === 'POST',
      ),
      page.getByRole('dialog').getByRole('button', { name: '登录', exact: true }).click(),
    ])
    assert.equal((await loggedIn.json()).status, 'signed-in')
    const [listing] = await Promise.all([
      page.waitForResponse(
        (r) => new URL(r.url()).pathname === '/api/work/team-directory' && r.ok(),
      ),
      openTeamPage(page, a.id, 'staff'),
    ])
    assert.ok((await listing.json()).items.some((row) => row.kind === 'team' && row.id === a.id))
    await page.getByText('已登记的交接依赖', { exact: true }).click()
    await page.getByRole('button', { name: '新建交接规则' }).click()
    const form = page.getByRole('dialog')
    await form.getByLabel('规则标识', { exact: true }).fill('sample-review')
    await form.getByLabel('规则名称', { exact: true }).fill('高严重性复核')
    await form.getByLabel('交接说明', { exact: true }).fill('由另一个团队核对明确选中的证据。')
    await form.getByLabel('接手团队包', { exact: true }).fill(pack.source + '/' + pack.key)
    await form
      .getByLabel('接手员工', { exact: true })
      .fill(role.source + '/' + role.key + '@' + role.version)
    await form.getByLabel('适用记录类型', { exact: true }).selectOption(versionKey(record))
    await form.getByRole('button', { name: '添加条件' }).click()
    await form.getByRole('combobox', { name: '共享的记录字段' }).selectOption('severity')
    await form.getByLabel('条件值', { exact: true }).fill('high')
    const label = record.definition.fields.find((f) => f.key === 'severity').title
    await form.getByRole('checkbox', { name: label, exact: true }).check()
    await form.getByLabel('报告版本', { exact: true }).selectOption('body')
    await form.getByRole('checkbox', { name: '仅本次选中的文件' }).check()
    await form.getByRole('button', { name: '核对规则' }).click()
    assert.deepEqual((await json('GET', root)).items, [])
    await form.getByRole('button', { name: '保存规则' }).click()
    await form.waitFor({ state: 'hidden' })
    const rule = (await json('GET', root)).items[0]
    assert.deepEqual(rule.definition.when.conditions, [
      { field: 'severity', operator: 'eq', value: 'high' },
    ])
    assert.equal(rule.employeeId, null)
    assert.deepEqual(
      new Set(rule.candidates.filter((x) => x.active).map((x) => x.teamId)),
      new Set([b.id, c.id]),
    )
    assert.equal(
      (
        await api('POST', root + '/sample-review/binding', {
          requestId: randomUUID(),
          expectedRevision: 1,
          employeeId: a.employees[0].id,
        })
      ).status,
      422,
    )
    await page.getByLabel('接手员工', { exact: true }).selectOption(b.employees[0].id)
    await page.getByRole('button', { name: '绑定并启用', exact: true }).click()
    await page.getByRole('button', { name: '停用规则', exact: true }).waitFor()
    assert.equal((await json('GET', root)).items[0].employeeId, b.employees[0].id)
    const output = '/api/teams/' + a.id + '/exports',
      settings = {
        title: '导出的协作团队',
        description: '保留跨团队复核条件',
        version: '1.0.0',
        materials: [],
      }
    const preview = await json('POST', output + '/preview', settings)
    assert.deepEqual(preview.handoffs, [rule.definition])
    const download = await api('POST', output + '/download', {
      ...settings,
      digest: preview.digest,
    })
    assert.equal(download.status, 200)
    const document = await download.text()
    assert.ok(
      !document.includes(b.employees[0].id) && !document.includes(a.id) && !document.includes(b.id),
    )
    const remote = await recordTeam(receiver.json, '接收端新团队', { kind: 'file', document })
    const imported = (await receiver.json('GET', '/api/teams/' + remote.id + '/handoff-rules'))
      .items[0]
    assert.deepEqual(imported.definition, rule.definition)
    assert.equal(imported.employeeId, null)
    assert.deepEqual(imported.candidates, [])
    const saved = {
      requestId: randomUUID(),
      expectedRevision: 2,
      definition: { ...rule.definition, reviewer: 'recipient' },
    }
    const changed = await json('POST', root + '/sample-review', saved)
    assert.deepEqual(await json('POST', root + '/sample-review', saved), changed)
    assert.equal(changed.employeeId, null)
    assert.equal(
      (await api('POST', root + '/sample-review', { ...saved, requestId: randomUUID() })).status,
      409,
    )
    const manifest = JSON.parse(document)
    manifest.handoffs[0].sharing.fields = ['unregistered-field']
    assert.equal(
      (
        await receiver.api('POST', '/api/team-preparations/preview', {
          source: { kind: 'file', document: JSON.stringify(manifest) },
          target: { mode: 'new-team', name: '非法字段' },
        })
      ).status,
      422,
    )
  },
)
