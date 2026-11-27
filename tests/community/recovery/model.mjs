import { randomUUID } from 'node:crypto'
import { createServer } from 'node:http'

// The fixture only serves synthetic turns on the isolated recovery-test network.
let interruptedRequests = 0
createServer(async (req, res) => {
  if (req.method === 'GET' && req.url === '/interrupted-requests') {
    res.writeHead(200, { 'content-type': 'application/json' }).end(String(interruptedRequests))
    return
  }
  if (
    req.method !== 'POST' ||
    req.headers.authorization !== 'Bearer ' + process.env.TEST_MODEL_TOKEN
  ) {
    res.writeHead(401).end()
    return
  }
  const parts = []
  for await (const part of req) parts.push(part)
  const input = JSON.parse(Buffer.concat(parts).toString())
  const messages = input.messages.filter((m) => m.role === 'user' || m.role === 'assistant')
  if (
    messages.some(
      (m) => m.role === 'user' && JSON.stringify(m.content).includes('INTERRUPTED-INVENTORY'),
    )
  ) {
    interruptedRequests++
    res.writeHead(400, { 'content-type': 'application/json' })
    res.end(
      JSON.stringify({
        error: { type: 'invalid_request_error', message: 'Synthetic interruption' },
      }),
    )
    return
  }
  const followup = messages.findLastIndex(
    (m) => m.role === 'user' && JSON.stringify(m.content).includes('AFTER-RECOVERY'),
  )
  const previous = messages
    .slice(0, followup)
    .some((m) => m.role === 'user' && JSON.stringify(m.content).includes('BEFORE-RECOVERY'))
  const text =
    followup >= 0
      ? previous
        ? 'RESUMED-ORIGINAL-TURN'
        : 'MISSING-ORIGINAL-TURN'
      : 'RECOVERY-OUTPUT-' + 'a'.repeat(70000)
  const chunk = {
    id: randomUUID(),
    object: 'chat.completion.chunk',
    model: input.model,
    created: 1,
  }
  res.writeHead(200, { 'content-type': 'text/event-stream' })
  const write = (value) => res.write('data: ' + JSON.stringify({ ...chunk, ...value }) + '\n\n')
  for (let at = 0; at < text.length; at += 7000) {
    write({
      choices: [
        {
          index: 0,
          delta: { role: 'assistant', content: text.slice(at, at + 7000) },
          finish_reason: null,
        },
      ],
    })
  }
  write({ choices: [{ index: 0, delta: {}, finish_reason: 'stop' }] })
  write({ choices: [], usage: { prompt_tokens: 12, completion_tokens: 20, total_tokens: 32 } })
  res.end('data: [DONE]\n\n')
}).listen(9084, '0.0.0.0')
