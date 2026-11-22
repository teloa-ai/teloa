import type { KeyObject } from 'node:crypto'
import {
  contentDigest,
  ControlError,
  eventSizeLimit,
  filePartBytes,
  requestProof,
  sha256,
  type ControlFrame,
  type FileGrant,
  type FileRef,
  type PersistentEvent,
} from '@teloa/protocol/node'

type Source = { file: FileRef; event: PersistentEvent; bytes: Buffer }
type Destination = {
  file: FileRef
  executionId: string
  result: Promise<Buffer>
  finish: (bytes: Buffer) => void
  reject: (error: Error) => void
}
export class NodeTransfers {
  private readonly key: KeyObject
  private readonly send: (frame: ControlFrame) => void
  private origin: URL | undefined
  private shutdown = new AbortController()
  private readonly sources = new Map<string, Source>()
  private readonly destinations = new Map<string, Destination>()
  private readonly jobs = new Set<string>()
  constructor(key: KeyObject, send: (frame: ControlFrame) => void) {
    this.key = key
    this.send = send
  }
  attach(origin?: URL) {
    this.detach()
    this.origin = origin
    this.shutdown = new AbortController()
  }
  detach() {
    this.shutdown.abort()
    for (const destination of this.destinations.values())
      destination.reject(new Error('File channel disconnected'))
    this.sources.clear()
    this.destinations.clear()
    this.jobs.clear()
    this.origin = undefined
  }
  offer(event: PersistentEvent) {
    if (this.sources.has(event.eventId)) return
    const bytes = Buffer.from(JSON.stringify(event.data))
    if (bytes.length > eventSizeLimit) {
      this.send({
        type: 'fileProblem',
        executionId: event.executionId,
        fileId: event.eventId,
        reason: 'file_quota',
      })
      return
    }
    const file = { id: event.eventId, bytes: bytes.length, digest: sha256(bytes) }
    this.sources.set(file.id, { file, event, bytes })
    this.send({
      type: 'fileOffer',
      executionId: event.executionId,
      file,
      purpose: { kind: 'event', eventId: event.eventId, seq: event.seq },
    })
  }
  request(executionId: string, file: FileRef): Promise<Buffer> {
    if (file.bytes > eventSizeLimit) throw new ControlError('event_content_too_large')
    const existing = this.destinations.get(file.id)
    if (existing) {
      if (
        existing.executionId !== executionId ||
        existing.file.digest !== file.digest ||
        existing.file.bytes !== file.bytes
      )
        throw new ControlError('file_read_scope_rejected')
      return existing.result
    }
    let finish!: (bytes: Buffer) => void, reject!: (error: Error) => void
    const result = new Promise<Buffer>((resolve, fail) => {
      finish = resolve
      reject = fail
    })
    this.destinations.set(file.id, { file, executionId, result, finish, reject })
    this.send({ type: 'fileRead', executionId, file })
    return result
  }
  unavailable(executionId: string, fileId: string) {
    const destination = this.destinations.get(fileId)
    if (destination?.executionId === executionId) {
      this.destinations.delete(fileId)
      destination.reject(new Error('File content unavailable'))
    }
    if (this.sources.get(fileId)?.event.executionId === executionId) this.sources.delete(fileId)
  }
  receive(grant: FileGrant) {
    if (this.jobs.has(grant.file.id)) return
    const source = this.sources.get(grant.file.id),
      destination = this.destinations.get(grant.file.id)
    const expected = grant.direction === 'upload' ? source : destination
    if (!expected) return
    const executionId = source?.event.executionId ?? destination?.executionId
    if (
      executionId !== grant.executionId ||
      expected.file.bytes !== grant.file.bytes ||
      expected.file.digest !== grant.file.digest
    )
      throw new ControlError('file_grant_scope_rejected')
    const signal = this.shutdown.signal
    this.jobs.add(grant.file.id)
    const operation =
      grant.direction === 'upload'
        ? this.upload(grant, source!, signal)
        : this.download(grant, destination!, signal)
    void operation
      .catch(() => {
        if (!signal.aborted) {
          this.unavailable(grant.executionId, grant.file.id)
          this.send({
            type: 'fileProblem',
            executionId: grant.executionId,
            fileId: grant.file.id,
            reason: 'file_unavailable',
          })
        }
      })
      .finally(() => {
        if (!signal.aborted) this.jobs.delete(grant.file.id)
      })
  }
  private async http(
    grant: FileGrant,
    suffix: string,
    method: string,
    signal: AbortSignal,
    bytes?: Buffer,
  ) {
    if (!this.origin) throw new Error('No paired HTTP file channel')
    const path = '/node/files/' + grant.file.id + '/' + suffix
    const digest = sha256(bytes ?? '')
    const response = await fetch(new URL(path, this.origin), {
      method,
      redirect: 'error',
      signal: AbortSignal.any([signal, AbortSignal.timeout(30_000)]),
      headers: {
        authorization: 'Bearer ' + grant.token,
        'x-teloa-proof': requestProof(this.key, grant.token, method, path, digest),
        ...(bytes
          ? { 'content-type': 'application/octet-stream', 'content-digest': contentDigest(digest) }
          : {}),
      },
      ...(bytes ? { body: new Uint8Array(bytes) } : {}),
    })
    if (!response.ok) {
      await response.body?.cancel()
      throw new Error('File channel rejected the request')
    }
    return response
  }
  private async upload(grant: FileGrant, source: Source, signal: AbortSignal) {
    if (!grant.complete) {
      const received = new Set(grant.received)
      for (let i = 0; i < Math.ceil(source.file.bytes / filePartBytes); i++) {
        if (received.has(i)) continue
        const part = source.bytes.subarray(i * filePartBytes, (i + 1) * filePartBytes)
        const response = await this.http(grant, 'parts/' + i, 'PUT', signal, part)
        const receipt = await response.json()
        if (receipt.number !== i || receipt.digest !== sha256(part))
          throw new Error('Unexpected file part receipt')
      }
      const receipt = await (await this.http(grant, 'complete', 'POST', signal)).json()
      if (
        receipt.type !== 'fileReceipt' ||
        receipt.executionId !== grant.executionId ||
        receipt.file?.id !== source.file.id ||
        receipt.file?.digest !== source.file.digest ||
        receipt.file?.bytes !== source.file.bytes
      )
        throw new Error('Unexpected file receipt')
    }
    if (!signal.aborted) {
      const { executionId, eventId, seq } = source.event
      this.send({
        type: 'event',
        executionId,
        eventId,
        seq,
        data: { kind: 'fileRef', file: source.file },
      })
      this.sources.delete(source.file.id)
    }
  }
  private async download(grant: FileGrant, destination: Destination, signal: AbortSignal) {
    if (!grant.complete) throw new Error('Unsealed file')
    const parts: Buffer[] = []
    for (let i = 0; i < Math.ceil(grant.file.bytes / filePartBytes); i++) {
      const res = await this.http(grant, 'parts/' + i, 'GET', signal)
      const size = Math.min(filePartBytes, grant.file.bytes - i * filePartBytes)
      if (Number(res.headers.get('content-length')) !== size) {
        await res.body?.cancel()
        throw new Error('Unexpected file part length')
      }
      const bytes = Buffer.from(await res.arrayBuffer())
      if (
        bytes.length !== size ||
        res.headers.get('content-digest') !== contentDigest(sha256(bytes))
      )
        throw new Error('Unexpected file part digest')
      parts.push(bytes)
    }
    const bytes = Buffer.concat(parts)
    if (bytes.length !== grant.file.bytes || sha256(bytes) !== grant.file.digest)
      throw new Error('Unexpected file digest')
    if (!signal.aborted) {
      this.destinations.delete(grant.file.id)
      destination.finish(bytes)
    }
  }
}
