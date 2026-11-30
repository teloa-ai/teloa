import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { rename, symlink, writeFile } from 'node:fs/promises'
import { dirname, join, resolve } from 'node:path'
import { test } from 'node:test'
import { launchLoopbackFirefox } from './loopback-browser.mjs'
import { openWorkbenchPage } from './open-workbench-page.mjs'
import { workbenchPlugin } from '../../packages/teloa/platform/lib/domains/workbench/index.js'
import { pairedEnvironments } from './conversation-environment-fixture.mjs'
import { until } from './compose-project.mjs'

test(
  'the original reply opens a live working file on its own Node after switching projects and survives disconnection',
  { timeout: 95000 },
  async (t) => {
    const { ctx, json, root, base, conversation, personal, container } = await pairedEnvironments(
      t,
      async (turn) => {
        const path = join(turn.workspace, 'summary.md')
        const outside = join(dirname(turn.workspace), 'outside.md')
        await writeFile(path, '# 本机原稿')
        await writeFile(outside, '# 原目录之外的文件')
        turn.onProducedFile(path)
        turn.onProducedFile(path)
        turn.onProducedFile(outside)
        return '另请查看 imaginary.md'
      },
      undefined,
      undefined,
      { reportsWorkingFiles: true },
    )
    ctx.plugin(workbenchPlugin, { directory: resolve('packages/teloa/workbench/dist') })
    await ctx.lifecycle.flush()
    const initial = await json('GET', root + '/context')
    await json('POST', root + '/context', {
      requestId: randomUUID(),
      expectedRevision: initial.revision,
      change: { kind: 'directory', environmentId: personal.id, path: personal.project },
    })
    const run = await json('POST', root + '/messages', {
      requestId: randomUUID(),
      text: '整理合成的工作文件',
    })
    const history = await until(
      () => json('GET', root + '/messages'),
      (value) => value.messages.some((m) => m.id === run.replyMessageId),
      'reply with file observations',
    )
    const path = join(personal.project, 'summary.md')
    const outside = join(personal.directory, 'outside.md')
    assert.deepEqual(history.messages.find((m) => m.id === run.replyMessageId).workingFiles, {
      environmentId: personal.id,
      directory: personal.project,
      paths: [path, outside],
    })
    await writeFile(join(container.project, 'summary.md'), '# 另一台环境')
    await writeFile(path, '# 本机最新原稿')
    const browser = await launchLoopbackFirefox()
    t.after(() => browser.close())
    const page = await browser.newPage({ locale: 'zh-CN', viewport: { width: 1366, height: 900 } })
    assert.equal(
      (
        await page.request.post(base + '/api/session/login', {
          data: { password: 'synthetic owner' },
        })
      ).status(),
      200,
    )
    const [messages] = await Promise.all([
      page.waitForResponse((r) => r.ok() && new URL(r.url()).pathname === root + '/messages'),
      openWorkbenchPage(page, base + '/#conversation=' + conversation.id, 'signed-in'),
    ])
    assert.deepEqual(
      (await messages.json()).messages.find((m) => m.id === run.replyMessageId)?.workingFiles,
      { environmentId: personal.id, directory: personal.project, paths: [path, outside] },
    )
    const card = page.locator('[data-reply-working-files="' + run.replyMessageId + '"]')
    await card.getByText(path, { exact: true }).waitFor()
    assert.equal(await card.getByText('imaginary.md').count(), 0)
    const picker = page.getByRole('combobox', { name: '执行环境' })
    await Promise.all([
      page.waitForResponse(
        (r) =>
          r.request().method() === 'POST' &&
          new URL(r.url()).pathname === root + '/context' &&
          r.ok(),
      ),
      picker.selectOption(container.id),
    ])
    await until(
      async () => (await picker.isEnabled()) && (await picker.inputValue()) === container.id,
      Boolean,
      'the workbench confirmed the newly selected environment',
    )
    const fileReads = []
    page.on('request', (req) => {
      const url = new URL(req.url())
      if (/^\/api\/environments\/[^/]+\/file$/.test(url.pathname)) fileReads.push(url)
    })
    await card.getByRole('button', { name: path, exact: true }).click()
    const panel = page.getByRole('complementary', { name: '文件浏览器' })
    await panel.getByRole('heading', { name: '本机最新原稿', exact: true }).waitFor()
    assert.equal(await picker.inputValue(), container.id)
    await writeFile(path, '# 本机再次保存')
    await card.getByRole('button', { name: path, exact: true }).click()
    await panel.getByRole('heading', { name: '本机再次保存', exact: true }).waitFor()
    assert.equal(
      new URL(
        await panel.getByRole('link', { name: '下载', exact: true }).getAttribute('href'),
        base,
      ).searchParams.get('exactPath'),
      '1',
    )
    const divider = await panel.getByRole('separator', { name: '文件浏览器' }).boundingBox()
    assert.ok(divider)
    const dividerY = divider.y + divider.height / 2
    await page.mouse.move(divider.x + divider.width / 2, dividerY)
    await page.mouse.down()
    await page.mouse.move(540, dividerY, { steps: 8 })
    await page.mouse.up()
    await panel.getByRole('button', { name: '分栏', exact: true }).click()
    await panel.getByRole('tab', { name: '新标签页', exact: true }).click()
    await card.getByRole('button', { name: outside, exact: true }).click()
    await card.getByRole('alert').waitFor()
    await card.getByRole('button', { name: '在原环境打开 ' + outside, exact: true }).click()
    await panel.getByRole('heading', { name: '原目录之外的文件', exact: true }).waitFor()
    await panel.getByRole('heading', { name: '本机再次保存', exact: true }).waitFor()
    const readsOfOtherFile = () =>
      fileReads.filter((url) => url.searchParams.get('path') === outside).length
    const previousOtherReads = readsOfOtherFile()
    await writeFile(outside, '# 未要求重读的文件')
    await writeFile(path, '# 仅更新选中的回复文件')
    await card.getByRole('button', { name: path, exact: true }).click()
    await panel.getByRole('heading', { name: '仅更新选中的回复文件', exact: true }).waitFor()
    assert.equal(
      readsOfOtherFile(),
      previousOtherReads,
      'only the file selected from the reply is read again',
    )
    await panel.getByRole('heading', { name: '原目录之外的文件', exact: true }).waitFor()
    await rename(path, path + '.previous')
    await symlink(outside, path)
    await card.getByRole('button', { name: path, exact: true }).click()
    await panel.getByRole('alert').waitFor()
    assert.ok(fileReads.length >= 3)
    assert.ok(
      fileReads.every(
        (url) =>
          url.pathname === '/api/environments/' + personal.id + '/file' &&
          url.searchParams.get('exactPath') === '1',
      ),
    )
    await personal.stop()
    await page.reload()
    await card.getByRole('button', { name: path, exact: true }).click()
    await panel.getByText('离线', { exact: true }).waitFor()
    assert.equal((await json('GET', root + '/files')).items.length, 0)
  },
)
