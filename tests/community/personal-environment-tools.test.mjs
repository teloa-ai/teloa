import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { once } from 'node:events'
import { mkdir, readFile, realpath, writeFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import { join } from 'node:path'
import { test } from 'node:test'
import { TeloaNode } from '../../packages/teloa/node/lib/index.js'
import { createDshDriver } from '../../packages/teloa/node-dsh-adapter/lib/index.js'
import { protocolFixture } from './protocol-fixture.mjs'
import { until } from './compose-project.mjs'

import { answer } from './model-response.mjs'

test(
  'a private conversation edits disposable files in the selected environment; its side question has no tools',
  { timeout: 110000 },
  async (t) => {
    const f = await protocolFixture(t),
      { json } = f
    const root = await realpath(f.dir),
      directory = join(root, 'account'),
      project = join(directory, 'project'),
      scratch = join(directory, 'scratch')
    await mkdir(project, { recursive: true })
    const projectSkill = join(project, '.agents', 'skills', 'sample-inspection')
    await mkdir(projectSkill, { recursive: true })
    await writeFile(
      join(projectSkill, 'SKILL.md'),
      '---\nname: sample-inspection\ndescription: Read the synthetic stock card.\n---\nPrivate fixture instruction body.\n',
    )
    await mkdir(scratch)
    await writeFile(join(project, 'marker.txt'), 'temporary-project-marker')
    const ticket = randomUUID(),
      offered = [],
      observed = [],
      errors = []
    const shell = process.platform === 'win32' ? 'pwsh' : 'bash'
    const script = [
      { tool: 'read', args: { file_path: 'marker.txt' } },
      { tool: 'write', args: { file_path: '../scratch/report.txt', content: 'temporary report' } },
      { tool: 'read', args: { file_path: '../scratch/report.txt' } },
      {
        tool: 'edit',
        args: {
          file_path: '../scratch/report.txt',
          old_string: 'temporary report',
          new_string: 'checked report',
        },
      },
      {
        tool: 'edit',
        args: { file_path: 'missing-file.txt', old_string: 'absent', new_string: 'replacement' },
      },
      {
        tool: shell,
        args: {
          description: 'Check selected directory and child environment',
          command: `node -e "if (process.env.TELOA_TEAM_MODEL_KEY || process.env.DEEPSEEK_API_KEY) process.exit(7); console.log('scoped-shell',process.cwd())"`,
        },
      },
      { tool: 'teloa_capabilities', args: {} },
    ]
    let sideCalls = 0
    const provider = createServer(async (req, res) => {
      try {
        assert.ok(
          req.headers.authorization === 'Bearer ' + ticket,
          'expected the synthetic model credential',
        )
        const bytes = []
        for await (const p of req) bytes.push(p)
        const msg = JSON.parse(Buffer.concat(bytes).toString())
        const tools = (msg.tools ?? []).map((item) => item.function.name)
        const side = msg.messages.some(
          (m) =>
            m.role === 'system' &&
            JSON.stringify(m.content).includes('Answer the private question'),
        )
        if (side) {
          assert.ok(JSON.stringify(msg.messages).includes('Explain the selected passage.'))
          assert.deepEqual(tools, [])
          sideCalls++
          return answer(res, msg.model, 'Only explained the selected text.')
        }
        if (!tools.length) return answer(res, msg.model, 'Temporary project check')
        offered.push(tools)
        const done = msg.messages.filter((m) => m.role === 'tool')
        if (done.length) observed.push(JSON.stringify(done.at(-1).content))
        answer(res, msg.model, script[done.length] ?? 'Environment check completed.')
      } catch (e) {
        errors.push(e.message)
        res.writeHead(400)
        res.end()
      }
    })
    provider.listen(0, '127.0.0.1')
    await once(provider, 'listening')
    t.after(async () => {
      provider.closeAllConnections()
      await new Promise((resolve) => provider.close(resolve))
    })
    const credential = await json('POST', '/api/credentials', {
      name: '合成工具验收模型',
      value: ticket,
    })
    const model = await json('POST', '/api/accounts', {
      teamId: null,
      name: '工具验收',
      kind: 'model',
      settings: {
        provider: 'openai-compatible',
        model: 'environment-fixture',
        url: 'http://127.0.0.1:' + provider.address().port + '/v1',
        secret: { mode: 'platform', credentialId: credential.id },
      },
    })
    const old = await json('GET', '/api/settings/models')
    await json('PUT', '/api/settings/models', {
      expectedRevision: old.revision,
      preferences: { ...old.preferences, primaryId: model.id, suggestions: false },
    })
    const driver = createDshDriver({
      home: join(root, 'engine'),
      workspace: directory,
      modelKey: async () => '',
    })
    const peer = new TeloaNode(f.journal, f.pairing, driver, undefined, {
      directory,
      kind: 'computer',
      name: '测试电脑',
      platformHost: false,
    })
    const ready = Promise.withResolvers(),
      connected = peer.connect(f.endpoint, ready.resolve)
    f.closePeers(async () => {
      await peer.stop()
      await connected.catch(() => {})
    })
    await ready.promise
    const conversation = await json('POST', '/conversations/assistant')
    const path = '/conversations/' + conversation.id,
      env = f.pairing.binding.environmentId
    const initial = await until(
      () => json('GET', path + '/context'),
      (ctx) => ctx.environments.some((e) => e.id === env && e.profile),
      'published computer',
    )
    await json('POST', path + '/context', {
      requestId: randomUUID(),
      expectedRevision: initial.revision,
      change: { kind: 'directory', environmentId: env, path: project },
    })
    const input = {
      requestId: randomUUID(),
      text: 'Check the temporary project marker and prepare the test report.',
    }
    const run = await json('POST', path + '/messages', input)
    const completed = await until(
      () => json('GET', path + '/messages'),
      (data) => data.messages.some((m) => m.id === run.replyMessageId),
      'assistant finishes its actual tools',
    )
    const reply = completed.messages.find((m) => m.id === run.replyMessageId)
    assert.equal(reply.body, 'Environment check completed.')
    const source = completed.messages.find((m) => m.id === run.inputMessageId)
    const receipts = await json(
      'GET',
      path +
        '/tool-activity?' +
        new URLSearchParams({ from: source.cursor, through: source.cursor }),
    )
    assert.equal(receipts.conversationId, conversation.id)
    assert.equal(receipts.next, null)
    assert.ok(
      receipts.items.every(
        (row) => row.messageId === source.id && row.executionId === run.executionId,
      ),
    )
    assert.deepEqual(
      receipts.items.map(({ call }) => [call.name, call.state]),
      [
        ['read', 'succeeded'],
        ['write', 'succeeded'],
        ['read', 'succeeded'],
        ['edit', 'succeeded'],
        ['edit', 'failed'],
        [shell, 'succeeded'],
        ['teloa_capabilities', 'succeeded'],
      ],
    )
    const metadata = JSON.stringify(receipts)
    for (const privateValue of [
      ticket,
      project,
      'temporary-project-marker',
      'scoped-shell',
      'report.txt',
      'missing-file.txt',
    ])
      assert.equal(metadata.includes(privateValue), false)
    assert.deepEqual(reply.workingFiles, {
      environmentId: env,
      directory: project,
      paths: [join(scratch, 'report.txt')],
    })
    assert.equal(
      completed.messages.find((m) => m.id === run.inputMessageId).workingFiles,
      undefined,
    )
    assert.equal((await json('GET', path + '/files')).items.length, 0)
    assert.deepEqual(errors, [])
    assert.equal(offered.length, script.length + 1)
    for (const names of offered) {
      for (const name of ['read', 'read_image', 'glob', 'grep', 'write', 'edit', shell])
        assert.ok(names.includes(name), name)
      assert.ok(!names.some((name) => name.startsWith('teloa_material_')))
    }
    assert.match(observed[0], /temporary-project-marker/)
    assert.match(observed[2], /temporary report/)
    assert.match(observed[4], /missing-file\.txt|not found|ENOENT|does not exist/i)
    assert.ok(observed[5].includes('scoped-shell') && observed[5].includes(project), observed[5])
    const catalog = JSON.parse(JSON.parse(observed[6]))
    assert.deepEqual(
      catalog.skills.find((skill) => skill.name === 'sample-inspection'),
      {
        name: 'sample-inspection',
        description: 'Read the synthetic stock card.',
      },
    )
    assert.ok(Array.isArray(catalog.connections))
    assert.ok(Number.isFinite(Date.parse(catalog.observedAt)))
    assert.ok(!JSON.stringify(catalog).includes(project))
    assert.ok(!JSON.stringify(catalog).includes('Private fixture instruction body.'))
    assert.equal(await readFile(join(scratch, 'report.txt'), 'utf8'), 'checked report')
    const repeat = await json('POST', path + '/messages', input)
    assert.equal(repeat.executionId, run.executionId)
    const side = await json('POST', path + '/side-chats', {
      requestId: randomUUID(),
      source: { kind: 'message', messageId: run.inputMessageId },
      quote: 'temporary project marker',
    })
    const thread = path + '/side-chats/' + side.id
    await json('POST', thread + '/questions', {
      requestId: randomUUID(),
      text: 'Explain the selected passage.',
    })
    const history = await until(
      () => json('GET', thread),
      (v) => v.latest?.state === 'completed',
      'side response',
    )
    assert.ok(JSON.stringify(history).includes('Only explained the selected text.'))
    assert.equal(sideCalls, 1)
    assert.equal(offered.length, script.length + 1)
    assert.deepEqual(errors, [])
    assert.equal(await readFile(join(scratch, 'report.txt'), 'utf8'), 'checked report')
  },
)
