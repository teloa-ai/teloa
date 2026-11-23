import { randomUUID, type KeyObject } from 'node:crypto'
import type { Context } from 'cordis'
import { WebSocket, WebSocketServer } from 'ws'
import { terminalWindow } from '@teloa/protocol'
import {
  authenticateTerminal,
  checkRequestProof,
  encodeControl,
  nodeTerminalPath,
  quoteDigest,
  requestProof,
  sha256,
  terminalCloseDigest,
  terminalDigest,
  type ControlFrame,
  type Pairing,
  type TerminalIntent,
} from '@teloa/protocol/node'
import { HttpError } from '../http/index.ts'

type Commission = Pick<
  TerminalIntent,
  'terminalId' | 'directory' | 'create' | 'cols' | 'rows' | 'shell'
>
interface Peer {
  control: WebSocket
  pairing: Pairing
  origin?: URL
  active: Set<WebSocket>
}
interface Ticket {
  peer: Peer
  intent: TerminalIntent
  connections: Set<WebSocket>
  ready: (socket: WebSocket) => void
  fail: (reason: Error) => void
}
interface Quote {
  peer: Peer
  digest: string
  resolve: (result: boolean) => void
  reject: (error: Error) => void
}
const unavailable = () => new HttpError(503, 'terminal_unavailable')

export class TerminalChannels {
  private readonly peers = new Map<string, Peer>()
  private readonly tickets = new Map<string, Ticket>()
  private readonly quotes = new Map<string, Quote>()
  constructor(
    ctx: Context,
    private readonly key: KeyObject,
  ) {
    const server = new WebSocketServer({
      noServer: true,
      maxPayload: terminalWindow,
      perMessageDeflate: false,
    })
    ctx.http.upgrade(ctx, nodeTerminalPath, (req, socket, head) => {
      const id = req.headers['x-teloa-terminal'],
        ticket = typeof id === 'string' ? this.tickets.get(id) : undefined
      if (
        !ticket ||
        req.headers.origin !== undefined ||
        ticket.intent.transport !== 'connect' ||
        ticket.connections.size >= 3 ||
        server.clients.size >= 128
      ) {
        socket.destroy()
        return
      }
      server.handleUpgrade(req, socket, head, (ws) => this.handshake(ticket, ws))
    })
    ctx.on('dispose', () => {
      for (const peer of this.peers.values()) this.disable(peer)
      server.close()
    })
  }
  enable(control: WebSocket, pairing: Pairing, origin?: URL) {
    const peer: Peer = { control, pairing, ...(origin ? { origin } : {}), active: new Set() }
    this.peers.set(pairing.binding.nodeId, peer)
    control.once('close', () => this.disable(peer))
  }
  private disable(peer: Peer) {
    if (this.peers.get(peer.pairing.binding.nodeId) === peer)
      this.peers.delete(peer.pairing.binding.nodeId)
    for (const ticket of this.tickets.values()) if (ticket.peer === peer) ticket.fail(unavailable())
    for (const q of this.quotes.values()) if (q.peer === peer) q.reject(unavailable())
    for (const ws of peer.active) ws.terminate()
  }
  private peer(id: string) {
    const peer = this.peers.get(id)
    if (!peer || peer.control.readyState !== WebSocket.OPEN) throw unavailable()
    return peer
  }
  available(id: string) {
    return this.peers.get(id)?.control.readyState === WebSocket.OPEN
  }
  attach(
    id: string,
    op: Commission,
    bound: (socket: WebSocket) => void,
    signal: AbortSignal,
  ): Promise<void> {
    signal.throwIfAborted()
    const peer = this.peer(id)
    if (this.tickets.size >= 64 || peer.active.size >= 32) throw new HttpError(429, 'terminal_busy')
    const intent: TerminalIntent = {
      ...op,
      type: 'attachTerminal',
      ticket: randomUUID(),
      transport: peer.origin ? 'listen' : 'connect',
      expires: Date.now() + 12000,
    }
    const proof = requestProof(
      this.key,
      intent.ticket,
      'TERMINAL-ATTACH',
      nodeTerminalPath,
      terminalDigest(peer.pairing.binding, intent),
    )
    return new Promise<void>((resolve, reject) => {
      const cleanup = () => {
        this.tickets.delete(intent.ticket)
        clearTimeout(timer)
        signal.removeEventListener('abort', abort)
        for (const ws of ticket.connections) ws.terminate()
      }
      const abort = () => ticket.fail(unavailable())
      const ticket: Ticket = {
        peer,
        intent,
        connections: new Set(),
        fail: (error) => {
          cleanup()
          reject(error)
        },
        ready: (socket) => {
          ticket.connections.delete(socket)
          cleanup()
          peer.active.add(socket)
          socket.once('close', () => peer.active.delete(socket))
          try {
            bound(socket)
            resolve()
          } catch (error) {
            socket.terminate()
            reject(error)
          }
        },
      }
      const timer = setTimeout(abort, 12000).unref()
      this.tickets.set(intent.ticket, ticket)
      signal.addEventListener('abort', abort, { once: true })
      peer.control.send(encodeControl({ ...intent, proof }), (error) => {
        if (error) abort()
      })
    })
  }
  private handshake(ticket: Ticket, socket: WebSocket) {
    if (this.tickets.get(ticket.intent.ticket) !== ticket) {
      socket.terminate()
      return
    }
    socket.on('error', () => {})
    ticket.connections.add(socket)
    socket.once('close', () => ticket.connections.delete(socket))
    authenticateTerminal('platform', socket, ticket.peer.pairing, this.key, ticket.intent, () => {
      if (
        this.tickets.get(ticket.intent.ticket) !== ticket ||
        this.peers.get(ticket.peer.pairing.binding.nodeId) !== ticket.peer
      ) {
        socket.terminate()
        return
      }
      ticket.ready(socket)
    })
  }
  listening(control: WebSocket, id: string) {
    const ticket = this.tickets.get(id)
    if (
      !ticket ||
      ticket.peer.control !== control ||
      !ticket.peer.origin ||
      ticket.intent.transport !== 'listen' ||
      ticket.connections.size
    )
      return
    const url = new URL(nodeTerminalPath, ticket.peer.origin)
    url.protocol = url.protocol === 'https:' ? 'wss:' : 'ws:'
    const socket = new WebSocket(url, {
      headers: { 'x-teloa-terminal': id },
      handshakeTimeout: 5000,
      followRedirects: false,
      perMessageDeflate: false,
      maxPayload: terminalWindow,
    })
    ticket.connections.add(socket)
    socket.once('error', () => {
      if (this.tickets.get(id) === ticket) ticket.fail(unavailable())
    })
    socket.once('open', () => this.handshake(ticket, socket))
  }
  stop(id: string, terminalId: string) {
    const peer = this.peers.get(id)
    if (peer?.control.readyState !== WebSocket.OPEN) return
    const expires = Date.now() + 8000
    peer.control.send(
      encodeControl({
        type: 'closeTerminal',
        terminalId,
        expires,
        proof: requestProof(
          this.key,
          terminalId,
          'TERMINAL-CLOSE',
          nodeTerminalPath,
          terminalCloseDigest(peer.pairing.binding, terminalId, expires),
        ),
      }),
    )
  }
  async quote(nodeId: string, terminalId: string, text: string) {
    const peer = this.peer(nodeId),
      id = randomUUID(),
      expires = Date.now() + 5000,
      digest = quoteDigest(peer.pairing.binding, terminalId, text, expires)
    if (this.quotes.size >= 64) throw new HttpError(429, 'terminal_busy')
    return new Promise<boolean>((resolve, reject) => {
      const timer = setTimeout(() => reject(unavailable()), 5000).unref()
      this.quotes.set(id, {
        peer,
        digest,
        resolve: (value) => {
          clearTimeout(timer)
          resolve(value)
        },
        reject: (e) => {
          clearTimeout(timer)
          reject(e)
        },
      })
      peer.control.send(
        encodeControl({
          type: 'checkTerminalQuote',
          id,
          terminalId,
          text,
          expires,
          proof: requestProof(this.key, id, 'TERMINAL-QUOTE', nodeTerminalPath, digest),
        }),
        (err) => {
          if (err) this.quotes.get(id)?.reject(unavailable())
        },
      )
    }).finally(() => this.quotes.delete(id))
  }
  quoted(control: WebSocket, result: Extract<ControlFrame, { type: 'terminalQuoteResult' }>) {
    const q = this.quotes.get(result.id)
    if (!q || q.peer.control !== control) return
    if (
      checkRequestProof(
        q.peer.pairing.nodeKey,
        result.id,
        'TERMINAL-QUOTED',
        nodeTerminalPath,
        sha256(JSON.stringify([q.digest, result.visible])),
        result.proof,
      )
    )
      q.resolve(result.visible)
    else q.reject(unavailable())
  }
}
