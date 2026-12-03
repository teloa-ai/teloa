import assert from 'node:assert/strict'
import { resolve } from 'node:path'
import { test } from 'node:test'
import { chromium, webkit } from 'playwright'
import { workbenchPlugin } from '../../packages/teloa/platform/lib/domains/workbench/index.js'
import { recordTeam } from './business-fixture.mjs'
import { pairedEnvironments } from './conversation-environment-fixture.mjs'
import { launchLoopbackFirefox } from './loopback-browser.mjs'
import { openWorkbenchPage } from './open-workbench-page.mjs'

function appearance(locator) {
  return locator.evaluate((element) => {
    const { width, height, left, right } = element.getBoundingClientRect()
    const view = element.ownerDocument.defaultView
    const style = view.getComputedStyle(element)
    return {
      width,
      height,
      fits: left >= 0 && right <= view.innerWidth + 1,
      radius: style.borderRadius,
      border: style.borderTopColor,
      fill: style.backgroundColor,
      ink: style.color,
      inset: style.paddingInlineEnd,
      indicator: style.backgroundImage,
      native: style.appearance,
    }
  })
}

test(
  'workbench fields, menus and actions share theme and input states across surfaces',
  { timeout: 100000 },
  async (t) => {
    const f = await pairedEnvironments(t)
    const team = await recordTeam(f.json, '产品设计团队')
    f.ctx.plugin(workbenchPlugin, { directory: resolve('packages/teloa/workbench/dist') })
    await f.ctx.lifecycle.flush()
    const launch = {
      chrome: () => chromium.launch({ channel: 'chrome' }),
      firefox: launchLoopbackFirefox,
      webkit: () => webkit.launch(),
    }
    const browser = await launch[process.env.TELOA_CONTROL_BROWSER ?? 'firefox']()
    t.after(() => browser.close())
    const page = await browser.newPage({
      locale: 'zh-CN',
      colorScheme: 'light',
      viewport: { width: 1440, height: 900 },
    })
    page.setDefaultTimeout(10000)
    await openWorkbenchPage(page, f.base, 'signed-out')
    const guest = page.locator('[data-guest-home]')
    const send = guest.getByRole('button', { name: '开始工作' })
    assert.ok(await send.isDisabled())
    for (const button of [guest.getByRole('button', { name: '语音输入' }), send]) {
      assert.ok(
        await button.evaluate((el) => {
          const box = el.getBoundingClientRect(),
            icon = el.querySelector('svg').getBoundingClientRect()
          return (
            Math.abs(box.x + box.width / 2 - icon.x - icon.width / 2) < 1 &&
            Math.abs(box.y + box.height / 2 - icon.y - icon.height / 2) < 1
          )
        }),
      )
    }
    await guest.getByRole('textbox').fill('检查登录操作')
    await send.click()
    const login = page.getByRole('dialog')
    const confirm = await appearance(login.getByRole('button', { name: '登录' }))
    const cancel = await appearance(login.getByRole('button', { name: '取消' }))
    assert.equal(confirm.height, cancel.height)
    assert.equal(confirm.radius, cancel.radius)
    assert.notEqual(confirm.fill, cancel.fill)
    await login.getByRole('button', { name: '取消' }).click()
    await login.waitFor({ state: 'detached' })

    assert.ok(
      (
        await page.request.post(f.base + '/api/session/login', {
          data: { password: 'synthetic owner' },
        })
      ).ok(),
    )
    await page.goto('about:blank')
    await openWorkbenchPage(page, f.base + '/#projects', 'signed-in')
    const visit = async (route) => {
      await page.goto(f.base + '/#' + route, { waitUntil: 'domcontentloaded' })
    }
    const sidebar = page.locator('[data-guest-workbench] > aside')
    const openPage = (name) => sidebar.getByRole('button', { name, exact: true }).click()
    await visit('conversation=' + f.conversation.id)
    await page.getByRole('button', { name: '选择模型' }).waitFor()
    await openPage('市场')
    await page.waitForURL(f.base + '/#market')
    await page.reload()
    await page.getByRole('heading', { name: '市场', exact: true }).waitFor()
    await openPage('工作台')
    await page.waitForURL(f.base + '/#home')
    await page.locator('[data-teloa-home-briefing]').waitFor()
    await page.goBack()
    await page.getByRole('heading', { name: '市场', exact: true }).waitFor()
    await page.goBack()
    await page.getByRole('button', { name: '选择模型' }).waitFor()
    assert.equal(new URL(page.url()).hash, '#conversation=' + f.conversation.id)
    await page.goForward()
    await page.getByRole('heading', { name: '市场', exact: true }).waitFor()
    await visit('projects')
    const field = (name) => page.getByRole('combobox', { name, exact: true })
    const project = await appearance(field('按业务'))
    assert.equal(project.height, 40)
    assert.equal(project.radius, '8px')
    assert.notEqual(project.indicator, 'none')
    for (const [route, names] of [
      ['teams?view=employees', ['排序', '团队']],
      ['business?team=' + team.id, ['业务团队', '查看范围']],
      ['settings?section=model-providers', ['工作空间默认模型', '辅助文本模型']],
      ['materials?view=publications', ['发布目标范围', '发布状态', '来源类型', '发布到']],
    ]) {
      await visit(route)
      for (const name of names) {
        const style = await appearance(field(name))
        assert.deepEqual(
          [
            style.height,
            style.radius,
            style.border,
            style.indicator,
            style.inset,
            style.native,
            style.fits,
          ],
          [
            project.height,
            project.radius,
            project.border,
            project.indicator,
            project.inset,
            project.native,
            true,
          ],
          name,
        )
      }
    }
    const status = field('发布状态')
    const next = await status.locator('option').last().getAttribute('value')
    await status.focus()
    await status.press('Tab')
    await page.keyboard.press('Shift+Tab')
    assert.ok(
      await status.evaluate(
        (el) =>
          el.matches(':focus-visible') &&
          el.ownerDocument.defaultView.getComputedStyle(el).outlineStyle === 'solid',
      ),
    )
    if (project.native === 'base-select') {
      await status.click()
      assert.ok(await status.evaluate((el) => el.matches(':open')))
      await page.keyboard.press('End')
      await page.keyboard.press('Enter')
    } else {
      await status.press('End')
    }
    assert.equal(await status.inputValue(), next)

    const pendingModel = f.holdSuccessfulResponses('GET', f.root + '/model')
    await visit('conversation=' + f.conversation.id)
    const toolbarField = await appearance(field('业务团队'))
    assert.ok(toolbarField.height < project.height)
    assert.equal(toolbarField.indicator, project.indicator)
    const model = page.getByRole('button', { name: '选择模型' })
    const compact = await appearance(model)
    assert.ok(compact.height < project.height)
    assert.equal(compact.indicator, project.indicator)
    const modelMenu = page.getByRole('menu', { name: '选择模型' })
    try {
      await model.click()
      await modelMenu.waitFor()
      await pendingModel.received
      await page.keyboard.press('Escape')
      await modelMenu.waitFor({ state: 'detached' })
      assert.ok(await model.evaluate((el) => el === el.ownerDocument.activeElement))
    } finally {
      pendingModel.release()
    }

    await visit('settings?section=general')
    const displayName = page.getByLabel('显示名称', { exact: true })
    await page.getByText('显示名称', { exact: true }).click()
    assert.ok(await displayName.evaluate((input) => input.ownerDocument.activeElement === input))
    const language = page.getByRole('button', { name: '语言', exact: true })
    const languageField = await appearance(language)
    assert.equal(languageField.indicator, project.indicator)
    assert.equal(languageField.height, project.height)
    await language.press('Enter')
    await page.getByRole('menuitem', { name: 'English', exact: true }).waitFor()
    await page.keyboard.press('ArrowDown')
    assert.ok(await page.locator('[role="menuitem"]:focus').count())
    await page.keyboard.press('Escape')
    await page.getByRole('button', { name: '深色', exact: true }).click()
    await page.locator('[data-guest-workbench][data-theme="dark"]').waitFor()
    assert.notEqual((await appearance(language)).fill, languageField.fill)

    const phone = await browser.newPage({
      locale: 'zh-CN',
      viewport: { width: 390, height: 844 },
      hasTouch: true,
      colorScheme: 'dark',
    })
    assert.ok(
      (
        await phone.request.post(f.base + '/api/session/login', {
          data: { password: 'synthetic owner' },
        })
      ).ok(),
    )
    await openWorkbenchPage(phone, f.base + '/#materials?view=publications', 'signed-in')
    const mobileStatus = phone.getByRole('combobox', { name: '发布状态' })
    const touch = await appearance(mobileStatus)
    assert.ok(touch.height >= 44 && touch.fits)
    for (const name of ['刷新记录', '发布规则']) {
      const action = await appearance(phone.getByRole('button', { name, exact: true }))
      assert.ok(action.height >= 44 && action.fits, name)
    }
    assert.notEqual(touch.native, 'base-select')
    await mobileStatus.selectOption(next)
    assert.equal(await mobileStatus.inputValue(), next)
    await phone.emulateMedia({ forcedColors: 'active' })
    const contrast = await appearance(mobileStatus)
    assert.equal(contrast.native, 'auto')
    assert.equal(contrast.indicator, 'none')
    await phone.goto(f.base + '/#settings?section=profile')
    for (const name of ['显示名称', '工作时区', '工作语言']) {
      const size = await appearance(phone.getByLabel(name, { exact: true }))
      assert.ok(size.width >= 240 && size.height >= 44 && size.fits, name)
    }
    await phone.getByLabel('工作时区', { exact: true }).fill('Asia/Shanghai')
    await phone.getByRole('button', { name: '保存', exact: true }).click()
    await phone.getByText('已保存。', { exact: true }).waitFor()
    await phone.reload()
    assert.equal(await phone.getByLabel('工作时区', { exact: true }).inputValue(), 'Asia/Shanghai')
  },
)
