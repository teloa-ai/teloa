import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { mkdir } from 'node:fs/promises'
import { resolve } from 'node:path'
import { test } from 'node:test'
import { launchLoopbackFirefox } from './loopback-browser.mjs'
import { workbenchPlugin } from '../../packages/teloa/platform/lib/domains/workbench/index.js'
import { employeeDialogueFixture } from './employee-dialogue-fixture.mjs'

const fixed = ({ documentId, version, digest }) => ({ documentId, version, digest })

test(
  'the owner shares exact editions with a project; a lost receipt, member removal and old links respect the original grant',
  { timeout: 150000 },
  async (t) => {
    const f = await employeeDialogueFixture(t)
    const a = await f.staff('制作组'),
      b = await f.staff('校核组')
    const fields = {
      title: '结项资料核对',
      goal: '按共享时的版本校核',
      employeeIds: [a.employee.id, b.employee.id],
      leaderId: a.employee.id,
    }
    const createProject = (fields) =>
      f.json('POST', '/api/projects', { requestId: randomUUID(), fields })
    const p = await createProject(fields),
      other = await createProject({
        ...fields,
        title: '另一个项目',
        employeeIds: [b.employee.id],
        leaderId: b.employee.id,
      })
    const root = '/api/projects/' + p.id,
      shares = root + '/materials',
      otherRoot = '/api/projects/' + other.id + '/materials'
    const create = (body) =>
      f.json('POST', '/api/materials', {
        requestId: randomUUID(),
        source: { kind: 'authored' },
        format: 'text',
        title: '交接说明',
        body,
      })
    const doc = await create('第一版：周一交付。'),
      twin = await create('另一份同名说明，仅供本人。')
    const update = await f.json('POST', '/api/materials/' + doc.documentId + '/versions', {
      requestId: randomUUID(),
      expectedVersion: 1,
      title: '交接说明',
      format: 'text',
      body: '第二版：周三另约。',
    })
    const forMember = '?asEmployee=' + b.employee.id
    assert.equal((await f.api('GET', shares, undefined, '')).status, 401)
    assert.equal((await f.api('GET', shares + '/candidates' + forMember)).status, 403)
    assert.equal((await f.json('GET', shares)).total, 0)
    const first = await f.json(
      'GET',
      shares + '/candidates?q=' + encodeURIComponent('交接说明') + '&limit=1',
    )
    assert.equal(first.total, 3)
    const next = await f.json(
      'GET',
      shares +
        '/candidates?q=' +
        encodeURIComponent('交接说明') +
        '&limit=2&cursor=' +
        encodeURIComponent(first.next),
    )
    assert.equal(new Set([...first.items, ...next.items].map((i) => i.id)).size, 3)
    const add = {
      requestId: randomUUID(),
      expectedRevision: 0,
      change: { kind: 'add', editions: [fixed(doc)] },
    }
    const bad = {
      ...add,
      change: { kind: 'add', editions: [fixed(doc), { ...fixed(twin), digest: '0'.repeat(64) }] },
    }
    assert.equal((await f.api('POST', shares, bad)).status, 409)
    assert.equal((await f.json('GET', shares)).total, 0)
    assert.equal((await f.api('POST', shares + forMember, add)).status, 403)
    const [one, two] = await Promise.all([f.json('POST', shares, add), f.json('POST', shares, add)])
    assert.deepEqual(one, two)
    assert.equal(one.revision, 1)
    assert.equal(
      (await f.api('POST', shares, { ...add, change: { kind: 'add', editions: [fixed(update)] } }))
        .status,
      409,
    )
    const list = await f.json('GET', shares + forMember)
    assert.deepEqual(list.items.map(fixed), [fixed(doc)])
    const share = list.items[0].id
    assert.equal((await f.json('GET', shares + '/' + share + forMember)).body, '第一版：周一交付。')
    assert.equal((await f.api('GET', otherRoot + '/' + share + forMember)).status, 404)
    assert.equal(
      (await f.api('GET', shares + '/' + share + '?asEmployee=' + randomUUID())).status,
      404,
    )
    assert.deepEqual(
      (await f.json('GET', '/api/teams/' + b.team.id + '/materials' + forMember)).items,
      [],
    )
    const usage = '/api/material-library/' + doc.documentId + '/usage?section=work'
    assert.deepEqual(
      (await f.json('GET', usage)).items.map(({ kind, targetId, shareId, version }) => [
        kind,
        targetId,
        shareId,
        version,
      ]),
      [['project', p.id, share, 1]],
    )
    await f.json('POST', root + '/changes', {
      requestId: randomUUID(),
      expectedRevision: 1,
      change: { kind: 'settings', fields: { ...fields, employeeIds: [a.employee.id] } },
    })
    assert.equal((await f.api('GET', shares + '/' + share + forMember)).status, 404)
    assert.equal((await f.api('GET', shares + forMember + '&revision=1')).status, 404)
    await f.json('POST', root + '/changes', {
      requestId: randomUUID(),
      expectedRevision: 2,
      change: { kind: 'settings', fields },
    })
    assert.equal((await f.json('GET', shares + '/' + share + forMember)).version, 1)

    f.ctx.plugin(workbenchPlugin, { directory: resolve('packages/teloa/workbench/dist') })
    await f.ctx.lifecycle.flush()
    const browser = await launchLoopbackFirefox()
    t.after(() => browser.close())
    const context = await browser.newContext({
      locale: 'zh-CN',
      viewport: { width: 1280, height: 880 },
    })
    const page = await context.newPage()
    page.setDefaultTimeout(12000)
    const errors = []
    page.on('pageerror', (e) => errors.push(e.message))
    assert.equal(
      (
        await context.request.post(f.base + '/api/session/login', {
          headers: { Origin: f.base },
          data: { password: 'synthetic owner' },
        })
      ).status(),
      200,
    )
    await page.goto(f.base + '/#projects?project=' + p.id)
    const panel = page.getByRole('region', { name: '工作资料' })
    const picker = page.getByRole('dialog', { name: '关联工作' })
    await panel.getByRole('button', { name: '关联工作' }).click()
    await picker.getByRole('textbox').fill('交接说明')
    const check = picker.getByRole('checkbox', {
      name: '交接说明 · v2',
      exact: true,
    })
    await check.check()
    const out = resolve('.runtime/project-material-evidence')
    await mkdir(out, { recursive: true })
    await picker.screenshot({ path: out + '/desktop.png', animations: 'disabled' })
    await picker.getByRole('button', { name: '取消', exact: true }).click()
    assert.equal((await f.json('GET', shares)).total, 1)
    await panel.getByRole('button', { name: '关联工作' }).click()
    await check.check()
    const commands = []
    await page.route('**' + shares, async (route) => {
      if (route.request().method() !== 'POST') return route.continue()
      commands.push(route.request().postDataJSON())
      if (commands.length === 2) assert.equal((await route.fetch()).status(), 200)
      await route.abort('failed')
    })
    await picker.getByRole('button', { name: /关联所选/ }).click()
    await picker.locator('[data-project-material-command-error]').waitFor()
    const reload = () => page.reload({ waitUntil: 'domcontentloaded' })
    await reload()
    const recovery = panel.locator('[data-project-material-recovery]')
    const recover = recovery.getByRole('button', { name: '核对原请求', exact: true })
    await recovery.getByText('交接说明 · v2', { exact: true }).waitFor()
    const resubmit = panel.getByRole('button', { name: '重新提交原请求', exact: true })
    const proofPath = '/api/projects/requests/' + commands[0].requestId
    assert.equal(await resubmit.count(), 0)
    const missing = page.waitForResponse(f.base + proofPath)
    await recover.click()
    assert.equal((await missing).status(), 404)
    assert.equal(commands.length, 1)
    await resubmit.click()
    await panel.locator('[data-project-material-command-error]').waitFor()
    assert.deepEqual(commands, [commands[0], commands[0]])
    assert.deepEqual(commands[0].change.editions, [fixed(update)])
    await reload()
    await page.goto(f.base + '/#projects?project=' + other.id, { waitUntil: 'domcontentloaded' })
    await panel.getByRole('button', { name: '关联工作' }).waitFor()
    assert.equal(await recovery.count(), 0)
    assert.equal(await panel.getByRole('button', { name: '关联工作' }).isEnabled(), true)
    await page.goBack({ waitUntil: 'domcontentloaded' })
    await recovery.waitFor()
    const proof = await f.json('GET', proofPath)
    await page.route('**' + proofPath, (route) =>
      route.fulfill({ json: { ...proof, digest: '0'.repeat(64) } }),
    )
    await recover.click()
    await panel.locator('[data-project-material-command-error]').waitFor()
    assert.equal(await resubmit.count(), 0)
    await page.unroute('**' + proofPath)
    await recover.click()
    await recover.waitFor({ state: 'hidden' })
    assert.equal(commands.length, 2)
    assert.equal((await f.json('GET', shares)).total, 2)
    const old = panel.getByRole('link', { name: '交接说明 · v1' })
    await old.focus()
    await page.keyboard.press('Enter')
    await page.getByRole('dialog').getByText('第一版：周一交付。', { exact: true }).waitFor()
    const address = page.url()
    const anotherShare = (await f.json('GET', shares)).items.find((i) => i.version === 2)
    const correctEdition = await f.json('GET', shares + '/' + share)
    const secondEdition = await f.json('GET', shares + '/' + anotherShare.id)
    const readEdition = (url) => url.pathname === shares + '/' + share
    const preview = page.getByRole('dialog')
    const mismatch = preview
      .getByRole('alert')
      .filter({ hasText: '收到的记录与当前选择不一致，请重试。' })
    for (const unexpected of [secondEdition, { ...correctEdition, body: secondEdition.body }]) {
      let refreshedReads = 0
      await page.route(readEdition, async (route) => {
        const refreshRequested = await route
          .request()
          .frame()
          .evaluate(() => globalThis.projectMaterialRefreshRequested === true)
          .catch(() => false)
        if (!refreshRequested) return route.fulfill({ json: unexpected })
        refreshedReads++
        return route.fallback()
      })
      try {
        await page.reload({ waitUntil: 'domcontentloaded' })
        const foreign = preview.getByText(unexpected.body, { exact: true })
        await mismatch.or(foreign).waitFor()
        assert.equal(await foreign.count(), 0)
        assert.equal(await preview.getByText(correctEdition.body, { exact: true }).count(), 0)
        // Let the real keyboard action, rather than a background refresh, release the fault.
        await preview.evaluate((dialog) => {
          dialog.addEventListener(
            'click',
            (event) => {
              const button = event.target.closest('button')
              if (button?.textContent?.trim() === '刷新')
                globalThis.projectMaterialRefreshRequested = true
            },
            true,
          )
        })
        await preview.getByRole('button', { name: '刷新', exact: true }).press('Enter')
        await preview.getByText(correctEdition.body, { exact: true }).waitFor()
        assert.ok(refreshedReads > 0)
      } finally {
        await page.unroute(readEdition)
      }
    }
    await page.reload()
    await page.getByRole('dialog').getByText('第一版：周一交付。', { exact: true }).waitFor()
    await page.keyboard.press('Escape')
    const requestedRemoval = Promise.withResolvers()
    const releaseRemoval = Promise.withResolvers()
    await page.route('**' + shares, async (route) => {
      const req = route.request()
      if (req.method() !== 'POST' || req.postDataJSON().change.kind !== 'remove')
        return route.fallback()
      requestedRemoval.resolve(req.postDataJSON())
      await releaseRemoval.promise
      return route.continue()
    })
    const removed = page.waitForResponse((r) => {
      if (r.url() !== f.base + shares || r.request().method() !== 'POST') return false
      return r.request().postDataJSON().change.shareId === share
    })
    try {
      await panel.getByRole('button', { name: '移除关联：交接说明 · v1' }).click()
      const requested = await requestedRemoval.promise
      assert.deepEqual(requested.change, { kind: 'remove', shareId: share })
      assert.equal((await f.json('GET', shares + '/' + share + forMember)).version, 1)
    } finally {
      releaseRemoval.resolve()
    }
    const receipt = await removed
    assert.equal(receipt.status(), 200)
    assert.deepEqual(await receipt.json(), { id: p.id, revision: 5 })
    await old.waitFor({ state: 'hidden' })
    assert.equal((await f.api('GET', shares + '/' + share + forMember)).status, 404)
    assert.deepEqual(
      (await f.json('GET', usage)).items.map((i) => i.version),
      [2],
    )
    await page.goto(address)
    await page.getByRole('dialog').getByRole('alert').waitFor()
    assert.equal(await page.getByText('第一版：周一交付。', { exact: true }).count(), 0)
    await page.keyboard.press('Escape')
    await page.setViewportSize({ width: 390, height: 844 })
    await panel.getByRole('button', { name: '关联工作' }).click()
    await picker.getByRole('textbox').fill('交接说明')
    const sameTitle = picker.getByRole('checkbox', { name: /^交接说明 · v1(?: \(\d+\))?$/u })
    await sameTitle.first().waitFor()
    const labels = await sameTitle.evaluateAll((inputs) =>
      inputs.map((input) => input.labels[0].textContent.trim()),
    )
    assert.ok(labels.length > 0)
    assert.equal(new Set(labels).size, labels.length)
    assert.ok(!(await picker.innerText()).includes(doc.digest.slice(0, 8)))
    await sameTitle.first().check()
    await picker.screenshot({ path: out + '/narrow.png', animations: 'disabled' })
    await page.keyboard.press('Escape')
    await f.json('POST', shares, { ...add, requestId: randomUUID(), expectedRevision: 5 })
    const renewed = (await f.json('GET', shares)).items.find((i) => i.version === 1)
    assert.notEqual(renewed.id, share)
    assert.equal((await f.api('GET', shares + '/' + share)).status, 404)
    await f.json('POST', root + '/changes', {
      requestId: randomUUID(),
      expectedRevision: 6,
      change: { kind: 'state', action: 'archive', reason: '收尾' },
    })
    assert.equal((await f.api('GET', shares + '/' + renewed.id + forMember)).status, 404)
    assert.equal((await f.json('GET', shares + '/' + renewed.id)).version, 1)
    // A missing search change must not be reapplied against a project edited since that request.
    await f.json('POST', otherRoot, {
      expectedRevision: 0,
      requestId: randomUUID(),
      change: { kind: 'add', editions: [fixed(twin)] },
    })
    await page.goto(f.base + '/#projects?project=' + other.id, { waitUntil: 'domcontentloaded' })
    const toggle = panel.getByRole('checkbox', { name: '加入项目检索' })
    const target = (await f.json('GET', otherRoot)).items[0]
    assert.equal((await f.api('GET', otherRoot + '?revision=0')).status, 409)
    const searchRequests = []
    await page.route('**' + otherRoot, (route) => {
      if (route.request().method() !== 'POST') return route.continue()
      searchRequests.push(route.request().postDataJSON())
      return route.abort('failed')
    })
    await toggle.focus()
    const reread = f.holdSuccessfulResponses('GET', otherRoot + '?revision=1')
    try {
      await createProject({ ...fields, title: '另一项目的更新' })
      assert.equal(await reread.received, 200)
      assert.equal(await toggle.count(), 1, 'the selected edition stays visible during a refresh')
      assert.ok(await toggle.evaluate((input) => input === input.ownerDocument.activeElement))
      await page.keyboard.press('Space')
    } finally {
      reread.release()
    }
    await panel.locator('[data-project-material-command-error]').waitFor()
    assert.deepEqual(searchRequests[0].change, {
      kind: 'search',
      shareId: target.id,
      enabled: !target.searchable,
    })
    await f.json('POST', otherRoot, {
      expectedRevision: 1,
      requestId: randomUUID(),
      change: { kind: 'add', editions: [fixed(doc)] },
    })
    await reload()
    await recovery
      .getByText(target.title + ' · v' + target.version, {
        exact: true,
      })
      .waitFor()
    const [absent] = await Promise.all([
      page.waitForResponse(f.base + '/api/projects/requests/' + searchRequests[0].requestId),
      recover.click(),
    ])
    assert.equal(absent.status(), 404)
    const discard = recovery.getByRole('button', { name: '已核对，清除恢复记录', exact: true })
    await discard.waitFor()
    assert.equal(await resubmit.count(), 0)
    await discard.click()
    assert.equal(searchRequests.length, 1)
    assert.equal(
      (await f.json('GET', otherRoot)).items.find((item) => item.id === target.id).searchable,
      target.searchable,
    )
    assert.deepEqual(errors, [])
  },
)
