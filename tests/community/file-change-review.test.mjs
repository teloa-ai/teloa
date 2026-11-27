import assert from 'node:assert/strict'
import { test } from 'node:test'
import { firefox } from 'playwright'
import { buildBrowserFixture } from './browser-fixture-bundle.mjs'

test(
  'turn file review preserves the selected edition, split view and wrap; changed sources reject late differences',
  { timeout: 120000 },
  async (t) => {
    const fixture = await buildBrowserFixture(
      'tests/community/optional-settings/file-change-review.tsx',
      'TurnFileReview',
    )
    const browser = await firefox.launch()
    t.after(() => browser.close())
    for (const width of [1280, 390]) {
      const page = await browser.newPage({ viewport: { width, height: 844 } })
      await page.setContent('<div id="root"></div>')
      await page.addStyleTag({ content: fixture.css })
      await page.addScriptTag({ content: fixture.code })
      const card = page.locator('[data-changed-files]')
      await card.waitFor()
      assert.deepEqual(await page.evaluate(() => globalThis.fileReviewSample.reads), [])
      assert.equal(await card.locator('li').count(), 4)
      await card.getByRole('button', { name: '展开全部 6 个改动文件' }).press('Enter')
      assert.equal(await card.locator('li').count(), 6)
      await card.getByRole('button', { name: '在侧边栏查看本轮改动' }).press('Enter')
      const review = page.locator('[data-changes-review]')
      await review.locator('[data-review-view="split"]').waitFor()
      const split = review.getByRole('button', { name: '左右对比' })
      assert.equal(await split.getAttribute('aria-pressed'), 'true')
      await split.click()
      await review.locator('[data-review-view="unified"] [data-diff-line="del"]').waitFor()
      await review.getByRole('button', { name: '自动换行' }).click()
      await review.locator('[data-review-wrap="true"]').waitFor()
      await review.getByRole('button', { name: '在侧边栏打开 entry.ts' }).click()
      assert.deepEqual(await page.evaluate(() => globalThis.fileReviewSample.opened), [
        'first:/sample/entry.ts',
      ])
      await card.getByRole('button', { name: '查看 config.txt 的改动' }).press('Enter')
      await review.locator('[data-review-file="/sample/config.txt"]').waitFor()
      await review.locator('[data-review-view="unified"][data-review-wrap="true"]').waitFor()
      const choose = async (name) => {
        await review.getByRole('button', { name: '选择要查看的文件' }).click()
        await page.getByRole('menu').getByText(name, { exact: true }).click()
      }
      await choose('chart.png')
      await review.getByText('二进制文件，无法显示改动').waitFor()
      await choose('large.log')
      await review.getByText('文件过大，无法显示改动').waitFor()
      await choose('removed.txt')
      await review.getByText('本轮删除的文件').waitFor()
      await review.locator('[data-review-view="unified"]').waitFor()
      await page.evaluate(() => globalThis.fileReviewSample.next('hold'))
      await choose('config.txt')
      await review.getByText('正在读取改动…').waitFor()
      await page.waitForFunction(() => globalThis.fileReviewSample.held() === false)
      await page.evaluate(() => globalThis.fileReviewSample.display('second', 0))
      await review.getByText('const value = "after-second"', { exact: true }).waitFor()
      assert.equal(await page.evaluate(() => globalThis.fileReviewSample.held()), true)
      await page.evaluate(() => globalThis.fileReviewSample.release())
      assert.ok(!(await review.innerText()).includes('before-first'))
      await page.evaluate(() => globalThis.fileReviewSample.next('wrong-file'))
      await choose('fresh.txt')
      await review.getByText('无法读取改动').waitFor()
      await review.getByRole('button', { name: '重试' }).click()
      await review.getByText('本轮新建的文件').waitFor()
      assert.deepEqual(await page.evaluate(() => globalThis.fileReviewSample.renderedLimit()), [
        true,
        5000,
      ])
      await page.close()
    }
  },
)
