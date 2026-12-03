import assert from 'node:assert/strict'
import { resolve } from 'node:path'
import { test } from 'node:test'
import { workbenchPlugin } from '../../packages/teloa/platform/lib/domains/workbench/index.js'
import { pairedEnvironments } from './conversation-environment-fixture.mjs'
import { launchLoopbackFirefox } from './loopback-browser.mjs'
import { openWorkbenchPage } from './open-workbench-page.mjs'

test('device names, directory actions and mobile settings remain readable with a container hostname', async (t) => {
  const machine = '887da737eef8'
  const f = await pairedEnvironments(t, undefined, undefined, undefined, {
    reportedNames: { personal: '研发笔记本', container: machine, alternate: 'ef1234acbd78' },
  })
  const alternate = await f.addEnvironment('alternate', 'container')
  const position = [f.container.id, alternate.id].sort().indexOf(f.container.id) + 1
  const containerLabel = '工作容器 (' + position + ')'
  f.ctx.plugin(workbenchPlugin, { directory: resolve('packages/teloa/workbench/dist') })
  await f.ctx.lifecycle.flush()
  const browser = await launchLoopbackFirefox()
  t.after(() => browser.close())
  const page = await browser.newPage({ locale: 'zh-CN', viewport: { width: 320, height: 760 } })
  assert.ok(
    (
      await page.request.post(f.base + '/api/session/login', {
        data: { password: 'synthetic owner' },
      })
    ).ok(),
  )
  await openWorkbenchPage(page, f.base + '/#home', 'signed-in')
  const tools = page.locator('[data-conversation-place]')
  const environment = tools.getByRole('combobox', { name: '执行环境' })
  await environment
    .getByRole('option', { name: '研发笔记本', exact: true })
    .waitFor({ state: 'attached' })
  assert.equal(
    await environment
      .getByRole('option', { name: containerLabel, exact: true })
      .getAttribute('value'),
    f.container.id,
  )
  await environment.selectOption(f.container.id)
  const folder = tools.getByRole('button', { name: '项目工作区' })
  await folder.and(page.locator('[title=' + JSON.stringify(f.container.directory) + ']')).waitFor()
  assert.equal(await folder.innerText(), '默认目录')
  await folder.click()
  const dialog = page.getByRole('dialog', { name: '项目工作区' })
  await dialog.getByText(f.container.directory, { exact: true }).waitFor()
  assert.ok(!(await dialog.innerText()).includes(machine))
  await dialog.getByRole('button', { name: 'project', exact: true }).click()
  await dialog.getByText(f.container.project, { exact: true }).waitFor()
  const choose = dialog.getByRole('button', { name: '使用这个目录' })
  for (const width of [320, 390, 1366]) {
    await page.setViewportSize({ width, height: 800 })
    for (const action of [choose, dialog.getByRole('button', { name: '使用环境默认目录' })]) {
      const box = await action.boundingBox()
      assert.ok(box.width > 0 && box.x >= 0 && box.x + box.width <= width)
      if (width < 600) assert.ok(box.height >= 44)
    }
  }
  await choose.click()
  await folder.and(page.locator('[title=' + JSON.stringify(f.container.project) + ']')).waitFor()
  assert.equal(await folder.innerText(), 'project')
  const place = await f.json('GET', f.root + '/context')
  assert.equal(place.environmentId, f.container.id)
  assert.equal(place.directory, f.container.project)
  await page.locator('aside').getByRole('button', { name: '设置', exact: true }).click()
  await page.locator('#settings-entry-locations').click()
  const settings = page.locator('#settings-content')
  await settings.getByText(containerLabel, { exact: true }).first().waitFor()
  assert.ok(!(await settings.innerText()).includes(machine))
  await settings.getByRole('button', { name: '刷新设备' }).click()
  await page.setViewportSize({ width: 320, height: 800 })
  const heading = page.locator('header').getByText('执行位置', { exact: true }).first()
  const height = await heading.evaluate((el) => ({
    actual: el.getBoundingClientRect().height,
    line: parseFloat(el.ownerDocument.defaultView.getComputedStyle(el).lineHeight),
  }))
  assert.ok(height.actual <= height.line + 2)
  await page.locator('#settings-entry-plugins').click()
  await settings.getByRole('button', { name: '选择执行环境' }).click()
  const option = page.getByRole('menuitem', { name: '私人助手 · ' + containerLabel, exact: true })
  await option.click()
  await settings
    .getByText('私人助手 · ' + containerLabel, { exact: true })
    .first()
    .waitFor()
  assert.ok(!(await settings.innerText()).includes(machine))
})
