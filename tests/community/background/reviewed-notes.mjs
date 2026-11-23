import { generateKeyPairSync, randomUUID, sign } from 'node:crypto'
import { once } from 'node:events'
import { mkdtemp, writeFile, rm } from 'node:fs/promises'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { canonicalJson, sha256 } from '../../../packages/teloa/protocol/lib/node/index.js'
import { inventoryPackage } from '../business-fixture.mjs'

export async function localReviewModel(t) {
  const requests = []
  const server = createServer(async (req, res) => {
    const parts = []
    for await (const part of req) parts.push(part)
    const query = JSON.parse(Buffer.concat(parts))
    const prompt = query.messages?.filter((m) => m.role === 'user').at(-1)?.content
    if (typeof prompt !== 'string' || !prompt.startsWith('Review one employee tool request')) {
      res.writeHead(400).end('{}')
      return
    }
    const data = JSON.parse(prompt.split('\n').at(-1))
    requests.push({
      toolCount: query.tools?.length ?? 0,
      model: query.model,
      digest: data.operation.digest,
    })
    const answer = JSON.stringify({
      digest: data.operation.digest,
      decision: 'approve',
      reason: '符合设备备注条件',
    })
    res.writeHead(200, { 'content-type': 'text/event-stream' })
    for (const [delta, finish] of [
      [{ role: 'assistant', content: answer }, null],
      [{}, 'stop'],
    ]) {
      const chunk = {
        id: 'review',
        object: 'chat.completion.chunk',
        model: query.model,
        choices: [{ index: 0, delta, finish_reason: finish }],
        ...(finish
          ? { usage: { prompt_tokens: 24, completion_tokens: 17, total_tokens: 41 } }
          : {}),
      }
      res.write('data: ' + JSON.stringify(chunk) + '\n\n')
    }
    res.end('data: [DONE]\n\n')
  }).listen(0, '127.0.0.1')
  await once(server, 'listening')
  t.after(() => {
    server.closeAllConnections()
    return new Promise((done) => server.close(done))
  })
  return { requests, url: 'http://127.0.0.1:' + server.address().port + '/v1' }
}

/** The only effect offered by this synthetic application is saving a private equipment annotation. */
export async function reviewedNotes(t) {
  const records = new Map(),
    writes = []
  const server = createServer(async (req, res) => {
    res.setHeader('content-type', 'application/json')
    if (req.method === 'POST' && req.url === '/notes') {
      const body = []
      for await (const part of req) body.push(part)
      const item = JSON.parse(Buffer.concat(body))
      if (typeof item.parameters?.content?.note !== 'string') {
        res.writeHead(400).end('{}')
        return
      }
      writes.push(item.operationId)
      if (!records.has(item.operationId))
        records.set(item.operationId, {
          operationId: item.operationId,
          digest: item.digest,
          receipt: 'NOTE-' + item.operationId,
        })
      res.writeHead(201).end('{}')
    } else {
      const record = req.method === 'GET' && records.get(req.url.slice('/notes/'.length))
      res.writeHead(record ? 200 : 404).end(JSON.stringify(record || {}))
    }
  }).listen(0, '127.0.0.1')
  await once(server, 'listening')
  const endpoint = 'http://127.0.0.1:' + server.address().port + '/notes'
  const dir = await mkdtemp(join(tmpdir(), 'teloa-reviewed-notes-')),
    file = join(dir, 'reviews.json')
  t.after(async () => {
    server.closeAllConnections()
    await new Promise((done) => server.close(done))
    await rm(dir, { recursive: true, force: true })
  })
  const pkg = JSON.parse(inventoryPackage().document),
    { source, version } = pkg
  const ref = (name, r) => ({
    name,
    required: true,
    resource: { source, version, kind: r.kind, key: r.key },
  })
  const add = (kind, key, title, definition, dependencies = []) => {
    const r = { kind, key, title, description: title, source, version, definition, dependencies }
    pkg.resources.push(r)
    return r
  }
  const employee = add('employee-template', 'assistant', '设备记录员', {
    duties: '核对设备读数并留一条内部备注。',
    scope: '本团队的设备记录',
    needsModel: true,
  })
  const task = add('task-template', 'check', '设备核对', {
    objective: '核对设备读数',
    steps: ['核对编号'],
    deliverables: ['读数报告'],
  })
  add(
    'plan',
    'record-check',
    '处理设备读数',
    {
      trigger: 'record-changed',
      employee: 'worker',
      template: 'work',
      filters: [],
      rounds: { kind: 'event' },
    },
    [
      ref('worker', employee),
      ref('work', task),
      ref(
        'record',
        pkg.resources.find((r) => r.kind === 'record-type'),
      ),
    ],
  )
  const app = add('application', 'private-notes', '内部记录册', {
    transport: 'http',
    authentication: 'none',
    tools: [
      { key: 'note', title: '留备注', action: 'write', lookup: 'find' },
      { key: 'find', title: '查回执', action: 'read' },
    ],
  })
  const action = add(
    'business-action',
    'add-note',
    '登记设备内部备注',
    {
      application: 'book',
      tool: 'note',
      confirmation: 'per-call',
      reviewer: 'delegated-with-mandate',
      parameters: [{ key: 'note', title: '备注', type: 'text', required: true }],
    },
    [ref('book', app)],
  )
  const pair = generateKeyPairSync('ed25519'),
    publicKey = pair.publicKey.export({ type: 'spki', format: 'pem' })
  const entry = {
    id: randomUUID(),
    applicationDigest: sha256(canonicalJson(app)),
    actionDigest: sha256(canonicalJson(action)),
    tool: 'note',
    endpoint,
    effect: 'reversible-annotation',
    basis: '已复核该版设备备注应用，只保存此设备的内部文字。',
    validUntil: new Date(Date.now() + 86400000).toISOString(),
  }
  async function signed(revision, entries, output = file) {
    const bytes = Buffer.from(
      JSON.stringify({ format: 'teloa.reviewed-application-tools/v1', revision, entries }),
    )
    await writeFile(output, bytes)
    await writeFile(output + '.sig', sign(null, bytes, pair.privateKey))
    return output
  }
  await signed(1, [entry])
  return {
    source: { kind: 'file', document: JSON.stringify(pkg) },
    file,
    publicKey,
    entry,
    signed,
    endpoint,
    writes: (id) => writes.filter((item) => item === id).length,
    receipt: (id) => records.get(id)?.receipt,
  }
}
