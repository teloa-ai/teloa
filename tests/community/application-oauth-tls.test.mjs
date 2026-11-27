import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { once } from 'node:events'
import { readFile, writeFile } from 'node:fs/promises'
import { createServer } from 'node:https'
import { join } from 'node:path'
import { test } from 'node:test'
import { promisify } from 'node:util'
import { protocolFixture } from './protocol-fixture.mjs'
import { oauthTeam } from './application-oauth-fixture.mjs'

test(
  'the platform trusts a user-selected CA only on its own private OAuth connection',
  { timeout: 65000 },
  async (t) => {
    const f = await protocolFixture(t, { pairAssistant: false }),
      app = await oauthTeam(f, '合成证书', 'https://instrument.example.invalid/mcp', { scopes: [] })
    const conf = join(f.dir, 'synthetic.cnf'),
      key = join(f.dir, 'test.key'),
      cert = join(f.dir, 'test.pem')
    await writeFile(
      conf,
      '[req]\nprompt=no\ndistinguished_name=dn\nx509_extensions=ext\n[dn]\nCN=localhost\n[ext]\nbasicConstraints=critical,CA:TRUE\nsubjectAltName=DNS:localhost,IP:127.0.0.1\n',
    )
    await promisify(execFile)('openssl', [
      'req',
      '-x509',
      '-newkey',
      'rsa:2048',
      '-nodes',
      '-days',
      '1',
      '-keyout',
      key,
      '-out',
      cert,
      '-config',
      conf,
    ])
    const pem = await readFile(cert, 'utf8')
    let contacts = 0
    let lifetime = '2 hours'
    const server = createServer({ key: await readFile(key), cert: pem }, (req, res) => {
      contacts++
      assert.equal(req.url, '/token')
      req.resume()
      res.writeHead(200, { 'content-type': 'application/json' }).end(
        JSON.stringify({
          access_token: 'meter-access',
          expires_in: lifetime,
          token_type: 'Bearer',
        }),
      )
    }).listen(0, '127.0.0.1')
    await once(server, 'listening')
    t.after(async () => {
      server.closeAllConnections()
      await new Promise((done) => server.close(done))
    })
    const origin = 'https://127.0.0.1:' + server.address().port
    const config = {
      grant: 'client_credentials',
      issuer: origin,
      tokenEndpoint: origin + '/token',
      clientId: 'test-client',
      clientAuthentication: 'client_secret_post',
      scopes: '',
    }
    const login = (extras, identity = app.employee) =>
      f.api('POST', app.path + '/logins', {
        identityId: identity,
        connectionId: app.connection,
        expectedRevision: 0,
        config: { ...config, ...extras },
        clientSecret: 'test-client-secret',
      })
    assert.equal((await login({ network: 'private' })).status, 502)
    assert.equal((await login({ network: 'public', caBundle: pem })).status, 502)
    assert.equal((await login({ network: 'private', caBundle: 'not a certificate' })).status, 422)
    assert.equal(contacts, 0)
    const ambiguous = await login({ network: 'private', caBundle: pem })
    assert.equal(ambiguous.status, 409)
    assert.deepEqual(await ambiguous.json(), { error: 'oauth_short_token_required' })
    lifetime = '300'
    const trusted = await login({ network: 'private', caBundle: pem })
    assert.equal(trusted.status, 200)
    assert.deepEqual(await trusted.json(), { state: 'saved' })
    assert.equal(contacts, 2)
    assert.equal((await login({ network: 'private' }, app.connection)).status, 502)
    assert.equal(contacts, 2)
  },
)
