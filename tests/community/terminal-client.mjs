import { once } from 'node:events'
import { randomUUID } from 'node:crypto'
import { createRequire } from 'node:module'
import { terminalStreamPath } from '../../packages/teloa/protocol/lib/index.js'
import { until } from './compose-project.mjs'
const { WebSocket } = createRequire(
  new URL('../../packages/teloa/node/package.json', import.meta.url),
)('ws')

export async function terminalClient(f, parent, existingSession) {
  const cookie =
    existingSession ??
    (await f.api('POST', '/api/session/login', { password: 'synthetic owner' })).headers
      .get('set-cookie')
      .split(';')[0]
  const request = async (method, resource, body) => {
    const response = await f.api(method, parent + '/terminals' + resource, body, cookie)
    if (!response.ok) throw Error(response.status + ' ' + (await response.text()))
    return response.json()
  }
  const ticket = (id) => request('POST', '/' + id + '/attach', {})
  function raw({ base = f.base, origin = base, session = cookie } = {}) {
    const ws = new WebSocket(base.replace(/^http/, 'ws') + terminalStreamPath, {
      origin,
      headers: { cookie: session },
      perMessageDeflate: false,
    })
    ws.on('error', () => {})
    return ws
  }
  async function attach(id, options = {}) {
    const grant = options.grant ?? (await ticket(id)),
      ws = raw(options),
      events = [],
      chunks = []
    let bytes = 0,
      sequence = 0
    ws.on('message', (data, binary) => {
      if (binary) {
        chunks.push(data)
        bytes += data.length
      } else events.push(JSON.parse(data.toString('utf8')))
    })
    await once(ws, 'open')
    ws.send(JSON.stringify({ type: 'attach', terminalId: id, token: grant.token }))
    const message = (type, predicate = () => true) =>
      until(() => events.find((x) => x.type === type && predicate(x)), Boolean, 'terminal ' + type)
    return {
      ws,
      events,
      output: () => Buffer.concat(chunks).toString('utf8'),
      bytes: () => bytes,
      message,
      credit: (n) => ws.send(JSON.stringify({ type: 'credit', bytes: n })),
      write: (text) => ws.send(JSON.stringify({ type: 'write', text, sequence: ++sequence })),
      resize: (cols, rows) =>
        ws.send(JSON.stringify({ type: 'resize', cols, rows, sequence: ++sequence })),
      close: () => ws.close(),
    }
  }
  return {
    ticket,
    cookie,
    raw,
    attach,
    request,
    open: async (environmentId, contextRevision = 0) =>
      request('POST', '', {
        requestId: randomUUID(),
        environmentId,
        contextRevision,
        cols: 80,
        rows: 24,
      }),
  }
}
