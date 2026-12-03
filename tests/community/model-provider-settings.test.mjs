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
      withRuntimeModel(f.ctx.credentials, c, owner, null, gateway, true, async (model) =>
        runtimeModel.parse(model),
      ),
    )
    assert.deepEqual(Object.keys(scopedHeaders.secret.value.fields), ['token'])
    const issue = () =>
      f.ctx.database.transaction((c) =>
        withRuntimeModel(f.ctx.credentials, c, owner, null, bedrock, true, async (model) =>
          runtimeModel.parse(model),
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
  'Firefox configures Bedrock and multiple custom headers by visiting the vault and returning to the model draft',
  { timeout: 90000 },
  async (t) => {
    const f = await protocolFixture(t, { pairAssistant: false })
    f.ctx.plugin(workbenchPlugin, { directory: resolve('packages/teloa/workbench/dist') })
    await f.ctx.lifecycle.flush()
    const browser = await launchLoopbackFirefox()
    t.after(() => browser.close())
    const page = await browser.newPage({ locale: 'zh-CN' })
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
    await page.locator('a[href="#settings?section=model-providers"]').click()
    const models = page.locator('[data-teloa-settings-page="model-providers"]'),
      vault = page.locator('[data-teloa-settings-page="credentials"]')
    for (const [provider, title] of [
      ['amazon-bedrock', 'AWS 模型'],
      ['openai-compatible', '网关模型'],
    ]) {
      await models.getByLabel('提供商', { exact: true }).selectOption(provider)
      await models.getByLabel('名称', { exact: true }).fill(title)
      await models.locator('input[list]').fill('synthetic-model')
      if (provider === 'amazon-bedrock') await models.getByLabel('AWS 区域').fill('eu-west-1')
      else {
        await models.locator('input[type="url"]').fill('https://example.invalid/v1')
        await models.getByLabel('鉴权方式').selectOption('headers')
      }
      await models.getByRole('button', { name: '去密钥库配置凭据' }).click()
      await vault.getByLabel('名称', { exact: true }).fill(title + '凭据')
      assert.equal(
        await vault.getByLabel('类型', { exact: true }).inputValue(),
        provider === 'amazon-bedrock' ? 'aws' : 'headers',
      )
      if (provider === 'amazon-bedrock') {
        for (const name of ['accessKeyId', 'secretAccessKey', 'sessionToken'])
          await vault.locator('input[name="' + name + '"]').fill(randomUUID())
      } else {
        await vault.getByRole('button', { name: '添加字段' }).click()
        for (const [i, name] of ['token', 'tenant'].entries()) {
          await vault.getByLabel('密钥字段名').nth(i).fill(name)
          await vault.getByLabel('凭据值').nth(i).fill(randomUUID())
        }
      }
      await vault.locator('button[type=submit]').click()
      await models.waitFor()
      assert.equal(await models.getByLabel('名称', { exact: true }).inputValue(), title)
      const selected = await models.getByLabel('选择凭据').inputValue()
      assert.ok(selected)
      if (provider === 'openai-compatible') {
        await models.getByRole('button', { name: '添加字段' }).click()
        for (const [i, [header, field]] of [
          ['Authorization', 'token'],
          ['X-Tenant', 'tenant'],
        ].entries()) {
          await models.getByLabel('请求头名称').nth(i).fill(header)
          await models.getByLabel('密钥字段名').nth(i).selectOption(field)
        }
        await models
          .getByLabel(/鉴权前缀/)
          .first()
          .fill('Bearer')
      }
      const result = page.waitForResponse(
        (r) => r.url() === f.base + '/api/accounts' && r.request().method() === 'POST',
      )
      await models.locator('button[type=submit]').click()
      const response = await result
      assert.ok(response.ok())
      const { settings } = await response.json()
      assert.equal(settings.provider, provider)
      assert.equal(settings.secret.credentialId, selected)
      if (provider === 'openai-compatible')
        assert.deepEqual(settings.headers, [
          { name: 'Authorization', field: 'token', scheme: 'Bearer' },
          { name: 'X-Tenant', field: 'tenant' },
        ])
    }
    const list = await f.json('GET', '/api/credentials')
    assert.equal(list.credentials.length, 2)
    assert.deepEqual(errors, [])
  },
)
