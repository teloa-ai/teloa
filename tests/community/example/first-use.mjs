import assert from 'node:assert/strict'

export async function readFromDeployment(context, base, path) {
  const reply = await context.request.get(base + path)
  assert.equal(reply.status(), 200, path)
  return reply.json()
}

export async function showExampleTeamAction(page) {
  await page.getByRole('navigation').getByRole('button', { name: '市场', exact: true }).click()
  await page.locator('summary[aria-label="创建或导入"]').click()
  return page.getByRole('button', { name: '示例团队', exact: true })
}

export async function firstTeamFromBundle({ page, base, setupCode, password, teamName }) {
  const get = (path) => readFromDeployment(page.context(), base, path)
  assert.deepEqual(await get('/api/session'), { status: 'setup-required' })
  await page.goto(base)
  await page.locator('header').getByRole('button', { name: '登录', exact: true }).click()
  await page.getByLabel('部署初始化码', { exact: false }).fill(setupCode)
  await page.getByLabel('密码', { exact: true }).fill(password)
  await page.getByRole('button', { name: '设置登录密码' }).click()
  await page.locator('[data-authenticated-conversation]').waitFor()
  const createExample = await showExampleTeamAction(page)
  const exampleResponse = (method) =>
    page.waitForResponse(
      (response) =>
        response.request().method() === method && response.url() === base + '/api/team-examples',
    )
  const [selectedPackage, reply] = await Promise.all([
    exampleResponse('GET')
      .then(async (response) => {
        assert.equal(response.status(), 200, 'bundled example catalog')
        const { examples } = await response.json()
        assert.ok(examples[0]?.package, 'bundled example catalog must offer a package')
        return examples[0].package
      })
      .catch((cause) => {
        throw new Error('Could not read the bundled example catalog after selecting 示例团队', {
          cause,
        })
      }),
    exampleResponse('POST').catch((cause) => {
      throw new Error('Could not obtain the bundled example creation receipt', { cause })
    }),
    createExample.click(),
  ])
  const opened = await reply.json()
  assert.ok(reply.ok(), 'opening the bundled example returned ' + (opened.error ?? reply.status()))
  assert.deepEqual(reply.request().postDataJSON().package, selectedPackage)
  assert.deepEqual(opened.package, selectedPackage)
  await page.waitForURL((url) => {
    if (!url.hash.startsWith('#business?')) return false
    const query = new URLSearchParams(url.hash.slice(10))
    return query.get('team') === opened.teamId && query.get('board') === opened.dashboardId
  })
  const dashboard = page.locator('[data-dashboard="' + opened.dashboardId + '"]')
  await dashboard.waitFor()
  await dashboard.locator('[data-view-count]').first().waitFor()
  const cards = await dashboard.locator('[data-view-count]').allTextContents()
  assert.deepEqual(cards, ['1', '1', '0'])
  const exampleId = opened.teamId
  const example = await get('/api/team-examples/' + exampleId)
  await page.getByRole('link', { name: '从此包创建正式团队' }).click()
  await page.getByRole('tab', { name: '准备团队' }).click()
  await page.getByLabel('团队名称').fill(teamName)
  await page.getByRole('button', { name: '确认创建团队' }).click()
  await page.getByRole('heading', { name: teamName }).waitFor()
  const { teams } = await get('/api/teams')
  const formal = teams.filter((team) => team.name === teamName && !team.isExample)
  assert.equal(formal.length, 1)
  assert.notEqual(formal[0].id, exampleId)
  const path = '/api/teams/' + formal[0].id
  const detail = await get(path)
  assert.notEqual(detail.environmentId, (await get('/api/teams/' + exampleId)).environmentId)
  const types = detail.resources.filter((row) => row.resource.kind === 'record-type')
  assert.ok(types.length > 0)
  for (const type of types)
    assert.deepEqual((await get(path + '/record-types/' + type.id)).rows, [])
  assert.deepEqual((await get(path + '/sources')).sources, [])
  assert.deepEqual((await get(path + '/accounts')).accounts, [])
  return { cards, example, formalTeam: detail, get }
}
