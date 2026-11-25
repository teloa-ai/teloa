import { createHash, randomUUID } from 'node:crypto'
import { once } from 'node:events'
import { readFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import { recordTeam } from './business-fixture.mjs'

export async function localServer(t, handler) {
  const server = createServer((req, res) => {
    void handler(req, res).catch(() => res.writeHead(500).end())
  }).listen(0, '127.0.0.1')
  await once(server, 'listening')
  t.after(async () => {
    server.closeAllConnections()
    await new Promise((done) => server.close(done))
  })
  return 'http://127.0.0.1:' + server.address().port
}
export async function syntheticIssuer(t) {
  const codes = new Map(),
    issued = new Map(),
    refreshTokens = new Map()
  const state = {
    subject: 'person-72',
    lifetime: 300,
    returnedScopes: undefined,
    exchanges: 0,
    refreshes: 0,
    service: 0,
    profileReads: 0,
    gate: null,
    secret: 'fixture-' + randomUUID(),
  }
  const issuer = await localServer(t, async (req, res) => {
    const url = new URL(req.url, issuer)
    const json = (data, status = 200) =>
      res.writeHead(status, { 'content-type': 'application/json' }).end(JSON.stringify(data))
    if (url.pathname === '/.well-known/oauth-authorization-server')
      return json({
        issuer,
        authorization_endpoint: issuer + '/authorize',
        token_endpoint: issuer + '/token',
        userinfo_endpoint: issuer + '/who',
        code_challenge_methods_supported: ['S256'],
        authorization_response_iss_parameter_supported: true,
      })
    if (url.pathname === '/authorize') {
      const p = url.searchParams,
        code = randomUUID()
      if (
        p.get('response_type') !== 'code' ||
        p.get('code_challenge_method') !== 'S256' ||
        !p.get('code_challenge')
      )
        return json({ error: 'invalid_request' }, 400)
      codes.set(code, {
        challenge: p.get('code_challenge'),
        redirect: p.get('redirect_uri'),
        client: p.get('client_id'),
      })
      const target = new URL(p.get('redirect_uri'))
      target.search = new URLSearchParams({ code, state: p.get('state'), iss: issuer })
      return res.writeHead(302, { location: target.href }).end()
    }
    if (url.pathname === '/who') {
      const subject = issued.get(req.headers.authorization?.replace(/^Bearer /iu, ''))
      if (!subject) return json({ error: 'invalid_token' }, 401)
      state.profileReads++
      return json({ sub: subject })
    }
    if (url.pathname !== '/token' || req.method !== 'POST') return json({}, 404)
    const chunks = []
    for await (const chunk of req) chunks.push(chunk)
    const body = new URLSearchParams(Buffer.concat(chunks).toString())
    const credentials = Buffer.from(
      (req.headers.authorization ?? '').replace(/^Basic /iu, ''),
      'base64',
    )
      .toString()
      .split(':')
    const basic =
      credentials.length === 2 &&
      new URLSearchParams('id=' + credentials[0] + '&secret=' + credentials[1]).get('secret') ===
        state.secret &&
      decodeURIComponent(credentials[0]) === 'demo'
    if (!basic && (body.get('client_id') !== 'demo' || body.get('client_secret') !== state.secret))
      return json({ error: 'invalid_client' }, 401)
    const grant = body.get('grant_type')
    if (grant === 'authorization_code') {
      const code = body.get('code'),
        entry = codes.get(code)
      if (
        !entry ||
        entry.client !== 'demo' ||
        entry.redirect !== body.get('redirect_uri') ||
        entry.challenge !==
          createHash('sha256')
            .update(body.get('code_verifier') ?? '')
            .digest('base64url')
      )
        return json({ error: 'invalid_grant' }, 400)
      codes.delete(code)
      state.exchanges++
    } else if (grant === 'refresh_token') {
      if (!refreshTokens.delete(body.get('refresh_token')))
        return json({ error: 'invalid_grant' }, 400)
      state.refreshes++
      if (state.gate) {
        state.gate.started.resolve()
        await state.gate.release.promise
      }
    } else if (grant === 'client_credentials') state.service++
    else return json({ error: 'unsupported_grant_type' }, 400)
    const access = 'access-' + randomUUID(),
      refresh = 'refresh-' + randomUUID()
    issued.set(access, state.subject)
    refreshTokens.set(refresh, true)
    return json({
      access_token: access,
      ...(grant === 'client_credentials' ? {} : { refresh_token: refresh }),
      token_type: 'Bearer',
      expires_in: state.lifetime,
      scope: state.returnedScopes,
    })
  })
  return {
    issuer,
    state,
    issued,
    refreshTokens,
    config: {
      issuer,
      network: 'private',
      clientId: 'demo',
      clientAuthentication: 'client_secret_basic',
      scopes: 'records.read',
      subjectField: 'sub',
    },
  }
}

export async function oauthTeam(
  f,
  name,
  endpoint,
  { http = false, scopes = ['records.read'] } = {},
) {
  const manifest = JSON.parse(
    await readFile('team-packages/teams/teloa/security-operations/1.0.0/team.json', 'utf8'),
    (key, value) =>
      http && key === 'source' && value === 'teloa' ? 'synthetic-instruments' : value,
  )
  if (http)
    for (const item of manifest.resources)
      if (item.kind === 'application') {
        item.definition.authentication = 'oauth'
        item.definition.oauthScopes = scopes
      }
  manifest.resources.push({
    source: 'instruments',
    key: 'oauth-meter',
    version: '1.0.0',
    kind: 'application',
    title: '合成仪表',
    description: '合成读数',
    dependencies: [],
    definition: {
      transport: 'mcp',
      mcpTransport: 'streamable-http',
      authentication: 'oauth',
      oauthScopes: scopes,
      tools: [],
    },
  })
  const team = await recordTeam(f.json, name, { kind: 'file', document: JSON.stringify(manifest) })
  const app = team.resources.find((r) => r.resource.key === 'oauth-meter').id,
    root = '/api/teams/' + team.id
  const connection = await f.json('POST', '/api/accounts', {
    teamId: team.id,
    kind: 'connection',
    name: '仪表连接',
    settings: { url: endpoint, secret: { mode: 'none' } },
  })
  const employee = await f.json('POST', '/api/accounts', {
    teamId: team.id,
    kind: 'account',
    name: '仪表员工',
    settings: { principal: 'analyst', secret: { mode: 'none' } },
  })
  await f.json('PUT', root + '/resources/' + app + '/bindings', {
    type: 'connection',
    reference: connection.id,
  })
  return {
    team,
    app,
    root,
    connection: connection.id,
    employee: employee.id,
    path: root + '/applications/' + app + '/oauth',
  }
}
export async function consent(f, auth, app, identity = app.employee, revision = 0) {
  const begin = await f.json('POST', app.path + '/logins', {
    connectionId: app.connection,
    identityId: identity,
    expectedRevision: revision,
    config: auth.config,
    clientSecret: auth.state.secret,
  })
  const authorization = await fetch(begin.startUrl, { redirect: 'manual' })
  if (authorization.status !== 302) throw Error('Synthetic authorization was rejected')
  const callback = new URL(authorization.headers.get('location'))
  return {
    begin,
    callback: callback.pathname + callback.search,
    ack: () => f.json('GET', '/api/application-oauth/logins/' + begin.state),
  }
}
