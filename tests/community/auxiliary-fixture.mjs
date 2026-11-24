import { once } from 'node:events'
import { createServer } from 'node:http'
import { answer } from './model-response.mjs'
export async function textProvider(t, respond) {
  const requests = []
  const server = createServer(async (req, res) => {
    const chunks = []
    for await (const v of req) chunks.push(v)
    const body = JSON.parse(Buffer.concat(chunks).toString('utf8'))
    const request = {
      body,
      auth: req.headers.authorization,
      id: req.headers['x-teloa-attempt'],
      path: req.url,
    }
    requests.push(request)
    const value = await respond(request, requests.length)
    if (value.disconnect) {
      res.destroy()
      return
    }
    if (value.tool) {
      answer(res, body.model, value)
      return
    }
    if (value.stream) {
      res.writeHead(200, { 'content-type': 'text/event-stream' })
      const base = {
        id: 'synthetic-chat',
        object: 'chat.completion.chunk',
        model: body.model,
        created: 1,
      }
      for (const [delta, finish] of [
        [{ role: 'assistant', content: value.text }, null],
        [{}, 'stop'],
      ]) {
        res.write(
          'data: ' +
            JSON.stringify({ ...base, choices: [{ index: 0, delta, finish_reason: finish }] }) +
            '\n\n',
        )
      }
      res.end(
        'data: ' +
          JSON.stringify({
            ...base,
            choices: [],
            usage: { prompt_tokens: 15, completion_tokens: 8, total_tokens: 23 },
          }) +
          '\n\ndata: [DONE]\n\n',
      )
      return
    }
    res.writeHead(value.code ?? 200, { 'content-type': 'application/json' })
    res.end(
      JSON.stringify(
        value.payload ?? {
          model: 'served-synthetic',
          choices: [{ message: { content: value.text }, finish_reason: 'stop' }],
          usage: {
            prompt_tokens: 25,
            completion_tokens: 6,
            prompt_tokens_details: { cached_tokens: 4 },
          },
        },
      ),
    )
  })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  t.after(async () => {
    server.closeAllConnections()
    await new Promise((done) => server.close(done))
  })
  return { url: 'http://127.0.0.1:' + server.address().port + '/v1', requests }
}
export async function configurePlatformModel(json, url, extra = {}) {
  const model = await json('POST', '/api/accounts', {
    name: '合成辅助模型',
    kind: 'model',
    teamId: null,
    settings: { provider: 'openai-compatible', model: 'fixture', url, secret: { mode: 'none' } },
  })
  return json('PUT', '/api/settings/models', {
    expectedRevision: 0,
    preferences: {
      primaryId: model.id,
      auxiliaryId: null,
      suggestions: false,
      backoff: { maxRetries: 0, initialDelayMs: 100, maxDelayMs: 500 },
      ...extra,
    },
  })
}
