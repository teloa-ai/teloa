import { randomUUID, type KeyObject } from 'node:crypto'
import type { IncomingMessage, ServerResponse } from 'node:http'
import { WebSocket } from 'ws'
import {
  checkRequestProof,
  encodeControl,
  requestProof,
  sha256,
  speechLifetime,
  speechOfferDigest,
  speechPath,
  speechStateDigest,
  type Pairing,
  type SpeechOffer,
  type SpeechReply,
  type SpeechState,
} from '@teloa/protocol/node'
import { HttpError } from '../http/index.ts'

interface Peer {
  pairing: Pairing
  origin?: URL | undefined
}
interface Request extends Peer {
  offer: SpeechOffer
  audio: Buffer | undefined
  socket: WebSocket
  transferred: boolean
  authorize: () => Promise<void>
  signal: AbortSignal
  result: { resolve: (state: SpeechState) => void; reject: (error: unknown) => void }
}
const unavailable = () => new HttpError(503, 'speech_unavailable')

export class SpeechRequests {
  private readonly peers = new WeakMap<WebSocket, Peer>()
  private readonly requests = new Map<string, Request>()
  constructor(private key: KeyObject) {}
  enable(socket: WebSocket, pairing: Pairing, origin?: URL) {
    this.peers.set(socket, { pairing, origin })
    socket.once('close', () => {
      for (const request of this.requests.values())
        if (request.socket === socket) request.result.reject(unavailable())
    })
  }
  async run(
    socket: WebSocket | undefined,
    conversationId: string,
    audio: Buffer | undefined,
    signal: AbortSignal,
    authorize: () => Promise<void>,
  ) {
    signal.throwIfAborted()
    const peer = socket && this.peers.get(socket)
    if (!socket || socket.readyState !== WebSocket.OPEN || !peer) throw unavailable()
    if (this.requests.size >= 4) throw new HttpError(429, 'speech_busy')
    const id = randomUUID(),
      path = speechPath(id)
    const fields: Omit<SpeechOffer, 'proof'> = {
      type: 'speechOffer',
      id,
      conversationId,
      expires: Date.now() + speechLifetime,
      intent: audio
        ? {
            kind: 'transcribe',
            transport: peer.origin ? 'receive' : 'fetch',
            bytes: audio.length,
            digest: sha256(audio),
          }
        : { kind: 'check' },
    }
    const offer = {
      ...fields,
      proof: requestProof(
        this.key,
        id,
        'OFFER',
        path,
        speechOfferDigest(peer.pairing.binding, fields),
      ),
    }
    const lifetime = new AbortController()
    const deadline = AbortSignal.any([signal, lifetime.signal, AbortSignal.timeout(speechLifetime)])
    const abort = () => this.requests.get(id)?.result.reject(unavailable())
    try {
      const state = await new Promise<SpeechState>((resolve, reject) => {
        const request: Request = {
          ...peer,
          socket,
          offer,
          audio,
          transferred: false,
          authorize,
          signal: deadline,
          result: { resolve, reject },
        }
        this.requests.set(id, request)
        deadline.addEventListener('abort', abort, { once: true })
        socket.send(encodeControl(offer), (error) => {
          if (error) reject(unavailable())
        })
      })
      if (state.status === 'unavailable') throw unavailable()
      await authorize()
      return state
    } finally {
      deadline.removeEventListener('abort', abort)
      this.requests.delete(id)
      lifetime.abort()
      if (socket.readyState === WebSocket.OPEN)
        socket.send(
          encodeControl({
            type: 'cancelSpeech',
            id,
            proof: requestProof(this.key, id, 'CANCEL', path, sha256('')),
          }),
        )
    }
  }
  async receive(socket: WebSocket, frame: SpeechReply) {
    const r = this.requests.get(frame.id),
      path = speechPath(frame.id)
    if (!r || socket !== r.socket || r.signal.aborted) return
    if (
      !checkRequestProof(
        r.pairing.nodeKey,
        frame.id,
        'RESULT',
        path,
        speechStateDigest(frame.state),
        frame.proof,
      )
    ) {
      r.result.reject(unavailable())
      return
    }
    const intent = r.offer.intent,
      status = frame.state.status
    if (status !== 'receive') {
      if (
        (status === 'ready' && intent.kind !== 'check') ||
        (status === 'transcribed' && (!r.transferred || intent.kind !== 'transcribe'))
      ) {
        r.result.reject(unavailable())
        return
      }
      r.result.resolve(frame.state)
      return
    }
    if (
      r.transferred ||
      !r.origin ||
      !r.audio ||
      intent.kind !== 'transcribe' ||
      intent.transport !== 'receive'
    )
      return
    r.transferred = true
    try {
      await r.authorize()
      r.signal.throwIfAborted()
      const response = await fetch(new URL(path, r.origin), {
        method: 'PUT',
        signal: r.signal,
        redirect: 'error',
        headers: {
          'content-type': 'audio/wav',
          'x-teloa-proof': requestProof(this.key, frame.id, 'PUT', path, intent.digest),
        },
        body: new Uint8Array(
          r.audio.buffer,
          r.audio.byteOffset,
          r.audio.length,
        ) as Uint8Array<ArrayBuffer>,
      })
      await response.body?.cancel()
      if (!response.ok) throw unavailable()
    } catch (error) {
      r.result.reject(error)
    }
  }
  async download(id: string, req: IncomingMessage, res: ServerResponse) {
    const r = this.requests.get(id),
      intent = r?.offer.intent,
      proof = req.headers['x-teloa-proof']
    if (
      !r ||
      r.signal.aborted ||
      r.transferred ||
      r.socket.readyState !== WebSocket.OPEN ||
      !r.audio ||
      intent?.kind !== 'transcribe' ||
      intent.transport !== 'fetch' ||
      typeof proof !== 'string' ||
      !checkRequestProof(r.pairing.nodeKey, id, 'GET', speechPath(id), intent.digest, proof)
    )
      throw new HttpError(403, 'speech_transfer_unavailable')
    r.transferred = true
    try {
      await r.authorize()
      r.signal.throwIfAborted()
      res.writeHead(200, {
        'content-type': 'audio/wav',
        'content-length': r.audio.length,
        'cache-control': 'no-store',
      })
      res.end(r.audio)
    } catch (error) {
      r.result.reject(error)
      throw error
    }
  }
}
