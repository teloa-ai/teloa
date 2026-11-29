import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { resolve } from 'node:path'
import test from 'node:test'
import { workbenchPlugin } from '../../packages/teloa/platform/lib/domains/workbench/index.js'
import { inventoryPackage, recordTeam } from './business-fixture.mjs'
import { launchLoopbackFirefox } from './loopback-browser.mjs'
import { openWorkbenchPage } from './open-workbench-page.mjs'
import { protocolFixture } from './protocol-fixture.mjs'

test(
  'the ledger localizes its controls and keeps a clipboard fallback on the chosen record version',
  { timeout: 180000 },
  async (t) => {
    const f = await protocolFixture(t, { pairAssistant: false })
    f.ctx.plugin(workbenchPlugin, { directory: resolve('packages/teloa/workbench/dist') })
    await f.ctx.lifecycle.flush()
    const team = await recordTeam(f.json, 'Independent inventory', inventoryPackage())
    const type = team.resources.find((r) => r.resource.kind === 'record-type')
    const write = (target, code) =>
      f.json('POST', '/api/teams/' + team.id + '/record-types/' + type.id + '/local-records', {
        requestId: randomUUID(),
        definitionVersionId: type.versionId,
        target,
        fields: { temperature: 25, code },
      })
    const first = await write({ kind: 'create' }, 'Sample A')
    const last = await write(
      { kind: 'revise', recordId: first.recordId, expectedVersionId: first.recordVersionId },
      'Sample B',
    )
    const url = (fact) =>
      f.base +
      '/#business?' +
      new URLSearchParams({
        team: team.id,
        section: 'data',
        type: type.id,
        ...(fact && { record: fact.recordId, version: fact.recordVersionId, fact: fact.factId }),
      })
    const browser = await launchLoopbackFirefox()
    f.closePeers(() => browser.close())
    const initial = await browser.newContext()
    assert.ok(
      (
        await initial.request.post(f.base + '/api/session/login', {
          data: { password: 'synthetic owner' },
        })
      ).ok(),
    )
    const storageState = await initial.storageState()
    await initial.close()
    for (const [locale, source, copy, evidence] of [
      ['en', 'Source identifier', 'Copy reference', 'Evidence for this version'],
      ['ja', 'ソース識別子', '記録の参照をコピー', 'この版の証拠'],
      ['zh-CN', '来源编号', '复制记录引用', '本版证据'],
      ['zh-TW', '來源編號', '複製記錄引用', '此版本的證據'],
      ['ko', '출처 식별자', '기록 참조 복사', '이 버전의 증거'],
      ['vi', 'Mã định danh nguồn', 'Sao chép tham chiếu bản ghi', 'Bằng chứng cho phiên bản này'],
      [
        'es',
        'Identificador de origen',
        'Copiar referencia del registro',
        'Evidencia de esta versión',
      ],
      [
        'fr',
        'Identifiant de la source',
        'Copier la référence de l’enregistrement',
        'Éléments de preuve de cette version',
      ],
      ['de', 'Quellkennung', 'Datensatzreferenz kopieren', 'Belege für diese Version'],
      ['pt', 'Identificador da origem', 'Copiar referência do registo', 'Evidências desta versão'],
    ]) {
      const context = await browser.newContext({ locale, storageState })
      try {
        const page = await context.newPage()
        await openWorkbenchPage(page, url(), 'signed-in')
        await page.getByRole('columnheader', { name: source, exact: true }).waitFor()
        await page
          .locator('[data-record="' + first.recordId + '"] button')
          .first()
          .click()
        const detail = page.locator('[data-record-detail="' + first.recordId + '"]')
        const button = detail.getByRole('button', { name: copy, exact: true })
        await button.waitFor()
        await detail.getByRole('heading', { name: evidence, exact: true }).waitFor()
        if (locale !== 'en') continue
        await page.evaluate(
          (hash) => {
            globalThis.location.hash = hash
          },
          new URL(url(first)).hash,
        )
        await detail.getByRole('heading', { name: 'Sample A' }).waitFor()
        await page.evaluate(() => {
          Object.defineProperty(navigator, 'clipboard', {
            configurable: true,
            value: {
              writeText: () =>
                new Promise((_, reject) => {
                  globalThis.denyCopy = reject
                }),
            },
          })
        })
        await button.click()
        await page.waitForFunction(() => typeof globalThis.denyCopy === 'function')
        await page.evaluate(
          (hash) => {
            globalThis.location.hash = hash
          },
          new URL(url(last)).hash,
        )
        await detail.getByRole('heading', { name: 'Sample B' }).waitFor()
        await page.evaluate(() => {
          globalThis.denyCopy(new Error('Denied'))
        })
        await page.evaluate(
          () =>
            new Promise((done) =>
              globalThis.requestAnimationFrame(() => globalThis.requestAnimationFrame(done)),
            ),
        )
        const manual = detail.getByRole('textbox', { name: 'Record reference', exact: true })
        assert.equal(
          await manual.count(),
          0,
          'a late clipboard rejection for an older version must not show the newer link',
        )
        await page.evaluate(() => {
          Object.defineProperty(navigator, 'clipboard', { value: undefined })
          globalThis.document.execCommand = () => false
        })
        await button.click()
        await manual.waitFor()
        const pinned = new URLSearchParams(new URL(await manual.inputValue()).hash.split('?')[1])
        assert.equal(pinned.get('version'), last.recordVersionId)
        assert.equal(pinned.get('fact'), last.factId)
        await page.evaluate(() => {
          globalThis.document.execCommand = () => {
            globalThis.copiedReference = globalThis.document.activeElement.value
            return true
          }
        })
        await button.press('Enter')
        await manual.waitFor({ state: 'hidden' })
        assert.equal(
          new URLSearchParams(
            new URL(await page.evaluate(() => globalThis.copiedReference)).hash.split('?')[1],
          ).get('fact'),
          last.factId,
        )
      } finally {
        await context.close()
      }
    }
  },
)
