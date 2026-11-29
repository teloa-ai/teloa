import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { resolve } from 'node:path'
import { test } from 'node:test'
import { launchLoopbackFirefox } from './loopback-browser.mjs'
import { workbenchPlugin } from '../../packages/teloa/platform/lib/domains/workbench/index.js'
import { employeeDialogueFixture } from './employee-dialogue-fixture.mjs'

const fixed = ({ documentId, version, digest }) => ({ documentId, version, digest })
const key = (row) => row.documentId + ':' + row.version
const selection = (expectedRevision, change) => ({
  requestId: randomUUID(),
  expectedRevision,
  change,
})

test(
  'only expressly indexed project editions enter signed keyword search, cited excerpts and successive UUID pages',
  { timeout: 160000 },
  async (t) => {
    const f = await employeeDialogueFixture(t)
    const create = (body) =>
      f.json('POST', '/api/materials', {
        requestId: randomUUID(),
        source: { kind: 'authored' },
        title: '共同手册',
        format: 'text',
        body,
      })
    const update = (document, body) =>
      f.json('POST', '/api/materials/' + document.documentId + '/versions', {
        requestId: randomUUID(),
        expectedVersion: document.version,
        title: '共同手册',
        format: 'text',
        body,
      })
    const old = await create('核对词，星期一版本。'),
      current = await update(old, '核对词，星期三版本。'),
      hidden = await create('核对词，没有分享。')
    const searches = []
    const staff = await f.staff('项目检索校核组', {
      driver: async (turn) => {
        if (turn.text.endsWith('直接核对旧版')) {
          const result = await turn.materials.call({ kind: 'read', ...fixed(old), offset: 0 })
          assert.equal(result.text, '核对词，星期一版本。')
        } else {
          const pages = [],
            all = [],
            seen = new Set()
          let after
          do {
            const result = await turn.materials.call({
              kind: 'search',
              query: '核对词',
              ...(after ? { after } : {}),
            })
            pages.push(result.items.length)
            all.push(...result.items)
            after = result.next
            if (after) {
              assert.match(after, /^[a-f0-9-]{36}$/)
              assert.ok(!seen.has(after))
              seen.add(after)
            }
          } while (after)
          searches.push({ pages, keys: all.map(key), excerpts: all.map((i) => i.excerpt) })
        }
        return '已核对获准资料。'
      },
    })
    const team = '/api/teams/' + staff.team.id + '/materials/' + old.documentId
    await f.json('PUT', team + '/use', {
      expectedRevision: 0,
      use: { mode: 'fixed', version: current.version, searchable: true },
    })
    await f.json('PUT', team + '/employees/' + staff.employee.id, {
      expectedRevision: 0,
      access: 'read',
    })
    const p = await f.json('POST', '/api/projects', {
      requestId: randomUUID(),
      fields: { title: '交付校核', goal: '核对现行项目资料', employeeIds: [staff.employee.id] },
    })
    const root = '/api/projects/' + p.id + '/materials'
    await f.json(
      'POST',
      root,
      selection(0, { kind: 'add', editions: [fixed(old), fixed(current)] }),
    )
    const shares = (await f.json('GET', root)).items
    assert.ok(shares.every((s) => !s.searchable))
    const original = shares.find((s) => s.version === 1),
      newer = shares.find((s) => s.version === 2)
    const project = await f.open(staff, p.id),
      personal = await f.open(staff)
    await f.send(project.id, '核对当前已登记的资料')
    assert.deepEqual(searches.at(-1).keys, [key(current)])
    f.ctx.plugin(workbenchPlugin, { directory: resolve('packages/teloa/workbench/dist') })
    await f.ctx.lifecycle.flush()
    const browser = await launchLoopbackFirefox()
    t.after(() => browser.close())
    const context = await browser.newContext({
      locale: 'zh-CN',
      viewport: { width: 1200, height: 850 },
    })
    assert.equal(
      (
        await context.request.post(f.base + '/api/session/login', {
          data: { password: 'synthetic owner' },
        })
      ).status(),
      200,
    )
    const page = await context.newPage()
    page.setDefaultTimeout(15000)
    await page.goto(f.base + '/#projects?project=' + p.id)
    const toggle = page
      .locator('[data-project-material="' + original.id + '"]')
      .getByRole('checkbox', { name: '加入项目检索' })
    async function choose(enabled) {
      assert.equal(await toggle.isChecked(), !enabled)
      const [response] = await Promise.all([
        page.waitForResponse((r) => r.url() === f.base + root && r.request().method() === 'POST'),
        toggle.click(),
      ])
      assert.equal(response.status(), 200)
      await page.waitForFunction(
        ({ id, enabled }) => {
          const checkbox = globalThis.document.querySelector(
            '[data-project-material="' + id + '"] input[type="checkbox"]',
          )
          return checkbox?.checked === enabled && !checkbox.disabled
        },
        { id: original.id, enabled },
      )
    }
    await choose(true)
    const include = { kind: 'search', shareId: newer.id, enabled: true }
    const add = selection(2, include)
    assert.deepEqual(await f.json('POST', root, add), await f.json('POST', root, add))
    assert.equal(
      (
        await f.api(
          'POST',
          root + '?asEmployee=' + staff.employee.id,
          selection(3, { ...include, enabled: false }),
        )
      ).status,
      403,
    )
    assert.equal(
      (await f.api('POST', root, selection(1, { ...include, enabled: false }))).status,
      409,
    )
    const searched = await f.send(project.id, '搜索获准的两个版本')
    assert.deepEqual(searches.at(-1).keys.sort(), [key(old), key(current)].sort())
    assert.ok(!searches.at(-1).excerpts.join(' ').includes('没有分享'))
    const direct = await f.send(project.id, '直接核对旧版')
    await f.send(personal.id, '在个人对话核对')
    assert.deepEqual(searches.at(-1).keys, [key(current)])
    const list =
      '/conversations/' + project.id + '/material-sources?from=1&through=9223372036854775807'
    const sources = (await f.json('GET', list)).items
    function exact(reply) {
      const hit = sources.find((s) => s.messageId === reply.id && s.version === 1)
      assert.ok(hit)
      return (
        '/conversations/' + project.id + '/messages/' + reply.id + '/material-sources/' + hit.id
      )
    }
    const fromSearch = exact(searched.reply),
      fromRead = exact(direct.reply)
    assert.equal((await f.json('GET', fromSearch)).items[0].text, '核对词，星期一版本。')
    await page.reload()
    await choose(false)
    assert.equal((await f.api('GET', fromSearch)).status, 404)
    assert.equal((await f.json('GET', fromRead)).items[0].text, '核对词，星期一版本。')
    await f.send(project.id, '核对撤回后的命中')
    assert.deepEqual(searches.at(-1).keys, [key(current)])
    assert.ok(!(await f.json('GET', root)).items.some((i) => i.documentId === hidden.documentId))

    // All new rows are versions of one document. A document-ID cursor alone would skip a whole page.
    const editions = []
    let edition = current
    for (let n = 0; n < 33; n++) {
      edition = await update(edition, '核对词，项目版本 ' + n + '。')
      editions.push(fixed(edition))
    }
    await f.json('POST', root, selection(4, { kind: 'add', editions }))
    const extras = (await f.json('GET', root + '?limit=100')).items.filter((i) => i.version > 2)
    let revision = 5
    for (const grant of extras)
      await f.json(
        'POST',
        root,
        selection(revision++, { kind: 'search', shareId: grant.id, enabled: true }),
      )
    await f.send(project.id, '逐页核对所有版本')
    assert.deepEqual(searches.at(-1).pages, [32, 2])
    assert.deepEqual(searches.at(-1).keys.sort(), [key(current), ...editions.map(key)].sort())
  },
)
