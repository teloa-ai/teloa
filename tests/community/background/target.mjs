import { createServer } from 'node:http'
import { DatabaseSync } from 'node:sqlite'
const db = new DatabaseSync(process.env.TELOA_TEST_DATABASE ?? '/tmp/registration.sqlite')
db.exec(`CREATE TABLE IF NOT EXISTS attempts(id TEXT PRIMARY KEY,writes INTEGER NOT NULL DEFAULT 0,queries INTEGER NOT NULL DEFAULT 0,mode TEXT);
CREATE TABLE IF NOT EXISTS records(id TEXT PRIMARY KEY,digest TEXT NOT NULL,receipt TEXT NOT NULL);`)
const json = (response, code, value) => {
  response.writeHead(code, { 'content-type': 'application/json' })
  response.end(JSON.stringify(value))
}
const server = createServer(async (request, response) => {
  try {
    const pathname = new URL(request.url, 'http://test.invalid').pathname
    const [, , id] = pathname.split('/')
    if (request.method === 'POST') {
      const parts = []
      for await (const part of request) parts.push(part)
      const data = JSON.parse(Buffer.concat(parts).toString('utf8'))
      if (typeof data.operationId !== 'string') return json(response, 400, {})
      db.prepare('INSERT OR IGNORE INTO attempts(id) VALUES(?)').run(data.operationId)
      if (pathname === '/test/fault') {
        if (!['hold', 'missing', 'normal'].includes(data.mode)) return json(response, 400, {})
        db.prepare('UPDATE attempts SET mode=? WHERE id=?').run(data.mode, data.operationId)
        return json(response, 200, {})
      }
      if (pathname !== '/records' || typeof data.digest !== 'string') return json(response, 404, {})
      db.exec('BEGIN IMMEDIATE')
      try {
        db.prepare('UPDATE attempts SET writes=writes+1 WHERE id=?').run(data.operationId)
        db.prepare('INSERT OR IGNORE INTO records VALUES(?,?,?)').run(
          data.operationId,
          data.digest,
          'test-receipt-' + data.operationId,
        )
        db.exec('COMMIT')
      } catch (error) {
        db.exec('ROLLBACK')
        throw error
      }
      if (db.prepare('SELECT mode FROM attempts WHERE id=?').get(data.operationId)?.mode === 'hold')
        return
      return json(response, 201, { stored: true })
    }
    if (request.method === 'GET' && pathname === '/health')
      return json(response, 200, { ready: true })
    if (request.method === 'GET' && pathname === '/counts/' + id) {
      const counters = db.prepare('SELECT writes,queries FROM attempts WHERE id=?').get(id) ?? {
        writes: 0,
        queries: 0,
      }
      return json(response, 200, {
        ...counters,
        records: db.prepare('SELECT COUNT(*) AS total FROM records WHERE id=?').get(id).total,
      })
    }
    if (request.method === 'GET' && pathname === '/records/' + id) {
      db.prepare(
        'INSERT INTO attempts(id,queries) VALUES(?,1) ON CONFLICT(id) DO UPDATE SET queries=queries+1',
      ).run(id)
      if (db.prepare('SELECT mode FROM attempts WHERE id=?').get(id)?.mode === 'missing')
        return json(response, 503, {})
      const row = db
        .prepare('SELECT id AS operationId,digest,receipt FROM records WHERE id=?')
        .get(id)
      return json(response, row ? 200 : 404, row ?? {})
    }
    json(response, 404, {})
  } catch {
    json(response, 400, {})
  }
})
server.listen(
  Number(process.env.TELOA_TEST_PORT ?? 9082),
  process.env.TELOA_TEST_HOST ?? '0.0.0.0',
  () => process.send?.({ port: server.address().port }),
)
