import assert from 'node:assert/strict'
import { userInfo } from 'node:os'
import { resolve } from 'node:path'
import { test } from 'node:test'
import { firefox } from 'playwright'
import { workbenchPlugin } from '../../packages/teloa/platform/lib/domains/workbench/index.js'
import { pairedEnvironments } from './conversation-environment-fixture.mjs'
import { recordTeam } from './business-fixture.mjs'

test(
  'Firefox selects business scope and real per-environment project folders; two tabs keep the same conversation and draft',
  { timeout: 100000 },
  async (t) => {
    const { ctx, base, json, root, conversation, personal, container, turns } =
      await pairedEnvironments(t)
    ctx.plugin(workbenchPlugin, { directory: resolve('packages/teloa/workbench/dist') })
    await ctx.lifecycle.flush()
    const team = await recordTeam(json, '合成团队')
    const browser = await firefox.launch()
    try {
      const context = await browser.newContext({
        locale: 'zh-CN',
        viewport: { width: 1280, height: 900 },
      })
      const errors = []
      context.on('page', (p) => p.on('pageerror', (err) => errors.push(err.message)))
      const page = await context.newPage()
      page.setDefaultTimeout(12000)
      await page.goto(base)
      await page.locator('header').getByRole('button', { name: '登录', exact: true }).click()
      await page.getByLabel('密码', { exact: true }).fill('synthetic owner')
      await page.getByRole('dialog').getByRole('button', { name: '登录', exact: true }).click()
      const second = await context.newPage()
      second.setDefaultTimeout(12000)
      await second.goto(base + '/#conversation=' + conversation.id)
      const selectors = (p) => p.locator('[data-conversation-place="' + conversation.id + '"]')
      await selectors(page)
        .locator('details[open]')
        .getByText(/Docker/)
        .waitFor()
      assert.ok(
        (await selectors(page).locator('summary').innerText()).includes(userInfo().username),
      )
      const env = selectors(page).getByRole('combobox', { name: '执行环境' }),
        otherEnv = selectors(second).getByRole('combobox', { name: '执行环境' })
      await otherEnv.waitFor()
      await second.locator('[data-composer-input]').fill('保留这个草稿')
      const selectAndWait = async (action, check) => {
        const accepted = page.waitForResponse(
          (r) => r.url().endsWith(root + '/context') && r.request().method() === 'POST',
        )
        await action()
        assert.equal((await accepted).status(), 200)
        await check()
      }
      const folder = (p, path) =>
        selectors(p)
          .getByRole('button', { name: '项目工作区', exact: true })
          .and(p.locator('[title=' + JSON.stringify(path) + ']'))
      const pick = async (target) => {
        await selectors(page).getByRole('button', { name: '项目工作区', exact: true }).click()
        const dialog = page.locator('[data-environment-directory="' + target.id + '"]')
        await dialog.getByRole('button', { name: 'project', exact: true }).click()
        await dialog.getByText(target.project, { exact: true }).waitFor()
        await selectAndWait(
          () => dialog.getByRole('button', { name: '使用这个目录', exact: true }).click(),
          () => folder(second, target.project).waitFor(),
        )
      }
      await pick(personal)
      const business = selectors(page).getByRole('combobox').first()
      await selectAndWait(
        () => business.selectOption(team.id),
        () =>
          second.waitForFunction(
            (id) =>
              globalThis.document.querySelector('[data-conversation-place] select').value === id,
            team.id,
          ),
      )
      await selectAndWait(
        () => env.selectOption(container.id),
        () => folder(second, container.directory).waitFor(),
      )
      assert.equal(await otherEnv.inputValue(), container.id)
      await pick(container)
      const input = page.locator('[data-composer-input]')
      await input.fill('读取当前项目标记')
      await input.press('Enter')
      await second.getByRole('log').getByText('container project', { exact: true }).waitFor()
      assert.ok(turns[0].text.includes('合成团队'))
      assert.equal(turns[0].directory, container.project)
      await selectAndWait(
        () => env.selectOption(personal.id),
        () => folder(second, personal.project).waitFor(),
      )
      assert.equal(await second.locator('[data-composer-input]').innerText(), '保留这个草稿')
      await page.reload()
      await folder(page, personal.project).waitFor()
      assert.equal(await env.inputValue(), personal.id)
      await page.getByRole('log').getByText('container project', { exact: true }).waitFor()
      assert.deepEqual(errors, [])
    } finally {
      await browser.close()
    }
  },
)
