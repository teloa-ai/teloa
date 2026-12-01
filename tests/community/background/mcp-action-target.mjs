import { once } from 'node:events'
import { createServer } from 'node:http'

// The target retains its own journal when the paired Node disconnects. Discovery and
// employee credentials deliberately have different access to the tool methods.
export async function mcpActionTarget(t, inventoryToken, employeeToken) {
  const tickets = new Map(),
    calls = [],
    faults = new Map()
  let edition = 'initial'
  let requests = 0
  let toolCalls = 0
  let waiting
  const tokens = Array.isArray(employeeToken) ? employeeToken : [employeeToken]
  const names = { write: 'Append.Note', lookup: 'Find_Note' }
  function definition(name, read) {
    const properties = {
      operationId: { type: 'string' },
      digest: { type: 'string' },
      ...(read || edition === 'incompatible' ? {} : { parameters: { type: 'object' } }),
    }
    return {
      name,
      description: read ? 'Look up the original note' : 'Append a note ' + edition,
      inputSchema: {
        type: 'object',
        properties,
        required: Object.keys(properties),
        additionalProperties: false,
      },
      annotations: { readOnlyHint: read },
    }
  }
  const server = createServer(async (req, res) => {
    requests++
    const auth = req.headers.authorization
    const account = tokens.findIndex((token) => auth === 'Bearer ' + token)
    const employee = account >= 0
    if (!employee && auth !== 'Bearer ' + inventoryToken) {
      res.writeHead(401).end()
      return
    }
    if (req.method !== 'POST') {
      res.writeHead(405).end()
      return
    }
    const parts = []
    for await (const part of req) parts.push(part)
    const msg = JSON.parse(Buffer.concat(parts))
    if (msg.method === 'tools/call') toolCalls++
    const reply = (result) =>
      res
        .writeHead(200, { 'content-type': 'application/json' })
        .end(JSON.stringify({ jsonrpc: '2.0', id: msg.id, result }))
    if (msg.method === 'initialize') {
      reply({
        protocolVersion: msg.params.protocolVersion,
        capabilities: { tools: {} },
        serverInfo: { name: 'synthetic-notes', version: '1' },
      })
      return
    }
    if (msg.method === 'notifications/initialized') {
      res.writeHead(202).end()
      return
    }
    if (msg.method === 'tools/list') {
      if (employee && waiting) {
        const phase = waiting
        waiting = undefined
        phase.started.resolve()
        await phase.released.promise
      }
      reply({ tools: [definition(names.write, false), definition(names.lookup, true)] })
      return
    }
    if (msg.method !== 'tools/call' || !employee) {
      res.writeHead(403).end()
      return
    }
    const { name, arguments: args } = msg.params
    const id = args.operationId,
      key = req.url + '|' + id
    calls.push({ path: req.url, name, id, args, ...(tokens.length > 1 ? { account } : {}) })
    if (name === names.write) {
      if (!tickets.has(key))
        tickets.set(key, { operationId: id, digest: args.digest, receipt: 'NOTE-' + id })
      if (faults.get(id) === 'drop') res.destroy()
      else if (faults.get(id) !== 'hold') reply({ content: [{ type: 'text', text: 'accepted' }] })
      return
    }
    const record = tickets.get(key)
    if (name !== names.lookup || !record) {
      reply({ isError: true, content: [{ type: 'text', text: 'not found' }] })
      return
    }
    reply({
      structuredContent:
        faults.get(id) === 'wrong-receipt' ? { ...record, digest: '0'.repeat(64) } : record,
      content: [],
    })
  }).listen(0, '127.0.0.1')
  await once(server, 'listening')
  t.after(async () => {
    server.closeAllConnections()
    await new Promise((resolve) => server.close(resolve))
  })
  return {
    holdEmployeeList() {
      const started = Promise.withResolvers(),
        released = Promise.withResolvers()
      waiting = { started, released }
      return { incoming: started.promise, release: released.resolve }
    },
    names,
    requests: () => requests,
    toolCalls: () => toolCalls,
    url: (path) => 'http://127.0.0.1:' + server.address().port + '/' + path,
    edition: (value) => {
      edition = value
    },
    fault: (id, value) => faults.set(id, value),
    calls: (id) => calls.filter((c) => c.id === id),
    receipt: (id) => tickets.get('/original|' + id),
  }
}
