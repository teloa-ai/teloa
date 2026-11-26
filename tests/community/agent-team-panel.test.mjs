import assert from 'node:assert/strict'
import { mkdir } from 'node:fs/promises'
import { join } from 'node:path'
import { test } from 'node:test'
import { firefox } from 'playwright'
import { buildBrowserFixture } from './browser-fixture-bundle.mjs'
import { until } from './compose-project.mjs'

test(
  'the original Agent Team panel shows one execution and opens only supplied member details',
  { timeout: 90000 },
  async (t) => {
    const bundle = await buildBrowserFixture(
      'tests/community/optional-settings/agent-team-fixture.tsx',
      'AgentTeamFixture',
    )
    const browser = await firefox.launch()
    t.after(() => browser.close())
    for (const [label, width, height] of [
      ['desktop', 1366, 900],
      ['narrow', 390, 844],
    ]) {
      const page = await browser.newPage({
        viewport: { width, height },
        locale: 'zh-CN',
        colorScheme: 'light',
        reducedMotion: 'reduce',
      })
      const requests = []
      page.on('request', (request) => requests.push(request.url()))
      page.on('websocket', (socket) => requests.push(socket.url()))
      await page.setContent(
        '<!doctype html><html lang="zh-CN"><meta charset="utf-8"><style>body{margin:16px;font:14px system-ui}</style><div id="root"></div></html>',
      )
      await page.addStyleTag({ content: bundle.css })
      await page.addScriptTag({ content: bundle.code })
      const trigger = page.getByRole('button', { name: '智能体团队', exact: true })
      const dialog = page.getByRole('dialog', { name: '智能体团队' })
      assert.equal(await trigger.locator('span').last().isVisible(), label === 'desktop')
      if (label === 'desktop') {
        // A neighbouring panel can move the header under a stationary mouse, producing an enter without a move.
        await trigger.evaluate((el) =>
          el.dispatchEvent(
            new el.ownerDocument.defaultView.MouseEvent('mouseover', {
              bubbles: true,
              relatedTarget: el.ownerDocument.body,
            }),
          ),
        )
        await page.waitForTimeout(220)
        assert.equal(await dialog.count(), 0)
        await trigger.hover()
        await dialog.waitFor()
        await page.mouse.move(width - 1, height - 1)
        await dialog.waitFor({ state: 'hidden' })
      }
      await trigger.focus()
      await page.keyboard.press('Enter')
      await dialog.getByRole('heading', { name: /共享任务/ }).waitFor()
      await until(
        () => dialog.evaluate((el) => el === el.ownerDocument.activeElement),
        Boolean,
        'pinned team panel receives keyboard focus',
      )
      assert.ok(await dialog.getByRole('button', { name: /值班助手/ }).isDisabled())
      assert.ok(await dialog.getByRole('button', { name: /资料核对员/ }).isDisabled())
      await dialog.getByText(/被依赖阻塞/).waitFor()
      const bounds = await dialog.boundingBox()
      assert.ok(
        bounds &&
          bounds.x >= 0 &&
          bounds.x + bounds.width <= width &&
          bounds.y + bounds.height <= height,
      )
      if (process.env.TELOA_UI_EVIDENCE) {
        await mkdir(process.env.TELOA_UI_EVIDENCE, { recursive: true })
        await dialog.screenshot({
          path: join(process.env.TELOA_UI_EVIDENCE, 'current-agent-team-' + label + '.png'),
          animations: 'disabled',
        })
      }
      await dialog.getByRole('button', { name: '展开', exact: true }).click()
      assert.equal(
        await dialog
          .getByRole('button', { name: '收起', exact: true })
          .getAttribute('aria-expanded'),
        'true',
      )
      await dialog.getByRole('button', { name: /时间核对员/ }).click()
      assert.deepEqual(await page.evaluate(() => globalThis.agentTeamFixture.opened), [
        'published-detail',
      ])
      await page.evaluate(() => globalThis.agentTeamFixture.render('first', 'ready', 'fail'))
      await dialog.getByRole('button', { name: /时间核对员/ }).click()
      await dialog.getByRole('alert').getByText('未能打开成员详情').waitFor()
      assert.equal(await page.getByText('internal detail failure').count(), 0)
      await page.evaluate(() => globalThis.agentTeamFixture.render('first', 'ready', false))
      await until(
        () => dialog.getByRole('button', { name: /时间核对员/ }).isDisabled(),
        Boolean,
        'withdrawn detail cannot be opened',
      )
      assert.equal(await dialog.getByRole('alert').count(), 0)
      await page.evaluate(() => globalThis.agentTeamFixture.render('first', 'unavailable'))
      await dialog.getByRole('status').getByText('Team 暂不可用').waitFor()
      assert.equal(await dialog.getByText('对照两份交接记录').count(), 0)
      await page.evaluate(() => globalThis.agentTeamFixture.render('second', 'loading'))
      await dialog.waitFor({ state: 'hidden' })
      await trigger.click()
      await dialog.getByText('正在加载团队…').waitFor()
      await page.evaluate(() => globalThis.agentTeamFixture.render('second', 'compact'))
      await dialog.getByText('暂无共享任务，可以通过对话创建').waitFor()
      assert.equal(await dialog.getByRole('button', { name: /时间核对员/ }).count(), 0)
      await page.keyboard.press('Escape')
      await dialog.waitFor({ state: 'hidden' })
      assert.ok(await trigger.evaluate((el) => el === el.ownerDocument.activeElement))
      assert.deepEqual(requests, [])
      await page.close()
    }
  },
)
