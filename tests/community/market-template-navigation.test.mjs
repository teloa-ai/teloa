import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { resolve } from 'node:path'
import test from 'node:test'
import { launchLoopbackFirefox } from './loopback-browser.mjs'
import { workbenchPlugin } from '../../packages/teloa/platform/lib/domains/workbench/index.js'
import { protocolFixture } from './protocol-fixture.mjs'

test(
  'a template press stays on the chosen market action while the draft list arrives',
  { timeout: 45000 },
  async (t) => {
    const f = await protocolFixture(t, { pairAssistant: false })
    f.ctx.plugin(workbenchPlugin, { directory: resolve('packages/teloa/workbench/dist') })
    await f.ctx.lifecycle.flush()
    const target = {
      source: 'local',
      key: 'readings',
      version: '1.0.0',
      title: '仪表记录',
      description: '从模板制作仪表应用',
    }
    const document = JSON.stringify({
      format: 'teloa.team/v1',
      ...target,
      resources: [
        {
          ...target,
          kind: 'application',
          dependencies: [],
          definition: {
            transport: 'mcp',
            mcpTransport: 'streamable-http',
            authentication: 'none',
            tools: [],
          },
        },
      ],
    })
    for (let i = 0; i < 4; i++)
      await f.json('POST', '/api/resource-drafts', {
        requestId: randomUUID(),
        teamId: null,
        title: '仪表草稿 ' + i,
        origin: 'market',
        source: { kind: 'manual', document },
      })
    const list = '/api/resource-drafts?resource=remote-mcp'
    assert.equal((await f.json('GET', list)).total, 4)
    const browser = await launchLoopbackFirefox()
    t.after(() => browser.close())
    const page = await browser.newPage({ locale: 'zh-CN', viewport: { width: 1280, height: 880 } })
    page.setDefaultTimeout(6500)
    assert.ok(
      (
        await page.request.post(f.base + '/api/session/login', {
          data: { password: 'synthetic owner' },
        })
      ).ok(),
    )
    const pending = f.holdNextResponse('GET', list)
    t.after(() => pending.release())
    await page.goto(f.base + '/#market?type=apps&createMcp=1')
    assert.equal(await pending.received, 200)
    const dialog = page.getByRole('dialog'),
      button = dialog.getByRole('button', { name: '制作可分享的应用模板', exact: true })
    await button.scrollIntoViewIfNeeded()
    const start = await button.boundingBox()
    const x = start.x + start.width / 2,
      y = start.y + start.height / 2
    await page.mouse.move(x, y)
    await page.mouse.down()
    pending.release()
    await dialog.getByText('仪表草稿 3', { exact: false }).first().waitFor()
    const after = await button.boundingBox()
    assert.ok(
      y < after.y || y > after.y + after.height,
      'receiving the draft rows moved the button away from the original press',
    )
    await page.mouse.up()
    const manual = dialog.getByRole('button', { name: '手动填写应用定义', exact: true })
    await manual.scrollIntoViewIfNeeded()
    const bounds = await manual.boundingBox()
    await page.mouse.move(bounds.x + bounds.width / 2, bounds.y + bounds.height / 2)
    await page.mouse.down()
    await page.mouse.move(bounds.x + bounds.width / 2, bounds.y - 18)
    await page.mouse.up()
    await manual.focus()
    await manual.press('Enter')
    await dialog.getByRole('button', { name: '团队采用', exact: true }).waitFor()
    assert.equal((await f.json('GET', list)).total, 4)
  },
)
