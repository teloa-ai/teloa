import assert from 'node:assert/strict'
import { test } from 'node:test'
import { spawn } from 'node:child_process'
import { modelInvocation } from '../../packages/teloa/node-dsh-adapter/lib/model-provider.js'
import { once } from 'node:events'
import { createServer } from 'node:http'
import { mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createRequire } from 'node:module'
import { Readable } from 'node:stream'
import { randomUUID } from 'node:crypto'
import { createDshDriver } from '../../packages/teloa/node-dsh-adapter/lib/index.js'
import { callTextModel } from '../../packages/teloa/platform/lib/domains/auxiliary/provider.js'
import { answer } from './model-response.mjs'

const aws = {
  kind: 'aws',
  accessKeyId: 'AKIDEXAMPLE',
  secretAccessKey: 'synthetic-secret-access-key',
  sessionToken: 'synthetic-session-token',
}
const requirePlatform = createRequire(
  new URL('../../packages/teloa/platform/package.json', import.meta.url),
)
const { BedrockRuntimeClient } = requirePlatform('@aws-sdk/client-bedrock-runtime')
const bindings = [
  { name: 'X-Gateway-Key', field: 'token', scheme: 'Token' },
  { name: 'X-Tenant', field: 'tenant' },
]
function textCall(model, credential) {
  return callTextModel({
    model,
    credential,
    purpose: 'title',
    input: 'A short test',
    attempt: randomUUID(),
    maxTokens: 200,
    signal: AbortSignal.timeout(15000),
  })
}
async function server(t, handle) {
  const s = createServer(handle)
  s.listen(0, '127.0.0.1')
  await once(s, 'listening')
  t.after(() => {
    s.closeAllConnections()
    return new Promise((resolve) => s.close(resolve))
  })
  return 'http://127.0.0.1:' + s.address().port
}
test(
  'MiniMax CN sends its bound key and model to Messages and reports the reason for a refusal',
  { timeout: 60000 },
  async (t) => {
    const dir = await mkdtemp(join(tmpdir(), 'teloa-minimax-'))
    t.after(() => rm(dir, { recursive: true, force: true }))
    const key = randomUUID()
    const seen = []
    let status = 401
    const url = await server(t, async (req, res) => {
      const chunks = []
      for await (const chunk of req) chunks.push(chunk)
      const body = JSON.parse(Buffer.concat(chunks).toString())
      seen.push({
        path: new URL(req.url, 'http://localhost').pathname,
        keyMatches: req.headers['x-api-key'] === key,
        model: body.model,
      })
      if (status === 200) {
        res.writeHead(200, { 'content-type': 'text/event-stream' })
        const send = (type, fields) =>
          res.write('event: ' + type + '\ndata: ' + JSON.stringify({ type, ...fields }) + '\n\n')
        send('message_start', {
          message: {
            type: 'message',
            id: 'msg_test',
            model: body.model,
            role: 'assistant',
            content: [],
            stop_reason: null,
            stop_sequence: null,
            usage: { input_tokens: 4, output_tokens: 0 },
          },
        })
        send('content_block_start', { index: 0, content_block: { type: 'text', text: '' } })
        send('content_block_delta', { index: 0, delta: { type: 'text_delta', text: 'OK' } })
        send('content_block_stop', { index: 0 })
        send('message_delta', {
          delta: { stop_reason: 'end_turn', stop_sequence: null },
          usage: { output_tokens: 1 },
        })
        send('message_stop', {})
        res.end()
        return
      }
      res.writeHead(status, { 'content-type': 'application/json' }).end(
        JSON.stringify({
          type: 'error',
          error: { type: 'api_error', message: 'Synthetic provider detail ' + key },
        }),
      )
    })
    const run = createDshDriver({
      home: dir,
      workspace: dir,
      modelKey: () => {
        throw Error('unexpected fallback')
      },
    })
    const turn = () =>
      run({
        text: 'Reply OK',
        onSession: () => {},
        onText: () => {},
        signal: AbortSignal.timeout(15000),
        model: {
          provider: 'minimax-cn',
          name: 'MiniMax-M3',
          url: url + '/anthropic',
          secret: { mode: 'value', value: key },
        },
      })
    for (const [httpStatus, reason] of [
      [401, 'model_auth_rejected'],
      [403, 'model_auth_rejected'],
      [404, 'model_endpoint_not_found'],
      [400, 'model_request_rejected'],
    ]) {
      status = httpStatus
      await assert.rejects(turn(), { message: reason })
    }
    status = 200
    assert.equal(await turn(), 'OK')
    assert.deepEqual(
      seen,
      Array(5).fill({ path: '/anthropic/v1/messages', keyMatches: true, model: 'MiniMax-M3' }),
    )
  },
)

test(
  'real DSH sends configured gateway headers only to the model and never writes their values into its patch',
  { timeout: 45000 },
  async (t) => {
    const dir = await mkdtemp(join(tmpdir(), 'teloa-model-provider-'))
    t.after(() => rm(dir, { recursive: true, force: true }))
    const material = { kind: 'headers', fields: { token: randomUUID(), tenant: randomUUID() } }
    let called = 0,
      observed
    const url = await server(t, async (req, res) => {
      called++
      const temp = (await readdir(dir)).find((name) => name.startsWith('teloa-turn-'))
      const patch = await readFile(join(dir, temp, 'adapter.patch.yml'), 'utf8')
      observed = {
        path: req.url,
        auth: req.headers.authorization,
        marker: req.headers['x-teloa-header-binding'],
        token: req.headers['x-gateway-key'] === 'Token ' + material.fields.token,
        tenant: req.headers['x-tenant'] === material.fields.tenant,
        wrote: [material.fields.token, material.fields.tenant].some((v) => patch.includes(v)),
      }
      answer(res, 'gateway', 'OK')
    })
    const run = createDshDriver({
      home: dir,
      workspace: dir,
      modelKey: () => {
        throw Error('unexpected fallback')
      },
    })
    const result = await run({
      text: 'Reply OK',
      onSession: () => {},
      onText: () => {},
      signal: AbortSignal.timeout(30000),
      model: {
        provider: 'openai-compatible',
        name: 'gateway',
        url: url + '/v1',
        headers: bindings,
        secret: { mode: 'value', value: material },
      },
    })
    assert.equal(result, 'OK')
    assert.equal(called, 1)
    assert.deepEqual(observed, {
      path: '/v1/chat/completions',
      auth: undefined,
      marker: undefined,
      token: true,
      tenant: true,
      wrote: false,
    })
  },
)

test(
  'DSH Messages and Responses authenticate the gateway and stop on redirect',
  { timeout: 45000 },
  async (t) => {
    const dir = await mkdtemp(join(tmpdir(), 'teloa-gateway-'))
    t.after(() => rm(dir, { recursive: true, force: true }))
    const material = { kind: 'headers', fields: { token: randomUUID(), tenant: randomUUID() } }
    let redirects = 0
    const other = await server(t, (_req, res) => {
      redirects++
      res.end()
    })
    const calls = []
    const url = await server(t, (req, res) => {
      calls.push({
        path: new URL(req.url, 'http://localhost').pathname,
        authenticated:
          req.headers['x-gateway-key'] === 'Token ' + material.fields.token &&
          req.headers['x-tenant'] === material.fields.tenant,
        nativeKey: req.headers['x-api-key'] === material.fields.token,
        extraAuth: Boolean(
          req.headers.authorization ||
          req.headers['x-api-key'] ||
          req.headers['x-teloa-header-binding'],
        ),
      })
      res.writeHead(307, { location: other }).end()
    })
    const run = createDshDriver({
      home: dir,
      workspace: dir,
      modelKey: () => {
        throw Error('unexpected fallback')
      },
    })
    for (const [api, path, nativeKey] of [
      ['anthropic-messages', '/v1/messages', false],
      ['openai-responses', '/responses', false],
      ['anthropic-messages', '/v1/messages', true],
    ]) {
      await assert.rejects(
        run({
          text: 'Reply OK',
          onSession: () => {},
          onText: () => {},
          signal: AbortSignal.timeout(15000),
          backoff: { maxRetries: 0, initialDelayMs: 100, maxDelayMs: 100 },
          model: {
            provider: 'openai-compatible',
            api,
            name: 'gateway',
            url,
            ...(nativeKey ? {} : { headers: bindings }),
            secret: { mode: 'value', value: nativeKey ? material.fields.token : material },
          },
        }),
      )
      assert.deepEqual(calls.at(-1), {
        path,
        authenticated: !nativeKey,
        nativeKey,
        extraAuth: nativeKey,
      })
    }
    assert.equal(redirects, 0)
  },
)

test('custom protocols resolve gateway authentication and refuse forwarding to a redirected endpoint', async (t) => {
  const material = { kind: 'headers', fields: { token: randomUUID(), tenant: randomUUID() } }
  let leaked = 0
  const other = await server(t, (_req, res) => {
    leaked++
    res.end()
  })
  const observed = []
  const address = await server(t, async (req, res) => {
    const parts = []
    for await (const part of req) parts.push(part)
    const body = JSON.parse(Buffer.concat(parts).toString())
    observed.push({
      path: req.url,
      auth: req.headers.authorization,
      key: req.headers['x-api-key'],
      correct:
        req.headers['x-gateway-key'] === 'Token ' + material.fields.token &&
        req.headers['x-tenant'] === material.fields.tenant,
      body,
    })
    if (body.model === 'redirect') {
      res.writeHead(307, { location: other }).end()
      return
    }
    res.setHeader('content-type', 'application/json')
    const usage = { input_tokens: 4, output_tokens: 2 }
    res.end(
      JSON.stringify(
        req.url.endsWith('/responses')
          ? {
              status: 'completed',
              output: [{ type: 'message', content: [{ type: 'output_text', text: 'OK' }] }],
              usage,
            }
          : { stop_reason: 'end_turn', content: [{ type: 'text', text: 'OK' }], usage },
      ),
    )
  })
  const route = {
    provider: 'openai-compatible',
    model: 'gateway',
    headers: bindings,
    url: address,
    secret: { mode: 'platform', credentialId: randomUUID() },
  }
  for (const [api, path] of [
    ['anthropic-messages', '/v1/messages'],
    ['openai-responses', '/responses'],
  ]) {
    const result = await textCall({ ...route, api }, material)
    assert.equal(result.text, 'OK')
    assert.deepEqual(result.usage, { input: 4, output: 2 })
    assert.equal(observed.at(-1).path, path)
    assert.equal(observed.at(-1).correct, true)
    assert.equal(observed.at(-1).auth, undefined)
    assert.equal(observed.at(-1).key, undefined)
  }
  assert.notEqual((await textCall({ ...route, model: 'redirect' }, material)).outcome, 'ok')
  assert.equal(leaked, 0)
})

test(
  'pinned DSH Bedrock uses the native ConverseStream signer for an unlisted inference profile',
  { timeout: 30000 },
  async (t) => {
    const dir = await mkdtemp(join(tmpdir(), 'teloa-bedrock-'))
    t.after(() => rm(dir, { recursive: true, force: true }))
    const id = 'arn:aws:bedrock:eu-west-1:123456789012:application-inference-profile/example'
    const invocation = modelInvocation(
      {
        provider: 'amazon-bedrock',
        name: id,
        region: 'eu-west-1',
        secret: { mode: 'value', value: aws },
      },
      undefined,
      { maxRetries: 0, initialDelayMs: 100, maxDelayMs: 100 },
    )
    const patch = join(dir, 'patch.yml'),
      receipt = join(dir, 'request.json')
    const data = JSON.stringify([
      { id: 'session-title-llm', disabled: true },
      ...invocation.patches,
    ])
    assert.ok(!data.includes(aws.secretAccessKey))
    await writeFile(patch, data)
    const requireAdapter = createRequire(
      new URL('../../packages/teloa/node-dsh-adapter/package.json', import.meta.url),
    )
    const child = spawn(
      process.execPath,
      [
        '--import',
        new URL('./providers/bedrock-transport.mjs', import.meta.url).href,
        requireAdapter.resolve('@deepseek-ai/dsh/lib/bin.js'),
        '--profile',
        'headless',
        '--patch',
        patch,
        '--json',
        '-',
      ],
      {
        cwd: dir,
        env: {
          ...invocation.env,
          PATH: process.env.PATH,
          DSH_HOME: dir,
          DSH_TELEMETRY_DISABLED: '1',
          TELOA_TEST_BEDROCK_RECEIPT: receipt,
        },
        stdio: ['pipe', 'ignore', 'ignore'],
        signal: AbortSignal.timeout(25000),
      },
    )
    const done = once(child, 'close')
    child.stdin.end('Reply OK')
    await done
    const observed = JSON.parse(await readFile(receipt, 'utf8'))
    assert.equal(observed.host, 'bedrock-runtime.eu-west-1.amazonaws.com')
    assert.ok(observed.path.endsWith('/converse-stream'))
    assert.match(
      observed.signature,
      /^AWS4-HMAC-SHA256 Credential=AKIDEXAMPLE\/\d{8}\/eu-west-1\/bedrock\/aws4_request/,
    )
    assert.equal(observed.token, aws.sessionToken)
  },
)

test('platform Bedrock signs the actual Converse HTTP request using the selected region and optional session token', async (t) => {
  const send = BedrockRuntimeClient.prototype.send,
    observed = []
  t.mock.method(BedrockRuntimeClient.prototype, 'send', function (command, options) {
    this.config.requestHandler.handle = async (req) => {
      observed.push({
        host: req.hostname,
        path: req.path,
        signature: req.headers.authorization,
        token: req.headers['x-amz-security-token'],
      })
      return {
        response: {
          statusCode: 200,
          headers: { 'content-type': 'application/json' },
          body: Readable.from([
            Buffer.from(
              JSON.stringify({
                output: { message: { role: 'assistant', content: [{ text: 'OK' }] } },
                stopReason: 'end_turn',
                usage: { inputTokens: 3, outputTokens: 1, totalTokens: 4 },
              }),
            ),
          ]),
        },
      }
    }
    return send.call(this, command, options)
  })
  const model = {
    provider: 'amazon-bedrock',
    region: 'eu-west-1',
    model: 'amazon.nova-lite-v1:0',
    secret: { mode: 'platform', credentialId: randomUUID() },
  }
  for (const value of [aws, { ...aws, sessionToken: undefined }]) {
    const result = await textCall(model, value)
    assert.equal(result.text, 'OK')
    assert.equal(result.usage.input, 3)
    const last = observed.at(-1)
    assert.equal(last.host, 'bedrock-runtime.eu-west-1.amazonaws.com')
    assert.match(last.path, /\/converse$/)
    assert.match(
      last.signature,
      /^AWS4-HMAC-SHA256 Credential=AKIDEXAMPLE\/\d{8}\/eu-west-1\/bedrock\/aws4_request/,
    )
    assert.equal(last.token, value.sessionToken)
  }
})

test(
  'native DeepSeek sends the saved endpoint, effort and model output limit; the platform honors Gemini limits and headers',
  { timeout: 45000 },
  async (t) => {
    const requests = [],
      token = randomUUID()
    const url = await server(t, async (req, res) => {
      const body = []
      for await (const chunk of req) body.push(chunk)
      const parsed = JSON.parse(Buffer.concat(body))
      requests.push({
        path: req.url,
        body: parsed,
        auth: req.headers['x-api-key'] ?? req.headers.authorization,
        google: req.headers['x-goog-api-key'],
      })
      if (req.url.includes('generateContent')) {
        res.writeHead(200, { 'content-type': 'application/json' }).end(
          JSON.stringify({
            modelVersion: 'gemini-test',
            candidates: [{ finishReason: 'STOP', content: { parts: [{ text: 'hello' }] } }],
            usageMetadata: { promptTokenCount: 5, candidatesTokenCount: 2, totalTokenCount: 7 },
          }),
        )
        return
      }
      res.writeHead(400, { 'content-type': 'application/json' }).end(
        JSON.stringify({
          type: 'error',
          error: { type: 'invalid_request_error', message: 'fixture' },
        }),
      )
    })
    const directory = await mkdtemp(join(tmpdir(), 'teloa-provider-detail-'))
    t.after(() => rm(directory, { recursive: true, force: true }))
    const backoff = { maxRetries: 0, initialDelayMs: 100, maxDelayMs: 100 }
    const deep = {
      provider: 'dsh-default',
      url: url + '/v1',
      name: 'deepseek-flash',
      detail: { input: ['text', 'image'], contextWindow: 262144, maxTokens: 512 },
      reasoningEffort: 'low',
      retryPolicy: { mode: 'normal' },
      secret: { mode: 'value', value: token },
    }
    const invocation = modelInvocation(deep, undefined, backoff)
    assert.equal(invocation.patches[0].config.retryPolicy.maxRetries, 0)
    assert.equal(invocation.patches[0].config.models[0].contextWindow, 262144)
    const run = createDshDriver({
      home: directory,
      workspace: directory,
      modelKey: () => {
        throw Error('unexpected fallback')
      },
    })
    await assert.rejects(
      run({
        text: 'hello',
        onSession: () => {},
        onText: () => {},
        model: deep,
        backoff,
        signal: AbortSignal.timeout(15000),
      }),
    )
    assert.ok(
      requests.some(
        (r) =>
          r.path === '/v1/messages' &&
          r.body.model === 'deepseek-flash' &&
          r.body.output_config?.effort === 'low' &&
          r.body.max_tokens === 512 &&
          (r.auth === token || r.auth === 'Bearer ' + token),
      ),
    )
    const gemini = await textCall(
      {
        provider: 'openai-compatible',
        api: 'google-generative-ai',
        model: 'gemini-test',
        url: url + '/v1beta',
        detail: { maxTokens: 64 },
        secret: { mode: 'none' },
      },
      token,
    )
    assert.equal(gemini.outcome, 'ok')
    assert.equal(gemini.text, 'hello')
    assert.equal(requests.at(-1).google, token)
    assert.equal(requests.at(-1).path, '/v1beta/models/gemini-test:generateContent')
    assert.equal(requests.at(-1).body.generationConfig.maxOutputTokens, 64)
  },
)
