import { execFile } from 'node:child_process'
import type { KeyObject } from 'node:crypto'
import { once } from 'node:events'
import { realpath, stat } from 'node:fs/promises'
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http'
import { isAbsolute } from 'node:path'
import { promisify } from 'node:util'
import {
  desktopChallengeTicket,
  desktopLaunchPath,
  desktopLaunchTicket,
  desktopProofPath,
  type DesktopOperatingSystem,
  type DesktopPathIntent,
} from '@teloa/protocol'
import {
  canonicalJson,
  checkRequestProof,
  requestProof,
  sha256,
  type Pairing,
} from '@teloa/protocol/node'

const run = promisify(execFile)
export type DesktopLauncher = (intent: DesktopPathIntent) => Promise<void>
export function desktopOperatingSystem(): DesktopOperatingSystem | undefined {
  if (process.platform === 'darwin') return 'macos'
  if (process.platform === 'win32') return 'windows'
  if (process.platform === 'linux' && (process.env.DISPLAY || process.env.WAYLAND_DISPLAY))
    return 'linux'
}

const launchDesktop: DesktopLauncher = async ({ kind, operation, path }) => {
  if (process.platform === 'darwin') {
    await run('/usr/bin/open', [...(operation === 'reveal' ? ['-R'] : []), path], { timeout: 8000 })
    return
  }
  if (process.platform === 'win32') {
    const script =
      operation === 'reveal' && kind === 'file'
        ? "Start-Process explorer.exe -ArgumentList ('/select,\"' + $env:TELOA_DESKTOP_TARGET + '\"')"
        : 'Start-Process -FilePath $env:TELOA_DESKTOP_TARGET'
    await run('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script], {
      env: { ...process.env, TELOA_DESKTOP_TARGET: path },
      windowsHide: true,
      timeout: 8000,
    })
    return
  }
  const { dirname } = await import('node:path')
  await run('xdg-open', [operation === 'reveal' && kind === 'file' ? dirname(path) : path], {
    timeout: 8000,
  })
}

function webOrigin(value: string | undefined) {
  if (!value || value.length > 512) return false
  try {
    const url = new URL(value)
    return (url.protocol === 'http:' || url.protocol === 'https:') && url.origin === value
  } catch {
    return false
  }
}
function send(response: ServerResponse, status: number, body?: unknown) {
  response.writeHead(status, { 'cache-control': 'no-store', 'content-type': 'application/json' })
  response.end(body === undefined ? undefined : JSON.stringify(body))
}
async function read(request: IncomingMessage) {
  if (request.headers['content-type']?.split(';')[0]?.trim() !== 'application/json')
    throw Error('json_required')
  const bytes: Buffer[] = []
  let size = 0
  for await (const part of request) {
    size += part.length
    if (size > 16384) throw Error('desktop_message_too_large')
    bytes.push(part)
  }
  return JSON.parse(Buffer.concat(bytes, size).toString('utf8')) as unknown
}

/** The loopback server answers the signed browser challenge. It never serves files. */
export class DesktopOpenHost {
  private connected = false
  private port: number | undefined
  private opening: Promise<number> | undefined
  private readonly used = new Map<string, number>()
  private readonly server = createServer((request, response) => {
    void this.handle(request, response).catch(() => {
      if (!response.headersSent) send(response, 400, { error: 'desktop_request_rejected' })
    })
  })
  constructor(
    private readonly pairing: Pairing,
    private readonly key: KeyObject,
    private readonly launcher: DesktopLauncher = launchDesktop,
  ) {
    this.server.requestTimeout = 12000
    this.server.headersTimeout = 8000
    this.server.maxConnections = 16
  }
  async start() {
    if (!this.opening)
      this.opening = (async () => {
        this.server.listen(0, '127.0.0.1')
        await once(this.server, 'listening')
        this.server.unref()
        const address = this.server.address()
        if (!address || typeof address === 'string') throw Error('desktop_listener_unavailable')
        this.port = address.port
        return address.port
      })()
    return this.opening
  }
  online(value: boolean) {
    this.connected = value
  }
  async stop() {
    this.online(false)
    await this.opening?.catch(() => undefined)
    this.used.clear()
    if (!this.server.listening) return
    this.server.closeAllConnections()
    await new Promise<void>((done) => this.server.close(() => done()))
    this.port = undefined
    this.opening = undefined
  }
  private matches(
    value: { nodeId: string; environmentId: string; origin: string; expiry: number },
    origin: string,
    limit: number,
  ) {
    const now = Date.now(),
      binding = this.pairing.binding
    return (
      value.nodeId === binding.nodeId &&
      value.environmentId === binding.environmentId &&
      value.origin === origin &&
      value.expiry > now &&
      value.expiry - now <= limit
    )
  }
  private async handle(request: IncomingMessage, response: ServerResponse) {
    const path = request.url,
      origin = request.headers.origin
    if (
      !this.connected ||
      request.headers.host !== '127.0.0.1:' + this.port ||
      !webOrigin(origin) ||
      (path !== desktopProofPath && path !== desktopLaunchPath)
    ) {
      send(response, 404)
      return
    }
    response.setHeader('access-control-allow-origin', origin!)
    response.setHeader('vary', 'Origin')
    if (request.method === 'OPTIONS') {
      response.setHeader('access-control-allow-methods', 'POST')
      response.setHeader('access-control-allow-headers', 'content-type')
      response.setHeader('access-control-allow-private-network', 'true')
      send(response, 204)
      return
    }
    if (request.method !== 'POST') {
      send(response, 405)
      return
    }
    const raw = await read(request)
    if (path === desktopProofPath) {
      const { challenge, signature } = desktopChallengeTicket.parse(raw)
      const digest = sha256(canonicalJson(challenge))
      if (
        !this.matches(challenge, origin!, 5 * 60_000) ||
        !checkRequestProof(
          this.pairing.platformKey,
          challenge.nonce,
          'POST',
          path,
          digest,
          signature,
        )
      ) {
        send(response, 403)
        return
      }
      send(response, 200, {
        challenge,
        signature,
        nodeSignature: requestProof(this.key, challenge.nonce, 'RESPONSE', path, digest),
      })
      return
    }
    const { command, signature } = desktopLaunchTicket.parse(raw)
    if (
      !this.matches(command, origin!, 20000) ||
      !checkRequestProof(
        this.pairing.platformKey,
        command.nonce,
        'POST',
        path,
        sha256(canonicalJson(command)),
        signature,
      )
    ) {
      send(response, 403)
      return
    }
    for (const [key, expiry] of this.used) if (expiry <= Date.now()) this.used.delete(key)
    if (this.used.has(command.nonce)) {
      send(response, 409)
      return
    }
    if (this.used.size >= 64) {
      send(response, 429)
      return
    }
    this.used.set(command.nonce, command.expiry)
    try {
      const requested = command.target.path
      if (!isAbsolute(requested)) throw Error('desktop_invalid_path')
      const path = await realpath(requested),
        info = await stat(path)
      if (command.target.kind === 'directory' ? !info.isDirectory() : !info.isFile())
        throw Error('desktop_invalid_path')
      if (!this.connected || command.expiry <= Date.now()) throw Error('desktop_request_expired')
      await this.launcher({ ...command.target, path })
      send(response, 200, { opened: true })
    } catch {
      send(response, 409, { error: 'desktop_open_unavailable' })
    }
  }
}
