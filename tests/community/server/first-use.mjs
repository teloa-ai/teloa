import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { text } from 'node:stream/consumers'
import { parseArgs } from 'node:util'
import { firefox } from 'playwright'
import { firstTeamFromBundle, readFromDeployment } from '../example/first-use.mjs'
import { verifyRelease } from '../release-versions.mjs'

/** Checks an empty release through its web endpoint and the operator's version report. */
export async function checkReleaseFirstUse({
  base,
  installed,
  setupCode,
  password,
  mode = 'compose',
}) {
  const origin = new URL(base)
  assert.ok(['http:', 'https:'].includes(origin.protocol) && origin.origin === base)
  assert.ok(['native', 'compose'].includes(mode))
  assert.equal(installed.mode, mode)
  const browser = await firefox.launch()
  try {
    const desktop = await browser.newContext({
      locale: 'zh-CN',
      viewport: { width: 1280, height: 860 },
    })
    const page = await desktop.newPage()
    const teamName = '服务器验收团队'
    const { cards, example, formalTeam, get } = await firstTeamFromBundle({
      page,
      base,
      setupCode,
      password,
      teamName,
    })
    await verifyRelease({ installed, mode, base, get })
    const owner = await get('/api/session')
    await desktop.close()
    const mobile = await browser.newContext({
      locale: 'zh-CN',
      viewport: { width: 390, height: 844 },
    })
    const handset = await mobile.newPage()
    await handset.goto(base)
    await handset.locator('header').getByRole('button', { name: '登录', exact: true }).click()
    const dialog = handset.getByRole('dialog')
    await dialog.getByLabel('密码', { exact: true }).fill(password)
    await dialog.getByRole('button', { name: '登录', exact: true }).click()
    await handset.locator('header').getByRole('button', { name: '账号', exact: true }).waitFor()
    const second = await readFromDeployment(mobile, base, '/api/session')
    assert.equal(second.status, 'signed-in')
    assert.equal(second.userId, owner.userId)
    assert.equal(second.workspace.id, owner.workspace.id)
    assert.notEqual(second.sessionId, owner.sessionId)
    const { teams } = await readFromDeployment(mobile, base, '/api/teams')
    assert.equal(teams.filter((row) => row.id === formalTeam.id && row.name === teamName).length, 1)
    return {
      package: example.package,
      exampleCards: cards,
      formalTeamId: formalTeam.id,
      formalRecords: 0,
      formalSources: 0,
      formalAccounts: 0,
      secondLogin: true,
    }
  } finally {
    await browser.close()
  }
}

if (import.meta.main) {
  const { values } = parseArgs({
    options: {
      origin: { type: 'string' },
      mode: { type: 'string', default: 'compose' },
      versions: { type: 'string' },
      'password-file': { type: 'string' },
    },
  })
  if (!values.origin || !values.versions)
    throw Error(
      'Supply --origin and --versions, and pipe the disposable installation’s setup code on stdin',
    )
  const setupCode = (await text(process.stdin)).trim()
  assert.ok(setupCode)
  const installed = JSON.parse(await readFile(values.versions, 'utf8'))
  const result = await checkReleaseFirstUse({
    mode: values.mode,
    base: values.origin,
    installed,
    setupCode,
    password: values['password-file']
      ? (await readFile(values['password-file'], 'utf8')).trim()
      : 'synthetic ' + randomUUID(),
  })
  process.stdout.write(JSON.stringify(result) + '\n')
}
