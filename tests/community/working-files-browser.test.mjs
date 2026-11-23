import assert from 'node:assert/strict'
import { readFile, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { test } from 'node:test'
import { firefox } from 'playwright'
import { workbenchPlugin } from '../../packages/teloa/platform/lib/domains/workbench/index.js'
import { pairedEnvironments } from './conversation-environment-fixture.mjs'

test(
  'Firefox expands the migrated file tree, keeps an open Markdown preview on its original Node, downloads that version and removes unpaired content',
  { timeout: 90000 },
  async (t) => {
    const { ctx, base, root, json, personal, container, turns } = await pairedEnvironments(t)
    ctx.plugin(workbenchPlugin, { directory: resolve('packages/teloa/workbench/dist') })
    await ctx.lifecycle.flush()
    const document =
      '# 原环境的研判\n\n本机临时文件。\n\n![示意图](https://preview.example.invalid/fixture.png)'
    for (const [env, body] of [
      [personal, document],
      [container, '# 容器中的研判'],
    ])
      await writeFile(join(env.project, 'report.md'), body)
    const browser = await firefox.launch()
    try {
      const context = await browser.newContext({
        locale: 'zh-CN',
        viewport: { width: 1360, height: 900 },
        acceptDownloads: true,
      })
      const page = await context.newPage()
      page.setDefaultTimeout(12000)
      const errors = []
      const external = []
      await context.route('https://preview.example.invalid/**', (route) => {
        external.push(route.request().url())
        return route.abort()
      })
      page.on('pageerror', (e) => errors.push(e.message))
      await page.goto(base)
      await page.locator('header').getByRole('button', { name: '登录', exact: true }).click()
      await page.getByLabel('密码', { exact: true }).fill('synthetic owner')
      await page.getByRole('dialog').getByRole('button', { name: '登录', exact: true }).click()
      await page.locator('[data-conversation-place]').waitFor()
      await page.getByRole('button', { name: '文件浏览器', exact: true }).click()
      const panel = page.getByRole('complementary', { name: '文件浏览器' })
      const tree = panel.locator('[data-files-state=tree]')
      await tree.getByRole('button', { name: 'project', exact: true }).click()
      await tree.getByRole('button', { name: 'report.md', exact: true }).click()
      await panel.getByRole('heading', { name: '原环境的研判' }).waitFor()
      await panel
        .getByRole('button', { name: '源码', exact: true })
        .or(panel.getByRole('button', { name: /原文|源文本|源文件/ }))
        .first()
        .click()
      await panel
        .locator('pre')
        .getByText(/# 原环境的研判/)
        .waitFor()
      const accepted = page.waitForResponse(
        (r) => r.url().endsWith(root + '/context') && r.request().method() === 'POST',
      )
      await page.getByRole('combobox', { name: '执行环境' }).selectOption(container.id)
      assert.equal((await accepted).status(), 200)
      const download = page.waitForEvent('download')
      await panel.getByRole('link').click()
      const saved = await download
      assert.equal(saved.suggestedFilename(), 'report.md')
      assert.equal(await readFile(await saved.path(), 'utf8'), document)
      await panel.getByRole('tab', { name: '文件', exact: true }).click()
      await tree.getByRole('button', { name: 'project', exact: true }).click()
      await tree.getByRole('button', { name: 'report.md', exact: true }).click()
      await panel.getByRole('heading', { name: '容器中的研判' }).waitFor()
      assert.equal(await panel.getByRole('tab', { name: 'report.md', exact: true }).count(), 2)
      const containerTab = panel.getByRole('tab', { name: 'report.md', exact: true }).last()
      await containerTab.focus()
      await containerTab.press('ArrowLeft')
      await panel.getByRole('heading', { name: '原环境的研判' }).waitFor()
      await json('DELETE', '/api/nodes/' + personal.nodeId)
      await panel.getByText('已解除配对', { exact: true }).waitFor()
      assert.equal(await panel.getByText('本机临时文件。', { exact: true }).count(), 0)
      assert.equal(turns.length, 0)
      assert.deepEqual(external, [])
      assert.deepEqual(errors, [])
    } finally {
      await browser.close()
    }
  },
)
