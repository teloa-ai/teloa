import assert from 'node:assert/strict'
import { generateKeyPairSync, randomUUID } from 'node:crypto'
import { readFile, stat } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { test } from 'node:test'
import { employeeGrantProposalStatus } from '../../packages/teloa/protocol/lib/index.js'
import { publicIdentity } from '../../packages/teloa/protocol/lib/node/index.js'
import { protocolFixture } from './protocol-fixture.mjs'
import { openPeer } from './scripted-node.mjs'
import { pairedEnvironments } from './conversation-environment-fixture.mjs'
import { inventoryPackage, recordTeam } from './business-fixture.mjs'
import { schedulePackage } from './schedule-package-fixture.mjs'
import { workbenchPlugin } from '../../packages/teloa/platform/lib/domains/workbench/index.js'
import { launchLoopbackFirefox } from './loopback-browser.mjs'
import { openWorkbenchPage } from './open-workbench-page.mjs'
import { until } from './compose-project.mjs'

test(
  'the original assistant reply can propose grants, but only confirmation applies the reviewed group of changes',
  { timeout: 90000 },
  async (t) => {
    let proposal
    const f = await pairedEnvironments(
      t,
      async () =>
        '请核对团队和员工。\n\n```teloa-permissions\n' + JSON.stringify(proposal) + '\n```',
    )
    const pack = JSON.parse(inventoryPackage().document)
    const { resources } = JSON.parse(schedulePackage('0 9 * * *', { source: pack.source }).document)
    pack.resources.push(resources.find((r) => r.kind === 'employee-template'))
    const app = pack.resources.find((r) => r.kind === 'application')
    app.definition.tools.push({ key: 'inspect', title: '检查设备', action: 'read' })
    const team = await recordTeam(f.json, '综合检查组', {
      kind: 'file',
      document: JSON.stringify(pack),
    })
    const employee = team.employees[0]
    const appId = team.resources.find((r) => r.resource.key === app.key).id
    const account = await f.json('POST', '/api/accounts', {
      teamId: team.id,
      kind: 'account',
      name: '合成读取账号',
      settings: { principal: 'synthetic-grant-account', secret: { mode: 'none' } },
    })
    const base = '/api/teams/' + team.id + '/employees/' + employee.id + '/grants'
    const snapshot = () => f.json('GET', base)
    const old = await f.json('POST', base, {
      applicationId: appId,
      accountId: account.id,
      tool: 'inspect',
    })
    const change = (action, tool) => ({
      action,
      application: app.title,
      account: account.name,
      tool,
    })
    proposal = {
      team: team.name,
      employee: employee.name,
      changes: [change('grant', 'read'), change('revoke', 'inspect')],
    }
    await f.json('POST', f.root + '/messages', {
      requestId: randomUUID(),
      text: '请核对读权限和撤回检查权限。',
    })
    const original = await until(
      async () =>
        (await f.json('GET', f.root + '/messages')).messages.find((m) => m.role === 'assistant'),
      Boolean,
      'confirmed proposal',
    )
    const path = f.root + '/messages/' + original.id + '/tool-grants'
    const view = await f.json('GET', path)
    assert.equal(view.state, 'review')
    assert.equal(view.review.employeeId, employee.id)
    assert.equal(view.review.teamId, team.id)
    assert.equal(
      (await f.api('POST', path, { requestId: randomUUID(), proof: '0'.repeat(64) })).status,
      409,
    )
    assert.equal((await f.api('GET', path + '?asEmployee=' + employee.id)).status, 403)
    assert.deepEqual(
      (await snapshot()).grants.filter((g) => g.revokedAt === null).map((g) => g.id),
      [old.id],
    )
    await f.json('DELETE', base + '/' + old.id)
    const currentGrant = await f.json('POST', base, {
      applicationId: appId,
      accountId: account.id,
      tool: 'inspect',
    })
    const stale = await f.api('POST', path, { requestId: randomUUID(), proof: view.review.proof })
    assert.equal(stale.status, 409)
    assert.deepEqual(
      (await snapshot()).grants.filter((g) => g.revokedAt === null).map((g) => g.id),
      [currentGrant.id],
    )
    f.ctx.plugin(workbenchPlugin, { directory: resolve('packages/teloa/workbench/dist') })
    await f.ctx.lifecycle.flush()
    const browser = await launchLoopbackFirefox()
    t.after(() => browser.close())
    const page = await browser.newPage({ locale: 'zh-CN', viewport: { width: 390, height: 844 } })
    assert.ok(
      (
        await page.request.post(f.base + '/api/session/login', {
          data: { password: 'synthetic owner' },
        })
      ).ok(),
    )
    await openWorkbenchPage(page, f.base + '/#conversation=' + f.conversation.id, 'signed-in')
    const item = page.locator('[data-object-id="' + original.id + ':tool-grants"]')
    const dialog = page.getByRole('dialog', { name: '核对员工工具授权' })
    const [reviewResponse] = await Promise.all([
      page.waitForResponse(
        (response) => response.url() === f.base + path && response.request().method() === 'GET',
      ),
      item.getByRole('button').click(),
    ])
    assert.ok(reviewResponse.ok(), await reviewResponse.text())
    assert.equal(employeeGrantProposalStatus.parse(await reviewResponse.json()).state, 'review')
    await dialog
      .getByText('综合检查组 · ' + employee.name, { exact: true })
      .waitFor({ timeout: 10000 })
      .catch(async (error) => {
        throw new Error(await dialog.innerText().catch(() => 'review dialog not available'), {
          cause: error,
        })
      })
    assert.match(await dialog.getByRole('list').innerText(), /授予.*read.*撤回.*inspect/s)
    let posts = 0,
      sent
    await page.route('**' + path, async (route) => {
      if (route.request().method() !== 'POST') return route.continue()
      posts++
      sent = route.request().postDataJSON()
      const response = await route.fetch()
      assert.ok(response.ok(), await response.text())
      return route.fulfill({ status: 503, json: { error: 'lost_response' } })
    })
    await dialog.getByRole('button', { name: '确认授权变更' }).click()
    await dialog.getByRole('alert').waitFor()
    await dialog.getByRole('button', { name: '核对未完成请求' }).click()
    await dialog.getByRole('status').getByText('已完成').waitFor()
    assert.equal(posts, 1)
    const { grants } = await snapshot()
    assert.equal(grants.filter((g) => g.revokedAt === null).length, 1)
    assert.equal(grants.find((g) => g.revokedAt === null).tool, 'read')
    assert.notEqual(grants.find((g) => g.id === currentGrant.id).revokedAt, null)
    const approved = await f.json('GET', path)
    assert.equal(approved.state, 'confirmed')
    assert.deepEqual(await f.json('POST', path, sent), approved.receipt)
    assert.equal((await f.api('POST', path, { ...sent, requestId: randomUUID() })).status, 409)
  },
)

test(
  'team preparation checks live independent Node identities, account scope, encrypted secrets and per-employee grants',
  { timeout: 90000 },
  async (t) => {
    const { api, json, ctx, dir, endpoint, closePeers } = await protocolFixture(t)
    const peers = []
    closePeers(async () => {
      await Promise.all(peers.map((p) => p.stop()))
    })
    const source = {
      kind: 'official',
      source: 'teloa',
      key: 'security-operations',
      version: '1.0.0',
    }
    const provision = async (name, another) => {
      const target = { mode: 'new-team', name },
        preview = await json('POST', '/api/team-preparations/preview', { source, target })
      return (
        await json('POST', '/api/team-preparations', {
          source,
          target,
          requestId: randomUUID(),
          digest: preview.digest,
          createAnother: another,
        })
      ).team
    }
    const teamA = await provision('Synthetic A', false),
      teamB = await provision('Synthetic B', true)
    const urlA = '/api/teams/' + teamA.id,
      urlB = '/api/teams/' + teamB.id
    const empA = teamA.employees[0],
      empB = teamB.employees[0]
    const secret = 'synthetic-' + randomUUID()
    const credential = await json('POST', '/api/credentials', {
      teamId: teamA.id,
      name: 'Synthetic read account',
      value: secret,
    })
    assert.equal(JSON.stringify(credential).includes(secret), false)
    const creds = await json('GET', '/api/credentials')
    assert.equal(JSON.stringify(creds).includes(secret), false)
    assert.equal((await api('GET', '/api/credentials/' + credential.id)).status, 404)
    const raw = await ctx.database.pool.query(
      'SELECT encrypted FROM platform_credentials WHERE id=$1',
      [credential.id],
    )
    assert.equal(raw.rows[0].encrypted.includes(Buffer.from(secret)), false)
    const master = join(dir, 'credential-master.key')
    assert.equal((await readFile(master)).length, 32)
    assert.equal((await stat(master)).mode & 0o077, 0)
    const protectedRef = { mode: 'platform', credentialId: credential.id },
      none = { mode: 'none' }
    const account = (kind, teamId, settings) => ({
      kind,
      teamId,
      name: 'Synthetic ' + kind,
      settings,
    })
    assert.equal(
      (
        await api(
          'POST',
          '/api/accounts',
          account('connection', teamB.id, {
            url: 'https://example.invalid/',
            secret: protectedRef,
          }),
        )
      ).status,
      403,
    )
    const conn = await json(
      'POST',
      '/api/accounts',
      account('connection', teamA.id, { url: 'https://example.invalid/', secret: protectedRef }),
    )
    const accountA = await json(
      'POST',
      '/api/accounts',
      account('account', teamA.id, { principal: 'employee-a', secret: none }),
    )
    const model = await json(
      'POST',
      '/api/accounts',
      account('model', teamA.id, {
        provider: 'dsh-default',
        model: 'default',
        secret: { mode: 'environment', variable: 'SYNTHETIC_MODEL_TOKEN' },
      }),
    )
    assert.deepEqual((await json('GET', urlB + '/accounts')).accounts, [])
    const appA = teamA.resources.find((r) => r.resource.key === 'investigation-tickets')
    const bind = (url, id, kind, reference) =>
      api('PUT', url + '/resources/' + id + '/bindings', { type: kind, reference })
    assert.equal((await bind(urlB, empB.resourceId, 'account', accountA.id)).status, 403)
    assert.equal((await bind(urlA, empA.resourceId, 'account', accountA.id)).status, 200)
    assert.equal((await bind(urlA, empA.resourceId, 'model', model.id)).status, 200)
    assert.equal((await bind(urlA, appA.id, 'connection', conn.id)).status, 200)
    const state = (team, emp) =>
      api('PUT', '/api/teams/' + team.id + '/resources/' + emp.resourceId + '/enabled', {
        enabled: true,
      })
    assert.equal((await state(teamA, empA)).status, 409)
    for (const team of [teamA, teamB]) {
      const key = generateKeyPairSync('ed25519').privateKey
      const pair = await json('POST', '/api/nodes', {
        teamId: team.id,
        nodeKey: publicIdentity(key),
      })
      assert.equal(pair.binding.environmentId, team.environmentId)
      peers.push(await openPeer(endpoint, pair, key))
    }
    assert.equal((await state(teamA, empA)).status, 200)
    assert.equal((await state(teamB, empB)).status, 409)
    const grantPath = urlA + '/employees/' + empA.id + '/grants',
      check = urlA + '/employees/' + empA.id + '/tools/check'
    const selected = { applicationId: appA.id, tool: 'create-ticket', accountId: accountA.id }
    assert.equal((await api('POST', check, selected)).status, 403)
    const employeeView = '?asEmployee=' + empA.id
    const configured = await json('GET', urlA + '/accounts')
    const ownerOnly = [
      ['GET', urlA + '/readiness'],
      ['GET', urlA + '/accounts'],
      [
        'POST',
        '/api/accounts',
        account('account', teamA.id, { principal: 'preview', secret: none }),
      ],
      ['GET', grantPath],
      ['POST', grantPath, selected],
    ]
    for (const [method, path, input] of ownerOnly) {
      assert.equal((await api(method, path + employeeView, input)).status, 403)
    }
    assert.deepEqual(await json('GET', urlA + '/accounts'), configured)
    assert.deepEqual((await json('GET', grantPath)).grants, [])
    const grant = await json('POST', grantPath, selected)
    assert.equal((await api('POST', check + employeeView, selected)).status, 403)
    assert.equal((await api('DELETE', grantPath + '/' + grant.id + employeeView)).status, 403)
    assert.deepEqual(
      (await json('GET', grantPath)).grants.map((g) => g.id),
      [grant.id],
    )
    const second = {
      ...teamA.resources.find((r) => r.resource.kind === 'employee-template').resource,
      key: 'second-reviewer',
      title: 'Second synthetic reviewer',
      dependencies: [],
    }
    const packageSource = {
      kind: 'file',
      document: JSON.stringify({
        format: 'teloa.team/v1',
        source: 'test',
        key: 'additional-reviewer',
        version: '1.0.0',
        title: 'Second reviewer',
        description: 'Synthetic independent employee',
        resources: [second],
      }),
    }
    const { kind, source: publisher, key, version } = second
    const target = {
      mode: 'add-resources',
      teamId: teamA.id,
      selected: [{ kind, source: publisher, key, version }],
    }
    const preview = await json('POST', '/api/team-preparations/preview', {
      source: packageSource,
      target,
    })
    const preparation = {
      source: packageSource,
      target,
      requestId: randomUUID(),
      digest: preview.digest,
    }
    const preparePath = '/api/team-preparations'
    assert.equal(
      (
        await api('POST', preparePath + '/preview' + employeeView, {
          source: packageSource,
          target,
        })
      ).status,
      403,
    )
    assert.equal((await api('POST', preparePath + employeeView, preparation)).status, 403)
    assert.equal((await api('POST', preparePath + employeeView, preparation, '')).status, 401)
    assert.equal((await api('GET', preparePath + '/requests/' + preparation.requestId)).status, 404)
    assert.deepEqual(
      (await json('GET', urlA)).employees.map((person) => person.id),
      [empA.id],
    )
    const added = await json('POST', preparePath, preparation)
    const colleague = added.team.employees.find((person) => person.id !== empA.id)
    assert.notEqual(colleague.identityId, empA.identityId)
    assert.equal((await bind(urlA, colleague.resourceId, 'account', accountA.id)).status, 200)
    assert.equal((await bind(urlA, colleague.resourceId, 'model', model.id)).status, 200)
    assert.equal((await state(teamA, colleague)).status, 200)
    assert.equal(
      (await api('POST', urlA + '/employees/' + colleague.id + '/tools/check', selected)).status,
      403,
    )
    assert.equal((await json('POST', grantPath, selected)).id, grant.id)
    assert.equal((await json('POST', check, selected)).identityId, empA.identityId)
    assert.equal(
      (await api('POST', urlB + '/employees/' + empB.id + '/tools/check', selected)).status,
      404,
    )
    assert.equal((await api('GET', grantPath, undefined, '')).status, 401)
    const owner = await json('GET', '/api/session')
    const use = (teamId, cb) =>
      ctx.database.transaction((c) => ctx.credentials.use(c, owner, teamId, credential.id, cb))
    assert.equal(await use(teamA.id, async (value) => value === secret), true)
    await assert.rejects(
      use(teamB.id, async () => true),
      /credential_unavailable/,
    )
    const other = await json('POST', '/api/credentials', {
      teamId: teamA.id,
      name: 'Other synthetic credential',
      value: 'another synthetic value',
    })
    await ctx.database.pool.query(
      'UPDATE platform_credentials SET encrypted=(SELECT encrypted FROM platform_credentials WHERE id=$2) WHERE id=$1',
      [credential.id, other.id],
    )
    await assert.rejects(
      use(teamA.id, async () => true),
      /credential_integrity_failed/,
    )
    const damaged = JSON.parse(raw.rows[0].encrypted.toString())
    const tag = Buffer.from(damaged.tag, 'base64')
    tag[0] ^= 1
    damaged.tag = tag.toString('base64')
    await ctx.database.pool.query('UPDATE platform_credentials SET encrypted=$1 WHERE id=$2', [
      Buffer.from(JSON.stringify(damaged)),
      credential.id,
    ])
    await assert.rejects(
      use(teamA.id, async () => true),
      /credential_integrity_failed/,
    )
    await ctx.database.pool.query('UPDATE platform_credentials SET encrypted=$1 WHERE id=$2', [
      raw.rows[0].encrypted,
      credential.id,
    ])
    const rotated = 'synthetic-rotation-' + randomUUID()
    assert.equal(
      (
        await json('POST', '/api/credentials/' + credential.id + '/change', {
          action: 'rotate',
          version: 1,
          value: rotated,
        })
      ).version,
      2,
    )
    assert.equal(await use(teamA.id, async (value) => value === rotated), true)
    assert.equal(
      (
        await api('POST', '/api/credentials/' + credential.id + '/change', {
          action: 'revoke',
          version: 1,
        })
      ).status,
      409,
    )
    await json('POST', '/api/credentials/' + credential.id + '/change', {
      action: 'revoke',
      version: 2,
    })
    assert.equal((await api('POST', check, selected)).status, 409)
    await assert.rejects(
      use(teamA.id, async () => true),
      /credential_unavailable/,
    )
    await json('DELETE', grantPath + '/' + grant.id)
    assert.equal((await api('POST', check, selected)).status, 403)
    const readiness = await json('GET', urlA + '/readiness')
    assert.equal(readiness.online, true)
    assert.ok(
      readiness.resources.find((r) => r.id === appA.id).missing.includes('binding:connection'),
    )
    assert.deepEqual(readiness.resources.find((r) => r.kind === 'employee-template').missing, [])
  },
)
