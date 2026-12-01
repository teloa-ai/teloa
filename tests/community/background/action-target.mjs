import { once } from 'node:events'
import { createServer } from 'node:http'
import { DatabaseSync } from 'node:sqlite'

/** The external application's journal outlives a Node connection and counts actual HTTP requests. */
export async function actionTarget(path, token) {
  const database = new DatabaseSync(path)
  database.exec(`CREATE TABLE calls(destination TEXT, id TEXT, method TEXT);
    CREATE TABLE tickets(destination TEXT,id TEXT,digest TEXT,body TEXT,reference TEXT UNIQUE,PRIMARY KEY(destination,id))`)
  const faults = new Map()
  const reply = (response, status, body) => {
    response.writeHead(status, { 'content-type': 'application/json' })
    response.end(JSON.stringify(body))
  }
  const server = createServer(async (req, res) => {
    try {
      if (req.headers.authorization !== 'Bearer ' + token) return reply(res, 401, {})
      const [, destination, resource, id] = new URL(
        req.url,
        'http://fixture.invalid',
      ).pathname.split('/')
      if (resource !== 'tickets') return reply(res, 404, {})
      if (req.method === 'POST' && !id) {
        const parts = []
        for await (const part of req) parts.push(part)
        const { operationId, digest, parameters } = JSON.parse(Buffer.concat(parts))
        const reference = 'CASE-' + operationId
        database.prepare('INSERT INTO calls VALUES(?,?,?)').run(destination, operationId, 'POST')
        database
          .prepare('INSERT OR IGNORE INTO tickets VALUES(?,?,?,?,?)')
          .run(destination, operationId, digest, JSON.stringify(parameters), reference)
        if (faults.get(operationId) === 'drop') res.destroy()
        else if (faults.get(operationId) !== 'hold') reply(res, 201, { reference })
      } else if (req.method === 'GET' && id) {
        database.prepare('INSERT INTO calls VALUES(?,?,?)').run(destination, id, 'GET')
        if (faults.get(id) === 'unknown') return reply(res, 503, {})
        const item = database
          .prepare(
            'SELECT id AS operationId,digest,reference AS receipt FROM tickets WHERE destination=? AND id=?',
          )
          .get(destination, id)
        reply(res, item ? 200 : 404, item ?? {})
      } else reply(res, 404, {})
    } catch {
      reply(res, 400, {})
    }
  })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  return {
    url: (destination) =>
      'http://127.0.0.1:' + server.address().port + '/' + destination + '/tickets',
    fault: (id, mode) => faults.set(id, mode),
    calls: (id) =>
      database
        .prepare('SELECT destination,method FROM calls WHERE id=? ORDER BY rowid')
        .all(id)
        .map((x) => ({ ...x })),
    record: (id) => database.prepare('SELECT * FROM tickets WHERE id=?').get(id),
    async close() {
      server.closeAllConnections()
      await new Promise((done) => server.close(done))
      database.close()
    },
  }
}
