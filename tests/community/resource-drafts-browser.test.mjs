import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { join, resolve } from 'node:path'
import { test } from 'node:test'
import { setTimeout as delay } from 'node:timers/promises'
import { firefox } from 'playwright'
import { TeloaNode } from '../../packages/teloa/node/lib/index.js'
import { workbenchPlugin } from '../../packages/teloa/platform/lib/domains/workbench/index.js'
import { protocolFixture } from './protocol-fixture.mjs'
import { inventoryPackage } from './business-fixture.mjs'
import { until } from './compose-project.mjs'
import { openWorkbenchPage } from './open-workbench-page.mjs'
import { clickAcrossTaskLayouts } from './pointer-fixture.mjs'

test(
  'Firefox goes from the home assistant to a real resource draft, preserves conflicting edits, and reconciles a lost adoption response',
  { timeout: 150000 },
  async (t) => {
    const f = await protocolFixture(t)
    const template = JSON.parse(inventoryPackage().document)
    // JSON permits an escaped solidus. The saved excerpt must retain the exact source bytes.
    const definition = (title) =>
      JSON.stringify({ ...template, title }).replace('"teloa.team/v1"', '"teloa.team\\/v1"')
    const doc = definition(template.title),
      alternative = definition('备选定义'),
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
    const releaseAnswer = Promise.withResolvers()
    const driver = async () => quote
    driver.answerQuestion = async (turn) => {
      assert.ok(turn.text.includes('货架盘点'))
      assert.ok(turn.text.includes('库房登记簿'))
      questions++
      await releaseAnswer.promise
      return quote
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
      releaseAnswer.resolve()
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
    const formalTeams = async () =>
      (await f.json('GET', '/api/teams')).teams.filter((team) => !team.isGeneral && !team.isExample)
    await openWorkbenchPage(page, f.base + '/#home', 'signed-in')
    const guide = page.getByRole('heading', { name: '从第一项工作开始' }).locator('..')
    if (process.env.TELOA_UI_EVIDENCE) {
      for (const [width, height, label] of [
        [1360, 900, 'desktop'],
        [390, 844, 'narrow'],
      ]) {
        await page.setViewportSize({ width, height })
        await guide.screenshot({
          path: join(process.env.TELOA_UI_EVIDENCE, 'current-first-work-' + label + '.png'),
          animations: 'disabled',
        })
      }
      await page.setViewportSize({ width: 1360, height: 900 })
    }
    const [models] = await Promise.all([
      page.waitForResponse(
        (response) =>
          response.url() === f.base + '/api/settings/models' &&
          response.request().method() === 'GET',
      ),
      page.waitForURL(f.base + '/#settings?section=models'),
      guide.getByRole('link', { name: '配置模型' }).click(),
    ])
    assert.equal(models.status(), 200)
    assert.equal((await models.json()).preferences.primaryId, null)
    const mainModel = page.getByRole('combobox', { name: '工作空间默认模型', exact: true })
    await mainModel.waitFor()
    await page.getByRole('link', { name: '添加模型账号', exact: true }).click()
    await page.getByRole('combobox', { name: /^类型/ }).selectOption('model')
    assert.equal(await page.getByRole('combobox', { name: /^所属范围/ }).inputValue(), '')
    await page.getByLabel('名称', { exact: true }).fill('开箱模型')
    await page.getByLabel('模型标识', { exact: true }).fill('synthetic-first')
    await page.getByLabel('服务地址', { exact: true }).fill('http://127.0.0.1:9/v1')
    await page.getByRole('button', { name: '保存', exact: true }).click()
    await page.getByRole('link', { name: '工作空间默认模型', exact: true }).click()
    await mainModel.selectOption({ label: '开箱模型 · synthetic-first' })
    await page.getByRole('button', { name: '保存修改', exact: true }).click()
    await until(
      () => f.json('GET', '/api/settings/models'),
      (saved) =>
        saved.choices.some(
          (m) => m.id === saved.preferences.primaryId && m.model === 'synthetic-first',
        ),
      'primary model selected by the owner',
    )
    await page.goto(f.base + '/#home')
    await guide.getByText('我想……', { exact: true }).click()
    await guide.getByRole('link', { name: '查看团队的业务看板' }).click()
    await page.locator('[data-team-directory]').waitFor()
    await page.goBack()
    await guide.getByText('交办第一件事', { exact: true }).click()
    assert.equal(
      await guide.getByRole('link', { name: 'Teloa 助手', exact: true }).getAttribute('href'),
      '#assistant',
    )
    await guide.getByRole('link', { name: '选择员工' }).click()
    await page
      .locator('[data-team-directory]')
      .getByRole('combobox', { name: '团队', exact: true })
      .waitFor()
    await page.goBack()
    assert.equal((await formalTeams()).length, 0)
    await clickAcrossTaskLayouts(
      page,
      guide.getByRole('link', { name: '请助手帮我搭建第一个团队' }),
    )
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
    const goal = page.getByLabel('希望团队完成什么工作？')
    await goal.fill('a'.repeat(16000))
    await page.getByLabel('团队会用到哪些系统？（可选）').fill('库房登记簿')
    assert.equal(
      await page.getByRole('button', { name: '请助手起草', exact: true }).isDisabled(),
      true,
    )
    await page.getByRole('alert').filter({ hasText: '16,000' }).waitFor()
    assert.equal((await f.json('GET', root + '/questions')).items.length, 0)
    await goal.fill('帮我设计货架盘点的团队。')
    if (process.env.TELOA_UI_EVIDENCE)
      await page.getByRole('region', { name: '请助手起草' }).screenshot({
        path: join(process.env.TELOA_UI_EVIDENCE, 'current-first-team-questions.png'),
        animations: 'disabled',
      })
    await page.getByRole('button', { name: '请助手起草', exact: true }).click()
    await page.getByRole('button', { name: '重试', exact: true }).waitFor()
    const pending = (await f.json('GET', root + '/questions')).items
    assert.equal(pending.length, 1)
    assert.ok(pending[0].instruction.includes('库房登记簿'))
    assert.equal(pending[0].state, 'not-started')
    assert.equal(questions, 0)
    await f.json('PUT', '/api/settings/models', {
      expectedRevision: selected.revision,
      preferences: original.preferences,
    })
    await page.reload()
    await page.getByRole('button', { name: '重试', exact: true }).click()
    const builder = page.getByRole('region', { name: '请助手起草' })
    const excerpt = builder.getByRole('combobox', { name: '定义内容', exact: true })
    const previewState = builder.getByRole('region', { name: '草案预览状态' })
    await previewState.getByText('正在生成草案预览…', { exact: true }).waitFor()
    const answerPath = (url) => url.pathname === root + '/questions/' + pending[0].id
    let slowRead = false
    await page.route(answerPath, async (route) => {
      const response = await route.fetch()
      if ((await response.json()).state === 'completed') {
        slowRead = true
        await delay(1250)
      }
      await route.fulfill({ response }).catch(() => {})
    })
    releaseAnswer.resolve()
    await excerpt.selectOption({ label: JSON.parse(doc).title })
    await page.unroute(answerPath)
    assert.equal(slowRead, true)
    assert.equal(await previewState.count(), 0)
    await page.getByRole('button', { name: '将这份建议存为草稿' }).click()
    await page.getByText(/v2 · 编辑草案/).waitFor()
    await previewState.getByText(/草案预览已更新/).waitFor()
    if (process.env.TELOA_UI_EVIDENCE) {
      for (const width of [1360, 390]) {
        await page.setViewportSize({ width, height: 900 })
        await previewState.screenshot({
          path: join(process.env.TELOA_UI_EVIDENCE, 'current-builder-receipt-' + width + '.png'),
          animations: 'disabled',
        })
      }
      await page.setViewportSize({ width: 1360, height: 900 })
    }
    await excerpt.selectOption({ label: '备选定义' })
    assert.equal(await previewState.count(), 0)
    await page.reload()
    await previewState.getByText(/草案预览已更新/).waitFor()
    assert.equal(await excerpt.locator('option:checked').textContent(), JSON.parse(doc).title)
    assert.deepEqual(
      (await f.json('GET', root + '/questions')).items.map((q) => q.requestId),
      [pending[0].requestId],
    )
    assert.equal((await f.json('GET', root)).source.kind, 'draft-answer')
    assert.equal(questions, 1)
    assert.equal((await formalTeams()).length, 0)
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
    await previewState.getByText('这段建议已保存为草稿 v2。').waitFor()
    await other.getByText(/其他页面已经保存了新版本/).waitFor()
    const delayedReview = f.holdNextResponse('GET', root + '/questions/' + pending[0].id)
    await other.reload()
    assert.equal(await other.getByLabel('草稿名称', { exact: true }).inputValue(), '第二页的输入')
    const rebase = other.getByRole('button', { name: '已核对新版，继续编辑' })
    try {
      assert.equal(await delayedReview.received, 200)
      await rebase.scrollIntoViewIfNeeded()
      const box = await rebase.boundingBox()
      await other.mouse.move(box.x + box.width / 2, box.y + box.height / 2)
      await other.mouse.down()
      delayedReview.release()
      await other.getByText('助手的建议稿', { exact: true }).waitFor()
      await other.mouse.up()
      await rebase.waitFor({ state: 'hidden', timeout: 3000 })
    } finally {
      delayedReview.release()
    }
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
    const answer = f.holdNextResponse('GET', root + '/questions/' + pending[0].id)
    await other.reload()
    await other.getByText(/v5 · 已采用/).waitFor()
    assert.equal((await f.json('GET', '/api/teams/' + applied.teamId)).name, '第二页的输入')
    assert.equal((await f.json('GET', '/api/teams')).teams.length, 2)
    const history = other.getByRole('button', { name: '草稿版本', exact: true })
    try {
      assert.equal(await answer.received, 200)
      await history.hover()
      await other.mouse.down()
      answer.release()
      await other.getByText('助手的建议稿', { exact: true }).waitFor()
      await other.mouse.up()
      await other.getByRole('button', { name: '草稿版本', exact: true, expanded: true }).waitFor()
    } finally {
      answer.release()
    }
    await other.getByRole('button', { name: '库房工作团队 · v2' }).click()
    const edition = other
      .getByRole('region', { name: '草稿版本' })
      .locator('[data-draft-edition="2"]')
    await edition.waitFor()
    assert.equal(await edition.textContent(), doc)
    const handle = await history.boundingBox()
    await other.mouse.move(handle.x + handle.width / 2, handle.y + handle.height / 2)
    await other.mouse.down()
    await other.mouse.move(handle.x + handle.width + 16, handle.y + handle.height / 2)
    await other.mouse.up()
    assert.equal(await history.getAttribute('aria-expanded'), 'true')
    await history.focus()
    await other.keyboard.press('Enter')
    await edition.waitFor({ state: 'hidden' })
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
    await clickAcrossTaskLayouts(page, page.getByRole('button', { name: '从这段回复制作资源' }))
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
    const later = await f.json('POST', '/conversations/' + main.id + '/messages', {
      requestId: randomUUID(),
      text: '再核对一次这份团队定义',
    })
    await until(
      () => f.json('GET', '/conversations/' + main.id + '/messages'),
      (v) => v.messages.some((m) => m.id === later.replyMessageId && m.body === quote),
      'another confirmed reply with the same definition',
    )
    await page.getByRole('link', { name: '回到创建来源' }).click()
    const sourceHash = '#conversation=' + main.id + '&message=' + run.replyMessageId
    await page.waitForURL((url) => url.hash === sourceHash, { timeout: 10000 })
    await until(
      () => page.evaluate(() => globalThis.document.activeElement?.getAttribute('data-message-id')),
      (id) => id === run.replyMessageId,
      'focus on the reply that supplied the team definition',
    )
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

    await peer.stop()
    await connected
    const reader = await browser.newPage({
      locale: 'zh-CN',
      viewport: { width: 1360, height: 900 },
    })
    assert.ok(
      (
        await reader.request.post(f.base + '/api/session/login', {
          data: { password: 'synthetic owner' },
        })
      ).ok(),
    )
    await reader.goto(f.base + '/#conversation=' + main.id, { waitUntil: 'commit' })
    const card = reader.locator('[data-object-id="' + extractedId + '"]')
    const openCard = card.getByRole('button')
    await openCard.waitFor()
    assert.match(await card.innerText(), /设备团队[\s\S]*v1/)
    if (process.env.TELOA_UI_EVIDENCE)
      await card.screenshot({
        path: join(process.env.TELOA_UI_EVIDENCE, 'current-reply-draft-card-desktop.png'),
      })
    const pinnedEdition = f.base + '/api/resource-drafts/' + extractedId + '/editions/1'
    let reads = 0
    await reader.route(pinnedEdition, async (route) => {
      assert.equal(route.request().method(), 'GET')
      const response = await route.fetch()
      assert.ok(response.ok())
      const value = await response.json()
      reads++
      if (reads === 1) return route.fulfill({ json: { ...value, draftId: randomUUID() } })
      if (reads === 2) return route.fulfill({ json: { ...value, document: '无关草稿片段' } })
      return route.fulfill({ response })
    })
    await openCard.press('Enter')
    const drawer = reader.getByRole('dialog')
    for (let n = 1; n <= 2; n++) {
      await drawer.getByRole('alert').filter({ hasText: '与这段回复保存的版本不一致' }).waitFor()
      assert.equal(await drawer.locator('pre, a').count(), 0)
      assert.equal(reads, n)
      await drawer.getByRole('button', { name: '重试' }).press('Enter')
    }
    const editionText = drawer.locator('[data-saved-draft-edition="1"] pre')
    await editionText.waitFor()
    assert.equal(await editionText.textContent(), doc)
    assert.doesNotMatch(await drawer.innerText(), /私人附言|备选定义|无关草稿片段/)
    await reader.keyboard.press('Escape')
    await drawer.waitFor({ state: 'hidden' })
    await reader.setViewportSize({ width: 390, height: 844 })
    await reader.waitForFunction(() => globalThis.innerWidth === 390)
    const bounds = await card.boundingBox()
    assert.ok(bounds.width > 0 && bounds.x >= 0 && bounds.x + bounds.width <= 391)
    if (process.env.TELOA_UI_EVIDENCE)
      await card.screenshot({
        path: join(process.env.TELOA_UI_EVIDENCE, 'current-reply-draft-card-narrow.png'),
      })
    await openCard.press('Enter')
    await editionText.waitFor()
    await drawer.getByRole('link', { name: '打开当前草稿' }).press('Enter')
    await reader.getByText(/v2 · 放弃草案/).waitFor()
    assert.equal(
      new URLSearchParams(new URL(reader.url()).hash.split('?')[1]).get('draft'),
      extractedId,
    )
    assert.equal((await f.json('GET', '/api/teams')).teams.length, 2)
  },
)
