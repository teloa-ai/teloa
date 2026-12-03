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

export async function openWorkbenchAccount(page) {
  await page.locator('header').getByRole('button', { name: '账号', exact: true }).click()
  await page.getByRole('menuitem', { name: '账号', exact: true }).click()
}
