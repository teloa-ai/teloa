import { randomUUID, type KeyObject } from 'node:crypto'
import type { IncomingMessage } from 'node:http'
import type { Readable } from 'node:stream'
import { WebSocket } from 'ws'
import type { WorkingFileInfo, WorkingFileQuery } from '@teloa/protocol'
import { workingFilePartBytes } from '@teloa/protocol'
import {
  checkRequestProof,
  requestProof,
  encodeControl,
  sha256,
  parseFileInfo,
  workingFilePath,
  workingFileRequestDigest,
  officeReadTimeoutMs,
  type Pairing,
  type WorkingFileRead,
  type WorkingFileStatus,
} from '@teloa/protocol/node'
import { HttpError } from '../http/index.ts'

export interface FilePiece {
  info: WorkingFileInfo
  bytes: Buffer
}
interface Request {
  id: string
  query: WorkingFileQuery
  socket: WebSocket
  pairing: Pairing
  origin: URL | undefined
  reading: boolean
  controller: AbortController
  resolve: (piece: FilePiece) => void
  reject: (error: Error) => void
}
const reasonStatus = {
  working_file_unavailable: 404,
  working_file_changed: 409,
  file_range_invalid: 416,
  file_read_busy: 429,
  office_preview_unavailable: 503,
  office_preview_too_large: 413,
  office_preview_invalid: 422,
  office_preview_failed: 422,
  office_preview_timeout: 504,
  file_transfer_unavailable: 503,
}

export class WorkingFileReads {
  private readonly enabled = new WeakMap<
    WebSocket,
    { pairing: Pairing; origin: URL | undefined; exactPaths: boolean; officePdf: boolean }
  >()
  private readonly requests = new Map<string, Request>()
  constructor(private readonly key: KeyObject) {}
  enable(
    socket: WebSocket,
    pairing: Pairing,
    exactPaths: boolean,
    officePdf: boolean,
    origin?: URL,
  ) {
    this.enabled.set(socket, { pairing, origin, exactPaths, officePdf })
    socket.once('close', () => {
      for (const r of this.requests.values())
        if (r.socket === socket) r.reject(new HttpError(503, 'node_offline'))
    })
  }
  read(socket: WebSocket | undefined, query: WorkingFileQuery): Promise<FilePiece> {
    if (!socket || socket.readyState !== WebSocket.OPEN) throw new HttpError(503, 'node_offline')
    const peer = this.enabled.get(socket)
    if (!peer || (query.exactPath && !peer.exactPaths))
      throw new HttpError(409, 'working_file_capability_required')
    if (query.officePdfSource && !peer.officePdf)
      throw new HttpError(409, 'office_preview_capability_required')
    if (
      this.requests.size >= 64 ||
      Array.from(this.requests.values()).filter((r) => r.socket === socket).length >= 8
    )
      throw new HttpError(429, 'file_read_busy')
    const id = randomUUID(),
      deadline = query.officePdfSource ? officeReadTimeoutMs : 12000,
      expires = Date.now() + deadline
    const fields: Omit<WorkingFileRead, 'proof'> = {
      type: 'readWorkingFile',
      id,
      expires,
      query,
      transport: peer.origin ? 'download' : 'upload',
    }
    const proof = requestProof(
      this.key,
      id,
      'READ',
      workingFilePath(id),
      workingFileRequestDigest(peer.pairing.binding, fields),
    )
    const controller = new AbortController()
    return new Promise<FilePiece>((resolve, reject) => {
      const r: Request = { id, ...peer, socket, query, reading: false, controller, resolve, reject }
      this.requests.set(id, r)
      socket.send(encodeControl({ ...fields, proof }), (error) => {
        if (error) reject(new HttpError(503, 'node_offline'))
      })
      controller.signal.addEventListener(
        'abort',
        () => reject(new HttpError(504, 'file_read_timed_out')),
        { once: true },
      )
      const timer = setTimeout(() => controller.abort(), deadline).unref()
      controller.signal.addEventListener('abort', () => clearTimeout(timer), { once: true })
    }).finally(() => {
      this.requests.delete(id)
      controller.abort()
    })
  }
  async status(socket: WebSocket, frame: WorkingFileStatus) {
    const r = this.requests.get(frame.id)
    if (!r || r.socket !== socket) return
    if (frame.status !== 'ready') {
      r.reject(new HttpError(reasonStatus[frame.status], frame.status))
      return
    }
    if (r.reading || !r.origin) return
    r.reading = true
    const path = workingFilePath(r.id)
    try {
      const res = await fetch(new URL(path, r.origin), {
        redirect: 'error',
        signal: r.controller.signal,
        headers: { 'x-teloa-proof': requestProof(this.key, r.id, 'GET', path, sha256('')) },
      })
      if (!res.ok || !res.body) {
        await res.body?.cancel()
        throw new HttpError(503, 'file_transfer_unavailable')
      }
      const info = this.verify(
        r,
        'RESPONSE',
        res.headers.get('x-teloa-file-info'),
        res.headers.get('x-teloa-proof'),
      )
      const bytes = await readVerified(res.body, info)
      r.resolve({ info, bytes })
    } catch (e) {
      r.reject(e instanceof HttpError ? e : new HttpError(503, 'file_transfer_unavailable'))
    }
  }
  private verify(r: Request, verb: string, encoded: unknown, proof: unknown) {
    if (
      typeof encoded !== 'string' ||
      encoded.length > 16000 ||
      typeof proof !== 'string' ||
      !checkRequestProof(
        r.pairing.nodeKey,
        r.id,
        verb,
        workingFilePath(r.id),
        sha256(encoded),
        proof,
      )
    )
      throw new HttpError(403, 'file_view_proof_rejected')
    let info: WorkingFileInfo
    try {
      info = parseFileInfo(encoded)
    } catch {
      throw new HttpError(422, 'file_view_invalid')
    }
    if (
      info.officePdfSource !== r.query.officePdfSource ||
      info.officeFontsFor !== r.query.officeFontsFor ||
      info.offset !== r.query.offset ||
      info.offset > info.bytes ||
      info.length !== Math.min(info.bytes - info.offset, r.query.limit) ||
      (r.query.version !== null && info.version !== r.query.version)
    )
      throw new HttpError(409, 'working_file_changed')
    return info
  }
  async upload(id: string, req: IncomingMessage) {
    const r = this.requests.get(id)
    if (!r || r.origin || r.socket.readyState !== WebSocket.OPEN)
      throw new HttpError(403, 'file_view_unavailable')
    const info = this.verify(
      r,
      'PUT',
      req.headers['x-teloa-file-info'],
      req.headers['x-teloa-proof'],
    )
    if (r.reading) throw new HttpError(409, 'file_read_in_progress')
    r.reading = true
    const interrupt = () => {
      if (!req.complete) req.destroy()
    }
    r.controller.signal.addEventListener('abort', interrupt, { once: true })
    try {
      if (Number(req.headers['content-length']) !== info.length)
        throw new HttpError(422, 'file_view_length')
      const bytes = await readVerified(req, info)
      if (this.requests.get(id) !== r || r.socket.readyState !== WebSocket.OPEN)
        throw new HttpError(403, 'file_view_unavailable')
      r.resolve({ info, bytes })
    } catch (e) {
      r.reject(e instanceof HttpError ? e : new HttpError(503, 'file_transfer_unavailable'))
      throw e
    } finally {
      r.controller.signal.removeEventListener('abort', interrupt)
    }
  }
}
async function readVerified(stream: Readable | ReadableStream<Uint8Array>, info: WorkingFileInfo) {
  const chunks: Buffer[] = []
  let length = 0
  for await (const chunk of stream) {
    length += chunk.length
    if (length > info.length || length > workingFilePartBytes)
      throw new HttpError(422, 'file_view_length')
    chunks.push(Buffer.from(chunk))
  }
  const bytes = Buffer.concat(chunks, length)
  if (length !== info.length || sha256(bytes) !== info.digest)
    throw new HttpError(422, 'file_view_integrity')
  return bytes
}
