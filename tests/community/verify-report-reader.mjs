import assert from 'node:assert/strict'
import { join } from 'node:path'
import { writeFile } from 'node:fs/promises'

export async function verifyReportReader({
  page,
  base,
  panel,
  team,
  fact,
  employee,
  source,
  file,
  earlier,
  parentTask,
  view,
  json,
  api,
  directory,
}) {
  const read = panel.locator('[data-report-preview]')
  const taskId = await panel.getAttribute('data-work-delivery')
  const editionUrl = base + '/api/teams/' + team + '/assignments/' + taskId + '/delivery/versions/2'
  await page.route(editionUrl, async (route) => {
    const response = await route.fetch()
    const edition = await response.json()
    await route.fulfill({ response, json: { ...edition, taskId: parentTask } })
  })
  await read.click()
  const dialog = page.getByRole('dialog', { name: '工作成果', exact: true })
  const retry = dialog.getByRole('button', { name: '重试', exact: true })
  await retry.waitFor()
  assert.equal(await dialog.locator('[data-artifact-reader]').count(), 0)
  assert.equal(await dialog.getByRole('link', { name: /下载/ }).count(), 0)
  await page.unroute(editionUrl)
  await retry.click()
  await dialog.locator('[data-artifact-version="2"]').waitFor()
  const secondReport = await dialog
    .locator('[data-artifact-reader]')
    .getAttribute('data-artifact-reader')
  await dialog.getByRole('button', { name: '合成值班记录', exact: true }).click()
  const original = dialog.locator('[data-evidence-id="' + file.id + '"] pre')
  assert.equal(await original.textContent(), '合成值班记录')
  const link = await dialog.getByRole('link', { name: '下载原件' }).getAttribute('href')
  assert.equal(await (await api('GET', link)).text(), '合成值班记录')
  if (directory) await dialog.screenshot({ path: join(directory, 'report-attachment.png') })
  await dialog.getByRole('button', { name: '版本历史', exact: true }).click()
  await page
    .getByRole('dialog', { name: '版本历史', exact: true })
    .getByRole('button', { name: /^v1/ })
    .click()
  await dialog.locator('[data-artifact-version="1"]').waitFor()
  const firstReport = await dialog
    .locator('[data-artifact-reader]')
    .getAttribute('data-artifact-reader')
  assert.equal(await dialog.getByRole('button', { name: '合成值班记录', exact: true }).count(), 0)
  await dialog.getByRole('button', { name: '合成时间线', exact: true }).click()
  assert.equal(
    await dialog.locator('[data-evidence-id="' + earlier.id + '"] pre').textContent(),
    '合成时间线',
  )
  await dialog.getByRole('button', { name: '关闭产物面板' }).click()
  assert.equal(await read.evaluate((el) => el.ownerDocument.activeElement === el), true)

  const ledger = await page.context().newPage()
  try {
    const url = new URL(base)
    url.hash =
      'business?' +
      new URLSearchParams({
        team,
        employee,
        section: 'data',
        record: fact.recordId,
        version: fact.recordVersionId,
        fact: fact.id,
      })
    await ledger.goto(url.href)
    const launch = ledger.getByRole('button', { name: '成果预览 · 合成值班记录' })
    const viewer = ledger.getByRole('dialog', { name: '工作成果' })
    const card = ledger.getByRole('region', { name: '合成值班记录', exact: true })
    await card.getByText(fact.externalId + ' · v' + fact.version, { exact: true }).waitFor()
    for (const [size, width, height] of [
      ['desktop', 1366, 860],
      ['narrow', 390, 844],
    ]) {
      await ledger.setViewportSize({ width, height })
      assert.ok(await card.evaluate((el) => el.scrollWidth <= el.clientWidth + 1))
      if (directory)
        await card.screenshot({
          path: join(directory, 'current-record-evidence-' + size + '.png'),
          animations: 'disabled',
        })
    }
    await launch.focus()
    await launch.press('Enter')
    assert.equal(
      await viewer.locator('[data-evidence-id="' + file.id + '"] pre').textContent(),
      '合成值班记录',
    )
    const employeeLink = await viewer.getByRole('link', { name: '下载原件' }).getAttribute('href')
    assert.equal(employeeLink, link + '?asEmployee=' + employee)
    const grants = '/api/teams/' + team + '/employees/' + employee + '/record-grants'
    const allow = (evidence) =>
      json('POST', grants, { recordTypeId: fact.recordTypeId, sourceId: source, evidence })
    await allow(false)
    assert.equal((await api('GET', employeeLink)).status, 404)
    await launch.waitFor({ state: 'hidden' })
    await viewer.waitFor({ state: 'hidden' })
    assert.equal(await viewer.locator('pre').count(), 0)
    await allow(true)
    await launch.waitFor()
    assert.equal(await viewer.count(), 0)
    const reads = []
    await ledger.route('**/evidence/' + file.id + '/content?*', (route) => {
      reads.push(route.request().url())
      if (reads.length === 1)
        return route.fulfill({
          status: 200,
          body: Buffer.alloc(Buffer.byteLength('合成值班记录'), 65),
        })
      if (reads.length === 2) return route.fulfill({ status: 503 })
      return route.continue()
    })
    await launch.click()
    await viewer.locator('[data-asset-state="integrity-error"]').waitFor()
    assert.equal(await viewer.locator('pre').count(), 0)
    const reread = viewer.getByRole('button', { name: '重新读取', exact: true })
    await reread.click()
    await viewer.locator('[data-asset-state="unavailable"]').waitFor()
    assert.equal(await viewer.locator('pre').count(), 0)
    await reread.click()
    assert.equal(
      await viewer.locator('[data-evidence-id="' + file.id + '"] pre').textContent(),
      '合成值班记录',
    )
    assert.deepEqual(reads, Array(3).fill(new URL(employeeLink, base).href))
    await ledger.keyboard.press('Escape')
    await viewer.waitFor({ state: 'hidden' })
    assert.equal(await launch.evaluate((el) => el.ownerDocument.activeElement === el), true)
    await ledger.unrouteAll()
    url.hash = 'business?' + new URLSearchParams({ team, employee, section: 'data', view })
    await ledger.goto(url.href)
    const row = ledger.locator('[data-employee-round="' + parentTask + '"]')
    await row.locator('[data-view-follow-up]').click()
    const gap = ledger.getByRole('dialog').getByRole('listitem').filter({ hasText: '值班记录' })
    await gap.locator('[data-report-preview]').click()
    await viewer.locator('[data-artifact-version="2"]').waitFor()
    await viewer.getByRole('button', { name: '合成值班记录', exact: true }).click()
    assert.equal(await viewer.locator('pre').textContent(), '合成值班记录')
    assert.equal(
      await viewer.getByRole('link', { name: '下载原件' }).getAttribute('href'),
      employeeLink,
    )
    assert.equal(await row.locator('a[href*="#tasks"]').count(), 0)
    if (directory) {
      const evidence = {
        sample: 'synthetic',
        teamId: team,
        recordId: fact.recordId,
        recordVersionId: fact.recordVersionId,
        parentTask,
        followUpTask: await panel.getAttribute('data-work-delivery'),
        reports: [
          { version: 1, id: firstReport, file: earlier },
          { version: 2, id: secondReport, file },
        ],
        entrypoints: ['task', 'record', 'employee-dashboard'],
        deniedDownload: 404,
        corruptPreview: 'integrity-error',
        closeRestoredFocus: true,
      }
      await writeFile(
        join(directory, 'report-reader.json'),
        JSON.stringify(evidence, null, 2) + '\n',
      )
    }
  } finally {
    await ledger.close()
  }
}
