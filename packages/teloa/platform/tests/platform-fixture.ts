import assert from 'node:assert/strict'
import { once } from 'node:events'
import { createServer } from 'node:http'
import { createPlatform } from '@teloa/platform'

export async function launch(
  connectionString: string,
  options: Omit<Parameters<typeof createPlatform>[0], 'connectionString'> = {},
) {
  const ctx = await createPlatform({ ...options, connectionString })
  const server = createServer((req, res) => void ctx.http.handle(req, res)).listen(0, '127.0.0.1')
  await once(server, 'listening')
  const binding = server.address()
  assert.ok(binding && typeof binding !== 'string')
  const base = 'http://127.0.0.1:' + binding.port
  async function request(
    path: string,
    method = 'GET',
    value?: unknown,
    cookie = '',
    headers: Record<string, string> = {},
  ) {
    return fetch(base + path, {
      method,
      headers: { 'content-type': 'application/json', cookie, ...headers },
      ...(value === undefined ? {} : { body: JSON.stringify(value) }),
    })
  }
  async function stop() {
    if (!server.listening) return
    const done = once(server, 'close')
    server.close()
    server.closeAllConnections()
    await done
    await ctx.stop()
  }
  return { ctx, request, stop, base }
}

export function cookieFrom(response: Response) {
  const token = response.headers.get('set-cookie')
  assert.ok(token)
  return token.split(';')[0]!
}
