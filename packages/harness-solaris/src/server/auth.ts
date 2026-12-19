import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto'
import type { IncomingMessage, ServerResponse } from 'node:http'

export const SESSION_COOKIE_NAME = 'teloa_session'

export type BrowserAuth = Readonly<{
  startupToken: string
  handleTokenLogin(req: IncomingMessage, res: ServerResponse, url: URL): boolean
  isAuthorized(req: IncomingMessage): boolean
  isSameOriginAllowed(req: IncomingMessage): boolean
  issueSessionCookieHeader(): string
}>

function safeEqual(a: string, b: string): boolean {
  const bufA = Buffer.from(a, 'utf8')
  const bufB = Buffer.from(b, 'utf8')
  if (bufA.length !== bufB.length) return false
  return timingSafeEqual(bufA, bufB)
}

function parseCookies(header: string | undefined): Map<string, string> {
  const out = new Map<string, string>()
  if (!header) return out
  for (const part of header.split(';')) {
    const idx = part.indexOf('=')
    if (idx <= 0) continue
    const name = part.slice(0, idx).trim()
    const value = part.slice(idx + 1).trim()
    if (name) out.set(name, value)
  }
  return out
}

export function createBrowserAuth(options: { startupToken?: string; signingKey?: Buffer } = {}): BrowserAuth {
  const startupToken = options.startupToken ?? randomBytes(24).toString('hex')
  const signingKey = options.signingKey ?? randomBytes(32)

  const sign = (sessionId: string): string =>
    createHmac('sha256', signingKey).update(sessionId).digest('hex')

  const issueSessionCookieHeader = (): string => {
    const id = randomBytes(16).toString('hex')
    const sig = sign(id)
    return `${SESSION_COOKIE_NAME}=${id}.${sig}; HttpOnly; SameSite=Lax; Path=/`
  }

  const verifyCookie = (cookieValue: string | undefined): boolean => {
    if (!cookieValue) return false
    const dot = cookieValue.indexOf('.')
    if (dot <= 0) return false
    const id = cookieValue.slice(0, dot)
    const sig = cookieValue.slice(dot + 1)
    if (!/^[a-f0-9]{32}$/.test(id) || !/^[a-f0-9]{64}$/.test(sig)) return false
    return safeEqual(sig, sign(id))
  }

  const isSameOriginAllowed = (req: IncomingMessage): boolean => {
    const host = req.headers.host
    if (!host || /\s|\//.test(host)) return false
    const secFetchSite = req.headers['sec-fetch-site']
    if (secFetchSite === 'cross-site') return false
    const origin = req.headers.origin
    if (!origin) return true
    if (origin === 'null') return false
    try {
      return new URL(origin).host === host
    } catch {
      return false
    }
  }

  const isAuthorized = (req: IncomingMessage): boolean => {
    const cookies = parseCookies(req.headers.cookie)
    if (verifyCookie(cookies.get(SESSION_COOKIE_NAME))) return true
    const bearer = req.headers.authorization
    if (typeof bearer === 'string' && bearer.startsWith('Bearer ')) {
      return safeEqual(bearer.slice(7).trim(), startupToken)
    }
    return false
  }

  const handleTokenLogin = (req: IncomingMessage, res: ServerResponse, url: URL): boolean => {
    if (req.method !== 'GET' && req.method !== 'HEAD') return false
    const supplied = url.searchParams.get('token')
    if (!supplied) return false
    if (!safeEqual(supplied, startupToken)) {
      res.writeHead(401, { 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'no-store' })
      res.end('Invalid startup token')
      return true
    }
    url.searchParams.delete('token')
    const target = url.pathname + (url.searchParams.toString() ? `?${url.searchParams.toString()}` : '')
    res.writeHead(302, {
      'set-cookie': issueSessionCookieHeader(),
      location: target || '/',
      'cache-control': 'no-store',
    })
    res.end()
    return true
  }

  return {
    startupToken,
    handleTokenLogin,
    isAuthorized,
    isSameOriginAllowed,
    issueSessionCookieHeader,
  }
}
