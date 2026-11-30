import assert from 'node:assert/strict'
import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { test } from 'node:test'
import { launchLoopbackFirefox } from './loopback-browser.mjs'
import { openWorkbenchPage } from './open-workbench-page.mjs'
import { workbenchPlugin } from '../../packages/teloa/platform/lib/domains/workbench/index.js'
import { pairedEnvironments } from './conversation-environment-fixture.mjs'

test(
  'Firefox expands the migrated file tree, keeps an open Markdown preview on its original Node, downloads that version and removes unpaired content',
  { timeout: 90000 },
  async (t) => {
    const { ctx, base, root, json, personal, container, turns, holdSuccessfulResponses } =
      await pairedEnvironments(t)
    ctx.plugin(workbenchPlugin, { directory: resolve('packages/teloa/workbench/dist') })
    await ctx.lifecycle.flush()
    const document =
      '# 原环境的研判\n\n本机临时文件。\n\n![示意图](https://preview.example.invalid/fixture.png)'
    for (const [env, body] of [
      [personal, document],
      [container, '# 容器中的研判'],
    ])
      await writeFile(join(env.project, 'report.md'), body)
    const browser = await launchLoopbackFirefox()
    try {
      const context = await browser.newContext({
        locale: 'zh-CN',
        viewport: { width: 1360, height: 900 },
        acceptDownloads: true,
      })
      await context.addInitScript(() => {
        Object.defineProperty(navigator, 'platform', { value: 'Win32' })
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
      await openWorkbenchPage(page, base, 'signed-out')
      await page.locator('header').getByRole('button', { name: '登录', exact: true }).click()
      await page.getByLabel('密码', { exact: true }).fill('synthetic owner')
      const [placement] = await Promise.all([
        page.waitForResponse(base + root + '/context'),
        page.getByRole('dialog').getByRole('button', { name: '登录', exact: true }).click(),
      ])
      assert.equal(placement.status(), 200)
      assert.equal((await placement.json()).environmentId, personal.id)
      await page.locator('[data-conversation-place]').waitFor()
      const toggle = page.getByRole('button', { name: '文件浏览器', exact: true })
      const panel = page.getByRole('complementary', { name: '文件浏览器' })
      const tree = panel.locator('[data-files-state=tree]')
      const firstListing = holdSuccessfulResponses(
        'GET',
        '/api/environments/' +
          personal.id +
          '/directories?' +
          new URLSearchParams({ path: personal.directory }),
      )
      try {
        await toggle.click()
        await panel.waitFor()
        assert.equal(await toggle.getAttribute('aria-expanded'), 'true')
        await tree.getByRole('status').filter({ hasText: '正在读取…' }).waitFor()
        assert.equal(await tree.getAttribute('data-files-environment'), personal.id)
        assert.equal(await tree.getAttribute('data-files-root'), personal.directory)
        await t.waitFor(
          () => assert.ok(firstListing.count() > 0, 'the selected Node served its root'),
          { timeout: 12000 },
        )
        assert.equal(await tree.getByRole('button', { name: 'project', exact: true }).count(), 0)
      } finally {
        firstListing.release()
      }
      await tree.getByRole('button', { name: 'project', exact: true }).click()
      if (process.env.TELOA_UI_EVIDENCE) {
        await mkdir(process.env.TELOA_UI_EVIDENCE, { recursive: true })
        const folder = tree
          .locator('li[data-files-entry="directory"]')
          .filter({
            has: page.getByRole('button', { name: 'project', exact: true }),
          })
          .first()
        const original = page.viewportSize()
        for (const [view, width, height] of [
          ['desktop', 1366, 900],
          ['narrow', 390, 844],
        ]) {
          await page.setViewportSize({ width, height })
          await folder.getByRole('button', { name: 'report.md', exact: true }).waitFor()
          await page.mouse.move(2, height - 2)
          await folder.screenshot({
            animations: 'disabled',
            path: resolve(
              process.env.TELOA_UI_EVIDENCE,
              'current-environment-tree-' + view + '.png',
            ),
          })
        }
        await page.setViewportSize(original)
      }
      await tree.getByRole('button', { name: 'report.md', exact: true }).click()
      await panel.getByRole('heading', { name: '原环境的研判' }).waitFor()
      const viewer = panel.getByRole('button', { name: '打开方式', exact: true })
      await viewer.click()
      await page.getByRole('menuitem', { name: '纯文本', exact: true }).click()
      await panel
        .locator('pre')
        .getByText(/# 原环境的研判/)
        .waitFor()
      const readback = Promise.withResolvers()
      let switching = false
      await page.route('**' + root + '/context', async (route) => {
        if (route.request().method() === 'POST') switching = true
        else if (switching) await readback.promise
        await route.continue().catch(() => {})
      })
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
      try {
        assert.equal(
          await tree.isVisible(),
          false,
          'the old root is unavailable while the new selection is being read',
        )
        assert.equal(await page.getByRole('combobox', { name: '执行环境' }).isDisabled(), true)
        assert.equal(await panel.getByRole('button', { name: '新建终端' }).isDisabled(), true)
        assert.equal(
          await page.locator('[data-composer-input]').getAttribute('contenteditable'),
          'false',
        )
      } finally {
        readback.resolve()
      }
      await panel.locator('[data-files-environment="' + container.id + '"]').waitFor()
      assert.equal(await panel.getByRole('button', { name: '新建终端' }).isEnabled(), true)
      assert.equal(
        await page.locator('[data-composer-input]').getAttribute('contenteditable'),
        'true',
      )
      await tree.getByRole('button', { name: 'project', exact: true }).click()
      await tree.getByRole('button', { name: 'report.md', exact: true }).click()
      await panel.getByRole('heading', { name: '容器中的研判' }).waitFor()
      assert.equal(await panel.getByRole('tab', { name: 'report.md', exact: true }).count(), 2)
      const containerTab = panel.getByRole('tab', { name: 'report.md', exact: true }).last()
      await containerTab.focus()
      await containerTab.press('ArrowLeft')
      await panel
        .locator('pre[data-file-plain]')
        .getByText(/# 原环境的研判/)
        .waitFor()
      const personalTab = panel.getByRole('tab', { name: 'report.md', exact: true, selected: true })
      const latest = '# 原环境的研判更新\n\n同名容器文件保持原样。'
      await writeFile(join(personal.project, 'report.md'), latest)
      const reads = []
      const observeRead = (request) => {
        const url = new URL(request.url())
        if (url.pathname.endsWith('/file')) reads.push(url.pathname)
      }
      page.on('request', observeRead)
      try {
        await personalTab.press('Control+Alt+KeyR')
        await panel
          .locator('pre[data-file-plain]')
          .getByText(/原环境的研判更新/)
          .waitFor()
      } finally {
        page.off('request', observeRead)
      }
      assert.deepEqual(reads, ['/api/environments/' + personal.id + '/file'])
      assert.ok(await personalTab.evaluate((tab) => tab === tab.ownerDocument.activeElement))
      const updatedFile = page.waitForEvent('download')
      await panel.getByRole('link').click()
      assert.equal(await readFile(await (await updatedFile).path(), 'utf8'), latest)
      assert.equal((await json('GET', root + '/context')).environmentId, container.id)
      await viewer.click()
      await page.getByRole('menuitem', { name: 'Markdown', exact: true }).click()
      await panel.getByRole('heading', { name: '原环境的研判更新' }).waitFor()
      const conversation = page.locator('[data-conversation-main]')
      const chatWidth = (await conversation.boundingBox()).width
      await personalTab.press('Control+Alt+Enter')
      await panel.getByRole('button', { name: '退出全屏', exact: true }).waitFor()
      assert.equal((await conversation.boundingBox()).width, chatWidth)
      await panel.getByRole('heading', { name: '原环境的研判更新' }).waitFor()
      await personalTab.press('Control+Backslash')
      const leftPane = panel.locator('[data-dockkit-pane]').filter({
        has: page.getByRole('heading', { name: '原环境的研判更新' }),
      })
      const guidePane = panel.locator('[data-dockkit-pane]').filter({
        has: page.getByRole('tab', { name: '新标签页', exact: true, selected: true }),
      })
      await guidePane.waitFor()
      const leftId = await leftPane.getAttribute('data-dockkit-pane')
      const rightId = await guidePane.getAttribute('data-dockkit-pane')
      assert.notEqual(leftId, rightId)
      assert.equal(await panel.locator('[data-dockkit-pane]').count(), 2)

      async function dragTab(tab, target) {
        await tab.scrollIntoViewIfNeeded()
        const start = await tab.evaluate((item) => {
          const tabBox = item.getBoundingClientRect()
          const strip = item.closest('[data-dockkit-strip-tabs]').getBoundingClientRect()
          const left = Math.max(tabBox.left, strip.left)
          const right = Math.min(tabBox.right, strip.right)
          const x = left + Math.min(10, (right - left) / 2)
          const y = tabBox.top + tabBox.height / 2
          return right > left && item.contains(item.ownerDocument.elementFromPoint(x, y))
            ? { x, y }
            : null
        })
        assert.ok(start)
        await page.mouse.move(start.x, start.y)
        await page.mouse.down()
        await page.mouse.move(start.x + 8, start.y, { steps: 3 })
        await page.mouse.move(target.x, target.y, { steps: 10 })
        await page.mouse.up()
      }
      async function moveTab(tab, paneId) {
        const to = await panel.locator('[data-dockkit-strip="' + paneId + '"]').boundingBox()
        assert.ok(to)
        await dragTab(tab, { x: to.x + 5, y: to.y + to.height / 2 })
      }
      await moveTab(leftPane.getByRole('tab', { name: 'report.md', selected: false }), rightId)
      const rightPane = panel.locator('[data-dockkit-pane="' + rightId + '"]')
      await rightPane.getByRole('heading', { name: '容器中的研判' }).waitFor()
      await leftPane.getByRole('heading', { name: '原环境的研判更新' }).waitFor()
      await moveTab(rightPane.getByRole('tab', { name: 'report.md', selected: true }), leftId)
      await rightPane
        .getByRole('tab', { name: 'report.md', exact: true })
        .waitFor({ state: 'detached' })
      await rightPane.getByRole('button', { name: '关闭 新标签页', exact: true }).click()
      await panel.locator('[data-dockkit-split]').waitFor({ state: 'detached' })
      assert.equal(await panel.locator('[data-dockkit-pane]').count(), 1)
      await panel.getByRole('tab', { name: 'report.md', selected: false }).click()
      await personalTab.press('Control+Alt+Enter')
      await panel.getByRole('button', { name: '全屏', exact: true }).waitFor()
      await panel.getByRole('heading', { name: '原环境的研判更新' }).waitFor()
      assert.ok(await personalTab.evaluate((tab) => tab === tab.ownerDocument.activeElement))
      const previewBeforeFloat = await panel
        .getByRole('heading', { name: '原环境的研判更新' })
        .elementHandle()
      const chatBounds = await conversation.boundingBox()
      assert.ok(chatBounds)
      await dragTab(personalTab, {
        x: chatBounds.x + chatBounds.width / 2,
        y: chatBounds.y + chatBounds.height / 3,
      })
      const floated = panel.locator('[data-dockkit-float]')
      await floated.getByRole('heading', { name: '原环境的研判更新' }).waitFor()
      assert.ok(await previewBeforeFloat.evaluate((el) => !!el.closest('[data-dockkit-float]')))
      await floated
        .getByRole('button', { name: '打开方式', exact: true })
        .press('Control+Alt+Enter')
      await panel.getByRole('button', { name: '全屏', exact: true }).waitFor({ timeout: 2000 })
      const floatingPreview = page.locator('[data-dockkit-float]')
      await panel.getByRole('button', { name: '关闭文件浏览器', exact: true }).click()
      await panel.getByRole('button', { name: '全屏', exact: true }).waitFor({ state: 'hidden' })
      await floatingPreview
        .getByRole('heading', { name: '原环境的研判更新' })
        .waitFor({ timeout: 2500 })
      assert.equal(await toggle.getAttribute('aria-expanded'), 'false')
      assert.ok(
        await previewBeforeFloat.evaluate((el) => el.isConnected && el.getClientRects().length),
      )
      await toggle.click()
      await floated.getByRole('button', { name: '收回到侧边栏', exact: true }).press('Enter')
      await floated.waitFor({ state: 'detached' })
      await personalTab.waitFor()
      assert.ok(await previewBeforeFloat.evaluate((el) => !!el.closest('[data-dockkit-pane]')))
      assert.ok(await personalTab.evaluate((tab) => tab === tab.ownerDocument.activeElement))
      await json('DELETE', '/api/nodes/' + personal.nodeId)
      await panel.getByText('已解除配对', { exact: true }).waitFor()
      assert.equal(await panel.getByText('同名容器文件保持原样。', { exact: true }).count(), 0)
      await personalTab.press('Control+Alt+KeyW')
      await panel.getByRole('tab', { name: 'report.md', exact: true }).waitFor()
      const currentTree = panel.getByRole('tab', { name: '文件', exact: true, selected: true })
      await currentTree.waitFor()
      assert.ok(await currentTree.evaluate((tab) => tab === tab.ownerDocument.activeElement))
      await panel.getByRole('tab', { name: 'report.md', exact: true }).press('Enter')
      await panel.getByRole('heading', { name: '容器中的研判', exact: true }).waitFor()
      await page.setViewportSize({ width: 390, height: 844 })
      const restore = panel.getByRole('button', { name: '退出全屏', exact: true })
      await restore.click()
      await panel.waitFor({ state: 'hidden' })
      const opener = page.locator('[data-environment-panel-toggle]')
      assert.ok(await opener.evaluate((button) => button === button.ownerDocument.activeElement))
      await opener.press('Enter')
      await panel.getByRole('heading', { name: '容器中的研判', exact: true }).waitFor()
      const restoredFile = panel.getByRole('tab', {
        name: 'report.md',
        exact: true,
        selected: true,
      })
      await restoredFile.press('Control+Alt+Enter')
      await panel.waitFor({ state: 'hidden' })
      assert.ok(await opener.evaluate((button) => button === button.ownerDocument.activeElement))
      assert.equal(turns.length, 0)
      assert.deepEqual(external, [])
      assert.deepEqual(errors, [])
    } finally {
      await browser.close()
    }
  },
)

test(
  'the selected Node refreshes open directory pages, supports pause and manual reload, and stops listing beneath a preview',
  { timeout: 110000 },
  async (t) => {
    const { ctx, base, conversation, root, personal, turns } = await pairedEnvironments(t)
    ctx.plugin(workbenchPlugin, { directory: resolve('packages/teloa/workbench/dist') })
    await ctx.lifecycle.flush()
    for (let i = 0; i < 40; i++)
      await writeFile(
        join(personal.project, 'row-' + String(i).padStart(2, '0') + '.txt'),
        'equipment ' + i,
      )
    const browser = await launchLoopbackFirefox()
    try {
      const c = await browser.newContext({
        locale: 'zh-CN',
        viewport: { width: 1080, height: 800 },
      })
      assert.equal(
        (
          await c.request.post(base + '/api/session/login', {
            data: { password: 'synthetic owner' },
          })
        ).status(),
        200,
      )
      const page = await c.newPage()
      page.setDefaultTimeout(15000)
      const directoryReads = [],
        fileReads = []
      page.on('request', (req) => {
        const url = new URL(req.url())
        if (url.pathname.endsWith('/directories') && url.searchParams.has('path'))
          directoryReads.push(url.searchParams.get('path'))
        if (url.pathname.endsWith('/file')) fileReads.push(url.searchParams.get('path'))
      })
      const [placement, document] = await Promise.all([
        page.waitForResponse(base + root + '/context'),
        page.goto(base, { waitUntil: 'domcontentloaded' }),
      ])
      assert.ok(document?.ok())
      assert.equal(placement.status(), 200)
      assert.equal(placement.request().method(), 'GET')
      assert.equal((await placement.json()).environmentId, personal.id)
      await page.locator('[data-conversation-place="' + conversation.id + '"]').waitFor()
      await page.getByRole('button', { name: '文件浏览器', exact: true }).click()
      const tree = page.locator('[data-files-state=tree]')
      const auto = tree.getByRole('button', { name: '自动刷新文件树' }),
        reload = tree.locator('[data-files-reload]')
      const project = tree.getByRole('button', { name: 'project', exact: true })
      await project.waitFor()
      assert.equal(await tree.getAttribute('data-files-environment'), personal.id)
      assert.equal(await tree.getAttribute('data-files-root'), personal.directory)
      assert.equal(await auto.getAttribute('aria-pressed'), 'true')
      await auto.click()
      assert.equal(await auto.getAttribute('aria-pressed'), 'false')
      await project.click()
      const more = tree.getByRole('button', { name: '显示更多' })
      const firstFile = tree.getByRole('button', { name: 'row-00.txt', exact: true })
      const lastFile = tree.getByRole('button', { name: 'row-39.txt', exact: true })
      let directoryFailure
      const pageCursors = []
      await page.route(
        (url) =>
          url.pathname === '/api/environments/' + personal.id + '/directories' &&
          url.searchParams.get('path') === personal.project,
        async (route) => {
          const after = new URL(route.request().url()).searchParams.get('after')
          if (after) pageCursors.push(after)
          if (!directoryFailure || (directoryFailure.next && !after)) return route.continue()
          const { status, json } = directoryFailure
          directoryFailure = undefined
          return route.fulfill({ status, json })
        },
      )
      await firstFile.waitFor()
      directoryFailure = { next: true, status: 504, json: { error: 'directory_timed_out' } }
      await more.click()
      await tree.getByRole('status').waitFor()
      assert.equal(await firstFile.count(), 1, 'a failed next page preserves the confirmed rows')
      assert.match(await tree.getByRole('status').innerText(), /上次读取的内容/)
      await more.click()
      await lastFile.waitFor()
      assert.equal(pageCursors.length, 2)
      assert.equal(pageCursors[1], pageCursors[0], 'retry uses the failed page cursor')
      assert.equal(await tree.getByRole('button', { name: '显示更多' }).count(), 0)
      const standby = directoryReads.length
      await writeFile(join(personal.project, 'a-added.txt'), 'new data')
      await rm(join(personal.project, 'row-35.txt'))
      // Cover one complete polling interval even if no filesystem requests are made.
      await new Promise((resolve) => setTimeout(resolve, 3700))
      assert.equal(directoryReads.length, standby)
      assert.equal(await tree.getByRole('button', { name: 'a-added.txt', exact: true }).count(), 0)
      directoryFailure = { next: true, status: 503, json: { error: 'directory_timed_out' } }
      await reload.click()
      await tree.getByRole('status').waitFor()
      assert.equal(await firstFile.count(), 1)
      assert.equal(await lastFile.count(), 1, 'an incomplete refresh preserves both loaded pages')
      assert.equal(await tree.getByRole('button', { name: 'a-added.txt', exact: true }).count(), 0)
      await reload.click()
      await tree.getByRole('button', { name: 'a-added.txt', exact: true }).waitFor()
      assert.equal(await tree.getByRole('button', { name: 'row-35.txt', exact: true }).count(), 0)
      assert.equal(await tree.getByRole('button', { name: 'row-39.txt', exact: true }).count(), 1)
      assert.equal(await project.getAttribute('aria-expanded'), 'true')
      assert.equal(await auto.getAttribute('aria-pressed'), 'false')
      assert.deepEqual(fileReads, [])
      await auto.click()
      await rename(join(personal.project, 'row-39.txt'), join(personal.project, 'z-renamed.txt'))
      await tree.getByRole('button', { name: 'z-renamed.txt', exact: true }).waitFor()
      assert.equal(await tree.getByRole('button', { name: 'row-39.txt', exact: true }).count(), 0)
      assert.deepEqual(fileReads, [])
      await tree.getByRole('button', { name: 'a-added.txt', exact: true }).click()
      const panel = page.locator('[data-environment-files]')
      await panel.getByText('new data', { exact: true }).first().waitFor()
      const hidden = directoryReads.length
      await writeFile(join(personal.project, 'b-hidden.txt'), 'while a preview is open')
      await new Promise((resolve) => setTimeout(resolve, 3700))
      assert.equal(directoryReads.length, hidden)
      await panel.getByRole('tab', { name: '文件', exact: true }).click()
      await tree.getByRole('button', { name: 'b-hidden.txt', exact: true }).waitFor()
      assert.equal(await project.getAttribute('aria-expanded'), 'true')
      await auto.click()
      assert.equal(await auto.getAttribute('aria-pressed'), 'false')
      const currentFile = tree.getByRole('button', { name: 'a-added.txt', exact: true })
      for (const failure of [
        { status: 503, json: { error: 'node_offline' } },
        { status: 404, json: { error: 'environment_unavailable' } },
      ]) {
        directoryFailure = failure
        await reload.click()
        await currentFile.waitFor({ state: 'hidden' })
        assert.equal(await firstFile.count(), 0, failure.json.error)
        await reload.click()
        await currentFile.waitFor()
      }
      assert.deepEqual(turns, [])
    } finally {
      await browser.close()
    }
  },
)
