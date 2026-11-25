import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { resolve } from 'node:path'
import { test } from 'node:test'
import { firefox } from 'playwright'
import { workbenchPlugin } from '../../packages/teloa/platform/lib/domains/workbench/index.js'
import { activateTeamEmployee, inventoryPackage } from './business-fixture.mjs'
import { employeeDialogueFixture } from './employee-dialogue-fixture.mjs'

test(
  'the general team works with its own staff and records while the unscoped assistant stays private',
  { timeout: 90000 },
  async (t) => {
    const f = await employeeDialogueFixture(t)
    const general = (await f.json('GET', '/api/teams')).teams.find((team) => team.isGeneral)
    const root = '/api/teams/' + general.id
    const card = async () =>
      (await f.json('GET', '/api/work/team-directory?team=' + general.id)).items[0]
    assert.equal((await card()).hasSourceDefinition, false)
    const manifest = JSON.parse(inventoryPackage().document)
    manifest.resources.push({
      source: manifest.source,
      version: manifest.version,
      kind: 'employee-template',
      key: 'coordinator',
      title: '轮值员工',
      description: '维护设备台账',
      dependencies: [],
      definition: { duties: '维护设备台账', scope: '本团队', needsModel: true },
    })
    const source = { kind: 'file', document: JSON.stringify(manifest) }
    const target = {
      mode: 'add-resources',
      teamId: general.id,
      selected: manifest.resources.map(({ source, key, kind, version }) => ({
        source,
        key,
        kind,
        version,
      })),
    }
    const prepared = await f.json('POST', '/api/team-preparations/preview', { source, target })
    const { team } = await f.json('POST', '/api/team-preparations', {
      source,
      target,
      requestId: randomUUID(),
      digest: prepared.digest,
    })
    const active = await activateTeamEmployee(f.json, team, f.endpoint)
    try {
      const directory = await card()
      assert.equal(directory.hasSourceDefinition, true)
      assert.equal(directory.sources, 0)
      const employee = active.employee
      const employeeChat = await f.open({ root: root + '/employees/' + employee.id + '/dialogues' })
      const employeePlace = await f.json('GET', '/conversations/' + employeeChat.id + '/context')
      assert.equal(employeePlace.teamId, team.id)
      assert.equal(employeePlace.environmentId, active.pairing.binding.environmentId)
      assert.deepEqual(employeePlace.teams, [{ id: team.id, name: team.name, isGeneral: true }])
      const personal = await f.json('POST', '/conversations', {})
      await f.send(personal.id, '只在私人对话保留的标记')
      const personalPlace = await f.json('GET', '/conversations/' + personal.id + '/context')
      assert.equal(personalPlace.teamId, null)
      assert.notEqual(personalPlace.environmentId, employeePlace.environmentId)
      const type = team.resources.find((item) => item.resource.kind === 'record-type')
      const fact = await f.json('POST', root + '/record-types/' + type.id + '/local-records', {
        requestId: randomUUID(),
        definitionVersionId: type.versionId,
        target: { kind: 'create' },
        fields: { temperature: 25, code: '轮值核对的设备' },
      })
      const reference = {
        teamId: team.id,
        typeId: type.id,
        recordId: fact.recordId,
        versionId: fact.recordVersionId,
        factId: fact.factId,
      }
      f.ctx.plugin(workbenchPlugin, { directory: resolve('packages/teloa/workbench/dist') })
      await f.ctx.lifecycle.flush()
      const browser = await firefox.launch()
      try {
        const page = await browser.newPage({ locale: 'zh-CN' })
        page.setDefaultTimeout(12000)
        assert.ok(
          (
            await page.request.post(f.base + '/api/session/login', {
              data: { password: 'synthetic owner' },
            })
          ).ok(),
        )
        await page.goto(f.base + '/#teams')
        await page.getByRole('button', { name: '接入数据源 · ' + team.name, exact: true }).click()
        await page.waitForURL(
          (url) => url.hash.includes(team.id) && url.hash.includes('section=sources'),
        )
        await page.getByRole('heading', { name: '数据来源概览' }).waitFor()
        await page.goBack()
        await page.locator('[data-team-staff="' + team.id + '"]').click()
        await page.getByRole('button', { name: '设置协调员工' }).click()
        const dialog = page.getByRole('dialog', { name: '设置协调员工' })
        await dialog.getByRole('combobox').selectOption(employee.id)
        await dialog.getByRole('button', { name: '保存负责人' }).click()
        await dialog.getByText(/当前配置 · v1/).waitFor()
        assert.equal(
          (await f.json('GET', root + '/responsibility')).current.employee.id,
          employee.id,
        )
        await page.goto(
          f.base +
            '/#business?' +
            new URLSearchParams({
              team: team.id,
              type: type.id,
              section: 'data',
              record: fact.recordId,
              version: fact.recordVersionId,
              fact: fact.factId,
            }),
        )
        await page
          .locator('[data-record-detail]')
          .getByRole('button', { name: '带入记录引用', exact: true })
          .click()
        const chip = page.locator('[data-record-preparation]')
        await chip.getByText('轮值核对的设备', { exact: true }).waitFor()
        const chat = new URLSearchParams(new URL(page.url()).hash.slice(1)).get('conversation')
        assert.ok(chat)
        assert.notEqual(chat, personal.id)
        assert.notEqual(chat, employeeChat.id)
        const path = '/conversations/' + chat
        const inspect = path + '/record-reference?' + new URLSearchParams(reference)
        const context = () => f.json('GET', path + '/context')
        const pick = page
          .locator('[data-conversation-place]')
          .getByRole('combobox', { name: '业务团队' })
        const selected = await context()
        assert.equal(selected.teamId, general.id)
        assert.equal(selected.environmentId, personalPlace.environmentId)
        assert.equal(await pick.inputValue(), general.id)
        assert.equal((await f.json('GET', inspect)).reference.factId, fact.factId)
        assert.deepEqual((await f.json('GET', path + '/messages')).messages, [])
        assert.equal(
          (
            await f.api(
              'GET',
              '/conversations/' +
                personal.id +
                '/record-reference?' +
                new URLSearchParams(reference),
            )
          ).status,
          404,
        )
        async function choose(option) {
          await Promise.all([
            page.waitForResponse(
              (r) =>
                new URL(r.url()).pathname === path + '/context' &&
                r.request().method() === 'POST' &&
                r.ok(),
            ),
            pick.selectOption(option),
          ])
        }
        await choose({ label: '不选团队' })
        assert.equal((await context()).teamId, null)
        assert.equal((await f.api('GET', inspect)).status, 409)
        await choose({ label: team.name })
        assert.equal((await context()).teamId, general.id)
        await page.reload()
        await chip.getByText('轮值核对的设备', { exact: true }).waitFor()
        assert.equal(await pick.inputValue(), team.id)
        await chip.getByRole('button', { name: '带入记录引用', exact: true }).click()
        await page
          .locator('[data-composer-input] [title]')
          .filter({ hasText: '轮值核对的设备' })
          .waitFor()
        assert.equal(f.privateRuns.length, 1)
        assert.equal((await f.json('GET', path + '/messages')).messages.length, 0)
        assert.equal(
          (await f.json('GET', '/conversations/' + personal.id + '/messages')).messages[0].body,
          '只在私人对话保留的标记',
        )
      } finally {
        await browser.close()
      }
    } finally {
      await active.peer.stop()
    }
  },
)
