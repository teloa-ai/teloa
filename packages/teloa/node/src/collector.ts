import { randomUUID, type KeyObject } from 'node:crypto'
import { once } from 'node:events'
import type { IncomingMessage, ServerResponse } from 'node:http'
import { readHistory, SourceReadError } from '@teloa/source-http'
import {
  collectionKey,
  collectionFailures,
  collectionPageBytes,
  collectionResultPath,
  SignedFileParts,
  checkRequestProof,
  openCollectionInput,
  requestProof,
  sha256,
  contentDigest,
  filePartBytes,
  type Pairing,
  type CollectionNotice,
  type CollectionResultReady,
} from '@teloa/protocol/node'
import type { PrivateInputChannel } from './private-input-channel.ts'

/** Runs the declared read-only connector. Credentials and unselected source fields stay out of the journal and the model. */
export class NodeCollector {
  private active = new Map<string, { controller: AbortController; run: Promise<void> }>()
  private channel: PrivateInputChannel | undefined
  private readonly published = new Map<string, { jobId: string; file: SignedFileParts }>()
  private readonly key: KeyObject
  private readonly pairing: Pairing
  constructor(
    key: KeyObject,
    pairing: Pairing,
    private readonly notify: (frame: CollectionResultReady) => void,
  ) {
    this.key = key
    this.pairing = pairing
  }
  attach(channel: PrivateInputChannel | undefined) {
    this.detach()
    this.channel = channel
  }
  detach() {
    this.channel = undefined
    for (const job of this.active.values()) job.controller.abort()
  }
  async stop() {
    this.detach()
    await Promise.allSettled([...this.active.values()].map((j) => j.run))
  }
  receive(notice: CollectionNotice) {
    if (
      !this.channel ||
      !this.pairing.binding.teamId ||
      this.active.has(notice.jobId) ||
      this.active.size >= 4
    )
      return
    const controller = new AbortController()
    const run = this.perform(
      this.channel,
      notice,
      AbortSignal.any([controller.signal, AbortSignal.timeout(90_000)]),
    )
      .catch(() => {})
      .finally(() => this.active.delete(notice.jobId))
    this.active.set(notice.jobId, { controller, run })
  }
  received(jobId: string, ticket: string) {
    if (this.published.get(ticket)?.jobId === jobId) this.active.get(jobId)?.controller.abort()
  }
  serve(ticket: string, part: number, req: IncomingMessage, res: ServerResponse) {
    const entry = this.published.get(ticket)
    if (entry) return entry.file.serve(part, req, res)
    res.writeHead(404, { 'cache-control': 'no-store' }).end()
  }
  private async publish({ jobId, token }: CollectionNotice, bytes: Buffer, signal: AbortSignal) {
    signal.throwIfAborted()
    const ticket = randomUUID()
    const file = new SignedFileParts(ticket, 'source-page', bytes, this.pairing.platformKey, signal)
    this.published.set(ticket, { jobId, file })
    try {
      this.notify({
        type: 'collectionResultReady',
        jobId,
        ticket,
        ...file.reference,
        proof: requestProof(
          this.key,
          token,
          'POST',
          collectionResultPath(jobId, ticket),
          file.reference.digest,
        ),
      })
      if (!signal.aborted) await once(signal, 'abort')
    } finally {
      this.published.delete(ticket)
    }
  }
  private async perform(
    channel: PrivateInputChannel,
    notice: CollectionNotice,
    signal: AbortSignal,
  ) {
    const { jobId, token } = notice,
      root = '/node/collections/' + jobId + '/'
    const request = async (method: string, action: string, body: Buffer) => {
      signal.throwIfAborted()
      if (!(channel instanceof URL)) throw Error('Collection callback unavailable')
      const path = root + action,
        digest = sha256(body)
      const response = await fetch(new URL(path, channel), {
        method,
        body: new Uint8Array(body),
        signal: AbortSignal.any([signal, AbortSignal.timeout(20000)]),
        redirect: 'error',
        headers: {
          authorization: 'Bearer ' + token,
          'content-type': action.startsWith('parts/')
            ? 'application/octet-stream'
            : 'application/json',
          'content-digest': contentDigest(digest),
          'x-teloa-proof': requestProof(this.key, token, method, path, digest),
        },
      })
      if (!response.ok) {
        await response.body?.cancel()
        throw new Error('collection_http_' + response.status)
      }
      return response.json()
    }
    const post = (action: string, value: unknown) =>
      request('POST', action, Buffer.from(JSON.stringify(value)))
    const fail = (reason: string) =>
      channel instanceof URL
        ? post('failure', reason)
        : this.publish(notice, Buffer.from(JSON.stringify({ failure: reason })), signal)
    const ephemeral = await collectionKey()
    let result: Awaited<ReturnType<typeof readHistory>>
    try {
      let sealed: string | undefined
      if (channel instanceof URL) {
        const envelope = await post('input', ephemeral.publicKey)
        if (
          typeof envelope.sealed !== 'string' ||
          typeof envelope.proof !== 'string' ||
          !checkRequestProof(
            this.pairing.platformKey,
            token,
            'RESPONSE',
            root + 'input',
            sha256(envelope.sealed),
            envelope.proof,
          )
        )
          throw new Error('invalid_collection_input')
        sealed = envelope.sealed
      } else sealed = await channel.readCollection(notice, ephemeral.publicKey, signal)
      if (!sealed) throw new Error('invalid_collection_input')
      const grant = await openCollectionInput(ephemeral.privateKey, sealed)
      if (
        grant.jobId !== jobId ||
        grant.nodeId !== this.pairing.binding.nodeId ||
        grant.teamId !== this.pairing.binding.teamId ||
        Date.parse(grant.expiresAt) <= Date.now()
      )
        throw new Error('invalid_collection_input')
      const auth = grant.authentication
      const secret =
        auth.kind === 'environment'
          ? process.env[auth.variable]
          : auth.kind === 'bearer'
            ? auth.value
            : undefined
      if (auth.kind !== 'none' && !secret)
        throw new SourceReadError(409, 'runtime_credential_missing')
      result = await readHistory(grant.endpoint, grant.cursor, grant.mapping, secret, signal)
    } catch (err) {
      if (signal.aborted) return
      const safe = collectionFailures.safeParse(
        err instanceof SourceReadError ? err.message : 'source_configuration_unavailable',
      )
      await fail(safe.success ? safe.data : 'source_unavailable')
      return
    }
    const bytes = Buffer.from(JSON.stringify(result))
    if (bytes.length > collectionPageBytes) {
      await fail('source_page_too_large')
      return
    }
    if (!(channel instanceof URL)) return this.publish(notice, bytes, signal)
    const manifest = { bytes: bytes.length, digest: sha256(bytes) }
    const opened = await post('manifest', manifest)
    if (opened.complete) return
    const received = new Set<number>(opened.received)
    for (let i = 0; i * filePartBytes < bytes.length; i++)
      if (!received.has(i))
        await request(
          'PUT',
          'parts/' + i,
          bytes.subarray(i * filePartBytes, (i + 1) * filePartBytes),
        )
    await post('complete', manifest)
  }
}
