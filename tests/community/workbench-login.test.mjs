import assert from 'node:assert/strict'
import { execFile, spawn } from 'node:child_process'
import { once } from 'node:events'
import { cp, mkdir, mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve, relative } from 'node:path'
import { createInterface } from 'node:readline'
import { test } from 'node:test'
import { promisify } from 'node:util'
import { startFixtureDatabase } from './database-fixture.mjs'
import { firefox } from 'playwright'
import { revealWorkbenchAccount, openWorkbenchAccount } from './open-workbench-page.mjs'
import { isolateWorkspace } from '../../deploy/community/isolate-build.cjs'

const exec = promisify(execFile)
test(
  'the original workbench signs in through a separately packaged platform without DSH or Node',
  { timeout: 180_000 },
  async (t) => {
    const temporary = await mkdtemp(join(tmpdir(), 'teloa-platform-package-'))
    const target = join(temporary, 'release')
    const staging = join(temporary, 'workspace')
    let database, child, exited
    t.after(async () => {
      try {
        if (child && child.exitCode === null && child.signalCode === null) child.kill('SIGTERM')
        if (exited) await exited
      } finally {
        try {
          if (database) await database.stop()
        } finally {
          await rm(temporary, { recursive: true, force: true })
        }
      }
    })
    await mkdir(staging)
    for (const file of ['package.json', 'pnpm-workspace.yaml', 'pnpm-lock.yaml'])
      await cp(file, join(staging, file))
    const packages = await exec('pnpm', [
      '--filter',
      '@teloa/platform...',
      'list',
      '--depth',
      '-1',
      '--json',
    ])
    for (const descriptor of JSON.parse(packages.stdout)) {
      const folder = relative(process.cwd(), descriptor.path)
      assert.ok(folder.startsWith('packages/teloa/'))
      await mkdir(join(staging, folder), { recursive: true })
      const manifest = JSON.parse(await readFile(join(folder, 'package.json'), 'utf8'))
      for (const file of ['package.json', ...manifest.files])
        await cp(join(folder, file), join(staging, folder, file), { recursive: true })
    }
    isolateWorkspace(staging)
    await exec('pnpm', ['--filter', '@teloa/platform', 'deploy', '--legacy', '--prod', target], {
      cwd: staging,
    })
    const env = {
      ...process.env,
      TELOA_WORKBENCH_DIR: resolve('packages/teloa/workbench/dist'),
      TELOA_PLATFORM_IDENTITY_FILE: join(temporary, 'private', 'node-signing.key'),
    }
    delete env.NODE_PATH
    const { stdout } = await exec(
      process.execPath,
      [
        '--input-type=commonjs',
        '-e',
        "for(const id of ['@deepseek-ai/dsh','@deepseek-ai/cordis','@teloa/node-dsh-adapter']){try{require.resolve(id);process.exitCode=1}catch(e){if(e.code!=='MODULE_NOT_FOUND')throw e}};console.log('isolated')",
      ],
      { cwd: target, env },
    )
    assert.match(stdout, /isolated/)
    database = await startFixtureDatabase()
    const webenv = { ...env, TELOA_DATABASE_URL: database.getConnectionUri() }
    const { stdout: proof } = await exec(process.execPath, ['lib/server.js', 'setup-code'], {
      cwd: target,
      env: webenv,
    })
    child = spawn(process.execPath, ['lib/server.js', 'serve', '--port', '0'], {
      cwd: target,
      env: webenv,
      stdio: ['ignore', 'pipe', 'pipe'],
    })
    exited = once(child, 'exit')
    let stderr = ''
    child.stderr.on('data', (s) => {
      stderr += s
    })
    const lines = createInterface({ input: child.stdout })
    let base = ''
    for await (const line of lines) {
      const match = line.match(/listening on (127\.0\.0\.1:\d+)/)
      if (match) {
        base = 'http://' + match[1]
        break
      }
    }
    assert.ok(base, stderr)
    const browser = await firefox.launch({ headless: true })
    try {
      const page = await browser.newPage({ locale: 'zh-CN' })
      const errors = []
      page.on('pageerror', (err) => errors.push(err.message))
      const initialRead = Promise.withResolvers()
      const releaseInitial = Promise.withResolvers()
      const sessionUrl = base + '/api/session'
      const delayInitial = async (route) => {
        const response = await route.fetch()
        initialRead.resolve()
        await releaseInitial.promise
        await route.fulfill({
          response,
          headers: { ...response.headers(), 'x-delayed-session': 'setup' },
        })
      }
      await page.route(sessionUrl, delayInitial, { times: 1 })
      await page.goto(base)
      await initialRead.promise
      const tabIcon = page.locator('head link[rel="icon"][type="image/svg+xml"][sizes="any"]')
      const iconUrl = new URL(await tabIcon.getAttribute('href'), base)
      assert.equal(iconUrl.origin, base)
      const icon = await page.request.get(iconUrl.href)
      assert.equal(icon.status(), 200)
      assert.equal(icon.headers()['content-type'], 'image/svg+xml')
      assert.deepEqual(
        await icon.body(),
        await readFile('packages/teloa/workbench/src/brand/teloa-mark.svg'),
      )
      await page.getByRole('status').filter({ hasText: '正在读取' }).waitFor()
      assert.equal(await page.getByRole('button', { name: '设置', exact: true }).count(), 0)
      await page.locator('header').getByRole('button', { name: '登录', exact: true }).click()
      const dialog = page.getByRole('dialog')
      const setupHelp = dialog.locator('details')
      await setupHelp.locator('summary').click()
      assert.deepEqual(await setupHelp.locator('code').allTextContents(), [
        'pnpm community:setup-code',
        'docker compose -f deploy/community/compose.yaml exec -T platform node lib/server.js setup-code',
      ])
      await page.setViewportSize({ width: 390, height: 844 })
      assert.ok(await setupHelp.evaluate((element) => element.scrollWidth <= element.clientWidth))
      await setupHelp.locator('summary').click()
      await dialog.getByLabel('部署初始化码', { exact: false }).fill(proof.trim())
      await dialog.getByLabel('密码', { exact: true }).fill('browser test password')
      await dialog.getByRole('button', { name: '设置登录密码' }).click()
      await revealWorkbenchAccount(page)
      const oldRead = page.waitForResponse(
        (r) => r.url() === sessionUrl && r.headers()['x-delayed-session'] === 'setup',
      )
      releaseInitial.resolve()
      await oldRead
      await page.evaluate(
        () =>
          new Promise((done) =>
            globalThis.requestAnimationFrame(() => globalThis.requestAnimationFrame(done)),
          ),
      )
      assert.ok(
        await page
          .locator('[data-guest-workbench] > aside')
          .getByRole('button', { name: '账号', exact: true })
          .isVisible(),
      )
      const state = await page.evaluate(async () => (await fetch('/api/session')).json())
      assert.equal(state.status, 'signed-in')
      await page.locator('[data-authenticated-conversation]').waitFor()
      assert.equal(new URL(await tabIcon.getAttribute('href'), base).href, iconUrl.href)
      const fresh = await browser.newContext({
        locale: 'zh-CN',
        storageState: await page.context().storageState(),
      })
      const interrupted = await fresh.newPage()
      interrupted.on('pageerror', (err) => errors.push(err.message))
      const chunk = /\/assets\/SignedInConversation-[\w-]+\.js$/
      await interrupted.route(chunk, (route) =>
        route.fulfill({ status: 503, contentType: 'text/javascript', body: '' }),
      )
      const unavailableChunk = interrupted.waitForResponse(
        (res) => chunk.test(res.url()) && res.status() === 503,
      )
      await interrupted.goto(base)
      await unavailableChunk
      const unavailable = interrupted
        .getByRole('alert')
        .filter({ hasText: '这部分工作台暂时无法加载' })
      await unavailable.waitFor()
      await interrupted.unroute(chunk)
      await unavailable.getByRole('button', { name: '重试', exact: true }).click()
      await interrupted.locator('[data-authenticated-conversation]').waitFor()
      assert.equal(
        (await interrupted.request.get(sessionUrl).then((res) => res.json())).sessionId,
        state.sessionId,
      )
      await fresh.close()
      await page.reload()
      await page.locator('[data-authenticated-conversation]').waitFor()
      await openWorkbenchAccount(page)
      await page.getByRole('button', { name: '退出登录', exact: true }).click()
      await page.locator('header').getByRole('button', { name: '登录', exact: true }).click()
      await page
        .getByRole('dialog')
        .getByLabel('密码', { exact: true })
        .fill('browser test password')
      await page.getByRole('dialog').getByRole('button', { name: '登录', exact: true }).click()
      await revealWorkbenchAccount(page)
      await page.locator('[data-authenticated-conversation]').waitFor()
      const again = await page.evaluate(async () => (await fetch('/api/session')).json())
      assert.equal(again.userId, state.userId)
      assert.equal(again.workspace.generalTeamId, state.workspace.generalTeamId)
      assert.notEqual(again.sessionId, state.sessionId)
      await page.getByRole('button', { name: '关闭导航', exact: true }).first().click()
      await page.setViewportSize({ width: 1366, height: 900 })
      const views = [
        ['home', page.locator('[data-teloa-home-briefing]')],
        ['attention', page.locator('[data-task-directory-mode="attention"]')],
        ['conversations', page.locator('[data-conversation-directory]')],
        ['employees', page.getByRole('heading', { name: '员工', exact: true })],
        ['teams', page.locator('[data-team-directory]')],
        ['market', page.getByRole('heading', { name: '市场', exact: true })],
        ['materials', page.getByRole('region', { name: /^资料(?:库)?$/ })],
        ['tasks', page.locator('[data-task-directory-mode="tasks"]')],
        ['plans', page.locator('[data-task-directory-mode="plans"]')],
        ['projects', page.getByRole('heading', { name: '项目', exact: true })],
        ['settings?section=general', page.locator('[data-teloa-settings-layout]')],
      ]
      for (const [hash, renderedView] of views) {
        await page.goto(base + '/#' + hash)
        await renderedView.waitFor()
      }
      assert.deepEqual(errors, [])
    } finally {
      await browser.close()
    }
  },
)
