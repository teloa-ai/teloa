import assert from 'node:assert/strict'
import { mkdir } from 'node:fs/promises'
import { resolve } from 'node:path'
import { test } from 'node:test'
import { firefox } from 'playwright'
import { workbenchPlugin } from '../../packages/teloa/platform/lib/domains/workbench/index.js'
import { observeCopySelection } from './observe-copy-selection.mjs'
import { buildBrowserFixture } from './browser-fixture-bundle.mjs'
import { protocolFixture } from './protocol-fixture.mjs'

test(
  'conditional device, voice and employee desktop views retain their controls without invoking real services',
  { timeout: 90000 },
  async (t) => {
    const bundle = await buildBrowserFixture(
      'tests/community/optional-settings/fixture.tsx',
      'OptionalSettings',
    )
    const browser = await firefox.launch()
    t.after(() => browser.close())
    for (const [width, label] of [
      [1366, 'desktop'],
      [390, 'narrow'],
    ]) {
      const page = await browser.newPage({
        viewport: { width, height: 880 },
        locale: 'zh-CN',
        reducedMotion: 'reduce',
      })
      const requests = [],
        errors = []
      page.on('pageerror', (e) => errors.push(e.message))
      await page.route(/^https?:/, (route) => {
        requests.push(route.request().url())
        return route.abort()
      })
      await page.setContent(
        '<!doctype html><html lang="zh-CN"><meta charset="UTF-8"><style>body{margin:0;font:14px system-ui}</style><div id="root"></div></html>',
      )
      await page.addStyleTag({ content: bundle.css })
      await page.addScriptTag({ content: bundle.code })
      const show = (name, computer) =>
        page.evaluate(([n, c]) => globalThis.optionalSettingsFixture.show(n, c), [name, computer])
      const calls = () => page.evaluate(() => [...globalThis.optionalSettingsFixture.calls])
      const picture = async (name) => {
        const directory = process.env.TELOA_UI_EVIDENCE
        if (!directory) return
        await mkdir(directory, { recursive: true })
        await page.evaluate(() => globalThis.document.fonts.ready.then(() => {}))
        await page.screenshot({
          path: resolve(directory, 'current-' + name + '-' + label + '.png'),
          animations: 'disabled',
        })
      }
      await show('hardware')
      await page.getByText('已配置接入点', { exact: true }).waitFor()
      await page.getByRole('button', { name: '管理设备' }).click()
      const drawer = page.getByRole('dialog', { name: 'Teloa 设备' })
      const begin = drawer.getByRole('button', { name: '授权并开始配对' })
      assert.ok(await begin.isDisabled())
      await picture('device-pairing')
      await drawer.getByRole('checkbox').first().check()
      await drawer.getByRole('button', { name: '关闭' }).click()
      assert.deepEqual(await calls(), [])
      await page.getByRole('button', { name: '管理设备' }).click()
      await drawer.getByRole('checkbox').first().check()
      await begin.click()
      await drawer.getByText('本次不授予设备审批权限').waitFor()
      await observeCopySelection(page)
      await drawer.getByRole('button', { name: '复制本机配对命令' }).click()
      await drawer.getByRole('button', { name: '已复制配对命令' }).waitFor()
      assert.equal(
        await page.evaluate(() => globalThis.copiedSelection),
        "python3 '/fixture/paired device.py' --socket '/fixture/device.sock' --intent 'sample-pair-1' --write-usb-config",
      )
      await drawer.getByRole('button', { name: '取消配对' }).click()
      await begin.waitFor()
      assert.deepEqual(await calls(), ['begin:false', 'cancel:sample-pair-1'])
      await begin.click()
      await drawer.getByRole('button', { name: '复制本机配对命令', exact: true }).waitFor()
      assert.equal(await drawer.getByRole('button', { name: '已复制配对命令' }).count(), 0)
      await drawer.getByRole('button', { name: '取消配对' }).click()
      await begin.waitFor()
      await show('voice')
      const provider = page.getByRole('combobox', { name: '播报厂商' })
      await provider.locator('option[value="minimax"]').waitFor({ state: 'attached' })
      await page.getByRole('button', { name: '下载并准备本地识别' }).waitFor()
      await picture('voice-providers')
      await page.getByRole('combobox', { name: '音色', exact: true }).selectOption({ index: 1 })
      assert.ok(await page.getByRole('button', { name: '选用', exact: true }).isDisabled())
      await provider.selectOption('openai')
      await page.getByRole('combobox', { name: '识别来源' }).selectOption('minimax')
      assert.ok(await page.getByRole('button', { name: '测试并试听' }).isDisabled())
      await page.getByRole('combobox', { name: '识别来源' }).selectOption('sensevoice-local')
      await page.getByRole('button', { name: '下载并准备本地识别' }).click()
      assert.deepEqual(await calls(), [
        'begin:false',
        'cancel:sample-pair-1',
        'begin:false',
        'cancel:sample-pair-2',
        'local-recognition',
      ])
      await show('computer')
      const title = page.getByRole('heading', { name: '还没有可查看的桌面' })
      await title.waitFor()
      assert.ok(await page.getByRole('button', { name: '申请接管' }).isDisabled())
      await picture('employee-computer')
      const enlarge = page.getByRole('button', { name: '在页面中放大' })
      await enlarge.click()
      await page.getByRole('button', { name: '恢复页面布局' }).press('Escape')
      await page.waitForFunction(
        () => globalThis.document.activeElement?.getAttribute('aria-label') === '在页面中放大',
      )
      await page.getByRole('button', { name: '员工详情', exact: true }).click()
      await page.getByRole('button', { name: '对话', exact: true }).click()
      assert.deepEqual((await calls()).slice(-2), [
        'profile:sample-employee',
        'chat:sample-employee',
      ])
      const png =
        'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/9QAAAABJRU5ErkJggg=='
      const preview = page.getByRole('img', { name: '值班员工的云电脑桌面画面' })
      await show('computer', {
        employeeId: 'sample-employee',
        state: 'connected',
        preview: { dataUrl: png },
      })
      await preview.waitFor()
      assert.ok(await page.getByRole('button', { name: '申请接管' }).isDisabled())
      await show('computer', {
        employeeId: 'different-employee',
        state: 'connected',
        preview: { dataUrl: png },
      })
      await title.waitFor()
      assert.equal(await preview.count(), 0)
      await show('computer', {
        employeeId: 'sample-employee',
        state: 'connected',
        preview: { dataUrl: 'https://example.invalid/screen.png' },
      })
      await page.getByText('设备已连接，等待桌面画面。').waitFor()
      assert.deepEqual(requests, [])
      assert.deepEqual(errors, [])
      await page.close()
    }
  },
)

test(
  'a fresh platform exposes local dictation settings and keeps unconfigured devices, calls and channels inactive',
  { timeout: 90000 },
  async (t) => {
    const f = await protocolFixture(t, { pairAssistant: false })
    f.ctx.plugin(workbenchPlugin, { directory: resolve('packages/teloa/workbench/dist') })
    await f.ctx.lifecycle.flush()
    const browser = await firefox.launch()
    t.after(() => browser.close())
    const page = await browser.newPage({ locale: 'zh-CN' })
    assert.ok(
      (
        await page.request.post(f.base + '/api/session/login', {
          data: { password: 'synthetic owner' },
        })
      ).ok(),
    )
    const requests = []
    page.on('request', (r) => requests.push(r.url()))
    await page.goto(f.base + '/#settings?section=general')
    for (const [id, title, status] of [
      ['teloa-hardware-devices', '硬件连接', '当前部署未启用硬件配对。'],
      [
        'teloa-voice-service',
        '语音服务',
        '当前部署未启用实时通话。语音输入可从对话框的麦克风打开。',
      ],
      ['teloa-im-channels', 'IM 通道', '当前部署未启用 IM 通道。'],
    ]) {
      await page.locator('#settings-entry-' + id).click()
      const region = page.getByRole('region', { name: title, exact: true })
      await region.getByText(status, { exact: true }).waitFor()
      assert.equal(new URL(page.url()).hash, '#settings?section=' + id)
      await page.reload()
      await page.locator('#settings-entry-' + id + '[aria-current="page"]').waitFor()
      await region.getByText(status, { exact: true }).waitFor()
      if (id === 'teloa-voice-service') {
        await region.getByRole('combobox', { name: '识别来源' }).waitFor()
        assert.equal(
          await region.getByRole('combobox', { name: '识别来源' }).inputValue(),
          'sensevoice-local',
        )
        assert.equal(await region.locator('input,button').count(), 0)
      } else assert.equal(await region.locator('input,select,button').count(), 0)
    }
    await page.locator('#settings-entry-plugins').click()
    await page.getByRole('region', { name: '组件状态' }).waitFor()
    await page.locator('#settings-entry-teloa-native-panels').click()
    const connections = page.getByRole('region', { name: '连接与运行环境', exact: true })
    for (const action of ['menu', 'reload']) {
      if (action === 'reload') await page.reload()
      await page.locator('#settings-entry-teloa-native-panels[aria-current="page"]').waitFor()
      await connections.locator('summary').filter({ hasText: '网页搜索与读取策略' }).press('Enter')
      const policy = connections.locator('details[open]')
      await policy.getByText('当前部署未启用网页搜索与读取策略。').waitFor()
      assert.equal(await policy.locator('input,select,button').count(), 0)
      assert.equal(await page.locator('#settings-entry-extensions').count(), 0)
      assert.equal(
        await connections.getByRole('heading', { name: '还没有团队采用的平台扩展' }).count(),
        0,
      )
    }
    await page.goto(f.base + '/#settings?section=extensions&extensionOwner=old&extension=old')
    await page.locator('#settings-entry-general[aria-current="page"]').waitFor()
    await page.goto(f.base + '/#settings?section=teloa-native-panels&extension=old')
    await connections.locator('summary').waitFor()
    await page.goto(
      f.base + '/#market?type=apps&applicationView=installed&extensionDirectory=1&extension=old',
    )
    await page.getByRole('region', { name: '应用模块' }).waitFor()
    const foreign = requests.filter((address) => new URL(address).origin !== new URL(f.base).origin)
    const serviceRequests = requests
      .map((address) => new URL(address).pathname)
      .filter((path) =>
        /(?:extensions|hardware|devices\/|im\/(?:channels|pairing|bindings|groups)|employee-computer|voice-service|usb-pairing|web-access|network-policy)/.test(
          path,
        ),
      )
    assert.deepEqual(foreign, [])
    assert.deepEqual(serviceRequests, [])
  },
)
