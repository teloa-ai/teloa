import assert from 'node:assert/strict'
import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises'
import { basename, join, resolve } from 'node:path'
import { test } from 'node:test'
import { launchLoopbackFirefox } from './loopback-browser.mjs'
import { openWorkbenchPage } from './open-workbench-page.mjs'
import { workbenchPlugin } from '../../packages/teloa/platform/lib/domains/workbench/index.js'
import { SidebarToolRegistry } from '../../packages/teloa/workbench/src/client/files/sidebar/registry.ts'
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
      const toggle = page.getByRole('button', { name: '工具侧栏', exact: true })
      const panel = page.getByRole('complementary', { name: '工具侧栏' })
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
        await panel.getByRole('button', { name: '工作区文件', exact: true }).click()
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
        has: page.getByRole('tab', { name: '开始', exact: true, selected: true }),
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
      await rightPane.getByRole('button', { name: '关闭 开始', exact: true }).click()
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
      await panel.getByRole('button', { name: '收起工具侧栏', exact: true }).click()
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
      await page.getByRole('button', { name: '工具侧栏', exact: true }).click()
      await page.getByRole('button', { name: '工作区文件', exact: true }).click()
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

test('sidebar registrations publish each added or removed tool once', () => {
  const registry = new SidebarToolRegistry()
  const updates = []
  const unsubscribe = registry.subscribe(() =>
    updates.push(registry.getSnapshot().map((tool) => tool.id)),
  )
  registry.register({ id: 'files', guide: {} })
  const plugin = { id: 'example', guide: {} }
  const remove = registry.register(plugin)
  assert.throws(() => registry.register(plugin), /Duplicate sidebar tool/)
  remove()
  remove()
  assert.deepEqual(updates, [['files'], ['files', 'example'], ['files']])
  unsubscribe()
  registry.register(plugin)
  assert.equal(updates.length, 3)
})

test(
  'sidebar tools start from registered entries, keep independent browser tabs and share directory rows with the composer',
  { timeout: 95000 },
  async (t) => {
    const environmentName = '研发电脑'
    const { ctx, base, conversation, personal, root, json } = await pairedEnvironments(
      t,
      undefined,
      undefined,
      undefined,
      { reportedNames: { personal: environmentName } },
    )
    ctx.plugin(workbenchPlugin, { directory: resolve('packages/teloa/workbench/dist') })
    await ctx.lifecycle.flush()
    const browser = await launchLoopbackFirefox()
    t.after(() => browser.close())
    const page = await browser.newPage({
      locale: 'zh-CN',
      viewport: { width: 1500, height: 960 },
      colorScheme: 'light',
    })
    page.setDefaultTimeout(8000)
    const errors = [],
      webReads = []
    page.on('pageerror', (error) => errors.push(error.message))
    await page.route('https://sidebar-fixture.example.invalid/**', (route) => {
      const url = new URL(route.request().url())
      webReads.push(url.pathname)
      return route.fulfill({
        contentType: 'text/html',
        body:
          '<title>Fixture</title><h1>' +
          (url.pathname === '/one' ? 'Page one' : 'Page two') +
          '</h1><a href="/two">Next link</a>',
      })
    })
    await page.addInitScript(() => Object.defineProperty(navigator, 'platform', { value: 'Win32' }))
    await page.request.post(base + '/api/session/login', { data: { password: 'synthetic owner' } })
    await page.goto(base + '/#conversation=' + conversation.id)
    const panel = page.getByRole('complementary', { name: '工具侧栏', exact: true })
    const guide = panel.locator('[data-sidebar-right-guide]')
    const button = (parent, name) => parent.getByRole('button', { name, exact: true })
    await button(page, '工具侧栏').click()
    await panel.getByRole('tab', { name: '开始', selected: true }).waitFor()
    const entries = guide.locator('[data-sidebar-right-guide-entry]')
    assert.deepEqual(
      await entries.evaluateAll((rows) => rows.map((row) => row.getAttribute('aria-label'))),
      ['工作区文件', '新建终端', '浏览器', '会话数据诊断'],
    )
    const sizes = await entries.evaluateAll((rows) =>
      rows.map((row) => ({
        left: row.getBoundingClientRect().left,
        width: row.parentElement.getBoundingClientRect().width,
        height: row.getBoundingClientRect().height,
      })),
    )
    assert.ok(
      sizes.every(
        (box) =>
          Math.abs(box.left - sizes[0].left) < 1 &&
          box.width === sizes[0].width &&
          box.height >= 54,
      ),
    )
    assert.deepEqual(webReads, [])
    const evidence = process.env.TELOA_UI_EVIDENCE
    if (evidence) {
      await mkdir(evidence, { recursive: true })
      await panel.screenshot({ path: join(evidence, 'sidebar-start-desktop.png') })
    }
    await page.setViewportSize({ width: 390, height: 844 })
    const bounds = await panel.boundingBox()
    const card = await entries.first().boundingBox()
    assert.ok(
      card.x - bounds.x >= 12 && bounds.x + bounds.width - card.x - card.width >= 12,
      JSON.stringify({ bounds, card }),
    )
    if (evidence) await panel.screenshot({ path: join(evidence, 'sidebar-start-mobile.png') })
    await page.setViewportSize({ width: 1500, height: 960 })
    assert.equal(await button(guide, '更多工具').count(), 0)
    const terminalEntry = button(guide, '新建终端')
    assert.equal(await terminalEntry.locator('kbd').count(), 0)
    assert.ok(await terminalEntry.getAttribute('aria-keyshortcuts'))
    assert.ok((await button(guide, '工作区文件').locator('kbd').count()) > 0)
    await button(guide, '浏览器').click()
    await guide.waitFor({ state: 'detached' })
    const visiblePage = panel.getByRole('tabpanel').filter({ visible: true })
    const address = visiblePage.getByRole('textbox', { name: '输入网址' })
    async function go(url) {
      await address.fill(url)
      await address.press('Enter')
    }
    await go(base)
    await visiblePage.getByRole('alert').waitFor()
    const origin = 'https://sidebar-fixture.example.invalid'
    await go(origin + '/one')
    const frame = visiblePage.frameLocator('iframe')
    await frame.getByRole('heading', { name: 'Page one' }).waitFor()
    assert.equal(await visiblePage.locator('iframe').getAttribute('referrerpolicy'), 'no-referrer')
    await go(origin + '/two')
    await frame.getByRole('heading', { name: 'Page two' }).waitFor()
    await button(visiblePage, '后退').click()
    await frame.getByRole('heading', { name: 'Page one' }).waitFor()
    await button(visiblePage, '前进').click()
    await frame.getByRole('heading', { name: 'Page two' }).waitFor()
    const reloaded = page.waitForRequest(origin + '/two')
    await button(visiblePage, '重新读取').click()
    await reloaded
    const popup = page.waitForEvent('popup')
    await button(visiblePage, '在新窗口打开').click()
    await (await popup).close()
    await address.press('Control+Alt+KeyT')
    await panel.getByRole('tab', { name: '浏览器', selected: true }).waitFor()
    assert.equal(await address.inputValue(), '')
    await address.press('Control+Alt+KeyW')
    const firstBrowserTab = panel.getByRole('tab', {
      name: 'sidebar-fixture.example.invalid',
      exact: true,
      selected: true,
    })
    await firstBrowserTab.waitFor()
    assert.ok(await firstBrowserTab.evaluate((tab) => tab === tab.ownerDocument.activeElement))
    await frame.getByRole('heading', { name: 'Page two' }).waitFor()
    await button(visiblePage, '后退').click()
    await frame.getByRole('link', { name: 'Next link' }).click()
    await visiblePage.getByText('网页已跳转，当前网址不可读取。').waitFor()
    assert.ok(await button(visiblePage, '在新窗口打开').isDisabled())
    await firstBrowserTab.press('Control+Alt+KeyW')
    await panel.getByRole('tab', { name: '开始', exact: true, selected: true }).waitFor()
    const place = await json('GET', root + '/context')
    const shells = place.environments.find((environment) => environment.id === place.environmentId)
      .profile.shells
    const shell = shells.at(-1)
    if (shells.length > 1) {
      await button(guide, '选择 Shell').click()
      await page.getByRole('menuitem', { name: shell.split(/[/\\]/u).at(-1), exact: true }).click()
    } else await button(guide, '新建终端').click()
    const pty = panel.locator('[data-terminal-state=connected]')
    await pty.waitFor()
    const terminalId = await pty.getAttribute('data-sidebar-terminal')
    const terminals = await json('GET', root + '/terminals')
    const opened = terminals.terminals.find((terminal) => terminal.id === terminalId)
    assert.equal(opened.environmentId, personal.id)
    if (shell) assert.equal(opened.shell, shell)
    const toolbar = pty.locator('[data-terminal-toolbar]')
    const folder = basename(opened.directory)
    const location = button(toolbar, '起始目录 · ' + folder)
    const ask = button(toolbar, '问一下')
    assert.equal(await location.innerText(), folder)
    assert.deepEqual(await toolbar.getByRole('button').allInnerTexts(), [folder, '问一下'])
    assert.ok(!(await toolbar.innerText()).includes(environmentName))
    async function checkToolbar(width, height, filename) {
      await page.setViewportSize({ width, height })
      const container = await panel.boundingBox(),
        bar = await toolbar.boundingBox()
      const left = await location.boundingBox(),
        right = await ask.boundingBox()
      assert.ok(
        left.x >= bar.x &&
          left.x + left.width < right.x &&
          right.x + right.width <= bar.x + bar.width,
      )
      assert.ok(bar.height <= 48 && Math.abs(left.y - right.y) < 1)
      if (evidence)
        await page.screenshot({
          path: join(evidence, filename),
          clip: {
            x: container.x,
            y: container.y,
            width: container.width,
            height: bar.y + bar.height - container.y,
          },
        })
    }
    await checkToolbar(1500, 960, 'terminal-toolbar-desktop.png')
    await location.click()
    const details = page.getByRole('tooltip').filter({ hasText: opened.directory })
    await details.waitFor()
    assert.ok((await details.innerText()).includes('执行环境 · ' + environmentName))
    await page.keyboard.press('Escape')
    await details.waitFor({ state: 'hidden' })
    await ask.focus()
    await page.keyboard.press('Shift+Tab')
    await details.waitFor()
    await page.keyboard.press('Escape')
    await details.waitFor({ state: 'hidden' })
    await checkToolbar(390, 844, 'terminal-toolbar-mobile.png')
    await location.click()
    await details.waitFor()
    const tip = await details.boundingBox()
    assert.ok(tip.x >= 0 && tip.x + tip.width <= 391)
    await page.keyboard.press('Escape')
    const ink = () => ask.evaluate((el) => el.ownerDocument.defaultView.getComputedStyle(el).color)
    const lightInk = await ink()
    await page.emulateMedia({ colorScheme: 'dark' })
    await page.locator('body[data-ds-dark-theme]').waitFor()
    assert.notEqual(await ink(), lightInk)
    await checkToolbar(1500, 960, 'terminal-toolbar-dark.png')

    await panel.getByRole('tab', { selected: true }).press('Control+Alt+KeyW')
    await panel.getByRole('tab', { name: '开始', exact: true, selected: true }).waitFor()
    await button(guide, '工作区文件').click()
    const tree = panel.locator('[data-files-body]')
    await button(tree, 'project').waitFor()
    await button(page, '项目工作区').click()
    const picker = page.locator('[data-environment-directory]')
    const row = picker.locator('[data-directory-entry-row]')
    await row.first().waitFor()
    assert.equal(await row.first().innerText(), 'project')
    assert.equal(
      await row.first().getAttribute('class'),
      await button(tree, 'project').getAttribute('class'),
    )
    if (process.env.TELOA_UI_EVIDENCE)
      await page
        .getByRole('dialog')
        .screenshot({ path: join(process.env.TELOA_UI_EVIDENCE, 'composer-directory.png') })
    await button(picker, 'project').click()
    await picker
      .locator('[data-path-label]')
      .and(picker.locator('[title=' + JSON.stringify(personal.project) + ']'))
      .waitFor()
    await button(picker, '上一级目录').click()
    await button(picker, 'project').waitFor()
    await button(page.getByRole('dialog'), '关闭').click()
    assert.ok((await button(page, '项目工作区').getAttribute('title')) === personal.directory)
    assert.deepEqual(errors, [])
  },
)
