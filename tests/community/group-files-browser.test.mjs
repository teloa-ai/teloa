import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { mkdir, readFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { test } from 'node:test'
import { firefox } from 'playwright'
import { workbenchPlugin } from '../../packages/teloa/platform/lib/domains/workbench/index.js'
import { protocolFixture } from './protocol-fixture.mjs'
import { pressMouseOn } from './pointer-fixture.mjs'
import { openWorkbenchPage } from './open-workbench-page.mjs'
import { recordTeam } from './business-fixture.mjs'

test(
  'Firefox selects, pastes, drops, retries and shares a fixed group file through the original composer and member controls',
  { timeout: 120000 },
  async (t) => {
    const f = await protocolFixture(t, { pairAssistant: false })
    const team = await recordTeam(f.json, '资料协作组'),
      employee = team.employees[0]
    const group = async (name) =>
      (
        await f.json('POST', '/api/groups', {
          requestId: randomUUID(),
          name,
          employeeIds: [employee.id],
        })
      ).id
    const id = await group('资料交接'),
      other = await group('另一讨论'),
      root = '/api/groups/' + id
    f.ctx.plugin(workbenchPlugin, { directory: resolve('packages/teloa/workbench/dist') })
    await f.ctx.lifecycle.flush()
    const browser = await firefox.launch(),
      context = await browser.newContext({
        locale: 'zh-CN',
        viewport: { width: 1366, height: 900 },
      })
    f.closePeers(() => browser.close())
    const page = await context.newPage()
    const errors = []
    page.on('pageerror', (e) => errors.push(e.message))
    await context.request.post(f.base + '/api/session/login', {
      data: { password: 'synthetic owner' },
    })
    await openWorkbenchPage(page, f.base + '/#groups?group=' + id, 'signed-in')
    await page.getByRole('heading', { name: '资料交接' }).waitFor()
    page.setDefaultTimeout(12000)
    const text = page.locator('form textarea')
    const composer = page.locator('form:has(textarea)')
    const body = '# 值班交接\n\n下班前核对这份清单。'
    const local = { name: '交接清单.md', mimeType: 'text/markdown', buffer: Buffer.from(body) }
    let heldResolve, release
    const held = new Promise((resolve) => {
        heldResolve = resolve
      }),
      gate = new Promise((resolve) => {
        release = resolve
      })
    await page.route(
      '**/file-uploads/*/content',
      async (route) => {
        heldResolve()
        await gate
        await route.fulfill({ status: 503, json: { error: 'synthetic_unavailable' } })
      },
      { times: 1 },
    )
    const chooser = page.waitForEvent('filechooser')
    await composer.getByRole('button', { name: '附件', exact: true }).click()
    await (await chooser).setFiles(local)
    await held
    assert.ok(await composer.getByRole('button', { name: '发送群消息', exact: true }).isDisabled())
    release()
    await composer.getByRole('button', { name: /上传失败.*重试/ }).click()
    await composer.getByRole('button', { name: '发送群消息', exact: true }).waitFor()
    await page.waitForFunction(
      () => !globalThis.document.querySelector('form:has(textarea) button[type=submit]')?.disabled,
    )
    await text.fill('暂存的群内说明')
    await page.evaluate((other) => {
      globalThis.location.hash = '#groups?group=' + other
    }, other)
    await page.getByRole('heading', { name: '另一讨论' }).waitFor()
    assert.equal(await composer.getByText(local.name, { exact: true }).count(), 0)
    await page.goBack()
    await composer.getByText(local.name, { exact: true }).waitFor()
    assert.equal(await text.inputValue(), '暂存的群内说明')
    for (const [event, name] of [
      ['drop', '补充记录.txt'],
      ['paste', '交接备注.txt'],
    ]) {
      const transfer = await page.evaluateHandle((name) => {
        const dt = new globalThis.DataTransfer()
        dt.items.add(new globalThis.File(['可移除的文件'], name, { type: 'text/plain' }))
        return dt
      }, name)
      if (event === 'drop') await text.dispatchEvent(event, { dataTransfer: transfer })
      else
        await text.evaluate((field, data) => {
          const paste = new globalThis.Event('paste', { bubbles: true, cancelable: true })
          Object.defineProperty(paste, 'clipboardData', { value: data })
          field.dispatchEvent(paste)
        }, transfer)
      await transfer.dispose()
      const remove = composer.getByRole('button', { name: '移除 ' + name })
      await remove.waitFor()
      await remove.click()
    }
    await text.fill('')
    await composer.getByRole('button', { name: '发送群消息', exact: true }).click()
    const message = page
      .locator('[data-group-message]')
      .filter({ has: page.getByRole('button', { name: local.name, exact: true }) })
    await message.waitFor()
    const meta = (await f.json('GET', root + '/files')).files.find((x) => x.name === local.name)
    assert.ok(meta)
    const reader = page.getByRole('combobox', { name: '查看范围' })
    await reader.selectOption(employee.id)
    await page.locator('[data-group-message]').waitFor()
    assert.equal(
      await page.locator('[data-group-message]').getByRole('button', { name: local.name }).count(),
      0,
    )
    await reader.selectOption('')
    await page.getByRole('button', { name: '成员', exact: true }).click()
    const members = page.getByRole('complementary', { name: '成员', exact: true })
    await members.getByRole('button', { name: employee.name + '的本群授权' }).click()
    const grant = page.getByRole('dialog', { name: '员工授权' })
    await grant.getByRole('checkbox', { name: local.name }).check()
    const grantsPath = root + '/members/' + employee.id + '/file-grants'
    const save = grant.getByRole('button', { name: '保存修改' })
    await pressMouseOn(page, save)
    const refreshGrants = f.holdSuccessfulResponses('GET', grantsPath)
    try {
      await page.evaluate(() => globalThis.dispatchEvent(new Event('focus')))
      await refreshGrants.received
      assert.ok(
        await save.isEnabled(),
        'the owner can save their original choices during a refresh',
      )
      const written = page.waitForResponse(
        (r) => new URL(r.url()).pathname === grantsPath && r.request().method() === 'PUT',
      )
      await page.mouse.up()
      const reply = await written
      assert.equal(reply.status(), 200)
      assert.deepEqual(reply.request().postDataJSON().changes, [
        { fileId: meta.id, active: true, expectedRevision: 0 },
      ])
      assert.deepEqual((await reply.json()).grants, [{ active: true, revision: 1 }])
    } finally {
      refreshGrants.release()
    }
    await grant.waitFor({ state: 'hidden' })
    await members.press('Escape')
    await reader.selectOption(employee.id)
    await message.getByRole('button', { name: local.name }).click()
    const preview = page.getByRole('dialog', { name: '资料', exact: true })
    await preview.getByRole('heading', { name: '值班交接' }).waitFor()
    const output = resolve('.runtime/group-local-files')
    await mkdir(output, { recursive: true })
    for (const [label, width, height] of [
      ['desktop', 1366, 900],
      ['narrow', 390, 844],
    ]) {
      await page.setViewportSize({ width, height })
      await preview.screenshot({
        path: join(output, 'current-group-file-' + label + '.png'),
        animations: 'disabled',
      })
    }
    const filePath = root + '/files/' + meta.id + '/content'
    const employeePath = filePath + '?asEmployee=' + employee.id
    const source = preview.getByRole('button', { name: '源文本' })
    await pressMouseOn(page, source)
    const checkSource = f.holdSuccessfulResponses('GET', employeePath)
    try {
      await f.json('POST', root + '/messages', {
        requestId: randomUUID(),
        body: '切换资料视图时收到群消息',
      })
      assert.equal(await checkSource.received, 200)
      await preview.locator('[aria-busy="true"]').waitFor()
      assert.equal(await preview.getByText('下班前核对这份清单。').count(), 0)
      await page.mouse.up()
    } finally {
      checkSource.release()
    }
    assert.equal(await preview.locator('pre').innerText(), body)
    assert.equal(await source.getAttribute('aria-current'), 'page')
    const second = await context.newPage()
    await second.goto(f.base + '/#groups?group=' + id)
    await second.getByRole('heading', { name: '资料交接' }).waitFor()
    await second.locator('header').getByRole('button', { name: '资料', exact: true }).last().click()
    const shelf = second.getByRole('dialog', { name: '资料', exact: true })
    await shelf.getByRole('button', { name: '资料操作：' + local.name }).click()
    const duringRefresh = f.holdNextResponse('GET', employeePath)
    const [saved] = await Promise.all([
      page.waitForEvent('download'),
      (async () => {
        try {
          await preview.getByRole('button', { name: '下载', exact: true }).click()
          assert.equal(await duringRefresh.received, 200)
          const rechecked = page.waitForResponse((r) => r.url() === f.base + employeePath && r.ok())
          const refreshed = second.waitForResponse(
            (r) =>
              new URL(r.url()).pathname === root + '/files' &&
              r.request().method() === 'GET' &&
              r.ok(),
          )
          await f.json('POST', root + '/messages', {
            requestId: randomUUID(),
            body: '另一条群消息',
          })
          await Promise.all([rechecked, refreshed])
        } finally {
          duringRefresh.release()
        }
      })(),
    ])
    assert.equal(saved.suggestedFilename(), local.name)
    assert.deepEqual(await readFile(await saved.path()), local.buffer)
    const restoredMode = await preview
      .getByRole('button', { name: '源文本' })
      .getAttribute('aria-current')
    const beforeWithdrawal = f.holdSuccessfulResponses('GET', employeePath)
    const laterDownloads = []
    page.on('download', (file) => laterDownloads.push(file.suggestedFilename()))
    try {
      await f.json('POST', root + '/messages', {
        requestId: randomUUID(),
        body: '下载前另一位群成员发了消息',
      })
      assert.equal(await beforeWithdrawal.received, 200)
      assert.equal(await preview.locator('pre').count(), 0)
      assert.equal(await preview.getByRole('heading', { name: local.name }).count(), 0)
      const download = preview.getByRole('button', { name: '下载', exact: true })
      await download.press('Enter')
      await t.waitFor(async () => assert.ok(await download.isDisabled()), { timeout: 12000 })
      await f.json('POST', root + '/messages', {
        requestId: randomUUID(),
        body: '撤回前再核对一次群资料',
      })
      await t.waitFor(() => assert.ok(beforeWithdrawal.count() >= 2), { timeout: 12000 })
      assert.deepEqual(laterDownloads, [])
      await shelf.getByRole('menuitem', { name: '撤回附件' }).click()
      const confirm = second.getByRole('dialog', { name: '撤回附件' })
      const denied = page.waitForResponse(
        (r) => r.url() === f.base + employeePath && r.status() === 404,
      )
      await confirm.getByRole('button', { name: '撤回附件', exact: true }).click()
      await denied
      await confirm.waitFor({ state: 'hidden' })
      await preview.getByRole('alert').waitFor()
      await t.waitFor(() => assert.equal(beforeWithdrawal.wasCancelled(), true), {
        timeout: 12000,
      })
    } finally {
      beforeWithdrawal.release()
    }
    assert.equal(await preview.getByRole('button', { name: '下载' }).count(), 0)
    assert.equal((await f.api('GET', root + '/files/' + meta.id + '/content')).status, 404)
    assert.equal((await f.api('GET', employeePath)).status, 404)
    assert.deepEqual(laterDownloads, [])
    assert.equal(restoredMode, 'page')
    await preview.press('Escape')
    await reader.selectOption('')
    const picture = {
      name: '一个像素.png',
      mimeType: 'image/png',
      buffer: Buffer.from(
        'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGNQCewDAAGgAQTRHOYoAAAAAElFTkSuQmCC',
        'base64',
      ),
    }
    await composer.locator('input[type="file"]').setInputFiles(picture)
    await composer.getByRole('button', { name: '发送群消息', exact: true }).click()
    await page.locator('[data-group-message]').getByRole('button', { name: picture.name }).click()
    const shownImage = preview.getByRole('img')
    const dimensions = () =>
      shownImage.evaluate(async (image) => {
        await image.decode()
        return [image.naturalWidth, image.naturalHeight]
      })
    assert.deepEqual(await dimensions(), [1, 1])
    const savedImage = (await f.json('GET', root + '/files')).files.find(
      (v) => v.name === picture.name,
    )
    const checking = f.holdSuccessfulResponses('GET', root + '/files/' + savedImage.id + '/content')
    try {
      await f.json('POST', root + '/messages', {
        requestId: randomUUID(),
        body: '重新核对图片读权',
      })
      assert.equal(await checking.received, 200)
      await shownImage.waitFor({ state: 'hidden' })
      const previousChecks = checking.count()
      await f.json('POST', root + '/messages', {
        requestId: randomUUID(),
        body: '上一次检查尚未返回时再核对图片读权',
      })
      await t.waitFor(() => assert.ok(checking.count() > previousChecks), { timeout: 12000 })
      await shownImage.waitFor({ state: 'hidden' })
    } finally {
      checking.release()
    }
    assert.deepEqual(await dimensions(), [1, 1])
    assert.deepEqual(errors, [])
  },
)
