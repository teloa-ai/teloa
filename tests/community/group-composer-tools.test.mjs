import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { mkdir } from 'node:fs/promises'
import { resolve } from 'node:path'
import test from 'node:test'
import { firefox } from 'playwright'
import { workbenchPlugin } from '../../packages/teloa/platform/lib/domains/workbench/index.js'
import { recordTeam } from './business-fixture.mjs'
import { protocolFixture } from './protocol-fixture.mjs'

test(
  'original group formatting and twelve-key emoji choices edit only the active draft and the confirmed message renders its Markdown',
  { timeout: 85000 },
  async (t) => {
    const f = await protocolFixture(t, { pairAssistant: false })
    const team = await recordTeam(f.json, '协作检查')
    async function group(name) {
      return (
        await f.json('POST', '/api/groups', {
          requestId: randomUUID(),
          name,
          employeeIds: [team.employees[0].id],
        })
      ).id
    }
    const first = await group('编辑小组'),
      second = await group('对照小组')
    f.ctx.plugin(workbenchPlugin, { directory: resolve('packages/teloa/workbench/dist') })
    await f.ctx.lifecycle.flush()
    const browser = await firefox.launch()
    t.after(() => browser.close())
    const page = await browser.newPage({ locale: 'zh-CN', viewport: { width: 1366, height: 900 } })
    page.setDefaultTimeout(11000)
    assert.ok(
      (
        await page.request.post(f.base + '/api/session/login', {
          data: { password: 'synthetic owner' },
        })
      ).ok(),
    )
    const open = async (id) => {
      await page.goto(f.base + '/#groups?group=' + id)
    }
    await open(first)
    const composer = page
      .locator('form')
      .filter({ has: page.getByRole('button', { name: '发送群消息', exact: true }) })
    const input = composer.getByRole('textbox'),
      formatting = composer.getByRole('button', { name: 'Markdown 格式工具', exact: true })
    const emoji = composer.getByRole('button', { name: '插入表情', exact: true })
    const popup = composer.getByRole('listbox')
    await input.fill('Review notes')
    await input.evaluate((el) => el.setSelectionRange(0, 6))
    await formatting.click()
    const bar = composer.getByRole('toolbar', { name: 'Markdown 格式工具' })
    assert.equal(await bar.getByRole('button').count(), 7)
    for (const [control, expected] of [
      ['粗体', '**sample**'],
      ['斜体', '*sample*'],
      ['链接', '[sample](https://)'],
      ['有序列表', '1. sample'],
      ['无序列表', '- sample'],
      ['引用', '> sample'],
      ['代码', '`sample`'],
    ]) {
      await input.fill('sample')
      await input.evaluate((el) => el.setSelectionRange(0, el.value.length))
      await bar.getByRole('button', { name: control, exact: true }).click()
      assert.equal(await input.inputValue(), expected)
    }
    const maximum = Number(await input.getAttribute('maxlength'))
    await input.fill('a'.repeat(maximum))
    await input.evaluate((el) => el.setSelectionRange(0, el.value.length))
    await bar.getByRole('button', { name: '粗体', exact: true }).click()
    assert.equal((await input.inputValue()).length, maximum)
    await emoji.click()
    await popup.press('Enter')
    assert.equal((await input.inputValue()).length, maximum)
    await input.fill('Review notes')
    await input.evaluate((el) => el.setSelectionRange(0, 6))
    await bar.getByRole('button', { name: '粗体', exact: true }).click()
    assert.equal(await input.inputValue(), '**Review** notes')
    await page.waitForFunction(() => {
      const el = globalThis.document.activeElement
      return el?.tagName === 'TEXTAREA' && el.selectionStart === 2 && el.selectionEnd === 8
    })
    await input.evaluate((el) => el.setSelectionRange(11, 16))
    await input.press('Control+i')
    assert.equal(await input.inputValue(), '**Review** *notes*')
    await page.waitForFunction(() => {
      const el = globalThis.document.activeElement
      return el?.tagName === 'TEXTAREA' && el.selectionStart === 12 && el.selectionEnd === 17
    })
    await input.evaluate((el) => el.setSelectionRange(el.value.length, el.value.length))
    await emoji.click()
    assert.equal(await popup.getByRole('option').count(), 12)
    await popup.press('ArrowDown')
    await popup.press('ArrowRight')
    assert.equal(await popup.getByRole('option', { selected: true }).textContent(), '🙏')
    await popup.press('Escape')
    assert.ok(await emoji.evaluate((el) => el === el.ownerDocument.activeElement))
    assert.equal(await input.inputValue(), '**Review** *notes*')
    await emoji.click()
    await popup.press('ArrowDown')
    await popup.press('Enter')
    assert.equal(await input.inputValue(), '**Review** *notes*❤️')
    await input.evaluate((el) => el.setSelectionRange(0, 0))
    await emoji.click()
    await popup.getByRole('option', { name: '📌', exact: true }).click()
    assert.equal(await input.inputValue(), '📌**Review** *notes*❤️')
    if (process.env.TELOA_UI_EVIDENCE) {
      await mkdir(process.env.TELOA_UI_EVIDENCE, { recursive: true })
      for (const [size, width, height] of [
        ['desktop', 1366, 900],
        ['narrow', 390, 844],
      ]) {
        await page.setViewportSize({ width, height })
        await emoji.click()
        await popup.screenshot({
          path: resolve(process.env.TELOA_UI_EVIDENCE, 'current-group-emoji-' + size + '.png'),
        })
        await popup.press('Escape')
        await bar.screenshot({
          path: resolve(process.env.TELOA_UI_EVIDENCE, 'current-group-format-' + size + '.png'),
        })
      }
    }
    await open(second)
    await page.waitForFunction(() => globalThis.location.hash.includes('groups'))
    await page.getByRole('heading', { name: '对照小组', exact: true }).first().waitFor()
    assert.equal(await input.inputValue(), '')
    await open(first)
    await page.getByRole('heading', { name: '编辑小组', exact: true }).first().waitFor()
    assert.equal(await input.inputValue(), '📌**Review** *notes*❤️')
    let messages = await f.json('GET', '/api/groups/' + first + '/messages')
    assert.equal(messages.messages.length, 0)
    await input.press('Enter')
    const article = page.locator('[data-group-message]').filter({ hasText: 'Review' })
    await article.locator('strong').filter({ hasText: 'Review' }).waitFor()
    await article.locator('em').filter({ hasText: 'notes' }).waitFor()
    messages = await f.json('GET', '/api/groups/' + first + '/messages')
    assert.deepEqual(
      messages.messages.map((row) => row.body),
      ['📌**Review** *notes*❤️'],
    )
    assert.equal((await f.json('GET', '/api/groups/' + second + '/messages')).messages.length, 0)
  },
)
