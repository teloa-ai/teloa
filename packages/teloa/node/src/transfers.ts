import { createHash, type KeyObject } from 'node:crypto'
import { open } from 'node:fs/promises'
import { NodeFilePartListener } from './reverse-file-parts.ts'
import {
  contentDigest,
  ControlError,
  eventSizeLimit,
  filePartBytes,
  filePartTarget,
  type FilePartOperation,
  requestProof,
  sha256,
  type ControlFrame,
  type FileGrant,
  type FileRef,
  type PersistentEvent,
} from '@teloa/protocol/node'

type Source = { file: FileRef; event: PersistentEvent; bytes: Buffer }
type Destination = {
  output?: { path: string; signal: AbortSignal }
  file: FileRef
  executionId: string
  result: Promise<Buffer>
  finish: (bytes: Buffer) => void
  reject: (error: Error) => void
}
export class NodeTransfers {
  private readonly key: KeyObject
  private readonly send: (frame: ControlFrame) => void
  readonly listener: NodeFilePartListener
  private reverseEnabled = false
  private origin: URL | undefined
  private shutdown = new AbortController()
  private readonly sources = new Map<string, Source>()
  private readonly destinations = new Map<string, Destination>()
  private readonly jobs = new Set<string>()
  constructor(key: KeyObject, platformKey: string, send: (frame: ControlFrame) => void) {
    this.listener = new NodeFilePartListener(platformKey, send)
    this.key = key
    this.send = send
  }
  attach(origin?: URL, reverseEnabled = false) {
    this.detach()
    this.reverseEnabled = reverseEnabled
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
    this.reverseEnabled = false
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
    return this.read(executionId, file)
  }
  async requestToFile(executionId: string, file: FileRef, path: string, signal: AbortSignal) {
    signal.throwIfAborted()
    await this.read(executionId, file, { path, signal })
  }
  private read(
    executionId: string,
    file: FileRef,
    output?: Destination['output'],
  ): Promise<Buffer> {
    const existing = this.destinations.get(file.id)
    if (existing) {
      if (
        existing.output?.path !== output?.path ||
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
    const destination = { file, executionId, result, finish, reject, ...(output ? { output } : {}) }
    this.destinations.set(file.id, destination)
    if (output) {
      const cancel = () => {
        if (this.destinations.get(file.id) === destination) this.destinations.delete(file.id)
        reject(new Error('File transfer cancelled'))
      }
      output.signal.addEventListener('abort', cancel, { once: true })
      void result.then(
        () => output.signal.removeEventListener('abort', cancel),
        () => output.signal.removeEventListener('abort', cancel),
      )
    }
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
    const connection = this.shutdown.signal
    const signal = destination?.output
      ? AbortSignal.any([connection, destination.output.signal])
      : connection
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
        if (!connection.aborted) this.jobs.delete(grant.file.id)
      })
  }
  private async http(
    grant: FileGrant,
    operation: FilePartOperation,
    signal: AbortSignal,
    bytes?: Buffer,
  ) {
    const { path, method, digest } = filePartTarget(grant.file.id, operation)
    const proof = requestProof(this.key, grant.token, method, path, digest)
    if (!this.origin) {
      if (!this.reverseEnabled) throw new Error('No paired HTTP file channel')
      return this.listener.exchange(grant, operation, proof, signal, bytes)
    }
    const response = await fetch(new URL(path, this.origin), {
      method,
      redirect: 'error',
      signal: AbortSignal.any([signal, AbortSignal.timeout(30_000)]),
      headers: {
        authorization: 'Bearer ' + grant.token,
        'x-teloa-proof': proof,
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
        const response = await this.http(
          grant,
          { kind: 'storePart', number: i, digest: sha256(part) },
          signal,
          part,
        )
        const receipt = await response.json()
        if (receipt.number !== i || receipt.digest !== sha256(part))
          throw new Error('Unexpected file part receipt')
      }
      const receipt = await (await this.http(grant, { kind: 'complete' }, signal)).json()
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
    const parts: Buffer[] = [],
      hash = createHash('sha256')
    const out = destination.output ? await open(destination.output.path, 'wx', 0o600) : undefined
    try {
      for (let i = 0; i < Math.ceil(grant.file.bytes / filePartBytes); i++) {
        const res = await this.http(grant, { kind: 'readPart', number: i }, signal)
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
        hash.update(bytes)
        if (out) await out.writeFile(bytes)
        else parts.push(bytes)
      }
      if (hash.digest('hex') !== grant.file.digest) throw new Error('Unexpected file digest')
    } finally {
      await out?.close()
    }
    if (!signal.aborted && this.destinations.get(grant.file.id) === destination) {
      this.destinations.delete(grant.file.id)
      destination.finish(Buffer.concat(parts))
    }
  }
}
