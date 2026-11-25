import assert from 'node:assert/strict'
import { readFile, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { test } from 'node:test'
import { firefox } from 'playwright'
import { workbenchPlugin } from '../../packages/teloa/platform/lib/domains/workbench/index.js'
import { pairedEnvironments } from './conversation-environment-fixture.mjs'

test(
  'Firefox reviews one bound source, recovers a lost registration, makes a separate copy and stops following before editing the original edition',
  { timeout: 110000 },
  async (t) => {
    const { ctx, base, personal, container, json } = await pairedEnvironments(t)
    ctx.plugin(workbenchPlugin, { directory: resolve('packages/teloa/workbench/dist') })
    await ctx.lifecycle.flush()
    const path = join(personal.project, 'local-guide.md')
    await writeFile(path, '# Private source edition')
    await writeFile(join(container.project, 'local-guide.md'), '# Other environment')
    const browser = await firefox.launch()
    try {
      const context = await browser.newContext({
        locale: 'zh-CN',
        viewport: { width: 1360, height: 900 },
      })
      const page = await context.newPage(),
        errors = []
      page.on('pageerror', (e) => errors.push(e.message))
      page.setDefaultTimeout(13000)
      await page.goto(base)
      await page.locator('header').getByRole('button', { name: '登录', exact: true }).click()
      await page.getByLabel('密码', { exact: true }).fill('synthetic owner')
      await page.getByRole('dialog').getByRole('button', { name: '登录', exact: true }).click()
      await page.locator('[data-composer-input]').waitFor()
      await page.getByRole('button', { name: '资料', exact: true }).click()
      const openSetup = async () => {
        await page.locator('summary[aria-label="添加资料"]').click()
        await page.getByRole('button', { name: '跟踪本机文件' }).click()
        await page.locator('[data-register-markdown]').waitFor()
      }
      await openSetup()
      const setup = page.locator('[data-register-markdown]')
      await setup.getByRole('combobox', { name: '执行环境' }).selectOption(personal.id)
      await setup.getByRole('textbox', { name: 'Markdown 文件路径' }).fill('project/local-guide.md')
      await setup.getByRole('button', { name: '登记并准备草稿' }).click()
      await setup.getByRole('heading', { name: 'Private source edition' }).waitFor()
      assert.equal((await json('GET', '/api/materials?q=local-guide')).items.length, 0)
      let id
      await page.route(
        '**/api/materials/tracked-files',
        async (route) => {
          const r = await route.fetch()
          assert.equal(r.status(), 200)
          id = (await r.json()).documentId
          await route.abort()
        },
        { times: 1 },
      )
      await setup.getByRole('button', { name: '核对并加入资料' }).click()
      await setup.getByRole('alert').waitFor()
      await page.reload()
      await setup.getByRole('button', { name: '重新读取原版本' }).click()
      const details = page.locator('[data-tracked-source]')
      await details.getByText(/正在跟随原文件/).waitFor()
      assert.ok(id)
      assert.equal((await json('GET', '/api/materials?q=local-guide')).items.length, 1)
      await details.getByRole('button', { name: '去来源修改' }).click()
      assert.equal(
        await details.getByRole('textbox', { name: 'Markdown 文件路径' }).inputValue(),
        path,
      )
      await writeFile(path, '# Changed at source')
      await details.getByRole('button', { name: '核对来源更新' }).click()
      const versions = page.locator('[data-library-reader] select').first()
      await versions.getByRole('option', { name: /v2/ }).waitFor({ state: 'attached' })
      await versions.selectOption('2')
      await page.getByRole('heading', { name: 'Changed at source' }).waitFor()
      await details.getByRole('button', { name: '复制一份再改' }).click()
      await page.getByRole('textbox', { name: '副本名称', exact: true }).fill('Independent copy')
      await page.getByRole('tabpanel').locator('textarea').fill('Independent text')
      const copyRequests = []
      const captureCopy = (req) => {
        if (req.method() === 'POST' && new URL(req.url()).pathname === '/api/materials')
          copyRequests.push(req.postDataJSON().requestId)
      }
      page.on('request', captureCopy)
      let dropCopyResponse = true
      await page.route(
        (url) => url.pathname === '/api/materials',
        async (route) => {
          if (!dropCopyResponse || route.request().method() !== 'POST') return route.fallback()
          dropCopyResponse = false
          const reply = await route.fetch()
          assert.equal(reply.status(), 200)
          await route.abort()
        },
      )
      await page.getByRole('button', { name: '保存副本', exact: true }).click()
      await page.getByRole('alert').filter({ hasText: '尚未确认是否保存成功' }).waitFor()
      await page.getByRole('button', { name: '核对原复制请求' }).waitFor()
      await page.reload()
      await details.getByRole('button', { name: '复制一份再改' }).click()
      assert.equal(
        await page.getByRole('textbox', { name: '副本名称', exact: true }).inputValue(),
        'Independent copy',
      )
      await page.getByRole('button', { name: '核对原复制请求' }).click()
      await page.getByRole('heading', { name: 'Independent copy' }).waitFor()
      assert.equal(copyRequests.length, 1)
      const rows = (await json('GET', '/api/materials?q=Independent')).items
      assert.equal(rows.length, 1)
      assert.notEqual(rows[0].id, id)
      assert.equal(rows[0].source.location, path)
      await page.locator('summary').filter({ hasText: '锁定的来源版本' }).click()
      const from = page.getByRole('link', { name: /v2$/ })
      assert.equal((await from.getAttribute('href')).includes('id=' + id + '&version=2'), true)
      await from.click()
      await details.getByRole('button', { name: '停止跟踪，在 Teloa 维护' }).click()
      await details.getByRole('button', { name: '保存版本' }).click()
      await page.getByRole('tabpanel').locator('textarea').fill('Maintained in the library')
      await page.getByRole('button', { name: '保存版本', exact: true }).click()
      await details.getByText(/已停止跟踪/).waitFor()
      assert.equal(
        (await json('GET', '/api/materials/' + id + '/versions/3')).body,
        'Maintained in the library',
      )
      assert.equal(await readFile(path, 'utf8'), '# Changed at source')
      assert.deepEqual(errors, [])
    } finally {
      await browser.close()
    }
  },
)
