import test from 'node:test'
import assert from 'node:assert/strict'
import { createServer, request as httpRequest } from 'node:http'
import { createBrowserAuth } from '../packages/harness-solaris/src/server/auth.ts'

function fakeReq(headers) {
  return { headers }
}

test('默认接受不同公网 IP、域名、端口和 IPv6，HTTP 认证严格校验证书/令牌与同源', () => {
  const auth = createBrowserAuth({ startupToken: 'test-startup-token' })
  const cookiePair = auth.issueSessionCookieHeader().split(';')[0]

  for (const host of [
    '203.0.113.7:3100',
    '198.51.100.22:9000',
    'app.example',
    'another.example:1234',
    '[2001:db8::1]:3100',
    '127.0.0.1:3100',
    'localhost:3100',
  ]) {
    assert.equal(auth.isAuthorized(fakeReq({ host, cookie: cookiePair })), true, host)
    assert.equal(
      auth.isAuthorized(fakeReq({ host, authorization: 'Bearer test-startup-token' })),
      true,
      host,
    )
    assert.equal(auth.isSameOriginAllowed(fakeReq({ host, origin: 'http://' + host })), true, host)
    assert.equal(auth.isAuthorized(fakeReq({ host })), false, '匿名请求必须拒绝：' + host)
  }
})

test('拒绝跨站、Origin 不匹配、null Origin、无效或缺失 Host', () => {
  const auth = createBrowserAuth({ startupToken: 'test-startup-token' })
  const host = '203.0.113.7:3100'
  for (const headers of [
    { host, origin: 'http://other.example' },
    { host, origin: 'null' },
    { host, origin: 'http://' + host, 'sec-fetch-site': 'cross-site' },
    { host: 'bad.example/path', origin: 'http://bad.example' },
    { origin: 'http://app.example' },
  ]) {
    assert.equal(auth.isSameOriginAllowed(fakeReq(headers)), false)
  }
})

test('真实 HTTP 经任意 Host 访问，合法 Cookie 成功，匿名 401，跨站 403', async t => {
  const auth = createBrowserAuth({ startupToken: 'test-startup-token' })
  const cookiePair = auth.issueSessionCookieHeader().split(';')[0]
  const server = createServer((req, res) => {
    if (!auth.isSameOriginAllowed(req)) {
      res.writeHead(403)
      res.end('forbidden')
      return
    }
    if (!auth.isAuthorized(req)) {
      res.writeHead(401)
      res.end('unauthorized')
      return
    }
    res.writeHead(200)
    res.end('ready')
  })
  await new Promise((done, fail) => {
    server.once('error', fail)
    server.listen(0, '127.0.0.1', done)
  })
  t.after(() => new Promise(done => server.close(done)))
  const port = server.address().port
  const send = headers =>
    new Promise((done, fail) => {
      const req = httpRequest({ host: '127.0.0.1', port, path: '/teloa/test', headers }, res => {
        res.resume()
        res.once('end', () => done(res.statusCode))
      })
      req.once('error', fail)
      req.end()
    })

  for (const host of ['203.0.113.7:3100', 'second.example:4567']) {
    assert.equal(await send({ Host: host, Origin: 'http://' + host, Cookie: cookiePair }), 200)
    assert.equal(await send({ Host: host, Origin: 'http://' + host }), 401)
    assert.equal(await send({ Host: host, Origin: 'http://other.example', Cookie: cookiePair }), 403)
  }
})
