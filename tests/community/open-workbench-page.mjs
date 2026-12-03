import assert from 'node:assert/strict'
import { sessionRoutes } from '../../packages/teloa/protocol/lib/index.js'

/** Open a fresh page and verify the session the workbench itself received. */
export async function openWorkbenchPage(page, url, expectedStatus) {
  const sessionUrl = new URL(sessionRoutes.current, url).href
  const [reply, document] = await Promise.all([
    page.waitForResponse(
      (response) => response.url() === sessionUrl && response.request().method() === 'GET',
    ),
    page.goto(url, { waitUntil: 'domcontentloaded' }),
  ])
  assert.ok(document?.ok(), 'the platform served the workbench document')
  assert.equal(reply.status(), 200, 'the platform answered the browser session check')
  const session = await reply.json()
  assert.equal(session.status, expectedStatus)
  return session
}

export async function revealWorkbenchAccount(page) {
  const avatar = page.locator(
    '[data-guest-workbench] > aside button[aria-label="账号"][aria-haspopup="menu"]',
  )
  await avatar.waitFor({ state: 'attached' })
  if (!(await avatar.isVisible()))
    await page.getByRole('button', { name: '展开导航', exact: true }).click()
  await avatar.waitFor()
  return avatar
}

export async function openWorkbenchAccount(page) {
  await (await revealWorkbenchAccount(page)).click()
  await page.getByRole('menuitem', { name: '账号', exact: true }).click()
}
