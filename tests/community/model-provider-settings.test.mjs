import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { resolve } from 'node:path'
import { test } from 'node:test'
import { protocolFixture } from './protocol-fixture.mjs'
import { recordTeam } from './business-fixture.mjs'
import { launchLoopbackFirefox } from './loopback-browser.mjs'
import { workbenchPlugin } from '../../packages/teloa/platform/lib/domains/workbench/index.js'
import { withRuntimeModel } from '../../packages/teloa/platform/lib/domains/models/index.js'
import { openPeer } from './scripted-node.mjs'
import {
  canonicalJson,
  chatCapability,
  modelProviderCapability,
  openScopedInput,
  personalModelCapability,
  personalModelInput,
  requestProof,
  runtimeModel,
  scopedKey,
  sha256,
} from '../../packages/teloa/protocol/lib/node/index.js'

test(
  'model providers require a negotiated Node capability before admission and again before issuing scoped credentials',
  { timeout: 60000 },
  async (t) => {
    const { api, json, base, endpoint, journal, pairing, closePeers } = await protocolFixture(t)
    const value = { kind: 'aws', accessKeyId: randomUUID(), secretAccessKey: randomUUID() }
    const stored = await json('POST', '/api/credentials', { name: 'Test AWS', value })
    const account = await json('POST', '/api/accounts', {
      name: 'Test Bedrock',
      kind: 'model',
      teamId: null,
      settings: {
        provider: 'amazon-bedrock',
        region: 'us-west-2',
        model: 'test-profile',
        secret: { mode: 'platform', credentialId: stored.id },
      },
    })
    const { revision, preferences } = await json('GET', '/api/settings/models')
    await json('PUT', '/api/settings/models', {
      expectedRevision: revision,
      preferences: { ...preferences, primaryId: account.id },
    })
    const { id } = await json('POST', '/conversations/assistant')
    const root = '/conversations/' + id + '/messages'
    const request = { requestId: randomUUID(), text: 'Synthetic request' }
    const connect = (...extra) =>
      openPeer(endpoint, pairing, journal.key, {
        capabilities: [chatCapability, personalModelCapability, ...extra],
      })
    let peer = await connect()
    closePeers(async () => peer.stop())
    const denied = await api('POST', root, request)
    assert.equal(denied.status, 409)
    assert.equal((await denied.json()).error, 'node_model_capability_required')
    assert.equal((await json('GET', root)).messages.length, 0)
    await peer.stop()
    peer = await connect(modelProviderCapability)
    const { executionId } = await json('POST', root, request)
    const command = await peer.receive('command')
    const recipient = await scopedKey()
    const path = '/node/executions/' + executionId + '/model'
    const body = canonicalJson(recipient.publicKey)
    const claim = () =>
      fetch(base + path, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'x-teloa-proof': requestProof(journal.key, command.commandId, 'POST', path, sha256(body)),
        },
        body,
      })
    const allowed = await claim()
    assert.equal(allowed.status, 200)
    const input = await openScopedInput(
      recipient.privateKey,
      personalModelInput,
      (await allowed.json()).sealed,
    )
    assert.deepEqual(input.model.secret.value, value)
    await peer.stop()
    peer = await connect()
    const downgraded = await claim()
    assert.equal(downgraded.status, 409)
    assert.equal((await downgraded.json()).error, 'node_model_capability_required')
  },
)

test(
  'typed credentials stay encrypted and scoped through binding, whole-group rotation and revocation',
  { timeout: 90000 },
  async (t) => {
    const f = await protocolFixture(t, { pairAssistant: false }),
      owner = await f.json('GET', '/api/session')
    const aws = {
      kind: 'aws',
      accessKeyId: randomUUID(),
      secretAccessKey: randomUUID(),
      sessionToken: randomUUID(),
    }
    const credential = await f.json('POST', '/api/credentials', { name: 'AWS', value: aws })
    const team = await recordTeam(f.json, '测试范围'),
      scoped = await f.json('POST', '/api/credentials', {
        name: 'AWS team',
        value: aws,
        teamId: team.id,
      })
    const ref = (c) => ({ mode: 'platform', credentialId: c.id })
    const account = (settings) => ({ kind: 'model', teamId: null, name: 'Model', settings })
    const bedrock = {
      provider: 'amazon-bedrock',
      region: 'eu-west-1',
      model: 'amazon.nova-lite-v1:0',
      secret: ref(credential),
    }
    const saved = await f.json('POST', '/api/accounts', account(bedrock))
    const headers = await f.json('POST', '/api/credentials', {
      name: 'Gateway',
      value: { kind: 'headers', fields: { tenant: randomUUID(), token: randomUUID() } },
    })
    const gateway = {
      provider: 'openai-compatible',
      model: 'gw',
      url: 'https://example.invalid/v1',
      secret: ref(headers),
      headers: [{ name: 'X-Api-Key', field: 'token' }],
    }
    const headerAccount = await f.json('POST', '/api/accounts', account(gateway))
    const area = (await f.json('GET', '/api/settings/models')).choices
    assert.ok(area.some((c) => c.id === saved.id && c.active))
    assert.ok(area.some((c) => c.id === headerAccount.id && c.active))
    for (const [body, status] of [
      [account({ ...bedrock, secret: ref(headers) }), 422],
      [account({ ...bedrock, secret: ref(scoped) }), 403],
      [account({ ...bedrock, region: undefined }), 400],
      [account({ ...bedrock, url: gateway.url }), 400],
      [account({ ...bedrock, secret: { mode: 'none' } }), 400],
      [account({ ...bedrock, model: 'arn:aws:bedrock:us-west-2:123:inference-profile/test' }), 400],
      [account({ ...gateway, headers: [{ name: 'X-Key', field: 'missing' }] }), 422],
      [
        account({
          ...gateway,
          headers: [
            { name: 'X-Test', field: 'token' },
            { name: 'x-test', field: 'tenant' },
          ],
        }),
        400,
      ],
      [account({ ...gateway, headers: [{ name: 'Host', field: 'tenant' }] }), 400],
      [
        {
          kind: 'connection',
          teamId: null,
          name: 'external',
          settings: { url: gateway.url, secret: ref(credential) },
        },
        422,
      ],
    ])
      assert.equal((await f.api('POST', '/api/accounts', body)).status, status)
    const raw = await f.ctx.database.pool.query(
      'SELECT encrypted FROM platform_credentials WHERE id=$1',
      [credential.id],
    )
    const meta = JSON.stringify([
      credential,
      saved,
      await f.json('GET', '/api/credentials'),
      raw.rows[0].encrypted.toString(),
    ])
    for (const token of [aws.accessKeyId, aws.secretAccessKey, aws.sessionToken])
      assert.ok(!meta.includes(token))
    assert.deepEqual(headers.fields, ['tenant', 'token'])
    const scopedHeaders = await f.ctx.database.transaction((c) =>
      withRuntimeModel(
        f.ctx.credentials,
        c,
        owner,
        null,
        gateway,
        { modelProviders: true, modelDetails: true },
        async (model) => runtimeModel.parse(model),
      ),
    )
    assert.deepEqual(Object.keys(scopedHeaders.secret.value.fields), ['token'])
    const issue = () =>
      f.ctx.database.transaction((c) =>
        withRuntimeModel(
          f.ctx.credentials,
          c,
          owner,
          null,
          bedrock,
          { modelProviders: true, modelDetails: true },
          async (model) => runtimeModel.parse(model),
        ),
      )
    assert.deepEqual((await issue()).secret.value, aws)
    await assert.rejects(
      f.ctx.database.transaction((c) =>
        f.ctx.credentials.use(c, owner, null, credential.id, async () => true),
      ),
      /credential_unavailable/,
    )
    const val = { kind: 'aws', accessKeyId: randomUUID(), secretAccessKey: randomUUID() }
    const change = (c, body) => f.api('POST', '/api/credentials/' + c.id + '/change', body)
    assert.equal(
      (await change(credential, { action: 'rotate', version: 1, value: 'wrong' })).status,
      409,
    )
    assert.equal(
      (
        await change(headers, {
          action: 'rotate',
          version: 1,
          value: { kind: 'headers', fields: { token: 'different' } },
        })
      ).status,
      409,
    )
    const concurrent = await Promise.all(
      [1, 2].map(() => change(credential, { action: 'rotate', version: 1, value: val })),
    )
    assert.deepEqual(concurrent.map((r) => r.status).sort(), [200, 409])
    assert.deepEqual((await issue()).secret.value, val)
    assert.equal((await change(credential, { action: 'revoke', version: 2 })).status, 200)
    await assert.rejects(issue(), /credential_unavailable/)
    assert.equal(
      (await f.json('GET', '/api/settings/models')).choices.find((c) => c.id === saved.id).active,
      false,
    )
  },
)
test(
  'Firefox configures Bedrock and multiple custom headers inside provider cards without a vault round trip',
  { timeout: 90000 },
  async (t) => {
    const f = await protocolFixture(t, { pairAssistant: false })
    f.ctx.plugin(workbenchPlugin, { directory: resolve('packages/teloa/workbench/dist') })
    await f.ctx.lifecycle.flush()
    const browser = await launchLoopbackFirefox()
    t.after(() => browser.close())
    const page = await browser.newPage({
      locale: 'zh-CN',
      colorScheme: 'dark',
      viewport: { width: 1100, height: 1040 },
    })
    page.setDefaultTimeout(8000)
    const errors = []
    page.on('pageerror', (e) => errors.push(e.message))
    assert.ok(
      (
        await page.request.post(f.base + '/api/session/login', {
          data: { password: 'synthetic owner' },
        })
      ).ok(),
    )
    await page.goto(f.base + '/#settings?section=models')
    const models = page.getByRole('region', { name: '模型提供商', exact: true })
    await models.getByRole('button', { name: '编辑 DeepSeek' }).click()
    await models.getByLabel('API 密钥', { exact: true }).fill('synthetic-test-key')
    const customSettings = models.getByRole('button', { name: '自定义设置', exact: true })
    assert.equal(await customSettings.getAttribute('aria-expanded'), 'false')
    await customSettings.click()
    const catalog = models.getByRole('region', { name: '模型目录', exact: true })
    const firstRow = catalog.locator('[data-row-key]').first()
    const handle = firstRow.getByRole('button', { name: '调整模型顺序 1' })
    const firstId = firstRow.getByRole('textbox', { name: '模型 ID 1', exact: true })
    await firstRow.hover()
    const gripBox = await handle.boundingBox(),
      inputBox = await firstId.boundingBox()
    assert.ok(gripBox.x + gripBox.width <= inputBox.x, 'the drag handle has its own column')
    assert.equal(
      await firstRow.getByRole('textbox', { name: '显示名称 1', exact: true }).isVisible(),
      true,
    )
    const secondHandle = catalog.getByRole('button', { name: '调整模型顺序 2' })
    await secondHandle.dragTo(firstRow, { targetPosition: { x: 30, y: 4 } })
    await t.waitFor(async () => assert.equal(await firstId.inputValue(), 'deepseek-v4-pro'))
    await handle.press('ArrowDown')
    assert.equal(await firstId.inputValue(), 'deepseek-flash')
    const flash = models.getByRole('button', { name: '模型选项 1' })
    if ((await flash.getAttribute('aria-expanded')) === 'false') await flash.click()
    assert.equal(
      await models.getByLabel('模型 ID 1', { exact: true }).inputValue(),
      'deepseek-flash',
    )
    const capacity = models.getByLabel('上下文窗口 1', { exact: true })
    await capacity.fill('128K')
    await capacity.blur()
    await models.getByLabel('最大输出 token 数 1').fill('16K')
    await models
      .getByRole('group', { name: '输入类型 1' })
      .getByRole('checkbox', { name: '图片' })
      .uncheck()
    await handle.press('ArrowDown')
    assert.equal(await firstId.inputValue(), 'deepseek-v4-pro')
    await models.getByRole('combobox', { name: '重试策略', exact: true }).selectOption('normal')
    await models.getByLabel('API 地址', { exact: true }).fill('https://endpoint.invalid/anthropic')
    const saving = page.waitForResponse(
      (r) => r.url().includes('/api/settings/model-profiles/') && r.request().method() === 'PUT',
    )
    const refresh = f.holdSuccessfulResponses('GET', '/api/settings/model-profiles')
    let deep
    try {
      await models.getByRole('button', { name: '保存', exact: true }).click()
      deep = await (await saving).json()
      await refresh.received
      assert.ok(await models.getByRole('button', { name: '编辑 DeepSeek' }).isDisabled())
    } finally {
      refresh.release()
    }
    assert.deepEqual(
      deep.models.map((m) => m.id),
      ['deepseek-v4-pro', 'deepseek-flash'],
    )
    assert.equal(deep.models[1].contextWindow, 128000)
    assert.equal(deep.models[1].maxTokens, 16000)
    assert.deepEqual(deep.models[1].input, ['text'])
    assert.equal(deep.route.retryPolicy.mode, 'normal')
    await models.getByRole('button', { name: '编辑 DeepSeek' }).click()
    await models.getByRole('button', { name: '清除 API 密钥' }).waitFor()
    await customSettings.click()
    await page.setViewportSize({ width: 390, height: 844 })
    assert.equal(await firstId.inputValue(), 'deepseek-v4-pro')
    assert.equal(
      await firstRow.getByRole('textbox', { name: '显示名称 1', exact: true }).isVisible(),
      false,
    )
    await flash.click()
    const narrowName = firstRow.getByRole('textbox', { name: '显示名称 1', exact: true })
    await narrowName.waitFor()
    const narrowBox = await narrowName.boundingBox()
    assert.ok(narrowBox.width > 0 && narrowBox.x >= 0 && narrowBox.x + narrowBox.width <= 391)
    await page.setViewportSize({ width: 1100, height: 1040 })
    if (process.env.TELOA_UI_EVIDENCE) {
      if ((await flash.getAttribute('aria-expanded')) === 'false') await flash.click()
      await models
        .getByRole('listitem')
        .filter({ has: page.getByRole('button', { name: '编辑 DeepSeek' }) })
        .screenshot({
          path: resolve(process.env.TELOA_UI_EVIDENCE, 'model-settings.png'),
          animations: 'disabled',
        })
    }
    await catalog.getByRole('button', { name: '恢复默认模型' }).click()
    assert.equal(await firstId.inputValue(), 'deepseek-flash')
    await models.getByRole('button', { name: '清除 API 密钥' }).click()
    await models.getByRole('button', { name: '取消', exact: true }).click()
    const unchanged = (await f.json('GET', '/api/settings/model-profiles')).profiles.find(
      (p) => p.id === deep.id,
    )
    assert.ok(unchanged.auth.saved)
    assert.equal(unchanged.models[0].id, 'deepseek-v4-pro')
    for (const [provider, title] of [
      ['amazon-bedrock', 'AWS 模型'],
      ['openai-compatible', '网关模型'],
    ]) {
      await models.getByRole('button', { name: /添加模型提供商/ }).click()
      const catalogTab = models.getByRole('tab', { name: '第三方模型提供商' })
      const customTab = models.getByRole('tab', { name: '自定义模型 API' })
      const builtin = models.getByRole('tabpanel', { name: '第三方模型提供商' })
      const custom = models.getByRole('tabpanel', { name: '自定义模型 API' })
      const editor = provider === 'amazon-bedrock' ? builtin : custom
      if (provider === 'amazon-bedrock') {
        await builtin.getByLabel('提供商', { exact: true }).selectOption(provider)
        await builtin.getByRole('button', { name: '自定义设置', exact: true }).click()
      } else {
        const draftKey = builtin.getByLabel('API 密钥', { exact: true })
        await draftKey.fill('draft-for-catalog-only')
        await customTab.click()
        await custom.getByLabel('Provider ID').fill('private-gateway')
        await customTab.press('ArrowLeft')
        assert.equal(await draftKey.inputValue(), 'draft-for-catalog-only')
        await catalogTab.press('ArrowRight')
        assert.equal(await custom.getByLabel('Provider ID').inputValue(), 'private-gateway')
        assert.equal(await custom.getByLabel('API 密钥', { exact: true }).inputValue(), '')
      }
      await editor.getByLabel('显示名称', { exact: true }).fill(title)
      if (provider === 'amazon-bedrock') {
        await editor.getByLabel('AWS 区域').fill('eu-west-1')
        for (const field of ['Access Key ID', 'Secret Access Key', 'Session Token'])
          await editor.getByLabel(field, { exact: false }).fill(randomUUID())
      } else {
        await editor.getByLabel('API 地址', { exact: true }).fill('https://example.invalid/v1')
        const discovery = Promise.withResolvers()
        const arrived = Promise.withResolvers()
        const customPanel = page.locator(
          '[id="' + (await customTab.getAttribute('aria-controls')) + '"]',
        )
        await page.route(
          '**/api/settings/model-profiles/discover',
          async (route) => {
            arrived.resolve()
            await discovery.promise
            await route.fulfill({ json: [{ id: 'candidate-from-custom' }] })
          },
          { times: 1 },
        )
        try {
          await editor.getByRole('button', { name: '获取可用模型' }).click()
          await arrived.promise
          await catalogTab.click()
        } finally {
          discovery.resolve()
        }
        await customPanel.getByText('获取可用模型', { exact: true }).waitFor({ state: 'attached' })
        const candidates = page.getByRole('dialog', { name: '选择模型' })
        assert.equal(await candidates.count(), 0)
        await customTab.click()
        await candidates.getByText('candidate-from-custom').waitFor()
        await candidates.getByRole('button', { name: '取消', exact: true }).click()
        await editor.getByLabel('鉴权方式').selectOption('headers')
        await editor.getByRole('button', { name: '添加字段' }).click()
        for (const [i, header] of ['Authorization', 'X-Tenant'].entries()) {
          await editor.getByLabel('请求头名称').nth(i).fill(header)
          await editor.getByLabel('凭据值', { exact: true }).nth(i).fill(randomUUID())
        }
        await editor
          .getByLabel(/鉴权前缀/)
          .first()
          .fill('Bearer')
      }
      await editor.getByRole('button', { name: '添加模型', exact: true }).click()
      await editor.getByLabel('模型 ID 1', { exact: true }).fill('synthetic-model')
      await editor.getByLabel('显示名称 1', { exact: true }).fill('Synthetic')
      if (provider === 'openai-compatible')
        assert.equal(await editor.getByRole('button', { name: '恢复默认模型' }).count(), 0)
      const result = page.waitForResponse(
        (r) => r.url().includes('/api/settings/model-profiles/') && r.request().method() === 'PUT',
      )
      await editor.getByRole('button', { name: '保存', exact: true }).click()
      const res = await result
      assert.equal(res.status(), 200)
      const profile = await res.json()
      assert.ok(profile.auth.saved)
      assert.equal(profile.models[0].name, 'Synthetic')
      if (provider === 'openai-compatible')
        assert.deepEqual(
          profile.route.headers.map((h) => h.name),
          ['Authorization', 'X-Tenant'],
        )
      await models.getByRole('button', { name: '编辑 ' + title, exact: true }).click()
      await models.getByRole('button', { name: '更换 API 密钥' }).waitFor()
      await models.getByRole('button', { name: '取消', exact: true }).click()
    }
    assert.equal((await f.json('GET', '/api/credentials')).credentials.length, 0)
    assert.deepEqual(errors, [])
  },
)

test(
  'provider edits retain model bindings, isolate encrypted material and reject stale or partial changes atomically',
  { timeout: 90000 },
  async (t) => {
    const f = await protocolFixture(t, { pairAssistant: false }),
      path = '/api/settings/model-profiles/' + randomUUID()
    const oldKey = randomUUID(),
      newKey = randomUUID()
    const body = {
      teamId: null,
      name: 'Shared gateway',
      expectedRevision: 0,
      route: {
        provider: 'openai-compatible',
        api: 'openai-completions',
        url: 'https://example.invalid/v1',
        routeId: 'shared-gateway',
        headers: [{ name: 'X-Key', field: 'token' }],
        retryPolicy: { mode: 'normal', maxRetries: 4 },
      },
      auth: { action: 'replace', value: { kind: 'headers', fields: { token: oldKey } } },
      models: [
        {
          id: 'fast',
          name: 'Fast',
          input: ['text', 'image'],
          contextWindow: 131072,
          maxTokens: 4096,
          reasoningEfforts: { off: null, high: 'high' },
        },
        { id: 'slow' },
      ],
    }
    const first = await f.json('PUT', path, body)
    assert.equal(first.revision, 1)
    assert.ok(first.auth.saved)
    assert.deepEqual(
      first.models.map((v) => v.id),
      ['fast', 'slow'],
    )
    const prefs = await f.json('GET', '/api/settings/models')
    await f.json('PUT', '/api/settings/models', {
      expectedRevision: prefs.revision,
      preferences: { ...prefs.preferences, primaryId: first.models[0].accountId },
    })
    const rotate = {
      ...body,
      models: first.models.toReversed(),
      auth: { action: 'replace', value: { kind: 'headers', fields: { token: newKey } } },
      expectedRevision: 1,
    }
    const rotated = await f.json('PUT', path, rotate)
    assert.deepEqual(
      rotated.models.map((v) => v.accountId),
      first.models.map((v) => v.accountId).reverse(),
    )
    assert.equal((await f.api('PUT', path, rotate)).status, 409)
    const cred = async () =>
      (
        await f.ctx.database.pool.query(
          'SELECT id,encrypted,version FROM platform_credentials WHERE model_profile=$1',
          [first.id],
        )
      ).rows[0]
    const before = await cred()
    assert.ok(!JSON.stringify(before).includes(newKey))
    assert.equal((await f.json('GET', '/api/credentials')).credentials.length, 0)
    assert.equal(
      (await f.api('PUT', path, { ...rotate, expectedRevision: 2, models: [rotated.models[0]] }))
        .status,
      409,
    )
    assert.deepEqual(await cred(), before)
    const clear = await f.json('PUT', path, {
      ...rotate,
      expectedRevision: 2,
      auth: { action: 'clear' },
    })
    assert.equal(clear.auth.saved, false)
    assert.ok(
      !(await f.json('GET', '/api/settings/models')).choices.find(
        (m) => m.id === first.models[0].accountId,
      ).active,
    )
    assert.equal(
      (await f.json('PUT', path, { ...rotate, expectedRevision: 3, auth: { action: 'retain' } }))
        .revision,
      4,
    )
    const shared = await f.json('POST', '/api/credentials', { name: 'original', value: oldKey })
    const legacy = await f.json('POST', '/api/accounts', {
      kind: 'model',
      teamId: null,
      name: 'Legacy',
      settings: {
        provider: 'openai',
        model: 'legacy',
        secret: { mode: 'platform', credentialId: shared.id },
      },
    })
    const profiles = (await f.json('GET', '/api/settings/model-profiles')).profiles
    const existing = profiles.find((p) => p.id === legacy.id)
    const saved = await f.json('PUT', '/api/settings/model-profiles/' + legacy.id, {
      expectedRevision: existing.revision,
      teamId: null,
      name: existing.name,
      route: existing.route,
      models: existing.models,
      auth: { action: 'replace', value: newKey },
    })
    assert.equal(saved.models[0].accountId, legacy.id)
    assert.deepEqual(
      (await f.json('GET', '/api/credentials')).credentials.map((c) => c.id),
      [shared.id],
    )
    assert.equal(
      (
        await f.api('POST', '/api/settings/model-profiles/discover', {
          profileId: legacy.id,
          useSaved: true,
          route: { provider: 'openai', url: 'https://example.invalid/v1' },
        })
      ).status,
      409,
    )
  },
)
