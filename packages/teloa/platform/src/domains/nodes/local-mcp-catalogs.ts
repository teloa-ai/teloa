import type { KeyObject } from 'node:crypto'
import type { Context } from 'cordis'
import { WebSocket } from 'ws'
import {
  CatalogParts,
  catalogPartsRoute,
  encodeControl,
  localMcpCatalogResult,
  sameBinding,
  signSkillRecheck,
  verifyLocalMcpCatalogPermit,
  verifyLocalMcpCatalogResult,
  type CatalogProgress,
  type LocalMcpCatalogPermit,
  type LocalMcpCatalogResult,
  type Pairing,
  type SkillAuthorityReply,
  type SkillAuthorityRequest,
} from '@teloa/protocol/node'
import { HttpError } from '../http/index.ts'

type Target = { pairing: Pairing; origin?: URL }
type Check = {
  permit: LocalMcpCatalogPermit
  digest: string
  socket: WebSocket
  target: Target
  signal: AbortSignal
  stop: AbortController
  input: CatalogParts
  result?: CatalogParts
  inputSent: boolean
  assertCurrent: () => Promise<void>
  complete: (result: LocalMcpCatalogResult) => void
}
const unavailable = () => new HttpError(409, 'local_mcp_catalog_unavailable')

export class LocalMcpCatalogChecks {
  private readonly targets = new WeakMap<WebSocket, Target>()
  private readonly checks = new Map<string, Check>()
  constructor(
    ctx: Context,
    private readonly signingKey: KeyObject,
    private readonly socketFor: (node: string) => WebSocket | undefined,
  ) {
    for (const method of ['GET', 'PUT'])
      ctx.http.route(ctx, method, catalogPartsRoute, async ({ params, request, response }) => {
        const check = this.checks.get(params.id!),
          kind = params.kind
        const file = kind === 'input' ? check?.input : kind === 'result' ? check?.result : undefined
        if (!check || check.target.origin || !file) throw new HttpError(404, 'catalog_part_missing')
        await file.serve(Number(params.part), request, response)
      })
  }
  enable(socket: WebSocket, pairing: Pairing, origin?: URL) {
    this.targets.set(socket, { pairing, ...(origin ? { origin } : {}) })
    socket.once('close', () => this.detach(socket))
  }
  detach(socket: WebSocket) {
    this.targets.delete(socket)
    for (const check of this.checks.values()) if (check.socket === socket) check.stop.abort()
  }
  supports(node: string) {
    const socket = this.socketFor(node)
    return !!socket && this.targets.has(socket)
  }
  async inspect(permit: LocalMcpCatalogPermit, bytes: Buffer, assertCurrent: () => Promise<void>) {
    const { id, pin } = permit.claim,
      socket = this.socketFor(pin.binding.nodeId)
    if (!socket) throw new HttpError(503, 'node_offline')
    const target = this.targets.get(socket)
    if (
      !target ||
      target.pairing.platformKey !== pin.platformKey ||
      !sameBinding(pin.binding, target.pairing.binding)
    )
      throw new HttpError(409, 'mcp_node_update_required')
    if (
      this.checks.size >= 16 ||
      [...this.checks.values()].filter((c) => c.socket === socket).length >= 4
    )
      throw new HttpError(429, 'local_mcp_catalog_busy')
    if (this.checks.has(id)) throw unavailable()
    const digest = verifyLocalMcpCatalogPermit(pin, permit)
    const stop = new AbortController(),
      signal = AbortSignal.any([
        stop.signal,
        AbortSignal.timeout(Math.max(1, permit.claim.expiresAt - Date.now())),
      ])
    const input = new CatalogParts(id, 'input', bytes, target.pairing.nodeKey, signal)
    if (
      input.reference.bytes !== permit.claim.input.bytes ||
      input.reference.digest !== permit.claim.input.digest
    )
      throw unavailable()
    try {
      return await new Promise<LocalMcpCatalogResult>((resolve, reject) => {
        signal.addEventListener('abort', () => reject(unavailable()), { once: true })
        this.checks.set(id, {
          permit,
          socket,
          target,
          digest,
          signal,
          stop,
          input,
          assertCurrent,
          complete: resolve,
          inputSent: false,
        })
        socket.send(
          encodeControl({
            type: 'catalogStart',
            permit,
            transfer: target.origin ? 'platform-dials' : 'node-dials',
          }),
          (err) => {
            if (err) stop.abort()
          },
        )
      })
    } finally {
      this.checks.delete(id)
      stop.abort()
      if (socket.readyState === WebSocket.OPEN)
        socket.send(encodeControl({ type: 'catalogTransfer', id, action: 'close' }))
    }
  }
  recheck(
    socket: WebSocket,
    request: SkillAuthorityRequest,
  ): Promise<SkillAuthorityReply> | undefined {
    if (request.kind !== 'recheck') return
    const job = this.checks.get(request.check.invocationId)
    if (!job) return
    const check = request.check
    if (job.socket !== socket || check.purpose !== 'continue' || check.permitDigest !== job.digest)
      return Promise.resolve({ kind: 'unavailable' })
    return job.assertCurrent().then(() => {
      job.signal.throwIfAborted()
      return { kind: 'recheck', proof: signSkillRecheck(this.signingKey, check) }
    })
  }
  async progress(socket: WebSocket, frame: CatalogProgress) {
    const job = this.checks.get(frame.id)
    if (!job || job.socket !== socket) return
    try {
      if (frame.step.kind === 'unavailable') throw unavailable()
      const origin = job.target.origin
      if (frame.step.kind === 'accept-input') {
        if (!origin || job.inputSent) throw unavailable()
        job.inputSent = true
        await job.assertCurrent()
        await job.input.exchange(origin, this.signingKey)
        return
      }
      if (job.result || (origin && !job.inputSent)) throw unavailable()
      const inbox = new CatalogParts(
        frame.id,
        'result',
        frame.step,
        job.target.pairing.nodeKey,
        job.signal,
      )
      job.result = inbox
      if (!origin)
        socket.send(
          encodeControl({ type: 'catalogTransfer', id: frame.id, action: 'accept-result' }),
        )
      const bytes = origin ? await inbox.exchange(origin, this.signingKey) : await inbox.bytes()
      const result = localMcpCatalogResult.parse(
        JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes)),
      )
      verifyLocalMcpCatalogResult(job.permit, result)
      await job.assertCurrent()
      job.signal.throwIfAborted()
      job.complete(result)
    } catch {
      job.stop.abort()
    }
  }
}
