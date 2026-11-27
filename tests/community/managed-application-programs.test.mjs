import assert from 'node:assert/strict'
import { createHash, randomUUID } from 'node:crypto'
import { resolve } from 'node:path'
import { test } from 'node:test'
import { firefox } from 'playwright'
import { workbenchPlugin } from '../../packages/teloa/platform/lib/domains/workbench/index.js'
import { protocolFixture } from './protocol-fixture.mjs'
import { importTeamPackage } from './team-directory-actions.mjs'

const preparations = '/api/team-preparations'
const target = { mode: 'new-team', name: '样品清点' }
const source = (resources) => ({
  kind: 'file',
  document: JSON.stringify({
    format: 'teloa.team/v1',
    source: 'program-fixtures',
    key: 'samples',
    version: '1.0.0',
    title: target.name,
    description: '清点合成样品',
    resources,
  }),
})

function application(transport) {
  const stdio = transport === 'mcp'
  const key = stdio ? 'stock-desk' : 'count-items'
  return {
    source: 'program-fixtures',
    kind: 'application',
    key,
    version: '1.0.0',
    title: stdio ? '样品查询台' : '样品计数器',
    description: '读取已登记的样品数量',
    dependencies: [],
    definition: {
      transport,
      ...(stdio ? { mcpTransport: 'stdio' } : {}),
      authentication: 'none',
      tools: stdio ? [] : [{ key: 'count', title: '清点', action: 'read' }],
      program: {
        runtime: 'node',
        package: '@sample-desk/' + key,
        version: '2.3.1',
        integrity: 'sha512-' + createHash('sha512').update(key).digest('base64'),
        bin: 'bin/' + key + '.mjs',
        args: stdio ? ['--stdio'] : ['--format', 'json'],
        dependencyLock: {
          path: 'distribution/lock.json',
          sha256: createHash('sha256')
            .update('lock:' + key)
            .digest('hex'),
        },
      },
    },
  }
}

test('team preparation rejects unpinned or misplaced managed programs before adopting any resource', async (t) => {
  const f = await protocolFixture(t, { pairAssistant: false })
  const app = application('cli'),
    definition = app.definition,
    program = definition.program
  const invalid = [
    { ...definition, transport: 'http' },
    { ...definition, transport: 'mcp', mcpTransport: 'streamable-http' },
    ...[
      { version: '^2.0.0' },
      { version: '02.0.0' },
      { version: '2.0.0-rc..1' },
      { package: 'https://example.invalid/tool' },
      { integrity: 'sha512-abc' },
      { bin: '/bin/sample' },
      { bin: '../sample.mjs' },
      { dependencyLock: { ...program.dependencyLock, path: '../lock.json' } },
      { dependencyLock: { ...program.dependencyLock, sha256: 'any' } },
      { args: ['${SOURCE}'] },
      { args: ['/home/synthetic-only/fixture'] },
      { credentialId: randomUUID() },
      { grant: true },
    ].map((change) => ({ ...definition, program: { ...program, ...change } })),
  ]
  for (const invalidDefinition of invalid) {
    const input = { source: source([{ ...app, definition: invalidDefinition }]), target }
    assert.equal((await f.api('POST', preparations + '/preview', input)).status, 422)
    assert.equal(
      (
        await f.api('POST', preparations, {
          ...input,
          requestId: randomUUID(),
          digest: '0'.repeat(64),
        })
      ).status,
      422,
    )
  }
  // Earlier editions can still describe a CLI supplied by the environment.
  const existing = { ...definition }
  delete existing.program
  const legacy = await f.json('POST', preparations + '/preview', {
    source: source([{ ...app, definition: existing }]),
    target,
  })
  assert.equal('program' in legacy.resources[0], false)
  const teams = await f.json('GET', '/api/teams')
  assert.equal(
    teams.teams.some((team) => team.name === target.name),
    false,
  )
})

test(
  'Firefox reviews fixed CLI and stdio programs before adoption, and a fresh installation imports those definitions without local access',
  { timeout: 120000 },
  async (t) => {
    const sender = await protocolFixture(t, { pairAssistant: false })
    const receiver = await protocolFixture(t, { pairAssistant: false })
    sender.ctx.plugin(workbenchPlugin, { directory: resolve('packages/teloa/workbench/dist') })
    await sender.ctx.lifecycle.flush()
    const browser = await firefox.launch()
    sender.closePeers(() => browser.close())
    const page = await browser.newPage({ locale: 'zh-CN', viewport: { width: 390, height: 844 } })
    const apps = [application('cli'), application('mcp')]
    const local = source(apps)
    const setup = await page.request.post(sender.base + '/api/session/login', {
      data: { password: 'synthetic owner' },
    })
    assert.ok(setup.ok())
    await page.goto(sender.base + '/#market', { waitUntil: 'domcontentloaded' })
    await importTeamPackage(page, {
      name: 'samples.json',
      mimeType: 'application/json',
      buffer: Buffer.from(local.document),
    })
    const notice = page.getByRole('region', { name: '本地程序运行许可' })
    async function checkNotice(app) {
      const expected = app.definition.program
      await notice.getByText(expected.package + ' · ' + expected.version, { exact: true }).waitFor()
      await notice.getByText(expected.bin, { exact: false }).waitFor()
      for (const [label, values] of [
        ['启动参数', expected.args],
        ['程序包和依赖锁摘要', [expected.integrity, expected.dependencyLock.sha256]],
      ]) {
        const details = notice
          .locator('details')
          .filter({ has: page.locator('summary', { hasText: label }) })
        if ((await details.getAttribute('open')) === null) await details.locator('summary').click()
        for (const value of values) await details.getByText(value, { exact: true }).waitFor()
      }
      assert.equal(await notice.getByRole('button').count(), 0)
    }
    for (const app of apps) {
      await page.getByRole('option', { name: new RegExp(app.title) }).click()
      await checkNotice(app)
    }
    assert.equal(
      (await sender.json('GET', '/api/teams')).teams.some((team) => team.name === target.name),
      false,
    )
    await page.getByRole('tab', { name: '准备团队' }).click()
    const adopted = page.waitForResponse(
      (r) =>
        new URL(r.url()).pathname === preparations && r.request().method() === 'POST' && r.ok(),
    )
    await page.getByRole('button', { name: '确认创建团队', exact: true }).click()
    const { team } = await (await adopted).json()
    const changed = structuredClone(apps[0])
    changed.definition.program.dependencyLock.sha256 = 'a'.repeat(64)
    const altered = { source: source([changed]), target }
    const conflict = await sender.json('POST', preparations + '/preview', altered)
    assert.deepEqual(
      conflict.conflicts.map((r) => r.key),
      [changed.key],
    )
    assert.equal(
      (
        await sender.api('POST', preparations, {
          ...altered,
          digest: conflict.digest,
          createAnother: true,
          requestId: randomUUID(),
        })
      ).status,
      409,
    )
    for (const app of apps) {
      const row = team.resources.find((r) => r.resource.key === app.key)
      await page.goto(
        sender.base + '/#employees?' + new URLSearchParams({ team: team.id, resource: row.id }),
        { waitUntil: 'domcontentloaded' },
      )
      await checkNotice(app)
    }
    const account = await sender.json('POST', '/api/accounts', {
      teamId: team.id,
      name: '发送端专用账号',
      kind: 'account',
      settings: { principal: 'owner-fixture', secret: { mode: 'none' } },
    })
    const root = '/api/teams/' + team.id + '/exports'
    const output = {
      title: target.name,
      description: '合成清点程序',
      version: '1.0.1',
      materials: [],
    }
    const preview = await sender.json('POST', root + '/preview', output)
    const download = await sender.api('POST', root + '/download', {
      ...output,
      digest: preview.digest,
    })
    assert.equal(download.status, 200)
    const document = await download.text()
    assert.ok(!document.includes(account.id) && !document.includes(account.name))
    const input = { source: { kind: 'file', document }, target }
    const copy = await receiver.json('POST', preparations + '/preview', input)
    const { team: imported } = await receiver.json('POST', preparations, {
      ...input,
      digest: copy.digest,
      requestId: randomUUID(),
    })
    const ready = await receiver.json('GET', '/api/teams/' + imported.id + '/readiness')
    for (const app of apps) {
      const installed = imported.resources.find((r) => r.resource.key === app.key)
      assert.deepEqual(
        copy.resources.find((r) => r.key === app.key).program,
        app.definition.program,
      )
      assert.deepEqual(installed.resource, app)
      assert.ok(
        ready.resources.find((r) => r.id === installed.id).missing.includes('binding:program'),
      )
    }
    assert.deepEqual(
      (await receiver.json('GET', '/api/teams/' + imported.id + '/accounts')).accounts,
      [],
    )
  },
)
