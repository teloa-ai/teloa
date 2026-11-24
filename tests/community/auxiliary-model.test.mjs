import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { textProvider } from './auxiliary-fixture.mjs'
import { test } from 'node:test'
import { TeloaNode } from '../../packages/teloa/node/lib/index.js'
import { protocolFixture } from './protocol-fixture.mjs'
import { until } from './compose-project.mjs'
import { recordTeam } from './business-fixture.mjs'

test(
  'offline Node conversation titles and composer suggestions use the platform account, retry an individual request and retain deduplicated usage',
  { timeout: 90000 },
  async (t) => {
    const { ctx, json, api, journal, pairing, endpoint, closePeers } = await protocolFixture(t)
    const node = new TeloaNode(journal, pairing, async () => '这是一条供核对的合成回复。')
    const stop = new AbortController(),
      ready = Promise.withResolvers(),
      connection = node.connect(endpoint, ready.resolve, stop.signal)
    void connection.catch(() => {})
    closePeers(async () => {
      stop.abort()
      await connection.catch(() => {})
      await node.stop()
    })
    await ready.promise
    const convo = await json('POST', '/conversations/assistant'),
      path = '/conversations/' + convo.id
    await json('POST', path + '/messages', { requestId: randomUUID(), text: '今天核对测试计划。' })
    const result = await until(
      () => json('GET', path + '/messages'),
      (r) => r.latestExecution?.state === 'completed',
      'two confirmed messages',
    )
    stop.abort()
    await connection.catch(() => {})
    await node.stop()
    await until(
      async () => ctx.nodes.online(pairing.binding.nodeId),
      (online) => !online,
      'paired Node offline',
    )
    const provider = await textProvider(t, (req, n) =>
      n === 1
        ? { code: 429, payload: { error: 'temporary' } }
        : {
            text: req.body.messages[0].content.startsWith('Suggest')
              ? '["核对下一项"]'
              : '测试计划核对',
          },
    )
    const key = await json('POST', '/api/credentials', {
      name: '合成模型凭据',
      value: 'synthetic-platform-only',
    })
    const account = async (name, secret, teamId = null) =>
      json('POST', '/api/accounts', {
        name,
        teamId,
        kind: 'model',
        settings: {
          provider: 'openai-compatible',
          model: 'requested-synthetic',
          url: provider.url,
          secret,
        },
      })
    const primary = await account('工作空间模型', { mode: 'platform', credentialId: key.id }),
      onlyNode = await account('设备模型', { mode: 'environment', variable: 'SYNTHETIC_NODE_KEY' })
    const team = await recordTeam(json, '单团队模型'),
      localOnly = await account('团队模型', { mode: 'none' }, team.id)
    const prefs = {
      primaryId: primary.id,
      auxiliaryId: null,
      backoff: { maxRetries: 1, initialDelayMs: 120, maxDelayMs: 250 },
      suggestions: true,
    }
    const configured = await json('PUT', '/api/settings/models', {
      expectedRevision: 0,
      preferences: prefs,
    })
    assert.ok(configured.choices.some((row) => row.id === primary.id))
    assert.ok(!configured.choices.some((row) => row.id === localOnly.id))
    assert.equal(
      (
        await api('PUT', '/api/settings/models', {
          expectedRevision: 1,
          preferences: { ...prefs, auxiliaryId: localOnly.id },
        })
      ).status,
      422,
    )
    const send = (purpose, anchor) => ({ purpose, anchor, requestId: randomUUID() })
    const title = send('title', result.messages[0].id),
      next = send('suggestions', result.messages[1].id)
    const write = async (p) => json('POST', path + '/assistance', p)
    // PostgreSQL rolls back the publication and meter update together. A sequence survives
    // the rollback so only the first two writes of the received title fail.
    await ctx.database.pool.query(`CREATE SEQUENCE receipt_commit_attempt;
      CREATE FUNCTION interrupt_title_receipt() RETURNS trigger LANGUAGE plpgsql AS $$
      DECLARE ordinal bigint;
      BEGIN
        ordinal := nextval('receipt_commit_attempt');
        IF ordinal=1 THEN RAISE EXCEPTION 'synthetic deadlock' USING ERRCODE='40P01'; END IF;
        IF ordinal=2 THEN RAISE EXCEPTION 'synthetic serialization conflict' USING ERRCODE='40001'; END IF;
        RETURN NEW;
      END $$;
      CREATE TRIGGER interrupt_title BEFORE UPDATE OF status ON auxiliary_jobs
        FOR EACH ROW WHEN (OLD.status='running' AND NEW.status='completed' AND NEW.purpose='title')
        EXECUTE FUNCTION interrupt_title_receipt();`)
    const job = await write(title)
    const state = async (p, id) =>
      until(
        () => json('GET', path + '/assistance/' + p + '/' + id),
        (r) => ['completed', 'failed', 'needs-review'].includes(r.status),
        'auxiliary ' + p,
      )
    assert.equal((await state('title', job.id)).status, 'completed')
    assert.equal(
      (await ctx.database.pool.query('SELECT last_value::int AS count FROM receipt_commit_attempt'))
        .rows[0].count,
      3,
    )
    assert.equal((await write(title)).id, job.id)
    assert.equal((await write({ ...title, requestId: randomUUID() })).id, job.id)
    assert.equal(
      (await json('GET', '/conversations')).conversations.find((c) => c.id === convo.id).title,
      '测试计划核对',
    )
    const suggestion = await write(next)
    assert.equal((await state('suggestions', suggestion.id)).status, 'completed')
    assert.deepEqual((await json('GET', path + '/messages')).suggestions, ['核对下一项'])
    assert.equal(provider.requests.length, 3)
    assert.ok(
      provider.requests.every(
        (r) =>
          r.auth === 'Bearer synthetic-platform-only' &&
          r.path === '/v1/chat/completions' &&
          !r.body.tools,
      ),
    )
    assert.ok(!provider.requests[0].body.messages[1].content.includes(result.messages[1].body))
    assert.equal(new Set(provider.requests.map((r) => r.id)).size, 3)
    const { attempts } = await json('GET', path + '/model-usage')
    assert.equal(attempts.length, 3)
    assert.equal(attempts.filter((a) => a.usage === null).length, 1)
    assert.equal(attempts.find((a) => a.status === 'ok').usage.cacheRead, 4)
    const final = provider.requests.at(-1)
    const receipt = {
      outcome: 'ok',
      text: '["核对下一项"]',
      actualModel: 'served-synthetic',
      usage: { input: 25, output: 6, cacheRead: 4 },
      billed: null,
    }
    await ctx.database.transaction((c) =>
      ctx.auxiliaryModels.settle(c, suggestion.id, final.id, receipt),
    )
    assert.equal((await json('GET', path + '/model-usage')).attempts.length, 3)
    await assert.rejects(
      ctx.database.transaction((c) =>
        ctx.auxiliaryModels.settle(c, suggestion.id, final.id, { ...receipt, text: 'different' }),
      ),
      /model_receipt_changed/,
    )
    const costs = await ctx.database.pool.query(
      'SELECT count(*)::int AS calls,count(*) FILTER (WHERE billed IS NULL AND estimated_cost IS NULL)::int AS unknown FROM work_model_meter',
    )
    assert.deepEqual(costs.rows[0], { calls: 3, unknown: 3 })
    await json('PUT', '/api/settings/models', {
      expectedRevision: 1,
      preferences: { ...prefs, auxiliaryId: onlyNode.id, suggestions: false },
    })
    assert.ok(!(await json('GET', path + '/messages')).suggestions)
    assert.equal(
      (await api('POST', path + '/assistance', { ...next, requestId: randomUUID() })).status,
      409,
    )
    const other = await json('POST', '/conversations')
    // This is an existing, confirmed owner message, as when the Node that produced the conversation is offline.
    const sample = randomUUID()
    await ctx.database.pool.query(
      "INSERT INTO conversation_messages(id,conversation_id,role,body)VALUES($1,$2,'user','合成历史')",
      [sample, other.id],
    )
    const root = '/conversations/' + other.id + '/assistance'
    const unavailable = await json('POST', root, send('title', sample))
    const failed = await until(
      () => json('GET', root + '/title/' + unavailable.id),
      (r) => r.status === 'failed',
      'environment-only key rejected before send',
    )
    assert.equal(failed.reason, 'model_credential_only_on_node')
    assert.equal(provider.requests.length, 3)
    assert.deepEqual(
      (await json('GET', '/conversations/' + other.id + '/model-usage')).attempts,
      [],
    )
  },
)

test(
  'a sent model request with a lost response waits for reconciliation and an independently verified receipt can still be applied once',
  { timeout: 60000 },
  async (t) => {
    const { ctx, json } = await protocolFixture(t, { pairAssistant: false })
    const provider = await textProvider(t, () => ({ disconnect: true }))
    const model = await json('POST', '/api/accounts', {
      name: '费用核对',
      teamId: null,
      kind: 'model',
      settings: {
        provider: 'openai-compatible',
        model: 'unknown-receipt',
        url: provider.url,
        secret: { mode: 'none' },
        price: { currency: 'USD', inputMicrosPerMillion: 1000000, outputMicrosPerMillion: 2000000 },
      },
    })
    const { id } = await json('POST', '/conversations'),
      anchor = randomUUID(),
      path = '/conversations/' + id + '/assistance'
    await ctx.database.pool.query(
      "INSERT INTO conversation_messages(id,conversation_id,role,body)VALUES($1,$2,'user','一条合成消息')",
      [anchor, id],
    )
    await json('PUT', '/api/settings/models', {
      expectedRevision: 0,
      preferences: {
        primaryId: model.id,
        auxiliaryId: null,
        suggestions: false,
        backoff: { maxRetries: 3, initialDelayMs: 100, maxDelayMs: 100 },
      },
    })
    const call = { requestId: randomUUID(), anchor, purpose: 'title' }
    const job = await json('POST', path, call)
    const state = () => json('GET', path + '/title/' + job.id)
    await until(
      state,
      (v) => v.status === 'needs-review',
      'lost model response held for reconciliation',
    )
    const again = await json('POST', path, { ...call, requestId: randomUUID() })
    assert.equal(again.id, job.id)
    await ctx.auxiliaryModels.recover()
    const usage = '/conversations/' + id + '/model-usage',
      before = await json('GET', usage)
    assert.equal(before.attempts.length, 1)
    assert.equal(before.attempts[0].billed, null)
    assert.equal(provider.requests.length, 1)
    const settled = {
      outcome: 'ok',
      text: '核对后的标题',
      actualModel: 'verified-model',
      usage: { input: 5, output: 2 },
      billed: { currency: 'USD', micros: 7 },
    }
    await ctx.database.transaction((c) =>
      ctx.auxiliaryModels.settle(c, job.id, before.attempts[0].id, settled),
    )
    await ctx.database.transaction((c) =>
      ctx.auxiliaryModels.settle(c, job.id, before.attempts[0].id, settled),
    )
    assert.equal((await state()).status, 'completed')
    const [after] = (await json('GET', usage)).attempts
    assert.deepEqual(after.estimated, { currency: 'USD', micros: 9 })
    assert.deepEqual(after.billed, settled.billed)
    assert.equal(provider.requests.length, 1)
  },
)
