import { createServer } from 'node:http'
const calls = []
createServer((req, res) => {
  const url = new URL(req.url, 'http://fixture.invalid')
  if (url.pathname === '/requests') {
    res.end(JSON.stringify(calls))
    return
  }
  if (
    req.method !== 'GET' ||
    url.pathname !== '/changes' ||
    req.headers.authorization !== 'Bearer synthetic-read-only'
  ) {
    res.writeHead(403)
    res.end()
    return
  }
  const cursor = url.searchParams.get('cursor')
  const subsequent = cursor === 'after-update' || cursor === 'after-schedule'
  calls.push({ method: req.method, cursor })
  res.writeHead(200, { 'content-type': 'application/json' })
  res.end(
    JSON.stringify({
      format: 'teloa.changes/v1',
      batchKey: cursor ?? 'initial',
      hasMore: false,
      nextCursor: subsequent ? 'after-schedule' : cursor ? 'after-update' : 'after-initial',
      coverage: { from: '2026-01-01T00:00:00Z', to: '2026-01-02T00:00:00Z' },
      gaps: [],
      items: subsequent
        ? []
        : [
            {
              eventKey: cursor ? 'updated' : 'created',
              revision: cursor ? 'second' : 'first',
              order: cursor ? '2' : '1',
              record: {
                id: '123',
                title: 'Synthetic private reading',
                severity: cursor ? 'medium' : 'high',
                status: 'open',
              },
            },
          ],
    }),
  )
}).listen(9083, '0.0.0.0')
