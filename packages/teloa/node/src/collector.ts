import type { KeyObject } from 'node:crypto'
import { readHistory, SourceReadError } from '@teloa/source-http'
import {
  collectionKey,
  collectionFailures,
  collectionPageBytes,
  checkRequestProof,
  openCollectionInput,
  requestProof,
  sha256,
  contentDigest,
  filePartBytes,
  type Pairing,
  type CollectionNotice,
} from '@teloa/protocol/node'

/** Runs the declared read-only connector. Credentials and unselected source fields stay out of the journal and the model. */
export class NodeCollector {
  private active = new Map<string, { controller: AbortController; run: Promise<void> }>()
  private origin: URL | undefined
  private readonly key: KeyObject
  private readonly pairing: Pairing
  constructor(key: KeyObject, pairing: Pairing) {
    this.key = key
    this.pairing = pairing
  }
  attach(origin: URL | undefined) {
    this.detach()
    this.origin = origin
  }
  detach() {
    this.origin = undefined
    for (const job of this.active.values()) job.controller.abort()
  }
  async stop() {
    this.detach()
    await Promise.allSettled([...this.active.values()].map((j) => j.run))
  }
  receive(notice: CollectionNotice) {
    if (
      !this.origin ||
      !this.pairing.binding.teamId ||
      this.active.has(notice.jobId) ||
      this.active.size >= 4
    )
      return
    const controller = new AbortController()
    const run = this.perform(this.origin, notice, controller.signal)
      .catch(() => {})
      .finally(() => this.active.delete(notice.jobId))
    this.active.set(notice.jobId, { controller, run })
  }
  private async perform(origin: URL, notice: CollectionNotice, signal: AbortSignal) {
    const { jobId, token } = notice,
      root = '/node/collections/' + jobId + '/'
    const request = async (method: string, action: string, body: Buffer) => {
      signal.throwIfAborted()
      const path = root + action,
        digest = sha256(body)
      const response = await fetch(new URL(path, origin), {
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
    const ephemeral = await collectionKey()
    let result: Awaited<ReturnType<typeof readHistory>>
    try {
      const { sealed, proof } = await post('input', ephemeral.publicKey)
      if (
        typeof sealed !== 'string' ||
        typeof proof !== 'string' ||
        !checkRequestProof(
          this.pairing.platformKey,
          token,
          'RESPONSE',
          root + 'input',
          sha256(sealed),
          proof,
        )
      )
        throw new Error('invalid_collection_input')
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
      await post('failure', safe.success ? safe.data : 'source_unavailable')
      return
    }
    const bytes = Buffer.from(JSON.stringify(result)),
      manifest = { bytes: bytes.length, digest: sha256(bytes) }
    if (bytes.length > collectionPageBytes) {
      await post('failure', 'source_page_too_large')
      return
    }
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
