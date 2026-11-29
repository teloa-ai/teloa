import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { mkdir } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import test from 'node:test'
import { launchLoopbackFirefox } from './loopback-browser.mjs'
import { workbenchPlugin } from '../../packages/teloa/platform/lib/domains/workbench/index.js'
import { recordTeam } from './business-fixture.mjs'
import { protocolFixture } from './protocol-fixture.mjs'

async function prepare(t) {
  const f = await protocolFixture(t, { pairAssistant: false })
  const a = await recordTeam(f.json, '协作甲组'),
    b = await recordTeam(f.json, '协作乙组')
  const group = async (name, employee) =>
    (
      await f.json('POST', '/api/groups', {
        name,
        employeeIds: [employee],
        requestId: randomUUID(),
      })
    ).id
  const first = await group('季度协作', a.employees[0].id),
    other = await group('独立讨论', b.employees[0].id),
    root = '/api/groups/' + first,
    messages = root + '/messages',
    visitor = b.employees[0].id
  const post = (body, extra = {}) =>
    f.json('POST', messages, { requestId: randomUUID(), body, ...extra })
  const change = async (change) =>
    f.json('POST', root + '/changes', {
      requestId: randomUUID(),
      expectedRevision: (await f.json('GET', root)).revision,
      change,
    })
  const source = await post('**本周资料** [原文](https://example.invalid/private-marker)')
  const old = await f.json('POST', '/api/groups/' + other + '/messages', {
    body: '另一群的原文',
    requestId: randomUUID(),
  })
  await change({ kind: 'member', employeeId: visitor, active: true })
  return { f, first, other, messages, visitor, source, old, post, change }
}

test('group quotes resolve inside current visible history and retries of an owner reaction never reverse a later choice', async (t) => {
  const { f, other, messages, visitor, source, old, post, change } = await prepare(t)
  const input = { body: '我们照此核对', replyToMessageId: source.id, requestId: randomUUID() }
  const [reply, same] = await Promise.all([
    f.json('POST', messages, input),
    f.json('POST', messages, input),
  ])
  assert.deepEqual(reply, same)
  assert.deepEqual(await f.json('POST', messages, { ...input, files: [] }), reply)
  const fromElsewhere = await f.api('POST', messages, {
    ...input,
    requestId: randomUUID(),
    replyToMessageId: old.id,
  })
  assert.equal(fromElsewhere.status, 404)
  assert.equal(
    (await f.api('POST', messages, { ...input, replyToMessageId: reply.id })).status,
    409,
  )
  assert.equal((await f.api('POST', messages + '?asEmployee=' + visitor, input)).status, 422)
  const ownerPage = () => f.json('GET', messages)
  const memberPage = () => f.json('GET', messages + '?asEmployee=' + visitor)
  assert.equal((await ownerPage()).messages[1].replyTo.id, source.id)
  const restricted = (await memberPage()).messages
  assert.deepEqual(
    restricted.map((m) => m.id),
    [reply.id],
  )
  assert.equal(restricted[0].replyTo, null)
  assert.ok(!JSON.stringify(restricted).includes('private-marker'))
  assert.ok(!JSON.stringify(restricted).includes(source.id))
  const react = messages + '/' + reply.id + '/reactions',
    inputOn = { requestId: randomUUID(), emoji: '👍', active: true }
  const [first, again] = await Promise.all([
    f.json('POST', react, inputOn),
    f.json('POST', react, inputOn),
  ])
  assert.deepEqual(first, again)
  assert.equal((await f.api('POST', react, inputOn, '')).status, 401)
  assert.equal((await f.api('POST', react, { ...inputOn, employeeId: visitor })).status, 422)
  assert.equal((await f.api('POST', react + '?asEmployee=' + visitor, inputOn)).status, 422)
  assert.equal((await f.api('POST', react, { ...inputOn, emoji: '🐈' })).status, 422)
  assert.equal(
    (await f.api('POST', '/api/groups/' + other + '/messages/' + reply.id + '/reactions', inputOn))
      .status,
    404,
  )
  const current = async () => (await ownerPage()).messages.find((m) => m.id === reply.id).reactions
  assert.deepEqual(await current(), [
    { emoji: '👍', count: 1, mine: true, actors: [{ kind: 'owner', name: null }] },
  ])
  assert.equal((await memberPage()).messages[0].reactions[0].mine, false)
  const another = await post('新的讨论')
  assert.equal(
    (await f.api('POST', messages + '/' + another.id + '/reactions', inputOn)).status,
    409,
  )
  assert.equal((await f.api('POST', react, { ...inputOn, active: false })).status, 409)
  await f.json('POST', react, { ...inputOn, requestId: randomUUID() })
  const remove = { ...inputOn, active: false, requestId: randomUUID() }
  await f.json('POST', react, remove)
  assert.deepEqual(await f.json('POST', react, inputOn), first)
  assert.deepEqual(await current(), [])
  await change({ kind: 'history', enabled: true })
  assert.equal((await memberPage()).messages.find((m) => m.id === reply.id).replyTo.id, source.id)
  await change({ kind: 'history', enabled: false })
  assert.equal((await memberPage()).messages.find((m) => m.id === reply.id).replyTo, null)
  await change({ kind: 'member', employeeId: visitor, active: false })
  assert.equal((await f.api('GET', messages + '?asEmployee=' + visitor)).status, 404)
  await change({ kind: 'member', employeeId: visitor, active: true })
  assert.deepEqual((await memberPage()).messages, [])
  assert.deepEqual(await current(), [])
})

test(
  'two Firefox sessions recover a group reaction after a lost receipt and the original reply control sends only the selected reference',
  { timeout: 80000 },
  async (t) => {
    const { f, first, other, messages, visitor, source } = await prepare(t)
    f.ctx.plugin(workbenchPlugin, { directory: resolve('packages/teloa/workbench/dist') })
    await f.ctx.lifecycle.flush()
    const browser = await launchLoopbackFirefox()
    t.after(() => browser.close())
    async function open() {
      const p = await browser.newPage({ locale: 'zh-CN', viewport: { width: 1366, height: 900 } })
      p.setDefaultTimeout(12000)
      assert.equal(
        (
          await p.request.post(f.base + '/api/session/login', {
            data: { password: 'synthetic owner' },
          })
        ).status(),
        200,
      )
      await p.goto(f.base + '/#groups?group=' + first)
      return p
    }
    const page = await open(),
      second = await open()
    const row = (p, id) => p.locator('[data-group-message="' + id + '"]')
    const origin = row(page, source.id),
      twin = row(second, source.id)
    const composer = page
      .locator('form')
      .filter({ has: page.getByRole('button', { name: '发送群消息', exact: true }) })
    const text = composer.getByRole('textbox'),
      button = (el, name) => el.getByRole('button', { name, exact: true })
    await origin.hover()
    await button(origin, '回复').click()
    const banner = composer.getByRole('group', { name: '回复', exact: true })
    await banner.getByText('本周资料 原文', { exact: true }).waitFor()
    assert.equal(await banner.getByRole('link').count(), 0)
    await text.fill('复核完成')
    await button(banner, '取消引用回复').click()
    assert.equal(await text.inputValue(), '复核完成')
    assert.equal(await banner.count(), 0)
    await origin.hover()
    await button(origin, '回复').click()
    await banner.getByText('本周资料 原文', { exact: true }).waitFor()
    await page.evaluate((id) => {
      globalThis.location.hash = 'groups?group=' + id
    }, other)
    await page.getByRole('heading', { name: '独立讨论', exact: true }).waitFor()
    assert.equal(await text.inputValue(), '')
    assert.equal(await banner.count(), 0)
    await page.evaluate((id) => {
      globalThis.location.hash = 'groups?group=' + id
    }, first)
    await banner.getByText('本周资料 原文', { exact: true }).waitFor()
    assert.equal(await text.inputValue(), '复核完成')
    await origin.hover()
    await button(origin, '加表情').click()
    let picker = origin.getByRole('listbox')
    assert.equal(await picker.getByRole('option').count(), 12)
    await picker.press('Escape')
    assert.ok(
      await button(origin, '加表情').evaluate((el) => el === el.ownerDocument.activeElement),
    )
    await origin.hover()
    await button(origin, '加表情').click()
    picker = origin.getByRole('listbox')
    const lost = f.dropNextResponse('POST', messages + '/' + source.id + '/reactions')
    await picker.press('Enter')
    assert.equal(await lost, 200)
    const chip = twin.getByRole('button', { pressed: true }).filter({ hasText: '👍' })
    await chip.waitFor()
    assert.match(await chip.getAttribute('title'), /你也加了这个/)
    const shown = origin.getByRole('button', { pressed: true }).filter({ hasText: '👍' })
    await shown.waitFor()
    assert.ok((await shown.textContent()).includes('1'))
    if (process.env.TELOA_UI_EVIDENCE) {
      await mkdir(process.env.TELOA_UI_EVIDENCE, { recursive: true })
      for (const [width, height, size] of [
        [1366, 900, 'desktop'],
        [390, 844, 'narrow'],
      ]) {
        await page.setViewportSize({ width, height })
        await banner.screenshot({
          path: join(process.env.TELOA_UI_EVIDENCE, 'current-group-quote-' + size + '.png'),
        })
        await shown.locator('..').screenshot({
          path: join(process.env.TELOA_UI_EVIDENCE, 'current-group-reactions-' + size + '.png'),
        })
      }
      await page.setViewportSize({ width: 1366, height: 900 })
    }
    await button(composer, '发送群消息').click()
    const posted = second
      .locator('[data-group-message]')
      .filter({ has: second.getByText('复核完成', { exact: true }) })
    await posted.waitFor()
    const all = (await f.json('GET', messages)).messages
    assert.deepEqual(
      all.map((m) => m.body),
      ['**本周资料** [原文](https://example.invalid/private-marker)', '复核完成'],
    )
    assert.equal(all[1].replyTo.id, source.id)
    assert.equal(await banner.count(), 0)
    assert.equal(await text.inputValue(), '')
    await posted.getByRole('button', { name: /回复.*本周资料 原文/ }).click()
    await second.waitForFunction(
      (id) => globalThis.document.activeElement?.dataset.groupMessage === id,
      source.id,
    )
    await page.getByRole('combobox', { name: '查看范围' }).selectOption(visitor)
    const replyRow = row(page, all[1].id)
    await replyRow.getByText('复核完成', { exact: true }).waitFor()
    assert.equal(await page.getByText('本周资料 原文', { exact: true }).count(), 0)
    assert.equal(await replyRow.getByRole('button', { name: '加表情' }).count(), 0)
    assert.equal(await composer.count(), 0)
    await chip.click()
    await chip.waitFor({ state: 'detached' })
    assert.deepEqual((await f.json('GET', messages)).messages[0].reactions, [])
  },
)
