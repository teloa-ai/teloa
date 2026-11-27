import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { parseArgs } from 'node:util'
import { firefox } from 'playwright'
import { syntheticMicrophone } from '../voice/synthetic-microphone.mjs'
import { until } from '../compose-project.mjs'

const { values } = parseArgs({
  options: {
    origin: { type: 'string' },
    team: { type: 'string' },
    provider: { type: 'string' },
    'team-provider': { type: 'string' },
    mode: { type: 'string', default: 'compose' },
    speech: { type: 'string' },
    'password-file': { type: 'string' },
  },
})
for (const field of ['origin', 'team', 'provider', 'speech', 'password-file'])
  assert.ok(values[field], 'Missing --' + field)
assert.ok(['native', 'compose'].includes(values.mode))
const base = new URL(values.origin).origin
assert.equal(base, values.origin)
const password = (await readFile(values['password-file'], 'utf8')).trim()
const wav = (await readFile(values.speech)).toString('base64')
const browser = await firefox.launch({ firefoxUserPrefs: { 'media.autoplay.default': 0 } })
try {
  const context = await browser.newContext({
    locale: 'zh-CN',
    viewport: { width: 1280, height: 860 },
  })
  await context.addInitScript(syntheticMicrophone, wav)
  async function api(method, path, data) {
    const res = await context.request.fetch(base + path, { method, data })
    assert.ok(res.ok(), method + ' ' + path + ' returned ' + res.status())
    return res.json()
  }
  await api('POST', '/api/session/login', { password })
  const root = '/api/teams/' + values.team
  const team = await api('GET', root)
  assert.equal(team.name, '服务器验收团队')
  assert.equal(team.isExample, false)
  const nodes = await until(
    () => api('GET', '/api/nodes'),
    ({ nodes }) => nodes.some((n) => n.teamId === team.id && n.online),
    'paired team Node',
  )
  const personal = nodes.nodes.find((n) => !n.teamId && n.online)
  const teamNode = nodes.nodes.find((n) => n.teamId === team.id && n.online)
  assert.ok(personal && teamNode)
  assert.notEqual(personal.environmentId, teamNode.environmentId)
  assert.equal(teamNode.environmentId, team.environmentId)
  assert.equal(personal.profile.kind, values.mode === 'native' ? 'computer' : 'container')
  assert.equal(teamNode.profile.kind, 'container')
  const secret = { mode: 'none' }
  const account = (teamId, name, kind, settings) =>
    api('POST', '/api/accounts', { teamId, name, kind, settings })
  const model = (teamId, name) =>
    account(teamId, name, 'model', {
      provider: 'openai-compatible',
      model: name,
      url: teamId ? (values['team-provider'] ?? values.provider) : values.provider,
      secret,
    })
  const primary = await model(null, 'server-assistant-test')
  const page = await context.newPage()
  page.setDefaultTimeout(20000)
  await page.goto(base + '/#settings?section=models')
  const choice = page
    .getByRole('combobox')
    .filter({ has: page.locator('option[value="' + primary.id + '"]') })
    .first()
  await choice.selectOption(primary.id)
  const form = page.locator('form').filter({ has: choice })
  await form.locator('input[type=checkbox]').first().uncheck()
  await form.locator('button[type=submit]').click()
  await until(
    () => api('GET', '/api/settings/models'),
    (x) => x.preferences.primaryId === primary.id,
    'saved model preference',
  )
  const conversation = await api('POST', '/conversations', { requestId: randomUUID() })
  const history = '/conversations/' + conversation.id + '/messages'
  await page.goto(base + '/#conversation=' + conversation.id)
  await page.locator('[data-conversation-place]').waitFor()
  const button = (name) => page.getByRole('button', { name, exact: true })
  const editor = page.locator('[data-composer-input]')
  await button('语音输入').click()
  await button('开始录音').click()
  await page.getByText('正在录音，最多 15 秒', { exact: true }).waitFor()
  await page.evaluate(() => globalThis.voiceTest.speak())
  await page.waitForFunction(() => globalThis.voiceTest.delivered())
  const [voice] = await Promise.all([
    page.waitForResponse(
      (response) =>
        response.url() === base + '/conversations/' + conversation.id + '/voice' &&
        response.request().method() === 'POST',
      { timeout: 60000 },
    ),
    button('完成录音').click(),
  ])
  const transcription = await voice.json()
  assert.equal(
    voice.status(),
    200,
    'recognition returned ' + (transcription.error ?? voice.status()),
  )
  assert.equal(transcription.conversationId, conversation.id)
  const words = transcription.text.trim()
  assert.match(words, /quarterly report/i)
  assert.match(words, /before Friday/i)
  await page.waitForFunction(
    (text) =>
      globalThis.document.querySelector('[data-composer-input]')?.textContent?.trim() === text,
    words,
    { timeout: 60000 },
  )
  assert.deepEqual((await api('GET', history)).messages, [])
  await editor.fill('请核对这条合成验收消息。')
  await button('发送消息').click()
  await page
    .getByText('已收到服务器验收消息。', { exact: true })
    .first()
    .waitFor({ timeout: 90000 })
  const confirmed = await until(
    () => api('GET', history),
    (h) => h.messages.length === 2,
    'confirmed assistant response',
  )
  assert.deepEqual(
    confirmed.messages.map((m) => m.body),
    ['请核对这条合成验收消息。', '已收到服务器验收消息。'],
  )
  const [employee] = team.employees
  const principal = await account(team.id, 'Synthetic operator', 'account', {
    principal: 'synthetic-employee',
    secret,
  })
  const employeeModel = await model(team.id, 'server-employee-test')
  const resource = root + '/resources/' + employee.resourceId
  for (const [type, reference] of [
    ['account', principal.id],
    ['model', employeeModel.id],
  ])
    await api('PUT', resource + '/bindings', { type, reference })
  await api('PUT', resource + '/enabled', { enabled: true })
  const dialogue = await api('POST', root + '/employees/' + employee.id + '/dialogues', {
    requestId: randomUUID(),
    mode: 'new',
  })
  await page.goto(base + '/#conversation=' + dialogue.id)
  await page.locator('[data-conversation-place]').waitFor()
  await editor.fill('准备一份合成验收记录。')
  await button('发送消息').click()
  await page
    .getByText('员工已收到本条合成消息。', { exact: true })
    .first()
    .waitFor({ timeout: 90000 })
  const messages = await until(
    () => api('GET', '/conversations/' + dialogue.id + '/messages'),
    (h) => h.messages.some((m) => m.role === 'assistant'),
    'confirmed employee response',
  )
  const source = messages.messages.find((m) => m.role === 'assistant')
  const linked = '/conversations/' + dialogue.id + '/messages/' + source.id + '/tasks'
  await page
    .locator('[data-message-id="' + source.id + '"]')
    .getByRole('button', { name: '新建任务', exact: true })
    .click()
  const dialog = page.getByRole('dialog')
  await dialog.getByRole('textbox').first().fill('服务器验收任务')
  await dialog.locator('textarea').first().fill('核对本次合成工作。')
  await dialog.locator('textarea').last().fill('交付一份有原任务依据的报告。')
  await dialog.getByRole('button', { name: '创建任务', exact: true }).click()
  const work = await until(
    () => api('GET', linked),
    (r) => r.items.some((i) => i.state === 'awaiting-review'),
    'Temporal employee report',
    120000,
  )
  assert.equal(work.total, 1)
  const task = work.items[0]
  const projection = await api('GET', '/api/work/tasks/' + task.id)
  assert.equal(projection.employeeId, employee.id)
  assert.equal(projection.sourceMessageId, source.id)
  const delivery = root + '/assignments/' + task.id + '/delivery'
  const draft = await api('GET', delivery + '/versions/1')
  assert.equal(draft.report.title, '服务器验收报告')
  await page.goto(base + '/#tasks?item=' + task.id + '&report=1')
  const review = page.locator('form').filter({ has: button('验收通过') })
  await review.getByRole('textbox').fill('已核对合成报告。')
  await review.getByRole('button', { name: '验收通过', exact: true }).click()
  const accepted = await until(
    () => api('GET', delivery + '/versions/1'),
    (v) => v.status === 'accepted',
    'owner acceptance of the selected report',
  )
  assert.equal(accepted.id, draft.id)
  assert.equal(accepted.version, 1)
  assert.equal(accepted.status, 'accepted')
  assert.equal((await api('GET', linked)).items[0].state, 'completed')
  console.log(
    JSON.stringify({
      personalEnvironment: personal.profile.kind,
      teamEnvironment: teamNode.profile.kind,
      assistantAndTeamUseDifferentEnvironments: true,
      voiceEditedBeforeSend: true,
      assistantMessages: confirmed.messages.length,
      employeeMessages: messages.messages.length,
      linkedTasks: work.total,
      acceptedReportVersion: accepted.version,
    }),
  )
} finally {
  await browser.close()
}
