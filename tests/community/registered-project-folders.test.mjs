import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { mkdir, readFile, symlink } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { test } from 'node:test'
import { firefox } from 'playwright'
import { workbenchPlugin } from '../../packages/teloa/platform/lib/domains/workbench/index.js'
import { pairedEnvironments } from './conversation-environment-fixture.mjs'
import { recordTeam } from './business-fixture.mjs'
import { publicIdentity } from '../../packages/teloa/protocol/lib/node/index.js'
import { until } from './compose-project.mjs'

const folders = (id) => '/api/environments/' + id + '/project-folders'
const command = (expectedRevision, change) => ({
  requestId: randomUUID(),
  expectedRevision,
  change,
})
test('a registered folder belongs to its paired private environment and retries return the original receipt after edits or a disconnect', async (t) => {
  const f = await pairedEnvironments(t)
  const path = folders(f.personal.id),
    edit = path + '/changes'
  assert.deepEqual(await f.json('GET', path), { revision: 0, folders: [] })
  assert.equal((await f.api('GET', path, undefined, '')).status, 401)
  assert.equal((await f.api('GET', path + '?asEmployee=' + randomUUID())).status, 403)
  const team = await recordTeam(f.json, '合成目录归属团队')
  const pairing = await f.json('POST', '/api/nodes', {
    teamId: team.id,
    nodeKey: publicIdentity(f.journal.key),
  })
  const teamPath = folders(pairing.binding.environmentId)
  assert.equal((await f.api('GET', teamPath)).status, 404)
  assert.equal(
    (
      await f.api(
        'POST',
        teamPath + '/changes',
        command(0, { kind: 'add', path: f.personal.project }),
      )
    ).status,
    404,
  )
  const create = command(0, { kind: 'add', path: f.personal.project })
  const [a, b] = await Promise.all([f.json('POST', edit, create), f.json('POST', edit, create)])
  assert.deepEqual(a, b)
  assert.equal(a.revision, 1)
  assert.equal(
    (await f.api('POST', edit, { ...create, change: { kind: 'add', path: f.personal.directory } }))
      .status,
    409,
  )
  await symlink(f.personal.project, join(f.personal.directory, 'alias'))
  const duplicate = await f.json(
    'POST',
    edit,
    command(1, { kind: 'add', path: join(f.personal.directory, 'alias') }),
  )
  assert.deepEqual(duplicate, a)
  const wrong = await f.api(
    'POST',
    edit,
    command(1, { kind: 'add', path: join(f.personal.project, 'marker.txt') }),
  )
  assert.equal((await wrong.json()).error, 'directory_unavailable')
  const relative = await f.api('POST', edit, command(1, { kind: 'add', path: 'project' }))
  assert.equal(relative.status, 422)
  assert.equal((await relative.json()).error, 'project_folder_absolute_path_required')
  const other = await f.json(
    'POST',
    folders(f.container.id) + '/changes',
    command(0, { kind: 'add', path: f.container.project }),
  )
  assert.notEqual(a.id, other.id)
  assert.equal(
    (await f.api('POST', edit, command(1, { kind: 'remove', id: other.id, confirmed: true })))
      .status,
    404,
  )
  const e = command(1, { kind: 'rename', id: a.id, title: 'First review' })
  const parallel = await Promise.all(
    [e, command(1, { kind: 'rename', id: a.id, title: 'Second review' })].map((x) =>
      f.api('POST', edit, x),
    ),
  )
  assert.deepEqual(parallel.map((r) => r.status).sort(), [200, 409])
  const title = (await f.json('GET', path)).folders[0].title
  await f.personal.stop()
  assert.deepEqual(await f.json('POST', edit, create), a)
  assert.equal(
    (await f.api('POST', edit, command(2, { kind: 'add', path: f.personal.directory }))).status,
    503,
  )
  assert.equal(
    (await f.api('POST', edit, command(2, { kind: 'remove', id: a.id, confirmed: false }))).status,
    422,
  )
  const remove = command(2, { kind: 'remove', id: a.id, confirmed: true })
  assert.equal((await f.json('POST', edit, remove)).title, title)
  assert.deepEqual(await f.json('GET', path), { revision: 3, folders: [] })
  assert.equal(await readFile(join(f.personal.project, 'marker.txt'), 'utf8'), 'personal project')
  assert.deepEqual(
    (await f.json('GET', folders(f.container.id))).folders.map((r) => r.id),
    [other.id],
  )
  await f.api('DELETE', '/api/nodes/' + f.personal.nodeId)
  assert.equal((await f.api('GET', path)).status, 404)
  assert.equal((await f.api('POST', edit, remove)).status, 404)
})

test(
  'Firefox manages existing project folders from the original settings link and opens them in the intended conversation environment',
  { timeout: 110000 },
  async (t) => {
    const f = await pairedEnvironments(t)
    f.ctx.plugin(workbenchPlugin, { directory: resolve('packages/teloa/workbench/dist') })
    await f.ctx.lifecycle.flush()
    const next = join(f.personal.directory, 'reports')
    await mkdir(next)
    const browser = await firefox.launch()
    t.after(() => browser.close())
    const context = await browser.newContext({
      locale: 'zh-CN',
      viewport: { width: 1366, height: 900 },
      reducedMotion: 'reduce',
    })
    assert.ok(
      (
        await context.request.post(f.base + '/api/session/login', {
          data: { password: 'synthetic owner' },
        })
      ).ok(),
    )
    const page = await context.newPage(),
      chat = await context.newPage(),
      errors = []
    for (const p of [page, chat]) {
      p.setDefaultTimeout(15000)
      p.on('pageerror', (e) => errors.push(e.message))
    }
    const settings = f.base + '/#settings?section=teloa-workspaces'
    await page.goto(settings, { waitUntil: 'domcontentloaded' })
    const panel = page.locator('[data-project-folders="' + f.personal.id + '"]')
    const target = page.getByRole('combobox', { name: '执行环境', exact: true })
    await target.selectOption(f.personal.id)
    const input = panel.getByLabel('工作区目录绝对路径')
    const add = panel.getByRole('button', { name: '添加工作区', exact: true })
    const rows = panel.getByRole('listitem')
    await input.fill(f.personal.project)
    await add.click()
    await rows.filter({ hasText: f.personal.project }).waitFor()
    const backend = folders(f.personal.id)
    const edit = backend + '/changes'
    const registered = (await f.json('GET', backend)).folders[0]
    await input.fill(next)
    await target.selectOption(f.container.id)
    assert.equal(
      await page
        .locator('[data-project-folders="' + f.container.id + '"]')
        .getByRole('textbox')
        .inputValue(),
      '',
    )
    await target.selectOption(f.personal.id)
    assert.equal(await input.inputValue(), next)
    await add.click()
    await rows.filter({ hasText: next }).waitFor()
    await panel.getByRole('button', { name: /上移工作区.*reports/ }).click()
    await until(
      () => f.json('GET', backend),
      (s) => s.folders[0]?.path === next,
      'order saved on platform',
    )
    const project = rows.filter({ hasText: f.personal.project })
    await project.getByRole('button', { name: /重命名/ }).click()
    const title = project.getByRole('textbox')
    await title.fill('本人的项目')
    const state = await f.json('GET', backend)
    await f.json(
      'POST',
      edit,
      command(state.revision, { kind: 'rename', id: registered.id, title: '另一页的名称' }),
    )
    await project.getByRole('button', { name: '已复核当前名称' }).waitFor()
    assert.equal(await title.inputValue(), '本人的项目')
    assert.equal(await project.getByRole('button', { name: '保存名称' }).isEnabled(), false)
    await project.getByRole('button', { name: '已复核当前名称' }).click()
    await project.getByRole('button', { name: '保存名称' }).click()
    await project.locator('strong').getByText('本人的项目', { exact: true }).waitFor()
    await chat.goto(f.base + '/#conversation=' + f.conversation.id, {
      waitUntil: 'domcontentloaded',
    })
    const place = chat.locator('[data-conversation-place="' + f.conversation.id + '"]')
    await place.getByRole('button', { name: /项目工作区/ }).click()
    const picker = chat.locator('[data-environment-directory="' + f.personal.id + '"]')
    await picker.getByLabel('工作区目录', { exact: true }).selectOption(registered.id)
    await picker.getByText(f.personal.project, { exact: true }).waitFor()
    await picker.getByRole('button', { name: '使用这个目录' }).click()
    await project.getByText('关联 1 个会话', { exact: true }).waitFor()
    await project.getByRole('button', { name: /移除 本人的项目/ }).click()
    if (process.env.TELOA_UI_EVIDENCE) {
      for (const [name, width, height] of [
        ['desktop', 1366, 900],
        ['narrow', 390, 844],
      ]) {
        await page.setViewportSize({ width, height })
        await project
          .getByRole('checkbox')
          .locator('../..')
          .screenshot({
            path: join(process.env.TELOA_UI_EVIDENCE, 'current-folder-removal-' + name + '.png'),
            animations: 'disabled',
          })
      }
    }
    await page.setViewportSize({ width: 390, height: 844 })
    await project.getByRole('checkbox').check()
    await project.getByRole('button', { name: '确认移除' }).click()
    await project.waitFor({ state: 'detached' })
    assert.equal((await f.json('GET', f.root + '/context')).directory, f.personal.project)
    const reply = await f.json('POST', f.root + '/messages', {
      requestId: randomUUID(),
      text: 'Read the project marker',
      contextRevision: (await f.json('GET', f.root + '/context')).revision,
    })
    await until(
      () => f.json('GET', f.root + '/messages'),
      (s) =>
        s.messages.some(
          (m) =>
            m.executionId === reply.executionId &&
            m.role === 'assistant' &&
            m.body === 'personal project',
        ),
      'Node still runs in selected folder',
    )
    await f.personal.stop()
    await input.fill(next)
    await until(
      () => add.isEnabled(),
      (enabled) => !enabled,
      'offline Node disables new registrations',
    )
    assert.equal(await rows.filter({ hasText: next }).count(), 1)
    assert.deepEqual(errors, [])
  },
)
