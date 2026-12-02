import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { mkdir } from 'node:fs/promises'
import { resolve } from 'node:path'
import { test } from 'node:test'
import { firefox } from 'playwright'
import { workbenchPlugin } from '../../packages/teloa/platform/lib/domains/workbench/index.js'
import {
  skillStep,
  templateSkills,
} from '../../packages/teloa/platform/lib/domains/resources/index.js'
import { recordTeam } from './business-fixture.mjs'
import { protocolFixture } from './protocol-fixture.mjs'
import {
  adopt,
  directoryResource,
  metadata,
  method,
  root,
  saveDirectory,
} from './local-skill-fixture.mjs'

test(
  'the skill detail pages through exact team uses and rejects a response for a different edition',
  { timeout: 150000 },
  async (t) => {
    const f = await protocolFixture(t, { pairAssistant: false })
    const current = await saveDirectory(f)
    const previous = await saveDirectory(f, '0.9.0')
    const path = root + '/' + current.id + '/uses'
    assert.equal((await f.api('GET', path, undefined, '')).status, 401)
    assert.equal((await f.api('GET', path + '?asEmployee=' + randomUUID())).status, 403)
    assert.equal((await f.api('GET', path + '?after=invalid')).status, 400)
    assert.equal((await f.api('GET', root + '/' + randomUUID() + '/uses')).status, 404)
    assert.deepEqual((await f.json('GET', path)).items, [])
    const seed = await recordTeam(f.json, '固定版来源组')
    const adopted = await adopt(f, current, seed.id)
    const fixed = directoryResource(adopted.team).resource
    const source = {
      kind: 'file',
      document: JSON.stringify({
        format: 'teloa.team/v1',
        source: 'test-fixtures',
        key: 'meter-teams',
        version: '1.0.0',
        title: '仪表组',
        description: '仪表读数测试',
        resources: [fixed],
      }),
    }
    for (let index = 1; index <= 50; index++) {
      const team = await recordTeam(f.json, '读数组 ' + index, source)
      await adopt(f, current, team.id)
    }
    const unbound = await recordTeam(f.json, '仅声明技能目录', source)
    const older = await recordTeam(f.json, '旧版使用组')
    await adopt(f, previous, older.id)
    const first = await f.json('GET', path)
    assert.equal(first.items.length, 50)
    assert.equal(first.total, 51)
    const second = await f.json('GET', path + '?after=' + first.next)
    assert.equal(second.total, 51)
    assert.equal(second.items.length, 1)
    assert.equal(second.next, null)
    const rows = [...first.items, ...second.items]
    assert.equal(new Set(rows.map((row) => row.id)).size, 51)
    assert.ok(rows.every((row) => row.teamId !== older.id && row.teamId !== unbound.id))

    f.ctx.plugin(workbenchPlugin, { directory: resolve('packages/teloa/workbench/dist') })
    await f.ctx.lifecycle.flush()
    const browser = await firefox.launch({ firefoxUserPrefs: { 'network.proxy.type': 0 } })
    f.closePeers(() => browser.close())
    const page = await browser.newPage({ locale: 'zh-CN', viewport: { width: 390, height: 844 } })
    assert.ok(
      (
        await page.request.post(f.base + '/api/session/login', {
          data: { password: 'synthetic owner' },
        })
      ).ok(),
    )
    const other = await f.json('GET', root + '/' + previous.id + '/uses')
    const intercept = (route) => route.fulfill({ json: other })
    await page.route(f.base + path, intercept)
    await page.goto(f.base + '/#market?type=skill&localSkill=' + current.id)
    const usage = page.getByRole('region', { name: '使用这一版技能的团队' })
    const retry = usage.getByRole('button', { name: '重试' })
    await usage.getByRole('alert').waitFor()
    assert.equal(await usage.getByRole('link').count(), 0)
    await retry.focus()
    await page.unroute(f.base + path, intercept)
    await page.keyboard.press('Enter')
    await usage.getByRole('link', { name: first.items[0].teamName, exact: true }).waitFor()
    const secondPage = f.base + path + '?after=' + first.next
    const wrongPage = (route) => route.fulfill({ json: first })
    await page.route(secondPage, wrongPage)
    await usage.getByRole('button', { name: '下一页' }).click()
    await usage.getByRole('alert').waitFor()
    assert.equal(await usage.getByRole('link').count(), 0)
    await retry.focus()
    await page.unroute(secondPage, wrongPage)
    await page.keyboard.press('Enter')
    const row = second.items[0]
    const chosen = usage.getByRole('link', { name: row.teamName, exact: true })
    await chosen.waitFor()
    assert.equal(await usage.getByRole('link').count(), 1)
    assert.equal(
      await chosen.getAttribute('href'),
      '#employees?' + new URLSearchParams({ team: row.teamId, resource: row.id }),
    )
    for (const width of [390, 1280]) {
      await page.setViewportSize({ width, height: 844 })
      assert.ok(await usage.evaluate((el) => el.scrollWidth <= el.clientWidth + 1))
      if (process.env.TELOA_UI_EVIDENCE) {
        await mkdir(process.env.TELOA_UI_EVIDENCE, { recursive: true })
        await usage.screenshot({
          path: resolve(process.env.TELOA_UI_EVIDENCE, 'current-skill-usage-' + width + '.png'),
          animations: 'disabled',
        })
      }
    }
    await usage.getByRole('button', { name: '上一页' }).click()
    await usage.getByText('共 51 处精确引用。', { exact: true }).waitFor()
    const notifications = async () =>
      Number(
        (
          await f.ctx.database.pool.query(
            "SELECT count(*) AS n FROM workbench_changes WHERE change->>'kind'='workChanged'",
          )
        ).rows[0].n,
      )
    const before = await notifications()
    await Promise.all([adopt(f, current, unbound.id), adopt(f, current, unbound.id)])
    assert.equal(await notifications(), before + 1)
    await usage.getByText('共 52 处精确引用。', { exact: true }).waitFor()
    const selected = first.items[0]
    await usage.getByRole('link', { name: selected.teamName, exact: true }).click()
    await page.getByRole('heading', { name: metadata.title, exact: true }).waitFor()
    const resource = new URLSearchParams(new URL(page.url()).hash.split('?')[1])
    assert.equal(resource.get('resource'), first.items[0].id)
    assert.equal(resource.get('team'), first.items[0].teamId)
  },
)

test(
  'removing a fixed skill stops new reads in one team and keeps its source and other team adoption',
  { timeout: 100000 },
  async (t) => {
    const f = await protocolFixture(t, { pairAssistant: false })
    const edition = await saveDirectory(f)
    const seed = await recordTeam(f.json, '固定定义来源')
    const initial = await adopt(f, edition, seed.id)
    const skill = directoryResource(initial.team).resource
    const source = {
      kind: 'file',
      document: JSON.stringify({
        format: 'teloa.team/v1',
        source: 'detach-fixture',
        key: 'instruments',
        version: '1.0.0',
        title: '核对仪表',
        description: '合成的技能移出验收',
        resources: [
          skill,
          {
            source: 'detach-fixture',
            kind: 'task-template',
            key: 'meter',
            version: '1.0.0',
            title: '现场任务',
            description: '核对仪表读数',
            definition: { objective: '核对读数', steps: ['看刻度'], deliverables: ['读数'] },
            dependencies: [
              {
                name: 'guide',
                required: true,
                resource: {
                  source: skill.source,
                  kind: 'skill',
                  key: skill.key,
                  version: skill.version,
                },
              },
            ],
          },
        ],
      }),
    }
    const installed = []
    for (const name of ['第一仪表组', '第二仪表组']) {
      const team = await recordTeam(f.json, name, source)
      installed.push((await adopt(f, edition, team.id)).team)
    }
    const [team, other] = installed
    const resource = directoryResource(team)
    const otherResource = directoryResource(other)
    const panel = '/api/teams/' + team.id
    const remove = panel + '/skills/' + resource.id + '/detach'
    const usages = () => f.json('GET', root + '/' + edition.id + '/uses')
    async function skills(value) {
      const template = value.resources.find((r) => r.resource.kind === 'task-template')
      return f.ctx.database.transaction((c) => templateSkills(c, value.id, template.versionId))
    }
    async function step(value, ref) {
      const template = value.resources.find((r) => r.resource.kind === 'task-template')
      return f.ctx.database.transaction((c) =>
        skillStep(f.ctx, c, value.id, template.versionId, {
          resourceId: ref.id,
          version: ref.resource.version,
          digest: ref.digest,
          step: 1,
          offset: 0,
        }),
      )
    }
    assert.deepEqual(
      (await skills(team)).items.map((s) => s.resourceId),
      [resource.id],
    )
    assert.equal((await step(team, resource)).text, method)
    assert.deepEqual(
      new Set((await usages()).items.map((p) => p.teamId)),
      new Set([team.id, other.id, seed.id]),
    )
    assert.equal(
      (await f.api('POST', remove, { requestId: randomUUID(), versionId: randomUUID() })).status,
      409,
    )
    assert.equal(
      (
        await f.api('POST', remove + '?asEmployee=x', {
          requestId: randomUUID(),
          versionId: resource.versionId,
        })
      ).status,
      403,
    )
    assert.equal(
      (
        await f.api('POST', remove.replace(team.id, other.id), {
          requestId: randomUUID(),
          versionId: resource.versionId,
        })
      ).status,
      404,
    )

    f.ctx.plugin(workbenchPlugin, { directory: resolve('packages/teloa/workbench/dist') })
    await f.ctx.lifecycle.flush()
    const browser = await firefox.launch({ firefoxUserPrefs: { 'network.proxy.type': 0 } })
    t.after(() => browser.close())
    const page = await browser.newPage({ locale: 'zh-CN', viewport: { width: 390, height: 844 } })
    assert.ok(
      (
        await page.request.post(f.base + '/api/session/login', {
          data: { password: 'synthetic owner' },
        })
      ).ok(),
    )
    await page.goto(
      f.base + '/#employees?' + new URLSearchParams({ team: team.id, resource: resource.id }),
    )
    await page.getByRole('button', { name: '从团队移出', exact: true }).click()
    const dialog = page.getByRole('dialog', { name: '从团队移出', exact: true })
    assert.ok((await f.json('GET', panel)).resources.some((item) => item.id === resource.id))
    const bodies = []
    let recovered = 0
    await page.route(f.base + remove, async (route) => {
      bodies.push(route.request().postDataJSON())
      const saved = await route.fetch()
      assert.ok(saved.ok(), await saved.text())
      await saved.dispose()
      return route.abort('connectionreset')
    })
    await page.route(f.base + remove + '/requests/*', async (route) => {
      recovered++
      return route.continue()
    })
    const confirm = dialog.getByRole('button', { name: '从团队移出', exact: true })
    await confirm.click()
    await dialog.getByRole('alert').waitFor()
    assert.ok(!(await f.json('GET', panel)).resources.some((item) => item.id === resource.id))
    await confirm.click()
    await dialog.waitFor({ state: 'hidden' })
    assert.equal(bodies.length, 1)
    assert.equal(recovered, 1)
    assert.ok(!page.url().includes('resource=' + resource.id))
    const receipt = await f.json('GET', remove + '/requests/' + bodies[0].requestId)
    assert.deepEqual(await f.json('POST', remove, bodies[0]), receipt)
    assert.deepEqual((await skills(team)).items, [])
    assert.equal((await skills(team)).unavailable[0].required, true)
    await assert.rejects(step(team, resource), /task_skill_unavailable/)
    assert.deepEqual(
      (await skills(other)).items.map((s) => s.resourceId),
      [otherResource.id],
    )
    assert.equal((await step(other, otherResource)).text, method)
    assert.equal((await f.json('GET', root + '/' + edition.id)).digest, edition.digest)
    assert.deepEqual(
      new Set((await usages()).items.map((p) => p.teamId)),
      new Set([other.id, seed.id]),
    )
    const adopted = await adopt(f, edition, team.id)
    assert.equal(directoryResource(adopted.team).id, resource.id)
    assert.equal((await step(team, resource)).text, method)
    assert.deepEqual(await f.json('POST', remove, bodies[0]), receipt)
    assert.equal((await usages()).total, 3)
  },
)
