import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { resolve } from 'node:path'
import { test } from 'node:test'
import { launchLoopbackFirefox } from './loopback-browser.mjs'
import { workbenchPlugin } from '../../packages/teloa/platform/lib/domains/workbench/index.js'
import { protocolFixture } from './protocol-fixture.mjs'
import { openWorkbenchPage } from './open-workbench-page.mjs'

test(
  'the same pending tool approval uses the browser language without changing its parameters or decision',
  { timeout: 120000 },
  async (t) => {
    const f = await protocolFixture(t)
    f.ctx.plugin(workbenchPlugin, { directory: resolve('packages/teloa/workbench/dist') })
    await f.ctx.lifecycle.flush()
    const { id } = await f.json('POST', '/conversations')
    const root = '/conversations/' + id
    const { id: grantId } = await f.json('POST', '/api/tool-grants', {
      environmentId: f.pairing.binding.environmentId,
      tool: 'inventory',
      action: 'review',
      target: 'test-registry',
      account: 'sample-owner',
    })
    const parameters = { note: 'Example inventory. '.repeat(275) + 'Final item.' }
    const work = await f.json('POST', root + '/work', {
      requestId: randomUUID(),
      grantId,
      title: 'Inventory review',
      parameters,
    })
    const browser = await launchLoopbackFirefox()
    t.after(() => browser.close())
    const languages = [
      ['ja', '承認の詳細', '今回のみ許可', '拒否', 'すべての引数'],
      ['zh-TW', '審批詳情', '允許一次', '拒絕', '完整參數'],
      ['pt-BR', 'Detalhes da aprovação', 'Permitir uma vez', 'Recusar', 'Parâmetros completos'],
      ['ko', '승인 세부 정보', '한 번 허용', '거부', '전체 매개변수'],
      ['vi', 'Chi tiết phê duyệt', 'Cho phép một lần', 'Từ chối', 'Toàn bộ tham số'],
      ['es', 'Detalles de la aprobación', 'Permitir una vez', 'Rechazar', 'Parámetros completos'],
      ['fr', 'Détails de l’approbation', 'Autoriser une fois', 'Refuser', 'Paramètres complets'],
      ['de', 'Genehmigungsdetails', 'Einmal erlauben', 'Ablehnen', 'Vollständige Parameter'],
      ['en', 'Approval details', 'Allow once', 'Reject', 'Full parameters'],
      ['zh-CN', '审批详情', '允许一次', '拒绝', '完整参数'],
    ]
    for (const [locale, group, allow, reject, full] of languages) {
      const context = await browser.newContext({ locale })
      try {
        const response = await context.request.post(f.base + '/api/session/login', {
          data: { password: 'synthetic owner' },
        })
        assert.ok(response.ok())
        const page = await context.newPage()
        const [records] = await Promise.all([
          page.waitForResponse(
            (reply) =>
              reply.url() === f.base + root + '/work' && reply.request().method() === 'GET',
            { timeout: 20000 },
          ),
          openWorkbenchPage(page, f.base + '/#conversation=' + id, 'signed-in'),
        ])
        assert.equal(records.status(), 200, locale)
        const pending = (await records.json()).work.find(
          (item) => item.approvalId === work.approvalId,
        )
        assert.equal(pending?.conversationId, id, locale)
        assert.equal(pending.approval, 'pending', locale)
        assert.equal(pending.digest, work.digest, locale)
        const panel = page.locator('[data-approval-key="' + work.approvalId + '"]')
        await panel.waitFor({ timeout: 20000 })
        assert.equal(
          await panel.getByRole('group', { name: group, exact: true }).count(),
          1,
          locale,
        )
        assert.equal(
          await panel.getByRole('button', { name: allow, exact: true }).count(),
          1,
          locale,
        )
        assert.equal(
          await panel.getByRole('button', { name: reject, exact: true }).count(),
          1,
          locale,
        )
        await panel.getByText(full, { exact: true }).press('Enter')
        assert.deepEqual(
          JSON.parse(await panel.locator('details[open] pre').innerText()),
          parameters,
        )
        assert.ok(await panel.getByText('SHA-256 ' + work.digest, { exact: true }).isVisible())
      } catch (cause) {
        throw new Error('Could not verify the original approval in ' + locale, { cause })
      } finally {
        await context.close()
      }
    }
    const { work: records } = await f.json('GET', root + '/work')
    assert.deepEqual(
      records.map(({ approvalId, approval, digest }) => ({ approvalId, approval, digest })),
      [{ approvalId: work.approvalId, approval: 'pending', digest: work.digest }],
    )
  },
)
