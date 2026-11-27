import type { KeyObject } from 'node:crypto'
import type { IncomingMessage, ServerResponse } from 'node:http'
import { filePartBytes } from '../file-limits.ts'
import { applicationBundleMaxBytes } from './application-bundle.ts'
import { catalogResultLimit } from './local-mcp-catalog.ts'
import { maxMcpInventoryBytes } from './mcp.ts'
import { dialogueMaterialByteLimit } from './materials.ts'
import { taskToolByteLimits } from './private-input-wire.ts'
import { collectionPageBytes } from './collection.ts'
import { checkRequestProof, contentDigest, requestProof, sha256 } from './files.ts'
import { readPartBytes } from './file-parts.ts'

type Kind = 'input' | 'result' | 'inventory' | 'private-request' | 'source-page'
type Descriptor = { bytes: number; digest: string }
const byteLimits = {
  input: applicationBundleMaxBytes,
  result: catalogResultLimit,
  inventory: maxMcpInventoryBytes,
  'private-request': Math.max(dialogueMaterialByteLimit, ...Object.values(taskToolByteLimits)),
  'source-page': collectionPageBytes,
}
const invalid = () => Error('invalid_catalog_file_part')
export const catalogPartsRoute = '/node/catalog-parts/:id/:kind/:part'
export const catalogPartsPattern =
  /^\/node\/catalog-parts\/([a-f0-9-]{36})\/(input|result|inventory)\/(0|[1-9][0-9]?)$/
const digestHeader = /^sha-256=:([A-Za-z0-9+/]{43}=):$/

/** A temporary file belongs to one signed check and has one sender. Only the paired dialer makes HTTP requests. */
export class SignedFileParts {
  readonly reference: Descriptor
  private readonly data: Buffer
  private offset = 0
  private receiving = false
  private finish!: () => void
  private fail!: (error: Error) => void
  private readonly completed = new Promise<void>((resolve, reject) => {
    this.finish = resolve
    this.fail = reject
  })
  private readonly sends: boolean
  constructor(
    private readonly id: string,
    private readonly kind: Kind,
    content: Buffer | Descriptor,
    private readonly peerKey: string,
    private readonly signal: AbortSignal,
  ) {
    this.sends = Buffer.isBuffer(content)
    this.reference = Buffer.isBuffer(content)
      ? { bytes: content.length, digest: sha256(content) }
      : content
    const { bytes, digest } = this.reference
    if (
      !Number.isInteger(bytes) ||
      bytes <= 0 ||
      bytes > byteLimits[kind] ||
      !/^[a-f0-9]{64}$/.test(digest)
    )
      throw invalid()
    this.data = Buffer.isBuffer(content) ? content : Buffer.alloc(bytes)
    void this.completed.catch(() => {})
    const cancel = () => this.fail(invalid())
    signal.throwIfAborted()
    signal.addEventListener('abort', cancel, { once: true })
    void this.completed.finally(() => signal.removeEventListener('abort', cancel)).catch(() => {})
  }
  private path(part: number) {
    if (this.kind === 'source-page') return '/node/collection-results/' + this.id + '/parts/' + part
    if (this.kind === 'private-request')
      return '/node/private-inputs/' + this.id + '/request-parts/' + part
    return '/node/catalog-parts/' + this.id + '/' + this.kind + '/' + part
  }
  private size(part: number) {
    const size = Math.min(filePartBytes, this.data.length - part * filePartBytes)
    if (!Number.isSafeInteger(part) || part < 0 || size <= 0) throw invalid()
    return size
  }
  private store(part: number, bytes: Buffer) {
    this.signal.throwIfAborted()
    const start = part * filePartBytes
    if (bytes.length !== this.size(part) || start > this.offset) throw invalid()
    if (start < this.offset) {
      if (!this.data.subarray(start, start + bytes.length).equals(bytes)) throw invalid()
      return
    }
    bytes.copy(this.data, start)
    this.offset += bytes.length
    if (this.offset === this.data.length) {
      if (sha256(this.data) !== this.reference.digest) {
        this.fail(invalid())
        throw invalid()
      }
      this.finish()
    }
  }
  async bytes() {
    if (!this.sends) await this.completed
    this.signal.throwIfAborted()
    return this.data
  }
  async exchange(origin: URL, key: KeyObject) {
    const firstPart = this.sends ? 0 : Math.ceil(this.offset / filePartBytes)
    for (let part = firstPart; part * filePartBytes < this.data.length; part++) {
      this.signal.throwIfAborted()
      const size = this.size(part),
        path = this.path(part),
        method = this.sends ? 'PUT' : 'GET'
      const bytes = this.data.subarray(part * filePartBytes, part * filePartBytes + size)
      const digest = this.sends ? sha256(bytes) : this.reference.digest
      const response = await fetch(new URL(path, origin), {
        method,
        signal: this.signal,
        redirect: 'error',
        headers: {
          'x-teloa-proof': requestProof(key, this.id, method, path, digest),
          ...(this.sends
            ? {
                'content-type': 'application/octet-stream',
                'content-digest': contentDigest(digest),
              }
            : {}),
        },
        ...(this.sends ? { body: new Uint8Array(bytes) } : {}),
      })
      if (this.sends) {
        await response.body?.cancel()
        if (response.status !== 204) throw invalid()
      } else {
        if (
          response.status !== 200 ||
          !response.body ||
          response.headers.get('content-length') !== String(size) ||
          response.headers.has('content-encoding')
        ) {
          await response.body?.cancel()
          throw invalid()
        }
        const received = await readPartBytes(response.body, size)
        if (response.headers.get('content-digest') !== contentDigest(sha256(received)))
          throw invalid()
        this.store(part, received)
      }
    }
    if (this.sends) this.finish()
    return this.bytes()
  }
  async serve(part: number, request: IncomingMessage, response: ServerResponse) {
    const end = (status: number) => {
      response.writeHead(status, { 'cache-control': 'no-store' }).end()
    }
    if (this.signal.aborted) return end(404)
    const method = this.sends ? 'GET' : 'PUT',
      path = this.path(part)
    if (request.method !== method || request.url !== path || request.headers.origin !== undefined)
      return end(403)
    let size: number
    try {
      size = this.size(part)
    } catch {
      return end(404)
    }
    const decoded = digestHeader.exec(String(request.headers['content-digest'] ?? ''))
    if (
      !this.sends &&
      (!decoded ||
        request.headers['content-type'] !== 'application/octet-stream' ||
        request.headers['content-encoding'] ||
        request.headers['content-length'] !== String(size))
    )
      return end(422)
    const digest = this.sends
      ? this.reference.digest
      : Buffer.from(decoded![1]!, 'base64').toString('hex')
    if (
      !checkRequestProof(
        this.peerKey,
        this.id,
        method,
        path,
        digest,
        String(request.headers['x-teloa-proof'] ?? ''),
      )
    )
      return end(403)
    if (this.sends) {
      const bytes = this.data.subarray(part * filePartBytes, part * filePartBytes + size)
      response
        .writeHead(200, {
          'cache-control': 'no-store',
          'content-type': 'application/octet-stream',
          'content-length': size,
          'content-digest': contentDigest(sha256(bytes)),
        })
        .end(bytes)
      return
    }
    if (this.receiving || part * filePartBytes > this.offset) return end(409)
    this.receiving = true
    const cancel = () => request.destroy()
    this.signal.addEventListener('abort', cancel, { once: true })
    try {
      const bytes = await readPartBytes(request, size)
      if (sha256(bytes) !== digest) return end(422)
      this.store(part, bytes)
      end(204)
    } catch {
      if (!response.headersSent) end(422)
    } finally {
      this.signal.removeEventListener('abort', cancel)
      this.receiving = false
    }
  }
}

export { SignedFileParts as CatalogParts }
