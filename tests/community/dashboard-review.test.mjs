import assert from 'node:assert/strict'
import { mkdir } from 'node:fs/promises'
import { resolve } from 'node:path'
import { test } from 'node:test'
import { firefox } from 'playwright'
import { buildBrowserFixture } from './browser-fixture-bundle.mjs'

test('the retained dashboard comparison binds choices to each local revision and fixed edition, with no installation or network request', async (t) => {
  const assets = await buildBrowserFixture(
    'tests/community/team-editions/dashboard-fixture.tsx',
    'DashboardComparisonFixture',
  )
  const browser = await firefox.launch()
  t.after(() => browser.close())
  const page = await browser.newPage({ locale: 'zh-CN', viewport: { width: 1280, height: 880 } })
  page.setDefaultTimeout(7000)
  const requests = []
  await page.route('**/*', (route) => {
    requests.push(route.request().url())
    return route.abort()
  })
  await page.setContent(
    '<!doctype html><html lang="zh-CN"><body><div id="root"></div></body></html>',
  )
  await page.addStyleTag({ content: assets.css })
  await page.addScriptTag({ content: assets.code })
  const panel = page.getByRole('region', { name: '升级业务看板' })
  const button = (name) => panel.getByRole('button', { name, exact: true })
  const upgrade = button('升级业务看板'),
    restore = button('恢复模板配置'),
    prepare = button('生成配置草稿'),
    cancel = button('放弃草案')
  const local = panel.getByRole('radio', { name: '保留本地修改' }),
    incoming = panel.getByRole('radio', { name: '采用新版本' })
  const calls = () => page.evaluate(() => globalThis.dashboardReviewFixture.calls)
  assert.equal(await upgrade.isDisabled(), true)
  assert.equal(await restore.isDisabled(), true)
  await page.evaluate(() => globalThis.dashboardReviewFixture.setAvailable(true))
  await upgrade.focus()
  await upgrade.press('Enter')
  const candidate = panel.getByRole('combobox', { name: '已保存的新版本' })
  assert.equal(await prepare.isDisabled(), true)
  await candidate.selectOption('edition-3.0.0')
  const digest = await panel.locator('dd').last().innerText()
  assert.match(digest, /^[a-f\d]{64}$/)
  await prepare.click()
  await local.waitFor()
  assert.equal(await prepare.isDisabled(), true)
  await local.check()
  for (const [name, width, height] of [
    ['desktop', 1280, 880],
    ['narrow', 390, 844],
  ]) {
    await page.setViewportSize({ width, height })
    const dimensions = await panel.evaluate((el) => {
      const [left, right] = [...el.querySelectorAll('fieldset section')].map((s) =>
        s.getBoundingClientRect(),
      )
      return {
        content: el.scrollWidth,
        width: el.clientWidth,
        stacked: right.top >= left.bottom,
        sideBySide: right.left >= left.right,
      }
    })
    assert.ok(dimensions.content <= dimensions.width + 1)
    assert.equal(name === 'narrow' ? dimensions.stacked : dimensions.sideBySide, true)
    if (process.env.TELOA_UI_EVIDENCE) {
      await mkdir(process.env.TELOA_UI_EVIDENCE, { recursive: true })
      await panel.screenshot({
        path: resolve(process.env.TELOA_UI_EVIDENCE, 'current-dashboard-review-' + name + '.png'),
        animations: 'disabled',
      })
    }
  }
  await prepare.click()
  assert.deepEqual(await calls(), [
    {
      mode: 'upgrade',
      candidateId: 'edition-3.0.0',
      digest,
      choices: { 'status-card': 'keep-local' },
    },
  ])
  await page.evaluate(() => globalThis.dashboardReviewFixture.setRevision(5))
  await page.waitForFunction(() => !globalThis.document.querySelector('input[type=radio]:checked'))
  assert.equal(await prepare.isDisabled(), true)
  await incoming.check()
  await prepare.click()
  assert.equal((await calls())[1].choices['status-card'], 'use-incoming')
  await cancel.click()
  await restore.click()
  await panel.getByRole('combobox', { name: '已保存的旧版本' }).selectOption('edition-1.0.0')
  await panel.getByText('仅恢复模板配置，保留记录、成果和已发生的业务操作。').waitFor()
  await prepare.click()
  assert.equal(await local.isChecked(), false)
  await page.evaluate(() => globalThis.dashboardReviewFixture.lock())
  await button('核对草案结果').waitFor()
  assert.equal(await incoming.isChecked(), true)
  assert.equal(await incoming.isDisabled(), true)
  assert.equal(await cancel.isDisabled(), true)
  await button('核对草案结果').click()
  await page.evaluate(() => globalThis.dashboardReviewFixture.fail())
  await panel.getByRole('alert').waitFor()
  assert.deepEqual((await calls()).slice(2), ['cancel', 'recover'])
  assert.deepEqual(requests, [])
})
