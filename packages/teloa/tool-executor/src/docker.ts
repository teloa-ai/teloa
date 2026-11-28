import { request as httpRequest } from 'node:http'
import type { Duplex } from 'node:stream'
import { isAbsolute } from 'node:path'
import { unavailable } from './protocol.ts'

/** 控制端只连接部署者指定的 Unix socket；没有通用 URL、环境代理或任意 Docker API 转发接口。 */
export class DockerEngine {
  readonly socketPath: string
  constructor(socketPath: string) {
    if (!isAbsolute(socketPath) || socketPath.includes('\0')) throw unavailable()
    this.socketPath = socketPath
  }
  request<T = unknown>(
    method: string,
    path: string,
    body?: unknown,
    signal?: AbortSignal,
  ): Promise<T>
  request<T = unknown>(
    method: string,
    path: string,
    body: unknown,
    signal: AbortSignal,
    allowMissing: true,
  ): Promise<T | undefined>
  async request(
    method: string,
    path: string,
    body?: unknown,
    signal = AbortSignal.timeout(30000),
    allowMissing = false,
  ): Promise<unknown> {
    const bytes =
      body === undefined
        ? undefined
        : Buffer.isBuffer(body)
          ? body
          : Buffer.from(JSON.stringify(body))
    return new Promise((resolve, reject) => {
      const req = httpRequest(
        {
          socketPath: this.socketPath,
          path: '/v1.45' + path,
          method,
          signal,
          headers: bytes
            ? {
                'content-type': Buffer.isBuffer(body) ? 'application/x-tar' : 'application/json',
                'content-length': bytes.length,
              }
            : {},
        },
        (res) => {
          let size = 0
          const chunks: Buffer[] = []
          res.on('data', (chunk: Buffer) => {
            if ((size += chunk.length) > 4 * 1024 * 1024) {
              res.destroy()
              reject(unavailable())
            } else chunks.push(chunk)
          })
          res.on('error', () => reject(unavailable()))
          res.on('end', () => {
            if (res.statusCode === 404 && allowMissing) {
              resolve(undefined)
              return
            }
            if (!res.statusCode || res.statusCode < 200 || res.statusCode >= 300) {
              reject(unavailable())
              return
            }
            try {
              resolve(chunks.length ? JSON.parse(Buffer.concat(chunks).toString('utf8')) : null)
            } catch {
              reject(unavailable())
            }
          })
        },
      )
      req.on('error', () => reject(unavailable()))
      req.end(bytes)
    })
  }
  async attach(
    id: string,
    signal: AbortSignal,
    streams: 'stdout' | 'stdout-and-stderr',
  ): Promise<{ socket: Duplex; head: Buffer }> {
    return new Promise((resolve, reject) => {
      const req = httpRequest({
        socketPath: this.socketPath,
        path: `/v1.45/containers/${encodeURIComponent(id)}/attach?stream=1&stdin=1&stdout=1&stderr=${streams === 'stdout' ? '0' : '1'}`,
        method: 'POST',
        headers: { connection: 'Upgrade', upgrade: 'tcp' },
        signal,
      })
      const timer = setTimeout(() => req.destroy(unavailable()), 15000)
      req.on('upgrade', (response, socket, head) => {
        clearTimeout(timer)
        if (response.statusCode !== 101) {
          socket.destroy()
          reject(unavailable())
          return
        }
        resolve({ socket, head })
      })
      req.on('response', (res) => {
        clearTimeout(timer)
        res.resume()
        reject(unavailable())
      })
      req.on('error', () => {
        clearTimeout(timer)
        reject(unavailable())
      })
      req.end()
    })
  }
}
