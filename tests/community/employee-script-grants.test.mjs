import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { rm } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import test from 'node:test'
import { firefox } from 'playwright'
import { workbenchPlugin } from '../../packages/teloa/platform/lib/domains/workbench/index.js'
import { sha256 } from '../../packages/teloa/protocol/lib/node/index.js'
import { protocolFixture } from './protocol-fixture.mjs'
import { sampleProgramArchive, sampleProgramManifest } from './skill-program-sample.mjs'
import { adoptSkillProgram } from './skill-program-team.mjs'

test(
  'employee script grants bind the adopted edition, exact script and person; a lost receipt and later withdrawal can be read without granting again',
  { timeout: 100000 },
  async (t) => {
    const archive = sampleProgramArchive({
        manifest: {
          ...sampleProgramManifest,
          scripts: [
            ...sampleProgramManifest.scripts,
            { id: 'unassigned', entry: 'scripts/total.mjs', applications: [] },
          ],
        },
      }),
      digest = sha256(archive)
    const f = await protocolFixture(t, { pairAssistant: false })
    f.ctx.plugin(workbenchPlugin, { directory: resolve('packages/teloa/workbench/dist') })
    await f.ctx.lifecycle.flush()
    const a = await adoptSkillProgram(f, '盘点甲组', digest),
      b = await adoptSkillProgram(f, '盘点乙组', digest)
    const browser = await firefox.launch()
    f.closePeers(() => browser.close())
    const page = await browser.newPage({ locale: 'zh-CN', viewport: { width: 1280, height: 900 } })
    page.setDefaultTimeout(12000)
    await page.request.post(f.base + '/api/session/login', {
      data: { password: 'synthetic owner' },
    })
    const upload = await page.request.put(f.base + a.artifact, {
      headers: { 'content-type': 'application/octet-stream' },
      data: archive,
    })
    assert.equal(upload.status(), 200)
    const person = a.employees[0].id,
      other = a.employees[1].id
    const path = a.path + '/employees/' + person + '/grants'
    const fields = { versionId: a.initial.versionId, digest, previousRevision: 0, granted: true }
    const grant = { ...fields, requestId: randomUUID(), script: 'total', installationRevision: 0 }
    assert.equal((await f.api('POST', path, grant)).status, 409)
    assert.equal((await f.api('GET', path, undefined, '')).status, 401)
    assert.equal((await f.api('GET', path + '?asEmployee=' + person)).status, 403)
    assert.equal((await f.api('GET', path.replace(person, b.employees[0].id))).status, 404)
    await f.json('POST', a.path + '/permissions', { ...fields, requestId: randomUUID() })
    assert.equal(
      (await f.api('POST', path, { ...grant, script: 'missing', installationRevision: 1 })).status,
      409,
    )
    assert.equal((await f.api('POST', path, grant)).status, 409)
    await page.goto(
      f.base + '/#employees?' + new URLSearchParams({ team: a.team, employee: person }),
    )
    const area = page.getByRole('region', { name: '员工可运行的脚本' })
    await area.getByLabel('选择技能程序').selectOption(a.resource)
    const box = area.getByRole('checkbox', { name: 'total', exact: true })
    await box.waitFor()
    assert.equal(await box.isChecked(), false)
    const lost = f.dropNextResponse('POST', path)
    await box.click()
    assert.equal(await lost, 200)
    await area.getByRole('button', { name: '核对原程序许可请求' }).waitFor()
    await page.reload()
    const calls = []
    page.on('request', (r) => {
      if (r.url().startsWith(f.base + path)) calls.push(r.method())
    })
    const recover = area.getByRole('button', { name: '核对原程序许可请求' })
    const [checked] = await Promise.all([
      page.waitForResponse(
        (r) => r.url().startsWith(f.base + path + '/') && r.request().method() === 'GET',
      ),
      recover.click(),
    ])
    assert.equal(checked.status(), 200)
    await recover.waitFor({ state: 'hidden' })
    await area.getByRole('checkbox', { name: 'total', exact: true, checked: true }).waitFor()
    assert.equal(calls.includes('POST'), false)
    const saved = (await f.json('GET', path)).grants[0]
    assert.deepEqual(
      [saved.script, saved.revision, saved.granted, saved.installationRevision],
      ['total', 1, true, 1],
    )
    assert.deepEqual((await f.json('GET', path.replace(person, other))).grants, [])
    for (const colleague of b.employees) {
      assert.deepEqual(
        (await f.json('GET', b.path + '/employees/' + colleague.id + '/grants')).grants,
        [],
      )
    }
    assert.equal(
      await area.getByRole('checkbox', { name: 'stock', exact: true }).isChecked(),
      false,
    )
    const conflict = await f.api('POST', path, {
      ...grant,
      requestId: saved.requestId,
      script: 'stock',
      installationRevision: 1,
    })
    assert.equal(conflict.status, 409)
    const requests = await Promise.all(
      [0, 1].map(() =>
        f.api('POST', path, {
          ...grant,
          requestId: randomUUID(),
          installationRevision: 1,
          script: 'stock',
        }),
      ),
    )
    assert.deepEqual(requests.map((r) => r.status).sort(), [200, 409])
    await f.json('POST', a.path + '/permissions', {
      ...fields,
      granted: false,
      previousRevision: 1,
      requestId: randomUUID(),
    })
    const manifestRequested = Promise.withResolvers(),
      releaseManifest = Promise.withResolvers()
    await page.route(f.base + a.artifact + '/manifest', async (route) => {
      manifestRequested.resolve()
      await releaseManifest.promise
      await route.continue()
    })
    try {
      await page.reload()
      await manifestRequested.promise
      await area.getByText('已撤销此版本的程序运行许可。').waitFor()
      await box.scrollIntoViewIfNeeded()
      const position = await box.boundingBox()
      assert.ok(position)
      const point = { x: position.x + position.width / 2, y: position.y + position.height / 2 }
      await page.mouse.move(point.x, point.y)
      await page.mouse.down()
      releaseManifest.resolve()
      await area.getByRole('checkbox', { name: 'unassigned', exact: true }).waitFor()
      assert.ok(
        await box.evaluate(
          (input, at) =>
            input.ownerDocument.elementFromPoint(at.x, at.y)?.closest('label')?.contains(input),
          point,
        ),
        'an existing grant stays under the pointer',
      )
      const [revoked] = await Promise.all([
        page.waitForResponse((r) => r.url() === f.base + path && r.request().method() === 'POST'),
        page.mouse.up(),
      ])
      assert.equal(revoked.status(), 200)
    } finally {
      releaseManifest.resolve()
    }
    await area
      .getByRole('checkbox', { name: 'total', exact: true, checked: false })
      .and(page.locator(':disabled'))
      .waitFor()
    const review = await f.json('GET', path + '/' + saved.requestId)
    assert.deepEqual(review.receipt, saved)
    assert.equal(review.current.revision, 2)
    assert.equal(review.current.granted, false)
    assert.equal(
      (await f.api('GET', path.replace(person, other) + '/' + saved.requestId)).status,
      404,
    )
    assert.equal(
      (await f.api('POST', path, { ...grant, requestId: saved.requestId, installationRevision: 1 }))
        .status,
      200,
    )
    assert.equal((await f.json('GET', path)).grants.find((g) => g.script === 'total').revision, 2)
    const stored = (
      await f.ctx.database.pool.query(
        'SELECT id FROM team_resource_artifacts WHERE resource_id=$1',
        [a.resource],
      )
    ).rows[0]
    await rm(join(f.dir, 'sealed', stored.id, 'content'))
    assert.equal((await f.json('GET', a.path)).file.state, 'damaged')
    assert.deepEqual(await f.json('GET', path + '/' + saved.requestId), review)
  },
)
