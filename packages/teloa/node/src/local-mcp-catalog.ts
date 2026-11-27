import type { KeyObject } from 'node:crypto'
import type { IncomingMessage, ServerResponse } from 'node:http'
import { WebSocket } from 'ws'
import {
  CatalogParts,
  canonicalJson,
  encodeControl,
  sameBinding,
  verifyLocalMcpCatalogPermit,
  type CatalogProgress,
  type CatalogStart,
  type CatalogTransfer,
  type Pairing,
} from '@teloa/protocol/node'
import { inspectMcpOnSkillHost } from './host-skill-run.ts'
import type { NodeSkillAuthority } from './skill-authority.ts'

type Job = {
  socket: WebSocket
  stop: AbortController
  input: CatalogParts
  result?: CatalogParts
  uploading: boolean
  origin?: URL
}
/** An operator-paired execution host is required even for a read-only installation check. */
export class NodeLocalMcpCatalogs {
  private readonly jobs = new Map<string, Job>()
  constructor(
    private readonly key: KeyObject,
    private readonly pairing: Pairing,
    private readonly authority: NodeSkillAuthority,
    private readonly directory?: string,
  ) {}
  async start(
    socket: WebSocket,
    frame: CatalogStart,
    origin: URL | undefined,
    acceptsHttp: boolean,
  ) {
    const { permit } = frame,
      { id, pin } = permit.claim
    const notify = (step: CatalogProgress['step']) => {
      if (socket.readyState === WebSocket.OPEN)
        socket.send(encodeControl({ type: 'catalogProgress', id, step }))
    }
    if (this.jobs.has(id)) return
    if (
      !this.directory ||
      this.jobs.size >= 4 ||
      pin.platformKey !== this.pairing.platformKey ||
      !sameBinding(pin.binding, this.pairing.binding) ||
      (frame.transfer === 'node-dials' ? !origin : !acceptsHttp)
    )
      return notify({ kind: 'unavailable' })
    const stop = new AbortController()
    let job: Job | undefined
    try {
      verifyLocalMcpCatalogPermit(pin, permit)
      const signal = AbortSignal.any([
        stop.signal,
        AbortSignal.timeout(Math.max(1, permit.claim.expiresAt - Date.now())),
      ])
      const input = new CatalogParts(id, 'input', permit.claim.input, pin.platformKey, signal)
      const target = frame.transfer === 'node-dials' ? origin : undefined
      job = { socket, stop, input, uploading: false, ...(target ? { origin: target } : {}) }
      this.jobs.set(id, job)
      signal.addEventListener(
        'abort',
        () => {
          if (this.jobs.get(id) === job) this.jobs.delete(id)
        },
        { once: true },
      )
      if (!target) notify({ kind: 'accept-input' })
      const bytes = target ? await input.exchange(target, this.key) : await input.bytes()
      const observed = await inspectMcpOnSkillHost(
        this.directory,
        this.pairing,
        permit,
        async () => bytes,
        (check, scope) => this.authority.recheck(check, scope),
        signal,
      )
      signal.throwIfAborted()
      const result = new CatalogParts(
        id,
        'result',
        Buffer.from(canonicalJson(observed)),
        pin.platformKey,
        signal,
      )
      job.result = result
      notify({ kind: 'found', ...result.reference })
    } catch {
      if (!stop.signal.aborted) notify({ kind: 'unavailable' })
      stop.abort()
    }
  }
  async transfer(socket: WebSocket, frame: CatalogTransfer) {
    const job = this.jobs.get(frame.id)
    if (!job || job.socket !== socket) return
    if (frame.action === 'close') {
      job.stop.abort()
      return
    }
    if (!job.result || !job.origin || job.uploading) return
    job.uploading = true
    try {
      await job.result.exchange(job.origin, this.key)
    } catch {
      if (!job.stop.signal.aborted && socket.readyState === WebSocket.OPEN)
        socket.send(
          encodeControl({
            type: 'catalogProgress',
            id: frame.id,
            step: { kind: 'unavailable' },
          }),
        )
    } finally {
      job.stop.abort()
    }
  }
  serve(id: string, kind: string, part: number, req: IncomingMessage, res: ServerResponse) {
    const job = this.jobs.get(id)
    const file = kind === 'input' ? job?.input : kind === 'result' ? job?.result : undefined
    if (!job || job.origin || !file) {
      res.writeHead(404).end()
      return
    }
    return file.serve(part, req, res)
  }
  detach(socket: WebSocket) {
    for (const job of this.jobs.values()) if (job.socket === socket) job.stop.abort()
  }
}
