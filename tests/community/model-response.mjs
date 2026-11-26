import { randomUUID } from 'node:crypto'

export function answer(res, model, next, usage) {
  const delta =
    typeof next === 'string'
      ? { role: 'assistant', content: next }
      : {
          role: 'assistant',
          tool_calls: [
            {
              id: randomUUID(),
              type: 'function',
              index: 0,
              function: { name: next.tool, arguments: JSON.stringify(next.args) },
            },
          ],
        }
  const chunk = { id: randomUUID(), object: 'chat.completion.chunk', created: 1, model }
  res.writeHead(200, { 'content-type': 'text/event-stream' })
  for (const [d, finish] of [
    [delta, null],
    [{}, typeof next === 'string' ? 'stop' : 'tool_calls'],
  ])
    res.write(
      'data: ' +
        JSON.stringify({
          ...chunk,
          choices: [{ index: 0, delta: d, finish_reason: finish }],
          ...(finish && usage && { usage }),
        }) +
        '\n\n',
    )
  res.end('data: [DONE]\n\n')
}
