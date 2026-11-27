import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { mkdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { parseArgs } from 'node:util'
import { firefox } from 'playwright'
import { isolatedCompose, until } from '../compose-project.mjs'
import { watchMemory } from './memory.mjs'
import { verifyRefusals } from './refusals.mjs'

const { values } = parseArgs({
  options: {
    platform: { type: 'string' },
    node: { type: 'string' },
    worker: { type: 'string' },
    model: { type: 'boolean' },
    evidence: { type: 'string' },
  },
})
const modelKey = values.model ? process.env.DEEPSEEK_API_KEY : undefined
if (values.model) assert.ok(modelKey, 'The opt-in real-model test needs DEEPSEEK_API_KEY')
const deploy = isolatedCompose({
  ...values,
  files: ['tests/community/background/compose.yaml'],
  environment: modelKey ? { TELOA_ASSISTANT_MODEL_KEY_FILE: '/tmp/teloa-verification-model' } : {},
})
const { compose } = deploy
let browser, measure
async function proofFile(name, value) {
  if (!values.evidence) return
  await mkdir(values.evidence, { recursive: true })
  await writeFile(join(values.evidence, name), JSON.stringify(value, null, 2) + '\n')
}
async function fault(base, operationId, mode) {
  assert.ok(
    (
      await fetch(base + '/test/fault', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ operationId, mode }),
      })
    ).ok,
  )
}
async function counters(base, id) {
  return (await fetch(base + '/counts/' + id)).json()
}
const oneWrite = { writes: 1, queries: 1, records: 1 }
const none = { writes: 0, queries: 0, records: 0 }
const identity = {
  tool: 'synthetic-registry',
  action: 'register',
  target: 'acceptance-registry',
  account: 'test-account',
}
try {
  await compose(['up', '-d', '--no-build', '--pull', 'never'])
  const base = await deploy.address('platform', 3000),
    target = await deploy.address('test-target', 9082)
  await until(
    () =>
      fetch(target + '/health')
        .then((r) => r.ok)
        .catch(() => false),
    Boolean,
    'independent target',
  )
  const setup = await compose(['exec', '-T', 'platform', 'node', 'lib/server.js', 'setup-code'])
  if (modelKey)
    await compose(
      ['exec', '-T', 'assistant', 'sh', '-ec', 'umask 077; cat > /tmp/teloa-verification-model'],
      modelKey,
    )
  browser = await firefox.launch()
  const context = await browser.newContext({ locale: 'zh-CN' })
  await context.addInitScript(() => {
    const Base = globalThis.EventSource
    globalThis.provisionalChunks = 0
    globalThis.EventSource = class extends Base {
      constructor(...args) {
        super(...args)
        this.addEventListener('text', () => globalThis.provisionalChunks++)
      }
    }
  })
  const page = await context.newPage()
  await page.goto(base)
  await page.locator('header').getByRole('button', { name: '登录', exact: true }).click()
  await page.getByLabel('部署初始化码', { exact: false }).fill(setup)
  await page.getByLabel('密码', { exact: true }).fill('verification ' + randomUUID())
  await page.getByRole('button', { name: '设置登录密码' }).click()
  const get = async (path) => (await context.request.get(base + path)).json()
  const post = (path, data) => context.request.post(base + path, { data })
  const online = () =>
    until(
      () => get('/api/nodes'),
      (x) => x.nodes?.length === 1 && x.nodes[0].online,
      'private Node',
    )
  const binding = (await online()).nodes[0]
  const conversation = (await (await post('/conversations/assistant', {})).json()).id
  const granted = await post('/api/tool-grants', {
    ...identity,
    environmentId: binding.environmentId,
  })
  assert.ok(granted.ok())
  const grant = await granted.json()
  await page.reload()
  const composer = page.locator('[data-conversation-region="composer"]')
  const box = composer.locator('[data-composer-input]')
  await box.waitFor()
  measure = await watchMemory(deploy)
  await until(
    () => measure.samples,
    (s) => s.length >= 2,
    'idle measurements',
  )
  measure.setStage('assistant')
  let ordinary = null
  if (modelKey) {
    const marker = 'TELOA-' + randomUUID().slice(0, 8)
    await box.fill('Reply with exactly the synthetic marker ' + marker + '. Use no tools.')
    await composer.getByRole('button', { name: '发送消息', exact: true }).click()
    await page.waitForFunction(
      (m) =>
        [...globalThis.document.querySelectorAll('[data-chat-group-part=response]')].some(
          (row) => !row.querySelector('[data-streaming]') && row.textContent.includes(m),
        ),
      marker,
      { timeout: 100000 },
    )
    const chat = await get('/conversations/' + conversation + '/messages')
    ordinary = {
      executionId: chat.messages.at(-1).executionId,
      messageId: chat.messages.at(-1).id,
      chunks: await page.evaluate(() => globalThis.provisionalChunks),
    }
    assert.ok(ordinary.chunks > 0)
    assert.deepEqual((await get('/conversations/' + conversation + '/work')).work, [])
  }
  measure.setStage('approval')
  const title = 'Synthetic registration ' + randomUUID().slice(0, 8)
  await box.fill(title)
  await composer.getByRole('button', { name: '新建任务', exact: true }).click()
  const work = () => get('/conversations/' + conversation + '/work').then((res) => res.work)
  const item = () => work().then((rows) => rows.find((row) => row.title === title))
  const pending = await until(
    item,
    (x) => x?.runId && x.approval === 'pending',
    'real workflow waiting for approval',
  )
  assert.equal(pending.workflowId, 'execution-' + pending.executionId)
  assert.equal(pending.environmentId, binding.environmentId)
  await page.getByRole('group', { name: '审批详情' }).waitFor()
  for (const value of [pending.title, identity.target, identity.account, pending.digest])
    assert.ok((await page.getByRole('group', { name: '审批详情' }).innerText()).includes(value))
  assert.deepEqual(await counters(target, pending.operationId), none)
  await fault(target, pending.operationId, 'hold')
  // Stop delivery after the workflow has first polled. The human decision must still commit in the business DB.
  await compose(['stop', '-t', '10', 'worker'])
  await page.getByRole('button', { name: '允许一次', exact: true }).click()
  await until(item, (x) => x?.approval === 'approved', 'committed owner decision')
  assert.deepEqual(await counters(target, pending.operationId), none)
  const decide = (id, digest, decision) =>
    post('/api/approvals/' + id + '/decisions', { decision, digest })
  assert.equal((await decide(pending.approvalId, pending.digest, 'approved')).status(), 200)
  await compose(['start', 'worker'])
  await until(
    () => counters(target, pending.operationId),
    (x) => x.writes === 1 && x.records === 1,
    'external write before response',
  )
  await compose(['kill', '-s', 'SIGKILL', 'assistant'])
  const uncertain = await until(
    item,
    (x) => x?.reason === 'connection_lost_after_permit',
    'durable uncertainty while Node is offline',
  )
  assert.equal(uncertain.approval, 'approved')
  assert.equal(uncertain.receipt, null)
  await page.reload()
  const record = page.locator('[data-work-operation="' + pending.operationId + '"]')
  await record.locator(':scope > summary').click()
  assert.ok((await record.innerText()).includes('等待核对原操作'))
  await record.getByText('完整参数', { exact: true }).press('Enter')
  assert.deepEqual(JSON.parse(await record.locator('pre').innerText()), pending.parameters)
  await record.getByText('SHA-256 ' + pending.digest, { exact: true }).waitFor()
  assert.deepEqual(await counters(target, pending.operationId), {
    writes: 1,
    queries: 0,
    records: 1,
  })
  measure.setStage('reconcile')
  await compose(['start', 'assistant'])
  await online()
  const complete = await until(
    item,
    (x) => x?.state === 'completed' && x.receipt,
    'read-back of original operation',
  )
  assert.equal(complete.taskId, pending.taskId)
  assert.equal(complete.executionId, pending.executionId)
  assert.equal(complete.runId, pending.runId)
  assert.deepEqual(await counters(target, pending.operationId), oneWrite)
  await page.reload()
  await record.locator(':scope > summary').press('Enter')
  await record.getByText(complete.receipt, { exact: true }).waitFor()
  await record.getByText('完整参数', { exact: true }).press('Enter')
  assert.deepEqual(JSON.parse(await record.locator('pre').innerText()), pending.parameters)
  assert.deepEqual(await counters(target, pending.operationId), oneWrite)
  const storedMessages = await get('/conversations/' + conversation + '/messages')
  const delivered = storedMessages.messages.filter((m) => m.body === complete.receipt)
  assert.equal(delivered.length, 1)
  const shown = page
    .locator('[data-chat-group-part=response] [data-message-body]')
    .getByText(complete.receipt, { exact: true })
  await shown.waitFor()
  assert.equal(
    await shown.evaluate((el) => el.closest('[data-message-id]').dataset.messageId),
    delivered[0].id,
  )
  const memory = await measure.stop()
  measure = undefined
  await proofFile('memory-samples.json', memory)
  const temporal = (args) =>
    compose([
      'run',
      '--rm',
      '--no-deps',
      '-T',
      '--entrypoint',
      'temporal',
      'temporal-namespace',
      ...args,
      '--address',
      'temporal:7233',
      '--namespace',
      'teloa',
      '-o',
      'json',
    ])
  const describe = () =>
    temporal(['workflow', 'describe', '--workflow-id', pending.workflowId]).then(JSON.parse)
  await until(
    describe,
    (s) => s.workflowExecutionInfo?.status === 'WORKFLOW_EXECUTION_STATUS_COMPLETED',
    'completed Temporal history',
  )
  const history = JSON.parse(
    await temporal([
      'workflow',
      'show',
      '--workflow-id',
      pending.workflowId,
      '--run-id',
      pending.runId,
    ]),
  )
  assert.ok(history.events.some((e) => String(e.eventType).includes('SIGNALED')))
  // Strip process and machine identity while retaining all IDs and payloads used by deterministic replay.
  const sanitized = JSON.parse(
    JSON.stringify(history, (k, v) => (k === 'identity' ? 'teloa-verification-worker' : v)),
  )
  await proofFile('approval-history.json', sanitized)
  const result = {
    conversationId: conversation,
    nodeId: binding.nodeId,
    environmentId: binding.environmentId,
    ordinary,
    executionId: pending.executionId,
    taskId: pending.taskId,
    operationId: pending.operationId,
    approvalId: pending.approvalId,
    workflowId: pending.workflowId,
    runId: pending.runId,
    digest: pending.digest,
    receipt: complete.receipt,
    target: await counters(target, pending.operationId),
    historyEvents: history.events.length,
    idleBytes: memory.samples.find((s) => s.stage === 'idle').total,
    peakBytes: Math.max(...memory.samples.map((s) => s.total)),
  }
  result.refusals = await verifyRefusals({
    compose,
    base,
    target,
    context,
    conversation,
    grant,
    work,
    decide,
    fault,
    counters,
  })
  await proofFile('background-result.json', result)
  console.log(JSON.stringify(result))
  // The public timeline and approval continue to be readable with no Temporal service available.
  await compose(['stop', '-t', '5', 'temporal'])
  assert.equal((await item()).receipt, complete.receipt)
  assert.equal((await get('/executions/' + pending.executionId)).state, 'completed')
} finally {
  await measure?.stop().catch(() => {})
  await browser?.close()
  await compose(['down', '-v', '--remove-orphans'])
}
