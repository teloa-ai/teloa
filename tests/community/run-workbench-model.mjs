import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { once } from 'node:events'
import { setTimeout as delay } from 'node:timers/promises'
import { firefox } from 'playwright'

const key = process.env.DEEPSEEK_API_KEY
assert.ok(key, 'Set DEEPSEEK_API_KEY to run the opt-in model acceptance')
const project = 'teloa-test-' + randomUUID().slice(0, 12)
const env = {
  ...process.env,
  TELOA_PLATFORM_IMAGE: process.argv[2] ?? 'teloa-platform:verification',
  TELOA_NODE_IMAGE: process.argv[3] ?? 'teloa-node:verification',
  TELOA_WEB_PORT: '0',
  TELOA_BIND_ADDRESS: '127.0.0.1',
  TELOA_ASSISTANT_MODEL_KEY_FILE: '/tmp/teloa-verification-model',
}
delete env.DEEPSEEK_API_KEY

async function docker(args, input) {
  const child = spawn('docker', args, { stdio: ['pipe', 'pipe', 'pipe'], env })
  const done = once(child, 'close')
  let output = '',
    error = ''
  child.stdout.on('data', (s) => {
    output = (output + s).slice(-16000)
  })
  child.stderr.on('data', (s) => {
    error = (error + s).slice(-4000)
  })
  child.stdin.on('error', () => {})
  child.stdin.end(input)
  const [code] = await done
  if (code !== 0) throw new Error('Docker command failed: ' + error.replaceAll(key, '[redacted]'))
  return output.trim()
}
const compose = (args, input) =>
  docker(['compose', '-f', 'deploy/community/compose.yaml', '-p', project, ...args], input)
async function configureModel() {
  await compose(
    ['exec', '-T', 'assistant', 'sh', '-ec', 'umask 077; cat > /tmp/teloa-verification-model'],
    key,
  )
}
let browser
try {
  await compose(['up', '-d', '--no-build', '--pull', 'never'])
  const binding = await compose(['port', 'platform', '3000'])
  assert.match(binding, /^127\.0\.0\.1:\d+$/)
  const base = 'http://' + binding
  const proof = await compose(['exec', '-T', 'platform', 'node', 'lib/server.js', 'setup-code'])
  await configureModel()
  const guards = await compose([
    'exec',
    '-T',
    'assistant',
    'node',
    '-e',
    "const {existsSync}=require('node:fs');console.log(JSON.stringify({uid:process.getuid(),master:existsSync('/var/lib/teloa/platform/node-signing.key'),database:existsSync('/run/teloa/db/business-url'),docker:existsSync('/var/run/docker.sock'),apiKeyInEnvironment:!!process.env.DEEPSEEK_API_KEY}))",
  ])
  assert.deepEqual(JSON.parse(guards), {
    uid: 1000,
    master: false,
    database: false,
    docker: false,
    apiKeyInEnvironment: false,
  })
  const dbId = await compose(['ps', '-q', 'database']),
    assistantId = await compose(['ps', '-q', 'assistant'])
  const networks = async (id) =>
    Object.keys(
      JSON.parse(await docker(['inspect', '--format', '{{json .NetworkSettings.Networks}}', id])),
    )
  const dbNetworks = await networks(dbId)
  assert.ok((await networks(assistantId)).every((name) => !dbNetworks.includes(name)))
  browser = await firefox.launch()
  const context = await browser.newContext({ locale: 'zh-CN' })
  await context.addInitScript(() => {
    const actual = globalThis.EventSource
    globalThis.modelAcceptanceFrames = []
    globalThis.EventSource = class extends actual {
      constructor(...args) {
        super(...args)
        this.addEventListener('text', (event) => {
          const value = JSON.parse(event.data)
          if (value.text) globalThis.modelAcceptanceFrames.push(value.messageId)
        })
      }
    }
  })
  const page = await context.newPage()
  const requests = []
  page.on('request', (req) => {
    if (req.method() === 'POST' && /\/conversations\/[^/]+\/messages$/.test(req.url()))
      requests.push({ url: req.url(), data: req.postDataJSON() })
  })
  await page.goto(base)
  await page.locator('header').getByRole('button', { name: '登录', exact: true }).click()
  await page.getByLabel('部署初始化码', { exact: false }).fill(proof)
  await page.getByLabel('密码', { exact: true }).fill('synthetic ' + randomUUID())
  await page.getByRole('button', { name: '设置登录密码' }).click()
  const waitOnline = async () => {
    for (let attempt = 0; attempt < 80; attempt++) {
      const res = await context.request.get(base + '/api/nodes')
      if (res.ok()) {
        const nodes = (await res.json()).nodes
        if (nodes.length === 1 && nodes[0].online && nodes[0].teamId === null) return nodes[0]
      }
      await delay(250)
    }
    throw new Error('Default assistant did not pair after account initialization')
  }
  const personal = await waitOnline()
  const marker = 'TELOA-' + randomUUID().slice(0, 8)
  const runs = []
  for (const [index, prompt] of [
    'Remember the synthetic marker ' + marker + '. Reply with exactly the marker. Use no tools.',
    'Repeat only the synthetic marker from my previous user message. Use no tools.',
  ].entries()) {
    if (index) {
      await compose(['start', 'assistant'])
      await configureModel()
      await waitOnline()
    }
    const box = page.locator('[data-composer-input]')
    await box.fill(prompt)
    await page.getByRole('button', { name: '发送消息' }).click()
    await page.waitForFunction(
      ({ marker, n }) =>
        [
          ...globalThis.document.querySelectorAll('[role=log] [data-chat-group-part="response"]'),
        ].filter(
          (row) => !row.querySelector('[data-streaming]') && row.textContent.includes(marker),
        ).length === n,
      { marker, n: index + 1 },
      { timeout: 100_000 },
    )
    const submission = requests.at(-1)
    const history = await (await context.request.get(submission.url)).json()
    const reply = history.messages.at(-1)
    assert.equal(reply.role, 'assistant')
    assert.ok(reply.body.includes(marker))
    const fragments = await page.evaluate(
      (id) => globalThis.modelAcceptanceFrames.filter((x) => x === id).length,
      reply.id,
    )
    assert.ok(
      fragments > 0,
      'browser must receive actual provisional text before message commitment',
    )
    const repeat = await context.request.post(submission.url, { data: submission.data })
    assert.equal(repeat.status(), 200)
    const run = await repeat.json()
    assert.equal(run.executionId, reply.executionId)
    assert.equal(run.replyMessageId, reply.id)
    assert.equal(
      (
        await context.request.post(submission.url, {
          data: { ...submission.data, text: 'changed parameters' },
        })
      ).status(),
      409,
    )
    assert.equal(history.messages.length, 2 * (index + 1))
    const nativeId = await compose([
      'exec',
      '-T',
      'assistant',
      'node',
      '-e',
      "const {DatabaseSync}=require('node:sqlite');const db=new DatabaseSync(process.env.TELOA_NODE_DATABASE,{readOnly:true});const row=db.prepare('SELECT native_id FROM sessions WHERE conversation_id=?').get(process.argv[1]);console.log(row.native_id);db.close()",
      history.conversationId,
    ])
    assert.ok(nativeId.length > 0 && nativeId.length <= 256, 'DSH returned an opaque session ID')
    await page.waitForFunction(async (id) => {
      const res = await globalThis.fetch('/executions/' + id)
      return res.ok && (await res.json()).state === 'completed'
    }, run.executionId)
    runs.push({
      conversationId: history.conversationId,
      executionId: run.executionId,
      inputMessageId: run.inputMessageId,
      replyMessageId: reply.id,
      nativeId,
      temporaryFragments: fragments,
    })
    await compose(['stop', '-t', '3', 'assistant'])
    await page.reload()
    await page.waitForFunction(
      (n) =>
        globalThis.document.querySelectorAll('[role=log] [data-chat-group-part="response"]')
          .length === n,
      index + 1,
    )
    const offline = await (
      await context.request.get(base + '/executions/' + run.executionId)
    ).json()
    assert.equal(offline.online, false)
    assert.equal(offline.state, 'completed')
    assert.equal(offline.nodeId, personal.nodeId)
  }
  assert.equal(runs[0].conversationId, runs[1].conversationId)
  assert.equal(runs[0].nativeId, runs[1].nativeId)
  assert.notEqual(runs[0].executionId, runs[1].executionId)
  console.log(
    JSON.stringify({
      project,
      nodeId: personal.nodeId,
      environmentId: personal.environmentId,
      runs,
      isolated: true,
      offlineHistory: true,
    }),
  )
} finally {
  await browser?.close()
  await compose(['down', '-v', '--remove-orphans'])
}
