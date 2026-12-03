import assert from 'node:assert/strict'
import { execFile, spawn } from 'node:child_process'
import { once } from 'node:events'
import { mkdtemp, mkdir, readFile, realpath, rm, symlink, writeFile } from 'node:fs/promises'
import { hostname, tmpdir, userInfo } from 'node:os'
import { join, resolve } from 'node:path'
import { test } from 'node:test'
import { promisify } from 'node:util'
import { launchLoopbackFirefox } from './loopback-browser.mjs'
import { isolatedCompose, until } from './compose-project.mjs'

test(
  'a Compose owner reviews their actual host, pairs it, selects it explicitly and unpairs it from the workbench',
  { timeout: 480000 },
  async (t) => {
    const stage = await mkdtemp(join(tmpdir(), 'teloa-host-enrollment-'))
    const project = join(await realpath(stage), "Owner's project")
    const name = "Operator's $work computer"
    const stack = isolatedCompose({
      baseFile: null,
      platform: process.env.TELOA_PLATFORM_IMAGE ?? 'teloa-pair-platform:acceptance',
      node: process.env.TELOA_NODE_IMAGE ?? 'teloa-pair-node:acceptance',
      worker: process.env.TELOA_WORKER_IMAGE ?? 'teloa-pair-worker:acceptance',
    })
    const prepared = ['TELOA_PLATFORM_IMAGE', 'TELOA_NODE_IMAGE', 'TELOA_WORKER_IMAGE'].every(
      (key) => process.env[key],
    )
    const env = Object.fromEntries(
      Object.entries(process.env).filter(([key]) => !/^(TELOA_|DEEPSEEK_|DSH_)/u.test(key)),
    )
    let browser, child, exited
    t.after(async () => {
      try {
        await browser?.close()
      } finally {
        if (child && child.exitCode === null && child.signalCode === null) child.kill('SIGTERM')
        try {
          await exited
        } finally {
          try {
            await stack.compose(['down', '--volumes', '--remove-orphans'])
          } finally {
            await rm(stage, { recursive: true, force: true })
          }
        }
      }
    })
    await mkdir(project)
    const config = ['config', '--format', 'json']
    const defaults = JSON.parse(await stack.docker(['compose', ...config]))
    const explicit = JSON.parse(
      await stack.docker(['compose', '-f', 'deploy/community/compose.yaml', ...config]),
    )
    for (const key of ['name', 'services', 'networks', 'volumes', 'configs', 'secrets']) {
      assert.deepEqual(defaults[key], explicit[key], key)
    }
    // The downloaded pairing file and the documented relative Node CLI path share this test directory.
    await symlink(resolve('packages'), join(stage, 'packages'), 'dir')
    await writeFile(join(project, 'host-marker.txt'), 'paired host project\n')
    await stack.compose([
      'up',
      '-d',
      ...(prepared ? ['--no-build', '--pull', 'never'] : ['--build']),
    ])
    const base = await stack.address('platform', 3000)
    const setupCode = await stack.compose([
      'exec',
      '-T',
      'platform',
      'node',
      'lib/server.js',
      'setup-code',
    ])
    browser = await launchLoopbackFirefox()
    const context = await browser.newContext({
      locale: 'zh-CN',
      viewport: { width: 1400, height: 950 },
      acceptDownloads: true,
    })
    const api = context.request
    const initialized = await api.post(base + '/api/session/initialize', {
      data: { setupCode, password: 'Synthetic host enrollment test' },
    })
    assert.equal(initialized.status(), 200)
    async function nodes() {
      const res = await api.get(base + '/api/nodes')
      assert.equal(res.status(), 200)
      return (await res.json()).nodes
    }
    const [assistant] = await until(
      nodes,
      (rows) => rows.length === 1 && rows[0].online && rows[0].profile?.kind === 'container',
      'Compose private assistant',
    )
    const common = [
      '--database',
      join(stage, 'journal.sqlite'),
      '--workspace',
      project,
      '--platform-host',
      '--name',
      name,
    ]
    const cli = 'packages/teloa/node/lib/cli.js'
    const { stdout } = await promisify(execFile)(
      process.execPath,
      [cli, 'pairing-info', ...common],
      { env },
    )
    const offered = JSON.parse(stdout)
    const page = await context.newPage()
    const errors = []
    page.on('pageerror', (error) => errors.push(error.message))
    page.setDefaultTimeout(15000)
    await page.goto(base)
    const button = (scope, name) => scope.getByRole('button', { name, exact: true })
    const settings = async () => {
      await button(page, '设置').click()
      await button(page, '执行位置').click()
    }
    await settings()
    const drawer = page.getByRole('dialog', { name: '配对电脑', exact: true })
    async function showReview() {
      await button(page, '配对电脑').click()
      await drawer.getByLabel('这台电脑也运行平台').check()
      await drawer.getByLabel('选择 Node 身份文件').setInputFiles({
        name: 'teloa-node-info.json',
        mimeType: 'application/json',
        buffer: Buffer.from(stdout),
      })
      await button(drawer, '核对配对信息').click()
      await drawer.getByText(hostname(), { exact: true }).waitFor()
      await drawer.getByText(userInfo().username, { exact: true }).waitFor()
      await drawer.getByText(project, { exact: true }).waitFor()
      await drawer.getByText(/凭据密钥.*Docker/u).waitFor()
      assert.equal((await nodes()).length, 1)
    }
    await showReview()
    await button(drawer, '关闭').click()
    assert.equal((await nodes()).length, 1)
    await showReview()
    await button(drawer, '确认配对').click()
    const receipt = page.waitForEvent('download')
    await drawer.getByRole('link', { name: '下载配对文件' }).click()
    const pairingFile = join(stage, 'teloa-pairing.json')
    await (await receipt).saveAs(pairingFile)
    const pairing = JSON.parse(await readFile(pairingFile, 'utf8'))
    assert.equal(pairing.nodeKey, offered.nodeKey)
    const address = drawer.getByLabel('平台的 Node 连接地址')
    await address.fill(base + '/api/session')
    assert.equal(await address.getAttribute('aria-invalid'), 'true')
    assert.equal(await drawer.getByText(/connect --pairing/u).count(), 0)
    await address.fill('ws://pairing.example.invalid/node/control')
    await drawer.getByText(/此 WS 连接使用明文/u).waitFor()
    const endpoint = base.replace(/^http/u, 'ws') + '/node/control'
    await address.fill(endpoint)
    const command = await drawer
      .locator('code')
      .filter({ hasText: /connect --pairing/u })
      .innerText()
    // Only run the command constructed from this fixture's own paths, identity and loopback endpoint.
    const quote = (value) => "'" + value.replaceAll("'", "'\\''") + "'"
    assert.equal(
      command,
      'node ' +
        cli +
        ' connect --pairing ./teloa-pairing.json --endpoint ' +
        quote(endpoint) +
        " --platform-host --kind='computer' --workspace=" +
        quote(project) +
        ' --name=' +
        quote(name),
    )
    await button(drawer, '关闭').click()
    child = spawn('/bin/sh', ['-c', 'exec ' + command], {
      cwd: stage,
      env: {
        ...env,
        TELOA_NODE_DATABASE: join(stage, 'journal.sqlite'),
        TELOA_DSH_HOME: join(stage, 'dsh'),
      },
      stdio: 'ignore',
    })
    exited = once(child, 'close')
    const both = await until(
      nodes,
      (rows) => rows.filter((r) => r.online).length === 2,
      'Compose assistant and actual host online',
    )
    const selected = both.find((row) => row.nodeId === pairing.binding.nodeId)
    assert.equal(selected.profile.account, userInfo().username)
    assert.equal(selected.profile.directory, project)
    assert.equal(selected.profile.name, name)
    assert.equal(selected.profile.platformHost, true)
    await button(page, '关闭设置').click()
    const where = page.getByRole('combobox', { name: '执行环境', exact: true })
    assert.equal(await where.inputValue(), assistant.environmentId)
    await where.selectOption(pairing.binding.environmentId)
    await page
      .getByRole('button', { name: '项目工作区', exact: true })
      .and(page.locator('[title=' + JSON.stringify(project) + ']'))
      .waitFor()
    await button(page, '工具侧栏').click()
    await page.getByRole('button', { name: '工作区文件', exact: true }).click()
    const files = page.locator('[data-environment-files]')
    await button(files, 'host-marker.txt').waitFor()
    await button(files, '新建终端').click()
    await page.waitForSelector('[data-terminal-state=connected]')
    const input = page.getByRole('textbox', { name: '终端输入' })
    await input.focus()
    await page.keyboard.insertText(
      'printf \'owner=%s file=%s\\n\' "$(id -u)" "$(cat host-marker.txt)"',
    )
    await page.keyboard.press('Enter')
    await files
      .locator('.xterm-rows')
      .getByText('owner=' + process.getuid() + ' file=paired host project', { exact: true })
      .first()
      .waitFor()
    await settings()
    const host = page.getByRole('listitem').filter({ hasText: name })
    await host.getByText(/凭据密钥.*Docker/u).waitFor()
    await button(host, '解除配对').click()
    await button(host, '解除配对').click()
    await host.getByText('已解除配对', { exact: true }).waitFor()
    const remaining = (await nodes()).filter((n) => n.online)
    assert.deepEqual(
      remaining.map((n) => n.nodeId),
      [assistant.nodeId],
    )
    const review = await (
      await api.post(base + '/api/nodes/pairing/preview', { data: offered })
    ).json()
    assert.equal(
      (
        await api.post(base + '/api/nodes/pairing/confirm', {
          data: { offer: offered, digest: review.digest },
        })
      ).status(),
      410,
    )
    assert.deepEqual(errors, [])
  },
)
