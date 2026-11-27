import type { KeyObject } from 'node:crypto'
import type { Context } from 'cordis'
import { WebSocket } from 'ws'
import {
  SignedFileParts,
  checkRequestProof,
  collectionResultPath,
  encodeControl,
  type Binding,
  type CollectionNotice,
  type CollectionResultReady,
  type Pairing,
} from '@teloa/protocol/node'

export type SaveCollectionPage = (
  result: CollectionResultReady,
  token: string,
  binding: Binding,
  read: () => Promise<Buffer>,
  signal: AbortSignal,
) => Promise<void>
type Dispatch = { token: string; stop: AbortController; signal: AbortSignal; receiving: boolean }
type Target = { pairing: Pairing; origin: URL; jobs: Map<string, Dispatch> }

/** Follow a manual or scheduled read only on the connection that received its current lease. */
export class ListeningCollections {
  private readonly targets = new WeakMap<WebSocket, Target>()
  private save: SaveCollectionPage | undefined
  constructor(private readonly key: KeyObject) {}
  register(ctx: Context, save: SaveCollectionPage) {
    this.save = save
    ctx.on('dispose', () => {
      if (this.save === save) this.save = undefined
    })
  }
  enable(socket: WebSocket, pairing: Pairing, origin: URL) {
    this.targets.set(socket, { pairing, origin, jobs: new Map() })
  }
  detach(socket: WebSocket) {
    const target = this.targets.get(socket)
    if (!target) return
    for (const job of target.jobs.values()) job.stop.abort()
    this.targets.delete(socket)
  }
  expects(socket: WebSocket, jobId: string, token: string) {
    return this.targets.get(socket)?.jobs.get(jobId)?.token === token
  }
  dispatch(socket: WebSocket, notice: CollectionNotice) {
    const target = this.targets.get(socket)
    if (!target) return false
    const { jobId, token } = notice
    const old = target.jobs.get(jobId)
    if (old?.token === token) return true
    old?.stop.abort()
    if (!this.save || target.jobs.size >= 4) return true
    const stop = new AbortController()
    const signal = AbortSignal.any([stop.signal, AbortSignal.timeout(90_000)])
    target.jobs.set(jobId, { token, stop, signal, receiving: false })
    signal.addEventListener('abort', () => target.jobs.delete(jobId), { once: true })
    socket.send(encodeControl(notice), (error) => {
      if (error) stop.abort()
    })
    return true
  }
  async receive(socket: WebSocket, result: CollectionResultReady) {
    const target = this.targets.get(socket)
    const job = target?.jobs.get(result.jobId)
    const save = this.save
    if (!target || !job || job.receiving || !save) return
    const path = collectionResultPath(result.jobId, result.ticket)
    if (
      !checkRequestProof(
        target.pairing.nodeKey,
        job.token,
        'POST',
        path,
        result.digest,
        result.proof,
      )
    )
      return
    job.receiving = true
    try {
      const read = async () => {
        const file = new SignedFileParts(
          result.ticket,
          'source-page',
          result,
          target.pairing.nodeKey,
          job.signal,
        )
        try {
          return await file.exchange(target.origin, this.key)
        } catch (error) {
          if (!(error instanceof TypeError) || job.signal.aborted) throw error
          // The source has already replied. Ask its paired Node only for the unfinished parts.
          return file.exchange(target.origin, this.key)
        }
      }
      await save(result, job.token, target.pairing.binding, read, job.signal)
      if (!job.signal.aborted && socket.readyState === WebSocket.OPEN)
        socket.send(
          encodeControl({
            type: 'collectionResultReceived',
            jobId: result.jobId,
            ticket: result.ticket,
          }),
        )
    } finally {
      job.stop.abort()
    }
  }
}
