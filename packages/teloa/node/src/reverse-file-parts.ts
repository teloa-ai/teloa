import { randomUUID } from 'node:crypto'
import type { IncomingMessage, ServerResponse } from 'node:http'
import {
  checkRequestProof,
  contentDigest,
  ControlError,
  filePartBytes,
  readPartBytes,
  filePartTimeoutMs,
  maxPendingFileParts,
  reversePartPath,
  sha256,
  type ControlFrame,
  type FileGrant,
  type FilePartOperation,
  type ReversePartResult,
} from '@teloa/protocol/node'

type PendingPart = {
  operation: FilePartOperation
  size: number
  bytes: Buffer | undefined
  receiving: boolean
  signal: AbortSignal
  reply: (result: ReversePartResult['result']) => void
}

/** A ticket serves one part of an existing file grant on this connection. */
export class NodeFilePartListener {
  private readonly pending = new Map<string, PendingPart>()
  constructor(
    private readonly platformKey: string,
    private readonly send: (frame: ControlFrame) => void,
  ) {}

  async exchange(
    grant: FileGrant,
    operation: FilePartOperation,
    proof: string,
    connection: AbortSignal,
    bytes?: Buffer,
  ) {
    const remaining = Math.min(filePartTimeoutMs, Date.parse(grant.expiresAt) - Date.now())
    if (remaining <= 0 || this.pending.size >= maxPendingFileParts)
      throw new ControlError('file_part_unavailable')
    const signal = AbortSignal.any([connection, AbortSignal.timeout(remaining)])
    signal.throwIfAborted()
    const ticket = randomUUID()
    const size =
      operation.kind === 'complete'
        ? 0
        : Math.min(filePartBytes, grant.file.bytes - operation.number * filePartBytes)
    if (operation.kind !== 'complete' && size <= 0) throw new ControlError('chunk_out_of_range')
    let resolve!: (value: ReversePartResult['result']) => void
    let reject!: (error: Error) => void
    const promise = new Promise<ReversePartResult['result']>((done, fail) => {
      resolve = done
      reject = fail
    })
    const pending: PendingPart = {
      operation,
      size,
      bytes,
      signal,
      receiving: false,
      reply: resolve,
    }
    const abort = () => reject(new Error('File part disconnected or expired'))
    signal.addEventListener('abort', abort, { once: true })
    this.pending.set(ticket, pending)
    try {
      this.send({
        type: 'filePartRequest',
        ticket,
        executionId: grant.executionId,
        fileId: grant.file.id,
        operation,
        token: grant.token,
        proof,
      })
      const result = await promise
      signal.throwIfAborted()
      if (operation.kind === 'storePart' && result.kind === 'stored')
        return Response.json({ number: result.number, digest: result.digest })
      if (operation.kind === 'complete' && result.kind === 'sealed')
        return Response.json(result.receipt)
      if (operation.kind === 'readPart' && result.kind === 'delivered' && pending.bytes) {
        return new Response(new Uint8Array(pending.bytes), {
          headers: {
            'content-length': String(pending.size),
            'content-digest': contentDigest(sha256(pending.bytes)),
          },
        })
      }
      throw new ControlError('file_part_unavailable')
    } finally {
      signal.removeEventListener('abort', abort)
      this.pending.delete(ticket)
    }
  }
  receive(frame: ReversePartResult) {
    this.pending.get(frame.ticket)?.reply(frame.result)
  }
  async serve(ticket: string, request: IncomingMessage, response: ServerResponse) {
    const end = (status: number) => {
      response.writeHead(status, { 'cache-control': 'no-store' })
      response.end()
    }
    const part = this.pending.get(ticket)
    if (!part || part.signal.aborted || part.operation.kind === 'complete') return end(404)
    const method = part.operation.kind === 'storePart' ? 'GET' : 'PUT'
    if (request.method !== method || request.headers.origin !== undefined) return end(403)
    const header = String(request.headers['content-digest'] ?? '')
    const match = method === 'PUT' ? /^sha-256=:([A-Za-z0-9+/]{43}=):$/.exec(header) : null
    if (
      method === 'PUT' &&
      (!match ||
        request.headers['content-encoding'] ||
        Number(request.headers['content-length']) !== part.size)
    )
      return end(422)
    const digest = match ? Buffer.from(match[1]!, 'base64').toString('hex') : sha256('')
    if (
      !checkRequestProof(
        this.platformKey,
        ticket,
        method,
        reversePartPath(ticket),
        digest,
        String(request.headers['x-teloa-proof'] ?? ''),
      )
    )
      return end(403)
    if (method === 'GET' && part.operation.kind === 'storePart' && part.bytes) {
      response.writeHead(200, {
        'content-type': 'application/octet-stream',
        'cache-control': 'no-store',
        'content-length': part.size,
        'content-digest': contentDigest(part.operation.digest),
      })
      response.end(part.bytes)
      return
    }
    if (part.receiving) return end(409)
    part.receiving = true
    const cancel = () => request.destroy()
    part.signal.addEventListener('abort', cancel, { once: true })
    try {
      const incoming = await readPartBytes(request, part.size)
      if (sha256(incoming) !== digest || (part.bytes && !part.bytes.equals(incoming)))
        return end(422)
      part.signal.throwIfAborted()
      part.bytes = incoming
      end(204)
    } finally {
      part.signal.removeEventListener('abort', cancel)
      part.receiving = false
    }
  }
}
