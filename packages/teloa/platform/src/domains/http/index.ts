import type { IncomingMessage, Server, ServerResponse } from 'node:http'
import type { Duplex } from 'node:stream'
import type { Context } from 'cordis'

export class HttpError extends Error {
  readonly status: number
  constructor(status: number, code: string) {
    super(code)
    this.status = status
  }
}

export interface RequestContext {
  request: IncomingMessage
  response: ServerResponse
  url: URL
  params: Record<string, string>
}

type Handler = (context: RequestContext) => unknown | Promise<unknown>

export async function jsonBody(
  request: IncomingMessage,
  maxBytes = 1024 * 1024,
): Promise<Record<string, unknown>> {
  if (request.headers['content-type']?.split(';')[0]?.trim() !== 'application/json')
    throw new HttpError(415, 'json_required')
  const chunks: Buffer[] = []
  let length = 0
  for await (const value of request) {
    length += value.length
    if (length > maxBytes) throw new HttpError(413, 'body_too_large')
    chunks.push(value)
  }
  try {
    const body: unknown = JSON.parse(Buffer.concat(chunks).toString('utf8'))
    if (body && typeof body === 'object' && !Array.isArray(body))
      return body as Record<string, unknown>
  } catch {
    /* Return the same public error for all malformed requests. */
  }
  throw new HttpError(400, 'invalid_json')
}

export async function limitedJson(response: Response): Promise<unknown> {
  const reader = response.body?.getReader()
  if (!reader) throw Error('empty_response')
  const parts: Uint8Array[] = []
  let size = 0
  try {
    for (;;) {
      const { done, value } = await reader.read()
      if (done) break
      size += value.length
      if (size > 256 * 1024) {
        await reader.cancel()
        throw Error('response_too_large')
      }
      parts.push(value)
    }
    return JSON.parse(Buffer.concat(parts, size).toString('utf8'))
  } finally {
    reader.releaseLock()
  }
}

export class Router {
  private readonly routes = new Map<string, { method: string; pattern: RegExp; handler: Handler }>()
  private readonly upgrades = new Map<
    string,
    (request: IncomingMessage, socket: Duplex, head: Buffer) => void
  >()

  upgrade(
    ctx: Context,
    path: string,
    handler: (request: IncomingMessage, socket: Duplex, head: Buffer) => void,
  ) {
    if (this.upgrades.has(path)) throw new Error('Duplicate upgrade ' + path)
    this.upgrades.set(path, handler)
    ctx.on('dispose', () => {
      this.upgrades.delete(path)
    })
  }
  attachUpgrades(server: Server, prefix = '/') {
    server.on('upgrade', (request, socket, head) => {
      const path = request.url ?? ''
      const handler = path.startsWith(prefix) && this.upgrades.get(path)
      if (!handler) {
        socket.end('HTTP/1.1 404 Not Found\r\nConnection: close\r\n\r\n')
        return
      }
      handler(request, socket, head)
    })
  }

  route(ctx: Context, method: string, path: string, handler: Handler) {
    const key = method + ' ' + path
    if (this.routes.has(key)) throw new Error('Duplicate route ' + key)
    const pattern = new RegExp(
      '^' +
        path
          .split('/')
          .map((part) => (part.startsWith(':') ? '(?<' + part.slice(1) + '>[^/]+)' : part))
          .join('/') +
        '$',
    )
    this.routes.set(key, { method, pattern, handler })
    ctx.on('dispose', () => {
      this.routes.delete(key)
    })
  }

  async handle(request: IncomingMessage, response: ServerResponse, prefix = '/') {
    try {
      const url = new URL(request.url ?? '/', 'http://platform.invalid')
      if (!url.pathname.startsWith(prefix)) throw new HttpError(404, 'not_found')
      for (const route of this.routes.values()) {
        if (route.method !== request.method) continue
        const match = route.pattern.exec(url.pathname)
        if (!match) continue
        const value = await route.handler({ request, response, url, params: match.groups ?? {} })
        if (!response.headersSent && !response.writableEnded) {
          response.setHeader('cache-control', 'no-store')
          response.setHeader('content-type', 'application/json; charset=utf-8')
          response.end(JSON.stringify(value ?? null))
        }
        return
      }
      throw new HttpError(404, 'not_found')
    } catch (error) {
      if (response.headersSent || response.destroyed) {
        response.end()
        return
      }
      const known = error instanceof HttpError
      response.writeHead(known ? error.status : 500, {
        'content-type': 'application/json',
        'cache-control': 'no-store',
      })
      response.end(JSON.stringify({ error: known ? error.message : 'internal_error' }))
    }
  }
}

declare module 'cordis' {
  interface Context {
    http: Router
  }
}
export function httpPlugin(ctx: Context) {
  ctx.set('http', new Router())
}
