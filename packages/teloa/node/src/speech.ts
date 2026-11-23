import type { KeyObject } from 'node:crypto'
import type { IncomingMessage, ServerResponse } from 'node:http'
import { WebSocket } from 'ws'
import { validVoiceRecording } from '@teloa/protocol'
import {
  checkRequestProof,
  ControlError,
  encodeControl,
  readRecording,
  requestProof,
  sha256,
  speechLifetime,
  speechOfferDigest,
  speechPath,
  speechReply,
  speechStateDigest,
  type CancelSpeech,
  type LocalSpeech,
  type Pairing,
  type SpeechOffer,
  type SpeechState,
} from '@teloa/protocol/node'

interface Job {
  socket: WebSocket
  controller: AbortController
  offer: SpeechOffer
  receive?: (audio: Buffer) => void
}
export class NodeSpeech {
  private readonly peers = new WeakMap<WebSocket, { origin?: URL | undefined }>()
  private readonly jobs = new Map<string, Job>()
  private readonly running = new Set<Promise<void>>()
  constructor(
    private driver: LocalSpeech,
    private pairing: Pairing,
    private key: KeyObject,
  ) {}
  enable(socket: WebSocket, origin?: URL) {
    this.peers.set(socket, { origin })
  }
  detach(socket: WebSocket) {
    this.peers.delete(socket)
    for (const job of this.jobs.values()) if (job.socket === socket) job.controller.abort()
  }
  private reply(socket: WebSocket, id: string, state: SpeechState) {
    if (socket.readyState !== WebSocket.OPEN) return
    const proof = requestProof(this.key, id, 'RESULT', speechPath(id), speechStateDigest(state))
    socket.send(encodeControl(speechReply.parse({ type: 'speechReply', id, state, proof })))
  }
  handle(socket: WebSocket, offer: SpeechOffer | CancelSpeech) {
    const peer = this.peers.get(socket)
    if (!peer) throw new ControlError('speech_not_negotiated')
    const path = speechPath(offer.id)
    if (offer.type === 'cancelSpeech') {
      if (
        !checkRequestProof(
          this.pairing.platformKey,
          offer.id,
          'CANCEL',
          path,
          sha256(''),
          offer.proof,
        )
      )
        throw new ControlError('invalid_speech_authority')
      const job = this.jobs.get(offer.id)
      if (job?.socket === socket) job.controller.abort()
      return
    }
    const remaining = offer.expires - Date.now()
    if (
      remaining <= 0 ||
      remaining > speechLifetime ||
      !checkRequestProof(
        this.pairing.platformKey,
        offer.id,
        'OFFER',
        path,
        speechOfferDigest(this.pairing.binding, offer),
        offer.proof,
      )
    )
      throw new ControlError('invalid_speech_authority')
    if (this.jobs.has(offer.id)) return
    if (this.jobs.size >= 4) {
      this.reply(socket, offer.id, { status: 'unavailable' })
      return
    }
    const job: Job = { socket, controller: new AbortController(), offer }
    this.jobs.set(offer.id, job)
    const timer = setTimeout(() => job.controller.abort(), remaining).unref()
    const run = this.process(job, peer.origin)
      .catch((error: unknown) => {
        if (!job.controller.signal.aborted)
          this.reply(socket, offer.id, {
            status:
              error instanceof Error && error.message === 'speech_unprepared'
                ? 'unprepared'
                : 'unavailable',
          })
      })
      .finally(() => {
        clearTimeout(timer)
        this.jobs.delete(offer.id)
        this.running.delete(run)
      })
    this.running.add(run)
  }
  private async process(job: Job, origin?: URL) {
    const { id, intent } = job.offer,
      signal = job.controller.signal
    if (intent.kind === 'check') {
      const ready = await this.driver.ready(signal)
      signal.throwIfAborted()
      this.reply(job.socket, id, { status: ready ? 'ready' : 'unprepared' })
      return
    }
    let bytes: Buffer
    if (intent.transport === 'receive') {
      let stop: (() => void) | undefined
      try {
        bytes = await new Promise<Buffer>((resolve, reject) => {
          stop = () => reject(Error('speech_cancelled'))
          signal.addEventListener('abort', stop, { once: true })
          job.receive = resolve
          this.reply(job.socket, id, { status: 'receive' })
        })
      } finally {
        delete job.receive
        if (stop) signal.removeEventListener('abort', stop)
      }
    } else {
      if (!origin) throw Error('speech_unavailable')
      const path = speechPath(id),
        proof = requestProof(this.key, id, 'GET', path, intent.digest)
      const response = await fetch(new URL(path, origin), {
        redirect: 'error',
        signal,
        headers: { 'x-teloa-proof': proof },
      })
      if (
        !response.ok ||
        !response.body ||
        Number(response.headers.get('content-length')) !== intent.bytes
      ) {
        await response.body?.cancel()
        throw Error('invalid_recording')
      }
      bytes = await readRecording(response.body, intent.bytes)
    }
    try {
      if (sha256(bytes) !== intent.digest || !validVoiceRecording(bytes))
        throw Error('invalid_recording')
      const text = await this.driver.transcribe(bytes, signal)
      signal.throwIfAborted()
      this.reply(job.socket, id, { status: 'transcribed', text })
    } finally {
      bytes.fill(0)
    }
  }
  async upload(id: string, req: IncomingMessage, res: ServerResponse) {
    const job = this.jobs.get(id),
      intent = job?.offer.intent,
      proof = req.headers['x-teloa-proof']
    const end = (status: number) => {
      res.writeHead(status, { 'cache-control': 'no-store' })
      res.end()
    }
    if (
      !job ||
      !job.receive ||
      job.controller.signal.aborted ||
      job.socket.readyState !== WebSocket.OPEN ||
      intent?.kind !== 'transcribe' ||
      intent.transport !== 'receive' ||
      typeof proof !== 'string' ||
      !checkRequestProof(this.pairing.platformKey, id, 'PUT', speechPath(id), intent.digest, proof)
    )
      return end(403)
    if (Number(req.headers['content-length']) !== intent.bytes) return end(422)
    const deliver = job.receive
    delete job.receive
    const cancel = () => {
      if (!req.complete) req.destroy()
    }
    job.controller.signal.addEventListener('abort', cancel, { once: true })
    try {
      const bytes = await readRecording(req, intent.bytes)
      if (job.controller.signal.aborted || sha256(bytes) !== intent.digest) {
        bytes.fill(0)
        throw Error('invalid_recording')
      }
      deliver(bytes)
      end(204)
    } catch {
      job.controller.abort()
      if (!res.destroyed) end(422)
    } finally {
      job.controller.signal.removeEventListener('abort', cancel)
    }
  }
  async close() {
    for (const job of this.jobs.values()) job.controller.abort()
    await Promise.allSettled(this.running)
    await this.driver.close()
  }
}
