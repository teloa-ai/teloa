import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { resolve } from 'node:path'
import { test } from 'node:test'
import { launchLoopbackFirefox } from './loopback-browser.mjs'
import { workbenchPlugin } from '../../packages/teloa/platform/lib/domains/workbench/index.js'
import { activateTeamEmployee, recordTeam } from './business-fixture.mjs'
import { clickDuringUpdate, pressMouseOn } from './pointer-fixture.mjs'
import { until } from './compose-project.mjs'
import { protocolFixture } from './protocol-fixture.mjs'
import { openWorkbenchPage } from './open-workbench-page.mjs'

test(
  'Firefox grants one employee access, searches permitted passages, pins an old edition, and clears an open source after revocation',
  { timeout: 120000 },
  async (t) => {
    const { base, json, ctx, api, endpoint, closePeers, holdNextResponse } = await protocolFixture(
      t,
      {
        pairAssistant: false,
      },
    )
    const ownerTeam = await recordTeam(json, '资料责任团队'),
      other = await recordTeam(json, '资料对照团队'),
      root = '/api/teams/' + ownerTeam.id + '/materials'
    const member = await activateTeamEmployee(json, ownerTeam, endpoint)
    let browser
    closePeers(async () => {
      await browser?.close()
      await member.peer.stop()
    })
    const employee = member.employee
    const doc = async (body) =>
      json('POST', '/api/materials', {
        requestId: randomUUID(),
        source: { kind: 'authored' },
        format: 'text',
        title: '同名材料',
        body,
      })
    const allowed = await doc('核对关键词。可见的原始片段。'),
      hidden = await doc('核对关键词。未共享的片段。')
    for (const ref of [allowed, hidden])
      await json('PUT', root + '/' + ref.documentId + '/use', {
        expectedRevision: 0,
        use: { mode: 'follow', searchable: true },
      })
    const path = root + '/' + allowed.documentId + '/employees/' + employee.id
    ctx.plugin(workbenchPlugin, { directory: resolve('packages/teloa/workbench/dist') })
    await ctx.lifecycle.flush()
    browser = await launchLoopbackFirefox()
    const context = await browser.newContext({ locale: 'zh-CN' }),
      owner = await context.newPage()
    owner.setDefaultTimeout(12000)
    await openWorkbenchPage(owner, base, 'signed-out')
    await owner.locator('header').getByRole('button', { name: '登录', exact: true }).click()
    await owner.getByLabel('密码', { exact: true }).fill('synthetic owner')
    await owner.getByRole('dialog').getByRole('button', { name: '登录', exact: true }).click()
    await owner.locator('[data-composer-input]').waitFor()
    await owner.goto(base + '/#materials?id=' + allowed.documentId + '&version=1')
    await owner.getByLabel('业务团队', { exact: true }).selectOption(ownerTeam.id)
    const grant = owner.getByLabel('员工资料权限 · ' + employee.name, { exact: true })
    const change = async (access) => {
      const saved = owner.waitForResponse(
        (r) => r.url().endsWith(path) && r.request().method() === 'PUT' && r.ok(),
      )
      await grant.selectOption(access)
      await saved
    }
    await change('read')
    const link = owner.getByRole('link', { name: '查看' + employee.name + '可用的资料' })
    const preview = await context.newPage()
    preview.setDefaultTimeout(12000)
    const requests = []
    preview.on('request', (req) => requests.push(new URL(req.url()).pathname))
    await openWorkbenchPage(
      preview,
      new URL(await link.getAttribute('href'), base).href,
      'signed-in',
    )
    const search = preview.getByRole('searchbox', { name: '搜索资料' })
    await preview.getByRole('heading', { name: '员工可用资料' }).waitFor()
    await search.fill('核对关键词')
    await preview.getByText('核对关键词。可见的原始片段。', { exact: true }).waitFor()
    assert.equal(await preview.getByText(/未共享的片段/).count(), 0)
    const available = preview.getByRole('link', { name: '同名材料', exact: true })
    const edition = new URLSearchParams((await available.getAttribute('href')).split('?')[1])
    assert.equal(edition.get('id'), allowed.documentId)
    assert.equal(edition.get('version'), '1')
    const scopedSearch = (url) =>
      url.pathname === root + '/search' && url.searchParams.get('asEmployee') === employee.id
    const recheck = Promise.withResolvers()
    // A focus notification or an SSE snapshot can supersede an earlier rights check.
    const holdRead = async (route) => {
      await recheck.promise
      await route.continue()
    }
    await clickDuringUpdate(preview, available, async () => {
      try {
        await preview.route(scopedSearch, holdRead)
        const requested = preview.waitForRequest((r) => scopedSearch(new URL(r.url())))
        await preview.evaluate(() => globalThis.dispatchEvent(new Event('focus')))
        await requested
        const superseding = preview.waitForRequest((r) => scopedSearch(new URL(r.url())))
        await preview.evaluate(() => globalThis.dispatchEvent(new Event('focus')))
        await superseding
        await available.waitFor({ state: 'hidden' })
        assert.equal(await preview.getByText(/可见的原始片段|未共享的片段/).count(), 0)
        assert.equal(
          await preview.getByRole('table').count(),
          0,
          'an unverified search exposes no result count to a screen reader',
        )
      } finally {
        recheck.resolve()
      }
      await available.waitFor()
    })
    await preview.unroute(scopedSearch, holdRead)
    const excerpt = preview.locator('pre').getByText(/可见的原始片段/)
    await excerpt.waitFor()
    assert.match(preview.url(), new RegExp(allowed.documentId))
    await change('none')
    await preview.getByRole('alert').waitFor()
    assert.equal(await excerpt.count(), 0)
    assert.equal(await preview.getByRole('heading', { name: '同名材料', exact: true }).count(), 0)
    await preview.getByRole('link', { name: /返回/ }).click()
    await preview.getByRole('heading', { name: '员工可用资料' }).waitFor()
    assert.equal(await preview.getByRole('link', { name: '同名材料' }).count(), 0)
    assert.ok(
      !requests.includes('/api/materials') &&
        !requests.some((p) => p.startsWith('/api/materials/')),
    )
    await change('read')
    await search.fill('核对关键词')
    await available.waitFor()
    await preview.setViewportSize({ width: 390, height: 844 })
    const hold = Promise.withResolvers()
    const holdSearch = async (route) => {
      await hold.promise
      await route.continue()
    }
    try {
      const href = await available.getAttribute('href')
      const down = await pressMouseOn(preview, available)
      let denied
      try {
        await preview.route(scopedSearch, holdSearch)
        const checking = preview.waitForRequest((r) => scopedSearch(new URL(r.url())))
        await preview.evaluate(() => globalThis.dispatchEvent(new Event('focus')))
        await checking
        await available.waitFor({ state: 'hidden' })
        assert.equal(await preview.getByRole('row').count(), 0)
        assert.equal(await preview.getByText(/可见的原始片段|未共享的片段/).count(), 0)
        await change('none')
        await preview.setViewportSize({ width: 1280, height: 880 })
        await preview.waitForFunction(
          ({ clientX, clientY, href }) => {
            const hit = globalThis.document.elementFromPoint(clientX, clientY)
            return hit?.closest('a')?.getAttribute('href') !== href
          },
          { clientX: down.clientX, clientY: down.clientY, href },
        )
        denied = preview.waitForResponse((r) => {
          const url = new URL(r.url())
          return (
            url.pathname === root + '/' + allowed.documentId + '/versions/1' &&
            url.searchParams.get('asEmployee') === employee.id &&
            r.status() === 404
          )
        })
      } finally {
        await Promise.all([preview.mouse.up(), denied])
      }
      await preview.getByRole('alert').waitFor()
      assert.equal(await excerpt.count(), 0)
    } finally {
      hold.resolve()
      await preview.unrouteAll({ behavior: 'wait' })
    }
    await change('read')
    await json('POST', '/api/materials/' + allowed.documentId + '/versions', {
      requestId: randomUUID(),
      expectedVersion: 1,
      title: '第二版材料',
      format: 'text',
      body: '换版后的说明。',
    })
    const project = await json('POST', '/api/projects', {
      requestId: randomUUID(),
      fields: { title: '引用核对', goal: '固定旧版', employeeIds: [employee.id] },
    })
    const task = await json('POST', '/api/projects/' + project.id + '/tasks', {
      requestId: randomUUID(),
      expectedRevision: 0,
      employeeId: employee.id,
      title: '核对原版',
      goal: '使用原始材料',
      criteria: '按原始版本核对',
    })
    await owner.goto(base + '/#tasks?item=' + task.taskId + '&team=' + ownerTeam.id)
    const section = owner
      .locator('section')
      .filter({ has: owner.getByRole('heading', { name: '任务引用资料', exact: true }) })
      .last()
    await section.getByLabel('选择资料', { exact: true }).selectOption(allowed.documentId)
    await section.getByRole('spinbutton', { name: '资料版本' }).fill('1')
    const lookup = (url) =>
      url.pathname === root && url.searchParams.get('asEmployee') === employee.id
    const options = Promise.withResolvers()
    await owner.route(
      lookup,
      async (route) => {
        await options.promise
        await route.continue()
      },
      { times: 1 },
    )
    const readingOptions = owner.waitForRequest((r) => lookup(new URL(r.url())))
    const pin = section.getByRole('button', { name: '引用这个版本' })
    try {
      await clickDuringUpdate(owner, pin, async () => {
        await owner.evaluate(() => globalThis.dispatchEvent(new Event('focus')))
        await readingOptions
        assert.equal(
          await pin.isEnabled(),
          true,
          'the selected edition can be rechecked at submission',
        )
      })
    } finally {
      options.resolve()
    }
    const fixedLink = section.getByRole('link', { name: '同名材料 · v1' })
    await fixedLink.waitFor()
    await section.getByRole('button', { name: '移除引用' }).click()
    await fixedLink.waitFor({ state: 'hidden' })
    await section.getByRole('button', { name: '引用这个版本' }).click()
    await fixedLink.waitFor()
    await json('PUT', root + '/' + allowed.documentId + '/use', {
      expectedRevision: 1,
      use: { mode: 'fixed', version: 2, searchable: true },
    })
    assert.equal(
      (await api('GET', root + '/' + allowed.documentId + '/versions/1?asEmployee=' + employee.id))
        .status,
      404,
    )
    await fixedLink.click()
    await owner
      .locator('pre')
      .getByText(/原始片段/)
      .waitFor()
    assert.equal(
      (
        await api(
          'GET',
          root + '/' + allowed.documentId + '/versions/1?asEmployee=' + other.employees[0].id,
        )
      ).status,
      404,
    )
    await json('PUT', '/api/teams/' + other.id + '/materials/' + allowed.documentId + '/use', {
      expectedRevision: 0,
      use: { mode: 'follow', searchable: false },
    })
    await owner.goto(base + '/#materials?id=' + allowed.documentId + '&version=2')
    const edit = owner.getByRole('button', { name: '编辑资料', exact: true })
    await owner.setViewportSize({ width: 390, height: 844 })
    const heldEdit = await pressMouseOn(owner, edit)
    try {
      await owner.setViewportSize({ width: 1280, height: 800 })
      await owner.waitForFunction(
        ({ x, y }) =>
          !globalThis.document
            .elementFromPoint(x, y)
            ?.closest('button')
            ?.textContent?.includes('编辑资料'),
        { x: heldEdit.x + heldEdit.width / 2, y: heldEdit.y + heldEdit.height / 2 },
      )
    } finally {
      await owner.mouse.up()
    }
    const chooser = owner.getByRole('group', { name: '修改哪一份资料？' })
    const pickTeam = chooser.getByRole('button', { name: ownerTeam.name, exact: true })
    const currentTeamVersion = root + '/' + allowed.documentId + '/edition'
    const originalReader = new URL(owner.url()).hash
    for (const wrongPath of [
      root + '/' + hidden.documentId + '/edition',
      '/api/teams/' + other.id + '/materials/' + allowed.documentId + '/edition',
    ]) {
      const wrongEdition = await json('GET', wrongPath)
      await owner.route(
        '**' + currentTeamVersion,
        (route) => route.fulfill({ json: wrongEdition }),
        {
          times: 1,
        },
      )
      await Promise.all([
        owner.waitForResponse((r) => new URL(r.url()).pathname === currentTeamVersion && r.ok()),
        pickTeam.click(),
      ])
      await owner.locator('[data-library-reader]').getByRole('alert').waitFor()
      assert.equal(new URL(owner.url()).hash, originalReader)
      assert.ok(await pickTeam.isEnabled())
    }
    async function leaveWhileReadingTarget(leave) {
      const held = holdNextResponse('GET', currentTeamVersion)
      try {
        await pickTeam.click()
        assert.equal(await held.received, 200)
        await leave()
        await chooser.waitFor({ state: 'hidden' })
        await until(
          held.wasCancelled,
          Boolean,
          'the browser aborted its actual pending team edition request',
        )
      } finally {
        held.release()
      }
    }
    await leaveWhileReadingTarget(() =>
      chooser.getByRole('button', { name: '取消', exact: true }).click(),
    )
    assert.equal(new URL(owner.url()).hash, '#materials?id=' + allowed.documentId + '&version=2')
    await edit.press('Enter')
    await leaveWhileReadingTarget(() =>
      owner.goto(base + '/#materials?id=' + hidden.documentId + '&version=1'),
    )
    await owner
      .locator('pre')
      .getByText(/未共享的片段/)
      .waitFor()
    await owner.goBack()
    await owner.waitForURL((url) => url.hash === originalReader)
    await owner.locator('pre').getByText('换版后的说明。').waitFor()
    await edit.press('Enter')
    await pickTeam.click()
    await owner.getByRole('button', { name: '编辑团队版本' }).click()
    await owner.getByRole('tabpanel').locator('textarea').fill('团队独立稿。')
    await owner.getByRole('button', { name: '保存版本' }).click()
    await owner.locator('pre').getByText('团队独立稿。').waitFor()
    assert.equal(
      (
        await json(
          'GET',
          '/api/teams/' + other.id + '/materials/' + allowed.documentId + '/current',
        )
      ).version,
      2,
    )
    await owner.goto(base + '/#materials?employee=' + employee.id)
    await owner.getByRole('alert').waitFor()
    assert.equal(await owner.locator('pre').count(), 0)
  },
)
