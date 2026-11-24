import assert from 'node:assert/strict'
import { test } from 'node:test'
import { firefox } from 'playwright'
import { dailyWorkFixture } from './daily-work/fixture.mjs'
import { exerciseDailyWork } from './daily-work/flows.mjs'

test(
  'the owner assigns, finds progress, reads evidence, approves and accepts using only the keyboard',
  { timeout: 150000 },
  async (t) => {
    const f = await dailyWorkFixture(t)
    const browser = await firefox.launch()
    t.after(() => browser.close())
    const page = await browser.newPage({ locale: 'zh-CN', viewport: { width: 1280, height: 880 } })
    page.setDefaultTimeout(7500)
    assert.ok(
      (
        await page.request.post(f.base + '/api/session/login', {
          data: { password: 'synthetic owner' },
        })
      ).ok(),
    )
    await page.addInitScript(() => {
      globalThis.dailyPointerEvents = 0
      globalThis.addEventListener('pointerdown', () => globalThis.dailyPointerEvents++)
    })
    async function reach(control, previous = false) {
      await control.waitFor()
      const visited = new Set()
      for (let i = 0; i < 150; i++) {
        if (await control.evaluate((element) => element === element.ownerDocument.activeElement))
          return
        const current = await page.evaluate(() => {
          const node = globalThis.document.activeElement
          return (
            node.tagName +
            ' ' +
            (node.getAttribute('aria-label') || node.textContent || '').trim().slice(0, 45)
          )
        })
        visited.add(current)
        await page.keyboard.press(previous ? 'Shift+Tab' : 'Tab')
      }
      assert.fail('Tab did not reach ' + control + '. Visited ' + [...visited].join(' | '))
    }
    const saved = await exerciseDailyWork(page, f, {
      activate: async (control, previous) => {
        await reach(control, previous)
        await page.keyboard.press('Enter')
      },
      dismiss: async (control) => {
        await control.waitFor()
        await page.keyboard.press('Escape')
        await control.waitFor({ state: 'hidden' })
      },
      replaceText: async (control, text) => {
        await reach(control)
        await page.keyboard.press('ControlOrMeta+a')
        await page.keyboard.insertText(text)
      },
      observe: async (element, expectedText) => {
        await element.waitFor()
        if (expectedText) {
          assert.ok((await element.ariaSnapshot()).includes(expectedText), expectedText)
        }
      },
    })
    assert.equal(saved.decision, 'accepted')
    assert.equal(saved.evidenceDigest, f.file.digest)
    assert.equal(await page.evaluate(() => globalThis.dailyPointerEvents), 0)
  },
)
