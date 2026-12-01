import { createServer } from 'node:http'
import { randomUUID } from 'node:crypto'
import { json } from 'node:stream/consumers'

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
const permit = Promise.withResolvers()
const visits = [],
  overlap = new Map(),
  peaks = new Map()
let active = 0,
  peak = 0,
  interactive = 0

const server = createServer(async (req, res) => {
  if (req.method === 'GET' && req.url === '/load')
    return res.end(
      JSON.stringify({ active, peak, peaks: Object.fromEntries(peaks), visits, interactive }),
    )
  if (req.method === 'POST' && req.url === '/release') {
    permit.resolve()
    return res.end(JSON.stringify({ ok: true }))
  }
  let released
  if (req.method !== 'POST' || req.url !== '/v1/chat/completions') {
    res.writeHead(404).end()
    return
  }
  try {
    const { model, messages, stream } = await json(req)
    const text = messages
      .map((m) =>
        typeof m.content === 'string'
          ? m.content
          : Array.isArray(m.content)
            ? m.content.map((v) => v.text ?? '').join('')
            : '',
      )
      .join('\n')
    let answer =
      model === 'server-employee-test' ? '员工已收到本条合成消息。' : '已收到服务器验收消息。'
    if (text.includes('Work context:')) {
      const id = /"briefId"\s*:\s*"([a-f0-9-]{36})"/.exec(text)?.[1]
      if (!id) throw Error('The confirmed test brief is missing')
      visits.push({ brief: id, model })
      active++
      peak = Math.max(peak, active)
      overlap.set(model, (overlap.get(model) ?? 0) + 1)
      peaks.set(model, Math.max(peaks.get(model) ?? 0, overlap.get(model)))
      released = () => {
        active--
        overlap.set(model, overlap.get(model) - 1)
      }
      await permit.promise
      await sleep(750)
      answer = JSON.stringify({
        action: 'submit',
        report: {
          title: '服务器验收报告',
          body: '已核对本次合成任务。',
          basis: { briefId: id },
          gaps: [],
          evidence: [],
        },
      })
    } else interactive++
    const header = { id: randomUUID(), created: 1, model }
    const usage = { prompt_tokens: 12, completion_tokens: 6, total_tokens: 18 }
    if (!stream) {
      res.writeHead(200, { 'Content-Type': 'application/json' }).end(
        JSON.stringify({
          ...header,
          object: 'chat.completion',
          choices: [
            { index: 0, message: { role: 'assistant', content: answer }, finish_reason: 'stop' },
          ],
          usage,
        }),
      )
      return
    }
    res.writeHead(200, { 'Content-Type': 'text/event-stream' })
    const chunk = (value) =>
      res.write(
        'data: ' +
          JSON.stringify({ ...header, object: 'chat.completion.chunk', ...value }) +
          '\n\n',
      )
    chunk({
      choices: [{ index: 0, delta: { role: 'assistant', content: answer }, finish_reason: null }],
    })
    chunk({ choices: [{ index: 0, delta: {}, finish_reason: 'stop' }] })
    chunk({ choices: [], usage })
    res.end('data: [DONE]\n\n')
  } catch {
    res.writeHead(422).end()
  } finally {
    released?.()
  }
})
server.listen(8080, '0.0.0.0')
