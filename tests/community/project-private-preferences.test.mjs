import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { mkdir } from 'node:fs/promises'
import { resolve } from 'node:path'
import { test } from 'node:test'
import { firefox } from 'playwright'
import { workbenchPlugin } from '../../packages/teloa/platform/lib/domains/workbench/index.js'
import { activateTeamEmployee, recordTeam } from './business-fixture.mjs'
import { protocolFixture } from './protocol-fixture.mjs'
import { openPeer } from './scripted-node.mjs'
import { pressMouseOn } from './pointer-fixture.mjs'
import { openWorkbenchAccount } from './open-workbench-page.mjs'

test(
  'the project preferences drawer opens only on request and edits the same private entry from two projects',
  { timeout: 90000 },
  async (t) => {
    const f = await protocolFixture(t)
    const team = await recordTeam(f.json, '示例运营团队')
    const member = await activateTeamEmployee(f.json, team, f.endpoint)
    const assistant = await openPeer(f.endpoint, f.pairing, f.journal.key)
    f.closePeers(() => Promise.all([member.peer.stop(), assistant.stop()]))
    const employee = member.employee.id
    async function project(title) {
      return f.json('POST', '/api/projects', {
        requestId: randomUUID(),
        fields: { title, goal: '核对样本', employeeIds: [employee] },
      })
    }
    const first = await project('春季盘点'),
      second = await project('秋季盘点')
    f.ctx.plugin(workbenchPlugin, { directory: resolve('packages/teloa/workbench/dist') })
    await f.ctx.lifecycle.flush()
    const browser = await firefox.launch()
    t.after(() => browser.close())
    const browserContext = await browser.newContext({
      locale: 'zh-CN',
      viewport: { width: 390, height: 844 },
    })
    const page = await browserContext.newPage()
    page.setDefaultTimeout(12000)
    assert.ok(
      (
        await page.request.post(f.base + '/api/session/login', {
          data: { password: 'synthetic owner' },
        })
      ).ok(),
    )
    const privateRoot = '/api/memories/private/self'
    const privateReads = [],
      receiptReads = [],
      writes = [],
      writeIds = []
    page.on('request', (req) => {
      const path = new URL(req.url()).pathname
      if (req.method() === 'GET' && path === privateRoot) privateReads.push(path)
      if (req.method() === 'GET' && path.startsWith(privateRoot + '/requests/'))
        receiptReads.push(path)
      if (req.method() === 'POST' && path.startsWith('/api/memories/')) {
        writes.push(path)
        writeIds.push(req.postDataJSON().requestId)
      }
    })
    const button = (parent, name) => parent.getByRole('button', { name, exact: true })
    const dialog = (name) => page.getByRole('dialog', { name, exact: true })
    async function commitFrom(form, label, path) {
      const response = page.waitForResponse(
        (r) => r.url() === f.base + path && r.request().method() === 'POST',
      )
      await button(form, label).click()
      assert.equal((await response).status(), 200)
      await form.waitFor({ state: 'hidden' })
    }
    const context = dialog('项目上下文'),
      preferences = dialog('关于你')
    const manage = button(context, '管理个人偏好')
    async function openContext(id) {
      await page.goto(f.base + '/#projects?project=' + id, { waitUntil: 'domcontentloaded' })
      await button(page, '项目上下文').press('Enter')
      await manage.waitFor()
    }
    await openContext(first.id)
    assert.deepEqual(privateReads, [])
    await manage.press('Enter')
    await preferences.getByText('只有你的私人助手能使用这里的记忆。').waitFor()
    await button(preferences, '添加记忆').click()
    const add = dialog('添加记忆')
    await add.getByLabel('记忆标题', { exact: true }).fill('阅读简报的习惯')
    await add.getByLabel('记忆正文', { exact: true }).fill('默认先列下一步。')
    await commitFrom(add, '保存修改', privateRoot)
    await preferences.getByRole('article').getByText('默认先列下一步。').waitFor()
    if (process.env.TELOA_UI_EVIDENCE) {
      await mkdir(process.env.TELOA_UI_EVIDENCE, { recursive: true })
      for (const [size, width, height] of [
        ['desktop', 1366, 860],
        ['narrow', 390, 844],
      ]) {
        await page.setViewportSize({ width, height })
        await preferences.screenshot({
          path: resolve(
            process.env.TELOA_UI_EVIDENCE,
            'current-project-preferences-' + size + '.png',
          ),
          animations: 'disabled',
        })
      }
    }
    const saved = (await f.json('GET', privateRoot)).items[0]
    assert.deepEqual(saved.scope, { kind: 'private' })
    assert.equal(saved.version, 1)
    assert.deepEqual(saved.evidence, [[{ kind: 'owner' }]])
    await page.keyboard.press('Escape')
    await preferences.waitFor({ state: 'hidden' })
    assert.equal(await manage.evaluate((el) => el === el.ownerDocument.activeElement), true)
    assert.equal(await context.getByText(saved.body).count(), 0)
    const readsBefore = privateReads.length
    await openContext(second.id)
    assert.equal(privateReads.length, readsBefore)
    await manage.press('Enter')
    await preferences.getByText(saved.body).waitFor()
    await button(preferences, '纠正记忆').click()
    const edit = dialog('纠正记忆')
    await edit.getByLabel('记忆正文', { exact: true }).fill('先列日期与下一步。')
    const changePath = privateRoot + '/' + saved.id + '/changes'
    await commitFrom(edit, '保存修改', changePath)
    await preferences.getByRole('article').getByText('先列日期与下一步。').waitFor()
    const [corrected] = (await f.json('GET', privateRoot)).items
    assert.deepEqual(
      [corrected.id, corrected.version, corrected.body],
      [saved.id, 2, '先列日期与下一步。'],
    )
    for (const { id } of [first, second]) {
      assert.deepEqual(
        (await f.json('GET', '/api/memories/project/' + id + '?asEmployee=' + employee)).items,
        [],
      )
    }
    assert.equal((await f.api('GET', privateRoot + '?asEmployee=' + employee)).status, 404)
    assert.equal(
      (await f.api('GET', privateRoot + '/' + saved.id + '/versions/2?asEmployee=' + employee))
        .status,
      404,
    )
    await button(preferences, '撤回记忆').click()
    const withdraw = dialog('撤回记忆')
    await button(withdraw, '取消').click()
    await preferences.getByText(corrected.body).waitFor()
    await button(preferences, '撤回记忆').click()
    const confirmWithdrawal = button(withdraw, '撤回记忆')
    const pressed = await pressMouseOn(page, confirmWithdrawal)
    let reply, reviewed
    try {
      await whileReading(
        (url) => url.pathname === privateRoot && url.searchParams.has('q'),
        async () => {
          assert.ok(
            await withdraw.isVisible(),
            'the confirmation should stay open during the memory refresh',
          )
          assert.ok(await confirmWithdrawal.isDisabled())
        },
      )
      await withdraw
        .getByRole('button', { name: '撤回记忆', exact: true, disabled: false })
        .waitFor()
      await page.setViewportSize({ width: 1366, height: 860 })
      await page.waitForFunction(
        ({ x, y }) => {
          const hit = globalThis.document.elementFromPoint(x, y)
          return hit?.closest('button')?.textContent?.trim() !== '撤回记忆'
        },
        { x: pressed.clientX, y: pressed.clientY },
      )
      reply = page.waitForResponse(
        (r) => r.url() === f.base + changePath && r.request().method() === 'POST',
      )
    } finally {
      const results = await Promise.all([page.mouse.up(), reply])
      reviewed = results[1]
    }
    assert.equal(reviewed?.status(), 200)
    await withdraw.waitFor({ state: 'hidden' })
    await page.setViewportSize({ width: 390, height: 844 })
    await preferences.getByText(corrected.body).waitFor({ state: 'hidden' })
    assert.deepEqual((await f.json('GET', privateRoot)).items, [])
    assert.deepEqual(writes, [
      privateRoot,
      privateRoot + '/' + saved.id + '/changes',
      privateRoot + '/' + saved.id + '/changes',
    ])
    const receiptPath = (id) => privateRoot + '/requests/' + id
    for (const [index, version, withdrawn] of [
      [0, 1, false],
      [1, 2, false],
      [2, 2, true],
    ]) {
      const path = receiptPath(writeIds[index])
      assert.deepEqual(await f.json('GET', path), { id: saved.id, version, withdrawn })
      assert.equal((await f.api('GET', path + '?asEmployee=' + employee)).status, 404)
      assert.equal((await fetch(f.base + path)).status, 401)
    }
    const projectRequest = randomUUID()
    await f.json('POST', '/api/memories/project/' + first.id, {
      requestId: projectRequest,
      title: '项目备忘',
      body: '样品',
      evidence: [[{ kind: 'owner' }]],
    })
    assert.equal((await f.api('GET', receiptPath(projectRequest))).status, 404)
    assert.equal((await f.api('GET', privateRoot + '/entries/' + saved.id)).status, 404)

    // Lose the browser response on either side of commit. A page reload must start with a read.
    for (const committed of [true, false]) {
      const tag = committed ? '保存后断线' : '送达前断线'
      await button(preferences, '添加记忆').click()
      await add.getByLabel('记忆标题', { exact: true }).fill(tag)
      await add.getByLabel('记忆正文', { exact: true }).fill('只保存一次')
      const before = writes.length
      let savedStatus
      await page.route(f.base + privateRoot, async (route) => {
        if (route.request().method() !== 'POST') return route.continue()
        if (committed) savedStatus = (await route.fetch()).status()
        await route.abort('connectionfailed')
      })
      await Promise.all([
        page.waitForEvent('requestfailed', {
          predicate: (req) => req.method() === 'POST' && req.url() === f.base + privateRoot,
        }),
        button(add, '保存修改').click(),
      ])
      if (committed) assert.equal(savedStatus, 200)
      await add.waitFor({ state: 'hidden' })
      const check = button(preferences, '核对上次结果')
      await check.waitFor()
      const id = writeIds.at(-1)
      await page.unroute(f.base + privateRoot)
      await page.reload({ waitUntil: 'domcontentloaded' })
      await openContext(committed ? first.id : second.id)
      const releaseList = Promise.withResolvers()
      const privateList = (url) => url.origin === f.base && url.pathname === privateRoot
      const holdList = async (route) => {
        if (route.request().method() !== 'GET') return route.continue()
        await releaseList.promise
        await route.continue().catch(() => {})
      }
      await page.route(privateList, holdList)
      const readsBeforeCheck = receiptReads.length
      let releasePoint
      try {
        await Promise.all([
          page.waitForRequest((req) => req.method() === 'GET' && privateList(new URL(req.url()))),
          manage.press('Enter'),
        ])
        const pressedControl = await check.elementHandle()
        const press = await pressMouseOn(page, check)
        try {
          releaseList.resolve()
          await preferences.getByRole('article').getByText('保存后断线', { exact: true }).waitFor()
          releasePoint = await pressedControl.evaluate((button, { clientX, clientY }) => {
            const pointed = button.ownerDocument.elementFromPoint(clientX, clientY)
            return {
              connected: button.isConnected,
              pointedAtButton: button.contains(pointed),
              target: pointed?.tagName,
            }
          }, press)
        } catch (error) {
          await page.mouse.up()
          throw error
        } finally {
          await pressedControl.dispose()
        }
        const [checked] = await Promise.all([
          page.waitForResponse(
            (res) => res.url() === f.base + receiptPath(id) && res.request().method() === 'GET',
          ),
          page.mouse.up(),
        ])
        assert.equal(checked.status(), committed ? 200 : 404)
      } catch (cause) {
        throw new Error(
          'Preference receipt check: ' +
            JSON.stringify({
              reads: receiptReads.slice(readsBeforeCheck),
              releasePoint,
              error: cause.message,
            }),
          { cause },
        )
      } finally {
        releaseList.resolve()
        await page.unroute(privateList, holdList)
      }
      assert.deepEqual(receiptReads.slice(readsBeforeCheck), [receiptPath(id)])
      assert.equal(writes.length, before + 1)
      if (!committed) {
        await button(preferences, '重试原保存请求').click()
        await check.waitFor({ state: 'hidden' })
        assert.equal(writes.length, before + 2)
        assert.equal(writeIds.at(-1), id)
      }
      await preferences.getByRole('article').getByText(tag, { exact: true }).waitFor()
      assert.equal(
        (await f.json('GET', privateRoot)).items.filter((row) => row.title === tag).length,
        1,
      )
    }

    const conversation = await f.json('POST', '/conversations/assistant')
    const messages = '/conversations/' + conversation.id + '/messages'
    await f.json('POST', messages, { requestId: randomUUID(), text: '合成阅读偏好的依据。' })
    const source = (await f.json('GET', messages)).messages.find((m) => m.role === 'user')
    const title = add.getByLabel('记忆标题', { exact: true }),
      content = add.getByLabel('记忆正文', { exact: true })
    await button(preferences, '添加记忆').click()
    await title.fill('尚未保存的习惯')
    await content.fill('先读摘要，再看计划。')
    await add.getByRole('combobox', { name: '记忆依据' }).selectOption('message')
    await add.getByRole('combobox', { name: '来源消息' }).selectOption(source.id)
    await content.fill('先读摘要，再看计划和来源。')
    const writesBefore = writes.length
    async function whileReading(
      url,
      inspect,
      sourcePage = page,
      startRead = () => sourcePage.evaluate(() => globalThis.dispatchEvent(new Event('focus'))),
    ) {
      const release = Promise.withResolvers()
      await sourcePage.route(url, async (route) => {
        await release.promise
        await route.continue().catch(() => {})
      })
      try {
        await Promise.all([
          sourcePage.waitForRequest(
            (req) =>
              req.method() === 'GET' &&
              (typeof url === 'string' ? req.url() === url : url(new URL(req.url()))),
          ),
          startRead(),
        ])
        await inspect()
      } finally {
        release.resolve()
        await sourcePage.unroute(url)
      }
    }
    await whileReading(
      (url) => url.pathname === privateRoot && url.searchParams.has('q'),
      async () => {
        assert.ok(
          await add.isVisible(),
          'refreshing the private list must keep the active editor open',
        )
        assert.equal(await content.inputValue(), '先读摘要，再看计划和来源。')
        await page.keyboard.press('Escape')
        await button(preferences, '继续编辑草稿').waitFor()
      },
    )
    await page.reload({ waitUntil: 'domcontentloaded' })
    await openContext(first.id)
    await manage.click()
    await add.waitFor()
    assert.equal(await title.inputValue(), '尚未保存的习惯')
    assert.equal(await content.inputValue(), '先读摘要，再看计划和来源。')
    await page.waitForFunction(
      (id) => globalThis.document.querySelector('select[aria-label="来源消息"]')?.value === id,
      source.id,
    )
    assert.equal(writes.length, writesBefore)
    await button(add, '取消').click()
    await button(preferences, '添加记忆').click()
    assert.equal(await title.inputValue(), '')
    assert.equal(await content.inputValue(), '')
    assert.equal(await add.getByRole('combobox', { name: '记忆依据' }).inputValue(), 'owner')
    await button(add, '取消').click()
    const savedEntry = (await f.json('GET', privateRoot)).items[0]
    const savedArticle = preferences.getByRole('article').filter({ hasText: savedEntry.title })
    await button(savedArticle, '纠正记忆').click()
    const editBody = edit.getByLabel('记忆正文', { exact: true })
    await editBody.fill('重开时核对新版后保留此句。')
    const entryPath = privateRoot + '/entries/' + savedEntry.id
    await whileReading(f.base + entryPath, async () => {
      await editBody.waitFor({ state: 'hidden' })
      assert.ok(
        await edit.isVisible(),
        'the editor must keep its modal while its source is rechecked',
      )
      await page.keyboard.press('Escape')
      await button(preferences, '继续编辑草稿').waitFor()
    })
    const editPath = privateRoot + '/' + savedEntry.id + '/changes'
    await f.json('POST', editPath, {
      requestId: randomUUID(),
      action: 'correct',
      expectedVersion: 1,
      title: savedEntry.title,
      body: '另一处已保存新版。',
    })
    for (let i = 0; i < 26; i++)
      await f.json('POST', privateRoot, {
        requestId: randomUUID(),
        title: '分页样品 ' + i,
        body: '样品',
        evidence: [[{ kind: 'owner' }]],
      })
    assert.ok(!(await f.json('GET', privateRoot)).items.some((row) => row.id === savedEntry.id))
    assert.equal((await f.api('GET', entryPath + '?asEmployee=' + employee)).status, 404)
    assert.equal((await fetch(f.base + entryPath)).status, 401)
    await page.reload({ waitUntil: 'domcontentloaded' })
    await openContext(second.id)
    await manage.click()
    await edit.getByText('另一处已保存新版。', { exact: true }).waitFor()
    assert.equal(await editBody.inputValue(), '重开时核对新版后保留此句。')
    assert.ok(await button(edit, '保存修改').isDisabled())
    await button(edit, '保留草稿，基于这版继续编辑').click()
    await commitFrom(edit, '保存修改', editPath)
    assert.equal((await f.json('GET', entryPath)).version, 3)

    await button(preferences, '添加记忆').click()
    const secondTab = await browserContext.newPage()
    await secondTab.goto(f.base + '/#projects?project=' + first.id, {
      waitUntil: 'domcontentloaded',
    })
    const projectMemories = (url) =>
      url.pathname === '/api/memories/project/' + first.id && url.searchParams.has('q')
    const releaseProjectMemories = Promise.withResolvers()
    const holdProjectMemories = async (route) => {
      await releaseProjectMemories.promise
      await route.continue().catch(() => {})
    }
    await secondTab.route(projectMemories, holdProjectMemories)
    try {
      await Promise.all([
        secondTab.waitForRequest((req) => projectMemories(new URL(req.url()))),
        button(secondTab, '项目上下文').press('Enter'),
      ])
      await whileReading(
        (url) => url.pathname === privateRoot && url.searchParams.has('q'),
        async () => {
          await title.fill('只留在这个登录里的输入')
          await content.fill('第一个标签页的草稿')
          await button(secondTab, '继续编辑草稿').waitFor()
        },
        secondTab,
        async () => {
          const manage = button(secondTab, '管理个人偏好')
          const point = await pressMouseOn(secondTab, manage)
          try {
            releaseProjectMemories.resolve()
            await secondTab.getByText('项目备忘', { exact: true }).waitFor()
            const bounds = await manage.evaluate((el) => el.getBoundingClientRect().toJSON())
            assert.ok(
              point.clientY < bounds.top || point.clientY > bounds.bottom,
              'the project memory response must move the pressed preferences button',
            )
          } finally {
            await secondTab.mouse.up()
          }
        },
      )
    } finally {
      releaseProjectMemories.resolve()
      await secondTab.unroute(projectMemories, holdProjectMemories)
    }
    const otherEditor = secondTab.getByRole('dialog', { name: '添加记忆', exact: true })
    const otherText = otherEditor.getByLabel('记忆正文', { exact: true })
    assert.equal(await otherText.inputValue(), '第一个标签页的草稿')
    await content.fill('第一处较新的草稿')
    await otherText.fill('第二处旧编辑')
    await otherEditor.getByText('内容已发生变化，请刷新后重试。', { exact: true }).waitFor()
    await button(otherEditor, '保存修改').click()
    assert.ok(!(await f.json('GET', privateRoot)).items.some((row) => row.body === '第二处旧编辑'))
    await secondTab.keyboard.press('Escape')
    await button(secondTab, '继续编辑草稿').click()
    assert.equal(await otherText.inputValue(), '第一处较新的草稿')
    await secondTab.close()
    await page.keyboard.press('Escape')
    await page.keyboard.press('Escape')
    await page.keyboard.press('Escape')
    await openWorkbenchAccount(page)
    await button(page.getByRole('dialog'), '退出登录').click()
    await page.locator('header').getByRole('button', { name: '登录', exact: true }).waitFor()
    assert.deepEqual(
      await page.evaluate(() =>
        Object.keys(localStorage).filter((key) => key.startsWith('teloa:private-preferences:')),
      ),
      [],
    )
  },
)
