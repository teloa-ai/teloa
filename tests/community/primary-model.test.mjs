import assert from 'node:assert/strict'
import { generateKeyPairSync, randomUUID } from 'node:crypto'
import { once } from 'node:events'
import { createServer } from 'node:http'
import { join } from 'node:path'
import { test } from 'node:test'
import { TeloaNode, listenForPlatform } from '../../packages/teloa/node/lib/index.js'
import { createDshDriver } from '../../packages/teloa/node-dsh-adapter/lib/index.js'
import {
  canonicalJson,
  chatCapability,
  checkRequestProof,
  contentDigest,
  openScopedInput,
  personalModelCapability,
  personalModelInput,
  requestProof,
  scopedKey,
  sha256,
} from '../../packages/teloa/protocol/lib/node/index.js'
import { activateTeamEmployee, recordTeam } from './business-fixture.mjs'
import { until } from './compose-project.mjs'
import { protocolFixture } from './protocol-fixture.mjs'
import { openPeer } from './scripted-node.mjs'

const none = { mode: 'none' }
function account(json, name, secret, url = 'http://127.0.0.1:9/v1', teamId = null) {
  return json('POST', '/api/accounts', {
    name,
    kind: 'model',
    teamId,
    settings: { provider: 'openai-compatible', model: name, url, secret },
  })
}
async function select(json, primary, auxiliary) {
  const prev = await json('GET', '/api/settings/models')
  return json('PUT', '/api/settings/models', {
    expectedRevision: prev.revision,
    preferences: {
      ...prev.preferences,
      primaryId: primary,
      auxiliaryId: auxiliary,
      suggestions: false,
    },
  })
}
function responseStream(res, model) {
  const chunk = { id: randomUUID(), object: 'chat.completion.chunk', created: 1, model }
  res.writeHead(200, { 'content-type': 'text/event-stream' })
  const write = (value) => res.write('data: ' + JSON.stringify({ ...chunk, ...value }) + '\n\n')
  write({
    choices: [
      { index: 0, delta: { role: 'assistant', content: 'Reply ' + model }, finish_reason: null },
    ],
  })
  write({ choices: [{ index: 0, delta: {}, finish_reason: 'stop' }] })
  write({ choices: [], usage: { prompt_tokens: 11, completion_tokens: 2, total_tokens: 13 } })
  res.end('data: [DONE]\n\n')
}

for (const direction of ['connect', 'listen']) {
  test(
    'the assistant holds its admitted model across configuration changes with Node ' + direction,
    { timeout: 90000 },
    checkSelectedModel(direction),
  )
}

function checkSelectedModel(direction) {
  return async (t) => {
    const { ctx, json, dir, journal, pairing, endpoint, closePeers } = await protocolFixture(t)
    const first = Promise.withResolvers(),
      release = Promise.withResolvers(),
      calls = []
    const key = randomUUID(),
      deviceKey = randomUUID(),
      variable = 'TELOA_TEST_PRIVATE_MODEL_KEY'
    const prev = process.env[variable]
    process.env[variable] = deviceKey
    const provider = createServer(async (req, res) => {
      const chunks = []
      for await (const chunk of req) chunks.push(chunk)
      const input = JSON.parse(Buffer.concat(chunks).toString())
      const authorized =
        req.headers.authorization === 'Bearer ' + (input.model === 'model-a' ? key : deviceKey)
      calls.push({ model: input.model, authorized })
      if (!authorized || !input.stream) {
        res.writeHead(401).end()
        return
      }
      if (calls.length === 1) {
        first.resolve()
        await release.promise
      }
      responseStream(res, input.model)
    })
    provider.listen(0, '127.0.0.1')
    await once(provider, 'listening')
    const url = 'http://127.0.0.1:' + provider.address().port + '/v1'
    const stored = await json('POST', '/api/credentials', { name: '合成模型凭据', value: key })
    const a = await account(json, 'model-a', { mode: 'platform', credentialId: stored.id }, url)
    const b = await account(json, 'model-b', { mode: 'environment', variable }, url)
    const aux = await account(json, 'aux-node-only', {
      mode: 'environment',
      variable: 'TELOA_FIXTURE_UNUSED',
    })
    await select(json, a.id, aux.id)
    const driver = createDshDriver({
      home: join(dir, 'dsh-home'),
      workspace: dir,
      modelKey: () => {
        throw Error('unexpected bootstrap credential')
      },
    })
    const node = new TeloaNode(journal, pairing, driver),
      abort = new AbortController(),
      ready = Promise.withResolvers()
    let connected, listener
    closePeers(async () => {
      release.resolve()
      abort.abort()
      await connected?.catch(() => {})
      await node.stop()
      await listener?.close()
      provider.closeAllConnections()
      await new Promise((done) => provider.close(done))
      if (prev === undefined) delete process.env[variable]
      else process.env[variable] = prev
    })
    if (direction === 'connect') {
      connected = node.connect(endpoint, ready.resolve, abort.signal)
      void connected.catch(() => {})
    } else {
      listener = await listenForPlatform(node, new URL('ws://127.0.0.1:0/node/control'), {
        onReady: ready.resolve,
      })
      await json('PUT', '/api/nodes/' + pairing.binding.nodeId + '/connection', {
        endpoint: listener.endpoint.href,
      })
    }
    await ready.promise
    assert.equal(ctx.nodes.modelCapabilities(pairing.binding.nodeId).modelProviders, true)
    const conversation = await json('POST', '/conversations/assistant'),
      root = '/conversations/' + conversation.id + '/messages'
    const submit = (text) => json('POST', root, { requestId: randomUUID(), text })
    const run = await submit('First synthetic request.')
    await first.promise
    const queued = await submit('Second synthetic request; same conversation.')
    assert.equal(queued.modelAccountId, a.id)
    await select(json, b.id, aux.id)
    release.resolve()
    await until(
      () => json('GET', '/executions/' + queued.executionId),
      (r) => r.state === 'completed',
      'queued turn completes on original model',
    )
    assert.equal((await json('GET', '/executions/' + run.executionId)).modelAccountId, a.id)
    const next = await submit('Third synthetic request after changing the model.')
    assert.equal(next.modelAccountId, b.id)
    const messages = await until(
      () => json('GET', root),
      (r) => r.latestExecution?.state === 'completed',
      'next turn uses device credential',
    )
    assert.deepEqual(
      messages.messages.filter((x) => x.role === 'assistant').map((x) => x.body),
      ['Reply model-a', 'Reply model-a', 'Reply model-b'],
    )
    assert.deepEqual(calls, [
      { model: 'model-a', authorized: true },
      { model: 'model-a', authorized: true },
      { model: 'model-b', authorized: true },
    ])
    const commandRows = await ctx.database.pool.query('SELECT payload FROM execution_commands')
    for (const value of [key, deviceKey, variable, url])
      assert.ok(!JSON.stringify(commandRows.rows).includes(value))
    delete process.env[variable]
    const fail = await submit('Synthetic request with a removed device credential.')
    const failed = await until(
      () => json('GET', '/executions/' + fail.executionId),
      (r) => r.state === 'failed',
      'no fallback when the device key is missing',
    )
    assert.equal(failed.reviewReason, 'model_credential_unavailable')
    assert.equal(calls.length, 3)
    const { attempts } = await json('GET', '/conversations/' + conversation.id + '/model-usage')
    assert.deepEqual(
      attempts.map((a) => [a.executionId, a.purpose, a.providerModel, a.ordinal, a.usage]),
      [
        [next.executionId, 'assistant', 'model-b', 1, { input: 11, output: 2 }],
        [queued.executionId, 'assistant', 'model-a', 1, { input: 11, output: 2 }],
        [run.executionId, 'assistant', 'model-a', 1, { input: 11, output: 2 }],
      ],
    )
    const diagnostics = await json('GET', '/executions/' + next.executionId + '/model-diagnostics')
    assert.equal(diagnostics.phase, 'completed')
    assert.ok(diagnostics.engineSessionId)
    assert.ok(diagnostics.confirmedThrough >= 5)
    assert.equal(diagnostics.nodeId, pairing.binding.nodeId)
    assert.equal(diagnostics.latest.id, attempts[0].id)
    assert.equal(
      (await json('GET', '/executions/' + fail.executionId + '/model-diagnostics')).latest,
      null,
    )
    process.env[variable] = randomUUID()
    const refused = await submit('Synthetic request with an invalid test credential.')
    const denied = await until(
      () => json('GET', '/executions/' + refused.executionId),
      (r) => r.state === 'failed',
      'credential failure returns immediately',
    )
    assert.equal(denied.reviewReason, 'model_auth_rejected')
    assert.equal(
      (await json('GET', '/conversations/' + conversation.id + '/messages')).latestExecution.reason,
      'model_auth_rejected',
    )
    assert.equal(calls.length, 4)
    assert.equal(
      (await json('GET', '/executions/' + refused.executionId + '/model-diagnostics')).latest
        .status,
      'configuration-error',
    )
  }
}

test(
  'only the original live personal execution can claim its model, including after reconnect, credential rotation and revocation',
  { timeout: 60000 },
  async (t) => {
    const { json, api, base, endpoint, journal, pairing, closePeers } = await protocolFixture(t)
    const key = randomUUID(),
      rotated = randomUUID()
    const v = await json('POST', '/api/credentials', { name: '合成凭据', value: key }),
      a = await account(json, 'fixed', { mode: 'platform', credentialId: v.id }),
      b = await account(json, 'another', none)
    await select(json, a.id, b.id)
    const convo = await json('POST', '/conversations/assistant'),
      root = '/conversations/' + convo.id + '/messages',
      request = { requestId: randomUUID(), text: '合成会话' }
    let peer = await openPeer(endpoint, pairing, journal.key)
    closePeers(async () => peer.stop())
    const incompatible = await api('POST', root, request)
    assert.equal(incompatible.status, 409)
    assert.equal((await json('GET', root)).messages.length, 0)
    const connect = () =>
      openPeer(endpoint, pairing, journal.key, {
        capabilities: [chatCapability, personalModelCapability],
      })
    await peer.stop()
    peer = await connect()
    const accepted = await json('POST', root, request),
      command = await peer.receive('command')
    await peer.stop()
    await select(json, b.id, b.id)
    peer = await connect()
    const reconcile = await peer.receive('reconcile')
    assert.equal(reconcile.executionId, accepted.executionId)
    peer.send({
      type: 'snapshot',
      executionId: accepted.executionId,
      state: 'accepted',
      lastSeq: 0,
    })
    assert.deepEqual(await peer.receive('command'), command)
    assert.deepEqual((await json('POST', root, request)).modelAccountId, a.id)
    const path = '/node/executions/' + accepted.executionId + '/model'
    const keys = await scopedKey(),
      body = canonicalJson(keys.publicKey)
    function claim(signer, token = command.commandId) {
      const proof = requestProof(signer, token, 'POST', path, sha256(body))
      return fetch(base + path, {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-teloa-proof': proof },
        body,
      })
    }
    async function reveal() {
      const response = await claim(journal.key)
      assert.equal(response.status, 200)
      const reply = await response.json()
      assert.ok(
        checkRequestProof(
          pairing.platformKey,
          command.commandId,
          'RESPONSE',
          path,
          sha256(reply.sealed),
          reply.proof,
        ),
      )
      const data = await openScopedInput(keys.privateKey, personalModelInput, reply.sealed)
      assert.equal(data.accountId, a.id)
      assert.equal(data.executionId, accepted.executionId)
      return data.model.secret.value
    }
    assert.equal((await claim(generateKeyPairSync('ed25519').privateKey)).status, 403)
    assert.equal((await claim(journal.key, randomUUID())).status, 403)
    assert.equal(await reveal(), key)
    await json('POST', '/api/credentials/' + v.id + '/change', {
      action: 'rotate',
      version: 1,
      value: rotated,
    })
    assert.equal(await reveal(), rotated)
    await json('POST', '/api/credentials/' + v.id + '/change', { action: 'revoke', version: 2 })
    assert.equal((await claim(journal.key)).status, 403)
    await json('DELETE', '/api/nodes/' + pairing.binding.nodeId)
    assert.equal((await claim(journal.key)).status, 403)
  },
)

test(
  'an employee can inherit, override and return to the workspace model without substituting for a revoked explicit choice',
  { timeout: 60000 },
  async (t) => {
    const { json, api, ctx, endpoint, closePeers } = await protocolFixture(t, {
      pairAssistant: false,
    })
    const team = await recordTeam(json, '合成员工'),
      employee = await activateTeamEmployee(json, team, endpoint)
    closePeers(async () => employee.peer.stop())
    const owner = await json('GET', '/api/session'),
      a = await account(json, 'global-a', none),
      b = await account(json, 'global-b', none)
    await select(json, a.id, null)
    const teamRoot = '/api/teams/' + team.id,
      binding = teamRoot + '/resources/' + employee.employee.resourceId + '/bindings'
    const set = (reference) => json('PUT', binding, { type: 'model', reference })
    const inspect = async () =>
      (await json('GET', teamRoot + '/readiness')).resources.find(
        (r) => r.id === employee.employee.resourceId,
      )
    const actual = (fixed) =>
      ctx.database.transaction((c) =>
        ctx.teamAccess.employeeAccounts(c, owner, team.id, employee.employee.id, fixed),
      )
    const start = await inspect()
    assert.ok(start.bindings.model)
    await set(null)
    assert.equal((await inspect()).inheritedModelId, a.id)
    assert.equal((await actual()).modelId, a.id)
    await select(json, b.id, null)
    assert.equal((await actual()).modelId, b.id)
    assert.equal((await actual(a.id)).modelId, a.id)
    const credential = await json('POST', '/api/credentials', {
      name: '团队模型凭据',
      teamId: team.id,
      value: randomUUID(),
    })
    const chosen = await account(
      json,
      'employee-only',
      { mode: 'platform', credentialId: credential.id },
      undefined,
      team.id,
    )
    await set(chosen.id)
    assert.equal((await actual()).modelId, chosen.id)
    await json('POST', '/api/credentials/' + credential.id + '/change', {
      action: 'revoke',
      version: 1,
    })
    const stale = await inspect()
    assert.ok(stale.missing.includes('binding:model'))
    assert.equal(stale.inheritedModelId, undefined)
    assert.equal(stale.bindings.model, chosen.id)
    await assert.rejects(actual(), /account_unavailable/)
    await set(null)
    assert.equal((await actual()).modelId, b.id)
    assert.equal((await api('PUT', binding, { type: 'account', reference: null })).status, 400)
  },
)

test(
  'an inbound-only private assistant can use the owner’s selected account and memory; side questions receive only their approved excerpt',
  { timeout: 65000 },
  async (t) => {
    const { dir, journal, pairing, api, json, closePeers } = await protocolFixture(t)
    const synthetic = 'synthetic-sealed-configuration-'.repeat(1900)
    const key = await json('POST', '/api/credentials', {
      name: 'Test account for listening Node',
      value: synthetic,
    })
    const model = await account(json, 'sealed-listener-model', {
      mode: 'platform',
      credentialId: key.id,
    })
    await select(json, model.id, model.id)
    const memory = 'remembered private marker'
    await json('POST', '/api/memories/private/self', {
      requestId: randomUUID(),
      title: 'Private note',
      body: memory,
      evidence: [[{ kind: 'owner' }]],
    })
    const visits = []
    const hasModel = (turn) =>
      turn.model?.name === 'sealed-listener-model' &&
      turn.model.secret?.mode === 'value' &&
      turn.model.secret.value === synthetic
    const driver = async (turn) => {
      assert.ok(hasModel(turn), 'sealed configuration belongs to this execution')
      assert.ok(turn.text.includes(memory), 'authorized personal memory accompanies this main chat')
      visits.push('main')
      return 'Confirmed first answer'
    }
    driver.answerQuestion = async (turn) => {
      assert.ok(hasModel(turn))
      assert.deepEqual(JSON.parse(turn.text), {
        excerpt: 'quoted detail',
        history: [],
        question: 'explain',
      })
      for (const key of [
        'workspace',
        'environmentTools',
        'nativeSessionId',
        'materials',
        'sharedFiles',
        'readSkill',
      ])
        assert.equal(key in turn, false)
      visits.push('side')
      return 'Private clarification'
    }
    const node = new TeloaNode(journal, pairing, driver, undefined, {
      directory: dir,
      kind: 'server',
      name: 'Test listener',
    })
    const publishProfile = Promise.withResolvers()
    t.after(() => publishProfile.resolve())
    const profile = node.workspace.profile.bind(node.workspace)
    node.workspace.profile = async (...args) => {
      await publishProfile.promise
      return profile(...args)
    }
    const ready = Promise.withResolvers()
    const listener = await listenForPlatform(node, new URL('ws://127.0.0.1:0/node/control'), {
      onReady: ready.resolve,
    })
    closePeers(async () => {
      await node.stop()
      await listener.close()
    })
    const packets = []
    let firstTicket, unsignedStatus
    const receive = node.receivePrivateInput.bind(node)
    node.receivePrivateInput = async (ticket, req, res) => {
      if (req.headers['x-teloa-proof']) {
        if (!firstTicket) {
          firstTicket = new URL(req.url, listener.endpoint.origin.replace('ws:', 'http:'))
          const sample = Buffer.from('unverified input')
          unsignedStatus = (
            await fetch(firstTicket, {
              method: 'PUT',
              headers: { 'content-digest': contentDigest(sha256(sample)) },
              body: sample,
            })
          ).status
        }
        const chunks = []
        req.on('data', (chunk) => chunks.push(chunk))
        req.once('end', () => {
          const body = Buffer.concat(chunks).toString('utf8')
          packets.push({
            size: Buffer.byteLength(body),
            sealed: body.split('.').length === 5,
            leaked: body.includes(synthetic) || body.includes(memory),
          })
        })
      }
      return receive(ticket, req, res)
    }
    await json('PUT', '/api/nodes/' + pairing.binding.nodeId + '/connection', {
      endpoint: listener.endpoint.href,
    })
    const chat = await json('POST', '/conversations/assistant')
    const root = '/conversations/' + chat.id
    const message = {
      requestId: randomUUID(),
      text: 'quoted detail and other material',
    }
    const readListener = async () =>
      (await json('GET', '/api/nodes')).nodes.find((row) => row.nodeId === pairing.binding.nodeId)
    try {
      await until(
        readListener,
        (row) => row?.online && !row.profile,
        'listener connected without profile',
      )
      const pending = await api('POST', root + '/messages', message)
      assert.equal(pending.status, 409)
      assert.equal((await pending.json()).error, 'environment_profile_pending')
    } finally {
      publishProfile.resolve()
    }
    await ready.promise
    await until(
      readListener,
      (row) => row?.online && row.profile?.name === 'Test listener',
      'listener profile registered by the platform',
    )
    const submit = await api('POST', root + '/messages', message)
    assert.equal(submit.status, 200, submit.ok ? undefined : await submit.text())
    const main = await submit.json()
    const wait = (run) =>
      until(
        () => json('GET', '/executions/' + run.executionId),
        (r) => r.state === 'completed',
        'selected model completes turn',
        15000,
      )
    await wait(main)
    const side = await json('POST', root + '/side-chats', {
      requestId: randomUUID(),
      source: { kind: 'message', messageId: main.inputMessageId },
      quote: 'quoted detail',
    })
    const thread = root + '/side-chats/' + side.id
    await json('POST', thread + '/questions', { requestId: randomUUID(), text: 'explain' })
    await until(
      () => json('GET', thread),
      (r) => r.latest?.state === 'completed',
      'side answer under selected account',
      15000,
    )
    assert.deepEqual(visits, ['main', 'side'])
    assert.equal(unsignedStatus, 403)
    assert.equal((await fetch(firstTicket)).status, 404)
    assert.ok(
      packets.some((p) => p.size > 65536),
      'large ciphertext used the HTTP listener',
    )
    assert.ok(
      packets.length >= 3 && packets.every((p) => p.sealed && !p.leaked),
      'only sealed data was delivered',
    )
    const visible = await json('GET', root + '/messages')
    assert.equal(visible.messages.filter((m) => m.body === message.text).length, 1)
    assert.equal(
      visible.messages.some((m) => m.body === 'Private clarification'),
      false,
    )
    assert.equal(JSON.stringify(visible).includes(synthetic), false)
  },
)
