import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { join, resolve } from 'node:path'
import { test } from 'node:test'
import { firefox } from 'playwright'
import { TeloaNode } from '../../packages/teloa/node/lib/index.js'
import { workbenchPlugin } from '../../packages/teloa/platform/lib/domains/workbench/index.js'
import { protocolFixture } from './protocol-fixture.mjs'
import { inventoryPackage } from './business-fixture.mjs'
import { until } from './compose-project.mjs'

test(
  'Firefox goes from the home assistant to a real resource draft, preserves conflicting edits, and reconciles a lost adoption response',
  { timeout: 150000 },
  async (t) => {
    const f = await protocolFixture(t),
      doc = inventoryPackage().document,
      alternative = JSON.stringify({ ...JSON.parse(doc), title: '备选定义' }),
      quote = [
        '私人附言',
        '```json',
        alternative,
        '```',
        '第二种选择',
        '```json',
        doc,
        '```',
        '仅供本人',
      ].join('\n')
    f.ctx.plugin(workbenchPlugin, { directory: resolve('packages/teloa/workbench/dist') })
    await f.ctx.lifecycle.flush()
    let questions = 0
    const driver = async () => quote
    driver.answerQuestion = async (turn) => {
      assert.ok(turn.text.includes('货架盘点'))
      questions++
      return '```json\n' + doc + '\n```'
    }
    const peer = new TeloaNode(f.journal, f.pairing, driver),
      ready = Promise.withResolvers(),
      connected = peer.connect(f.endpoint, ready.resolve)
    const browser = await firefox.launch(),
      session = await browser.newContext({
        locale: 'zh-CN',
        viewport: { width: 1360, height: 900 },
      })
    f.closePeers(async () => {
      await browser.close()
      await peer.stop()
      await connected
    })
    await ready.promise
    assert.equal(
      (
        await session.request.post(f.base + '/api/session/login', {
          data: { password: 'synthetic owner' },
        })
      ).status(),
      200,
    )
    const page = await session.newPage()
    page.setDefaultTimeout(14000)
    await page.goto(f.base + '/')
    await page.getByRole('link', { name: '搭建业务团队', exact: true }).click()
    await page.getByLabel('草稿名称', { exact: true }).fill('库房工作团队')
    await page.getByRole('button', { name: '新建资源草稿' }).click()
    await page.getByLabel('希望团队完成什么工作？').waitFor()
    const draftId = new URLSearchParams(new URL(page.url()).hash.split('?')[1]).get('draft'),
      root = '/api/resource-drafts/' + draftId,
      original = await f.json('GET', '/api/settings/models')
    const credential = await f.json('POST', '/api/credentials', {
        name: '临时验收模型',
        value: 'synthetic-draft-fixture',
      }),
      model = await f.json('POST', '/api/accounts', {
        name: '起草验收',
        kind: 'model',
        teamId: null,
        settings: {
          provider: 'openai-compatible',
          model: 'fixture',
          url: 'http://127.0.0.1:1/v1',
          secret: { mode: 'platform', credentialId: credential.id },
        },
      }),
      selected = await f.json('PUT', '/api/settings/models', {
        expectedRevision: original.revision,
        preferences: { ...original.preferences, primaryId: model.id },
      })
    await f.json('POST', '/api/credentials/' + credential.id + '/change', {
      action: 'revoke',
      version: credential.version,
    })
    await page.getByLabel('希望团队完成什么工作？').fill('帮我设计货架盘点的团队。')
    await page.getByRole('button', { name: '请助手起草', exact: true }).click()
    await page.getByRole('button', { name: '重试', exact: true }).waitFor()
    const pending = (await f.json('GET', root + '/questions')).items
    assert.equal(pending.length, 1)
    assert.equal(pending[0].state, 'not-started')
    assert.equal(questions, 0)
    await f.json('PUT', '/api/settings/models', {
      expectedRevision: selected.revision,
      preferences: original.preferences,
    })
    await page.reload()
    await page.getByRole('button', { name: '重试', exact: true }).click()
    await page.getByRole('button', { name: '将这份建议存为草稿' }).click()
    await page.getByText(/v2 · 编辑草案/).waitFor()
    assert.deepEqual(
      (await f.json('GET', root + '/questions')).items.map((q) => q.requestId),
      [pending[0].requestId],
    )
    assert.equal((await f.json('GET', root)).source.kind, 'draft-answer')
    assert.equal(questions, 1)
    assert.equal((await f.json('GET', '/api/teams')).teams.length, 1)
    const other = await session.newPage()
    await other.goto(page.url())
    await other.getByLabel('草稿名称', { exact: true }).fill('第二页的输入')
    const editingUrl = other.url()
    await other.getByRole('link', { name: '回到创建来源' }).click()
    let leave = other.getByRole('dialog', { name: '业务还在搭建中' })
    await leave.getByRole('button', { name: '继续搭建' }).click()
    assert.equal(other.url(), editingUrl)
    await other.getByRole('link', { name: '回到创建来源' }).click()
    leave = other.getByRole('dialog', { name: '业务还在搭建中' })
    await leave.getByRole('button', { name: '保留草案离开' }).click()
    await other.waitForURL('**/#home')
    await other.goto(editingUrl)
    assert.equal(await other.getByLabel('草稿名称', { exact: true }).inputValue(), '第二页的输入')
    await page.getByLabel('草稿名称', { exact: true }).fill('第一位编辑者')
    await page.getByRole('button', { name: '保存草稿', exact: true }).click()
    await page.getByText(/v3 · 编辑草案/).waitFor()
    await other.getByText(/其他页面已经保存了新版本/).waitFor()
    await other.reload()
    assert.equal(await other.getByLabel('草稿名称', { exact: true }).inputValue(), '第二页的输入')
    await other.getByRole('button', { name: '已核对新版，继续编辑' }).click()
    await other.getByRole('button', { name: '保存草稿', exact: true }).click()
    await other.getByText(/v4 · 编辑草案/).waitFor()
    await other.getByRole('button', { name: '预览本次采用', exact: true }).click()
    await other.getByRole('button', { name: '确认采用', exact: true }).waitFor()
    const resources = other.getByRole('listbox')
    await resources.getByRole('option', { name: /设备读数/ }).click()
    await other.getByText('温度', { exact: true }).waitFor()
    await resources.getByRole('option', { name: /设备看板/ }).click()
    await other.getByText('匹配设备', { exact: true }).waitFor()
    await other.getByText('选定温度的设备 · 单值', { exact: true }).waitFor()
    await other.getByRole('button', { name: '关闭预览' }).click()
    assert.equal((await f.json('GET', '/api/teams')).teams.length, 1)
    await other.getByRole('button', { name: '预览本次采用', exact: true }).click()
    await resources.getByRole('option', { name: /设备看板/ }).click()
    if (process.env.TELOA_UI_EVIDENCE)
      await other.screenshot({
        path: join(process.env.TELOA_UI_EVIDENCE, 'current-resource-preview.png'),
      })
    await other.route(
      '**' + root + '/adopt',
      async (route) => {
        assert.ok((await route.fetch()).ok())
        await route.abort()
      },
      { times: 1 },
    )
    await other.getByRole('button', { name: '确认采用', exact: true }).click()
    const applied = await until(
      () => f.json('GET', root),
      (r) => r.status === 'adopted',
      'committed preview',
    )
    await other.reload()
    await other.getByText(/v5 · 已采用/).waitFor()
    assert.equal((await f.json('GET', '/api/teams/' + applied.teamId)).name, '第二页的输入')
    assert.equal((await f.json('GET', '/api/teams')).teams.length, 2)
    await other.getByRole('button', { name: '草稿版本' }).click()
    await other.getByRole('button', { name: '库房工作团队 · v2' }).click()
    const edition = other
      .getByRole('region', { name: '草稿版本' })
      .locator('[data-draft-edition="2"]')
    await edition.waitFor()
    assert.equal(await edition.textContent(), doc)
    const main = await f.json('POST', '/conversations/assistant')
    const run = await f.json('POST', '/conversations/' + main.id + '/messages', {
      requestId: randomUUID(),
      text: '整理一份设备记录定义',
    })
    await until(
      () => f.json('GET', '/conversations/' + main.id + '/messages'),
      (v) => v.messages.some((m) => m.id === run.replyMessageId),
      'confirmed private answer',
    )
    await page.goto(f.base + '/#conversation=' + main.id)
    await page.getByRole('button', { name: '从这段回复制作资源' }).click()
    const entry = page.getByRole('dialog')
    await entry.getByLabel('定义内容').selectOption({ label: '设备团队' })
    await entry.getByRole('button', { name: '保存草稿' }).click()
    await page.getByRole('button', { name: '预览本次采用', exact: true }).waitFor()
    const extractedId = new URLSearchParams(new URL(page.url()).hash.split('?')[1]).get('draft'),
      extracted = await f.json('GET', '/api/resource-drafts/' + extractedId)
    assert.equal(extracted.document, doc)
    assert.equal(extracted.source.messageId, run.replyMessageId)
    await page.getByRole('button', { name: '放弃草案', exact: true }).click()
    await page.getByRole('button', { name: '确认放弃', exact: true }).click()
    await page.getByText(/v2 · 放弃草案/).waitFor()
    await page.getByRole('link', { name: '回到创建来源' }).click()
    await page.waitForURL('**/#conversation=' + main.id)
    assert.equal((await f.json('GET', '/api/teams')).teams.length, 2)
    await other.locator('a[href="#business?team=' + applied.teamId + '"]').click()
    await other.getByRole('button', { name: '业务搭建', exact: true }).click()
    await other.getByLabel('草稿名称', { exact: true }).fill('值班配置')
    await other.getByRole('button', { name: '新建资源草稿' }).click()
    await other.getByText('手动编辑业务草案', { exact: true }).click()
    const newDefinition = other.getByRole('group', { name: '添加资源定义', exact: true })
    await newDefinition.getByLabel('业务名称').fill('盘点值班员')
    await newDefinition.getByRole('button', { name: '添加资源定义' }).click()
    await other.getByLabel('职责说明').fill('核对清单并标注缺件')
    await other.getByRole('button', { name: '保存草稿', exact: true }).click()
    await other.getByText(/v2 · 编辑草案/).waitFor()
    await other.setViewportSize({ width: 390, height: 844 })
    await other.getByRole('button', { name: '预览', exact: true }).click()
    await other.getByRole('button', { name: '预览本次采用', exact: true }).click()
    await other
      .getByRole('region', { name: '行业资源预览' })
      .getByText('核对清单并标注缺件', { exact: true })
      .waitFor()
    const team = () => f.json('GET', '/api/teams/' + applied.teamId)
    assert.equal((await team()).employees.length, 0)
    await other.getByRole('button', { name: '关闭预览' }).click()
    assert.equal((await team()).employees.length, 0)
    await other.getByRole('button', { name: '预览本次采用', exact: true }).click()
    await other.getByRole('button', { name: '确认采用', exact: true }).click()
    await other.getByText(/v3 · 已采用/).waitFor()
    assert.deepEqual(
      (await team()).employees.map((e) => e.name),
      ['盘点值班员'],
    )
  },
)
