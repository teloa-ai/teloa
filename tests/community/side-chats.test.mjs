import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { test } from 'node:test'
import { parseFileInfo } from '../../packages/teloa/protocol/lib/node/index.js'
import { pairedEnvironments } from './conversation-environment-fixture.mjs'
import { until } from './compose-project.mjs'

test(
  'the original conversation can keep working while a private question runs; only the returned excerpt reaches its next turn',
  { timeout: 70000 },
  async (t) => {
    const release = Promise.withResolvers(),
      questions = []
    const f = await pairedEnvironments(
      t,
      async (turn) => {
        if (turn.text.includes('original question')) await release.promise
        return 'main answer'
      },
      async (turn, name) => {
        assert.equal(name, 'personal')
        for (const k of ['workspace', 'nativeSessionId', 'sharedFiles', 'materials'])
          assert.ok(!(k in turn))
        questions.push(JSON.parse(turn.text))
        return 'Approved selection. Private remainder.'
      },
    )
    const { json, api, root, personal, container, ctx } = f
    try {
      const main = await json('POST', root + '/messages', {
        requestId: randomUUID(),
        text: 'original question; quoted passage; unselected private text',
      })
      const list = root + '/side-chats'
      const source = {
        requestId: randomUUID(),
        source: { kind: 'message', messageId: main.inputMessageId },
        quote: 'quoted passage',
      }
      const opened = await json('POST', list, source),
        thread = list + '/' + opened.id
      assert.equal(opened.environmentId, personal.id)
      assert.equal((await json('POST', list, source)).id, opened.id)
      assert.equal((await api('POST', list, { ...source, quote: 'original' })).status, 409)
      assert.equal(
        (
          await api('POST', list, {
            ...source,
            requestId: randomUUID(),
            quote: 'not in the source',
          })
        ).status,
        409,
      )
      const ask = { requestId: randomUUID(), text: 'What does it say?' }
      const sent = await json('POST', thread + '/questions', ask)
      assert.equal((await json('POST', thread + '/questions', ask)).executionId, sent.executionId)
      const h = await until(
        () => json('GET', thread),
        (r) => r.latest?.state === 'completed',
        'private reply',
      )
      assert.deepEqual(questions, [{ excerpt: 'quoted passage', history: [], question: ask.text }])
      assert.deepEqual(
        h.messages.map((x) => x.body),
        [ask.text, 'Approved selection. Private remainder.'],
      )
      assert.notEqual((await json('GET', '/executions/' + main.executionId)).state, 'completed')
      assert.equal((await json('GET', root + '/messages')).messages.length, 1)
      assert.ok(
        !(await json('GET', '/conversations')).conversations.some((x) => x.id === opened.id),
      )
      for (const sub of ['/messages', '/context', '/work', '/files', '/model-usage'])
        assert.equal((await api('GET', '/conversations/' + opened.id + sub)).status, 404, sub)
      assert.equal(
        (
          await api('POST', '/conversations/' + opened.id + '/messages', {
            requestId: randomUUID(),
            text: 'main dispatch',
          })
        ).status,
        404,
      )
      assert.equal(
        (await api('POST', '/workbench/subscriptions', { conversations: [opened.id] })).status,
        404,
      )
      const other = await json('POST', '/conversations', {})
      assert.equal(
        (await api('GET', '/conversations/' + other.id + '/side-chats/' + opened.id)).status,
        404,
      )
      assert.equal((await api('GET', thread, undefined, '')).status, 401)
      const again = await json('POST', thread + '/questions', {
        requestId: randomUUID(),
        text: 'One more?',
      })
      await until(
        () => json('GET', thread),
        (r) => r.latest?.id === again.executionId && r.latest.state === 'completed',
        'separate second round',
      )
      assert.deepEqual(questions[1].history, [
        { role: 'user', text: ask.text },
        { role: 'assistant', text: h.messages[1].body },
      ])
      assert.equal(
        (
          await ctx.database.pool.query(
            'SELECT count(*)::int n FROM assistant_context_sources WHERE execution_id=$1',
            [sent.executionId],
          )
        ).rows[0].n,
        0,
      )
      assert.equal(
        (
          await ctx.database.pool.query(
            'SELECT count(*)::int n FROM work_operations WHERE execution_id=$1',
            [sent.executionId],
          )
        ).rows[0].n,
        0,
      )
      release.resolve()
      await until(
        () => json('GET', '/executions/' + main.executionId),
        (r) => r.state === 'completed',
        'main finishes independently',
      )
      const bringing = {
        requestId: randomUUID(),
        messageId: h.messages[1].id,
        text: 'Approved selection.',
      }
      assert.equal(
        (await api('POST', thread + '/return', { ...bringing, text: 'absent' })).status,
        409,
      )
      const [first, retry] = await Promise.all([
        json('POST', thread + '/return', bringing),
        json('POST', thread + '/return', bringing),
      ])
      assert.equal(first.messageId, retry.messageId)
      assert.equal(
        (await api('POST', thread + '/return', { ...bringing, text: 'Private remainder.' })).status,
        409,
      )
      assert.deepEqual(
        (await json('GET', root + '/messages')).messages.map((x) => x.body),
        [
          'original question; quoted passage; unselected private text',
          'main answer',
          'Approved selection.',
        ],
      )
      const main2 = await json('POST', root + '/messages', {
        requestId: randomUUID(),
        text: 'continue',
      })
      await until(
        () => json('GET', '/executions/' + main2.executionId),
        (r) => r.state === 'completed',
        'main reads selected excerpt',
      )
      assert.match(f.turns.at(-1).text, /Approved selection\./)
      assert.doesNotMatch(f.turns.at(-1).text, /Private remainder|One more\?/)
      await json('POST', root + '/context', {
        requestId: randomUUID(),
        expectedRevision: 0,
        change: { kind: 'environment', environmentId: container.id },
      })
      await personal.stop()
      assert.equal((await json('GET', list)).chats[0].id, opened.id)
      assert.equal((await json('GET', thread)).messages.length, 4)
      assert.equal((await json('POST', thread + '/questions', ask)).executionId, sent.executionId)
      assert.equal(
        (await api('POST', thread + '/questions', { requestId: randomUUID(), text: 'resume' }))
          .status,
        503,
      )
      const res = await api('POST', '/api/session/login', { password: 'synthetic owner' }, '')
      assert.equal(res.status, 200)
      const logged = await api(
        'GET',
        thread,
        undefined,
        res.headers.get('set-cookie').split(';')[0],
      )
      assert.equal((await logged.json()).messages[1].body, h.messages[1].body)
    } finally {
      release.resolve()
    }
  },
)

test(
  'file questions confirm the exact version and bytes on the pinned Node; revocation hides the saved excerpt',
  { timeout: 65000 },
  async (t) => {
    const { root, personal, container, json, api } = await pairedEnvironments(
      t,
      undefined,
      async () => 'file answer',
    )
    const file = join(personal.directory, 'example.md'),
      prefix = '不应传递\n',
      quote = '两行🙂\n可选段'
    await writeFile(file, prefix + quote + '\nprivate suffix')
    const view = await api(
        'GET',
        '/api/environments/' + personal.id + '/file?' + new URLSearchParams({ path: file }),
      ),
      info = parseFileInfo(view.headers.get('x-teloa-file-info'))
    await view.arrayBuffer()
    await json('POST', root + '/context', {
      requestId: randomUUID(),
      expectedRevision: 0,
      change: { kind: 'environment', environmentId: container.id },
    })
    const list = root + '/side-chats',
      source = {
        kind: 'file',
        environmentId: personal.id,
        path: info.path,
        version: info.version,
        offset: Buffer.byteLength(prefix),
      }
    const input = { requestId: randomUUID(), source, quote },
      opened = await json('POST', list, input)
    assert.equal(opened.environmentId, personal.id)
    assert.equal(
      (
        await api('POST', list, {
          ...input,
          requestId: randomUUID(),
          source: { ...source, offset: 0 },
        })
      ).status,
      409,
    )
    await writeFile(file, 'now replaced')
    assert.notEqual((await api('POST', list, { ...input, requestId: randomUUID() })).status, 200)
    await personal.stop()
    assert.equal((await json('POST', list, input)).id, opened.id)
    assert.equal((await json('GET', list + '/' + opened.id)).chat.quote, quote)
    await json('DELETE', '/api/nodes/' + personal.nodeId)
    assert.equal((await api('GET', list + '/' + opened.id)).status, 404)
    assert.deepEqual((await json('GET', list)).chats, [])
    assert.equal((await api('POST', list, input)).status, 404)
  },
)

test(
  'a Node that implements only normal chat never receives a private question',
  { timeout: 65000 },
  async (t) => {
    const { root, api, json, turns } = await pairedEnvironments(t)
    const main = await json('POST', root + '/messages', {
      requestId: randomUUID(),
      text: 'initial selected text',
    })
    const list = root + '/side-chats'
    const chat = await json('POST', list, {
      requestId: randomUUID(),
      source: { kind: 'message', messageId: main.inputMessageId },
      quote: 'selected',
    })
    const no = await api('POST', list + '/' + chat.id + '/questions', {
      requestId: randomUUID(),
      text: 'only here',
    })
    assert.equal(no.status, 409)
    assert.equal((await no.json()).error, 'node_question_capability_required')
    assert.deepEqual((await json('GET', list + '/' + chat.id)).messages, [])
    assert.ok(!JSON.stringify(turns).includes('only here'))
  },
)

test(
  'large question history crosses the file channel without repeating a turn or copying the main transcript',
  { timeout: 70000 },
  async (t) => {
    const inputs = [],
      body = '界'.repeat(4000)
    const { root, json, ctx, api } = await pairedEnvironments(t, undefined, async (turn) => {
      inputs.push(JSON.parse(turn.text))
      return '回答' + body
    })
    const main = await json('POST', root + '/messages', {
      requestId: randomUUID(),
      text: 'Visible source and private context',
    })
    const list = root + '/side-chats',
      chat = await json('POST', list, {
        requestId: randomUUID(),
        source: { kind: 'message', messageId: main.inputMessageId },
        quote: 'Visible source',
      })
    const thread = list + '/' + chat.id
    for (let i = 0; i < 5; i++) {
      const req = { requestId: randomUUID(), text: 'Q' + i + body }
      const run = await json('POST', thread + '/questions', req)
      await until(
        () => json('GET', thread),
        (h) => h.latest?.id === run.executionId && h.latest.state === 'completed',
        'large private reply',
      )
      assert.equal((await json('POST', thread + '/questions', req)).executionId, run.executionId)
    }
    assert.equal(inputs.length, 5)
    assert.equal(inputs[4].history.length, 8)
    assert.ok(!JSON.stringify(inputs).includes('private context'))
    const { rows } = await ctx.database.pool.query(
      `SELECT c.payload AS cmd FROM execution_commands c JOIN executions e ON e.id=c.execution_id WHERE e.conversation_id=$1`,
      [chat.id],
    )
    assert.ok(rows.some((r) => r.cmd.questionOnly && r.cmd.action.kind === 'startWithFile'))
    assert.ok(!JSON.stringify(rows).includes('private context'))
    assert.equal((await api('GET', thread + '?before=not-a-position')).status, 400)
    const h = await json('GET', thread)
    const older = await json('GET', thread + '?before=' + h.messages[5].cursor)
    assert.deepEqual(
      older.messages.map((x) => x.id),
      h.messages.slice(0, 5).map((x) => x.id),
    )
    assert.equal((await json('GET', root + '/messages')).messages.length, 2)
  },
)
