import assert from 'node:assert/strict'
import { writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { test } from 'node:test'
import { desktopLaunchPath, desktopProofPath } from '../../packages/teloa/protocol/lib/index.js'
import { workbenchPlugin } from '../../packages/teloa/platform/lib/domains/workbench/index.js'
import { pairedEnvironments } from './conversation-environment-fixture.mjs'
import { launchLoopbackFirefox } from './loopback-browser.mjs'
import { openWorkbenchPage } from './open-workbench-page.mjs'

async function signedInPage(context, base, root) {
  const page = await context.newPage()
  page.setDefaultTimeout(12000)
  await openWorkbenchPage(page, base, 'signed-out')
  await page.locator('header').getByRole('button', { name: '登录', exact: true }).click()
  await page.getByLabel('密码', { exact: true }).fill('synthetic owner')
  await Promise.all([
    page.waitForResponse(base + root + '/context'),
    page.getByRole('dialog').getByRole('button', { name: '登录', exact: true }).click(),
  ])
  return page
}

test(
  'system app controls require the original online Node on browser loopback',
  { timeout: 90000 },
  async (t) => {
    const opened = []
    const f = await pairedEnvironments(t, undefined, undefined, undefined, {
      desktopLauncher: async (intent) => {
        opened.push(intent)
      },
    })
    const { ctx, base, root, personal, container } = f
    ctx.plugin(workbenchPlugin, { directory: resolve('packages/teloa/workbench/dist') })
    await ctx.lifecycle.flush()
    const name = 'fixture local.md'
    const body = '# 同机系统应用\n'
    for (const environment of [personal, container])
      await writeFile(join(environment.directory, name), body)

    const browser = await launchLoopbackFirefox()
    try {
      const context = await browser.newContext({
        locale: 'zh-CN',
        viewport: { width: 1360, height: 900 },
        acceptDownloads: true,
      })
      const endpoint = '/api/environments/' + personal.id + '/desktop'
      const verification = context.waitForEvent('response', {
        predicate: (res) => res.url() === base + endpoint + '/verify',
      })
      const page = await signedInPage(context, base, root)
      const panel = page.getByRole('complementary', { name: '工具侧栏' })
      await page.getByRole('button', { name: '工具侧栏', exact: true }).click()
      await page.getByRole('button', { name: '工作区文件', exact: true }).click()
      const verified = await verification
      assert.equal(verified.status(), 200)
      const local = await verified.json()
      const proof = verified.request().postDataJSON()
      const port = local.port
      async function server(path, data, origin = base) {
        return page.request.post(base + path, { data, headers: { origin } })
      }
      function loopback(path, data, origin = base) {
        return fetch('http://127.0.0.1:' + port + path, {
          method: 'POST',
          headers: { origin, 'content-type': 'application/json' },
          body: JSON.stringify(data),
        })
      }
      const anotherOrigin = 'https://outside.example.invalid'
      const challenge = { challenge: proof.challenge, signature: proof.signature }
      assert.equal((await loopback(desktopProofPath, challenge, anotherOrigin)).status, 403)
      assert.equal(
        (await loopback(desktopProofPath, { ...challenge, signature: proof.nodeSignature })).status,
        403,
      )
      assert.equal(
        (await server(endpoint + '/verify', { ...proof, nodeSignature: proof.signature })).status(),
        403,
      )
      assert.equal((await server(endpoint + '/verify', proof, anotherOrigin)).status(), 403)
      assert.equal(
        (await server('/api/environments/' + container.id + '/desktop/challenge', {})).status(),
        404,
      )

      await panel.locator('[data-open-target=directory] button').first().click()
      await t.waitFor(() =>
        assert.deepEqual(opened[0], {
          path: personal.directory,
          kind: 'directory',
          operation: 'default',
        }),
      )
      await panel.getByRole('button', { name, exact: true }).click()
      await panel.getByRole('heading', { name: '同机系统应用' }).waitFor()
      await page.setViewportSize({ width: 390, height: 844 })
      const more = panel.getByRole('button', { name: '更多打开方式' })
      await more.click()
      await page.getByRole('menuitem', { name: '显示文件位置' }).click()
      await t.waitFor(() =>
        assert.deepEqual(opened[1], {
          path: join(personal.directory, name),
          kind: 'file',
          operation: 'reveal',
        }),
      )

      const intent = { path: join(personal.directory, name), kind: 'file', operation: 'default' }
      const signed = await server(endpoint + '/open', { target: intent, proof })
      assert.equal(signed.status(), 200)
      const { ticket } = await signed.json()
      assert.equal(
        (
          await loopback(desktopLaunchPath, {
            ...ticket,
            command: { ...ticket.command, target: { ...intent, path: personal.project } },
          })
        ).status,
        403,
      )
      assert.equal((await loopback(desktopLaunchPath, ticket)).status, 200)
      assert.equal((await loopback(desktopLaunchPath, ticket)).status, 409)
      assert.equal(opened.length, 3)
      assert.deepEqual(opened[2], intent)

      const remote = await browser.newContext({ locale: 'zh-CN', acceptDownloads: true })
      await remote.route('http://127.0.0.1:' + port + '/**', (route) => route.abort())
      const failed = remote.waitForEvent('requestfailed', {
        predicate: (request) => request.url().endsWith(desktopProofPath),
      })
      const remotePage = await signedInPage(remote, base, root)
      assert.equal(
        (
          await remotePage.request.post(base + endpoint + '/verify', {
            data: proof,
            headers: { origin: base },
          })
        ).status(),
        403,
      )
      const remotePanel = remotePage.getByRole('complementary', { name: '工具侧栏' })
      await remotePage.getByRole('button', { name: '工具侧栏', exact: true }).click()
      await remotePage.getByRole('button', { name: '工作区文件', exact: true }).click()
      const unreachable = await failed
      assert.equal(new URL(unreachable.url()).port, String(port))
      await remotePanel.getByRole('button', { name, exact: true }).click()
      await remotePanel.getByRole('heading', { name: '同机系统应用' }).waitFor()
      assert.equal(await remotePanel.locator('[data-open-target]').count(), 0)
      const download = remotePage.waitForEvent('download')
      await remotePanel.getByRole('link', { name: '下载' }).click()
      assert.equal((await download).suggestedFilename(), name)
      assert.equal(opened.length, 3)

      await personal.stop()
      await t.waitFor(async () =>
        assert.equal((await server(endpoint + '/verify', proof)).status(), 404),
      )
      await panel.locator('[data-open-target]').first().waitFor({ state: 'hidden', timeout: 20000 })
    } finally {
      await browser.close()
    }
  },
)
