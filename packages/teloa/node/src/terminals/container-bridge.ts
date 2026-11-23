import { randomUUID, type KeyObject } from 'node:crypto'
import { EventEmitter } from 'node:events'
import { WebSocket } from 'ws'
import { controlLimit, decodeControl, encodeControl } from '@teloa/protocol/node'
import type { TerminalCommand } from './index.ts'
import type { TerminalSocket } from './socket.ts'

type Envelope =
  | { kind: 'identity'; key: string }
  | { kind: 'control'; id: string }
  | { kind: 'incoming'; id: string; ticket: string }
  | { kind: 'frame'; id: string; body: Buffer; binary: boolean }
  | { kind: 'close'; id: string; code: number; reason: string }
  | { kind: 'stop' }
export type Post = (message: Envelope, done?: (error: Error | null) => void) => void

export function validEnvelope(value: unknown): value is Envelope {
  if (!value || typeof value !== 'object' || !('kind' in value)) return false
  if (value.kind === 'identity')
    return 'key' in value && typeof value.key === 'string' && value.key.length <= 512
  if (value.kind === 'stop') return true
  if (!('id' in value) || typeof value.id !== 'string' || !/^[a-f0-9-]{36}$/.test(value.id))
    return false
  switch (value.kind) {
    case 'control':
      return true
    case 'incoming':
      return 'ticket' in value && typeof value.ticket === 'string' && value.ticket.length === 36
    case 'frame':
      return (
        'body' in value &&
        Buffer.isBuffer(value.body) &&
        value.body.length <= controlLimit &&
        'binary' in value &&
        typeof value.binary === 'boolean'
      )
    case 'close':
      return (
        'code' in value &&
        typeof value.code === 'number' &&
        'reason' in value &&
        typeof value.reason === 'string' &&
        Buffer.byteLength(value.reason) <= 123
      )
    default:
      return false
  }
}
export class ContainerSocket extends EventEmitter implements TerminalSocket {
  readyState: number = WebSocket.OPEN
  bufferedAmount = 0
  constructor(
    readonly id: string,
    private readonly post: Post,
  ) {
    super()
  }
  send(data: string | Buffer) {
    if (this.readyState !== WebSocket.OPEN) return
    const body = Buffer.from(data)
    if (body.length > controlLimit || this.bufferedAmount + body.length > 2 * controlLimit) {
      this.terminate()
      return
    }
    this.bufferedAmount += body.length
    this.post({ kind: 'frame', id: this.id, body, binary: typeof data !== 'string' }, (err) => {
      this.bufferedAmount -= body.length
      if (err) this.terminate()
    })
  }
  ended(code: number, reason: string) {
    if (this.readyState !== WebSocket.OPEN) return
    this.readyState = WebSocket.CLOSED
    this.emit('close', code, Buffer.from(reason))
  }
  close(code = 1000, reason = '') {
    if (this.readyState !== WebSocket.OPEN) return
    this.ended(code, reason)
    this.post({ kind: 'close', id: this.id, code, reason })
  }
  terminate() {
    this.close(1011, 'terminal_disconnected')
  }
}

/** The ordinary team Node forwards signed offers. The operator process verifies and owns the PTYs. */
export class ContainerTerminalBridge {
  private readonly sockets = new Map<string, TerminalSocket>()
  private readonly ids = new WeakMap<TerminalSocket, string>()
  private readonly advertised = new Map<string, number>()
  private readonly post: Post = (message, done) => {
    if (process.connected) process.send!(message, undefined, undefined, (err) => done?.(err))
    else done?.(Error('terminal_disconnected'))
  }
  constructor(key: KeyObject) {
    process.on('message', this.receive)
    this.post({ kind: 'identity', key: key.export({ format: 'pem', type: 'pkcs8' }).toString() })
  }
  private readonly receive = (raw: unknown) => {
    if (!validEnvelope(raw) || !('id' in raw)) return
    const ws = this.sockets.get(raw.id)
    if (!ws || ws.readyState !== WebSocket.OPEN) return
    if (raw.kind === 'frame') {
      if (ws.bufferedAmount > 2 * controlLimit) {
        ws.terminate()
        return
      }
      ws.send(raw.binary ? raw.body : raw.body.toString('utf8'))
    } else if (raw.kind === 'close') ws.close(raw.code, raw.reason)
  }
  private track(ws: TerminalSocket, id: string) {
    this.sockets.set(id, ws)
    this.ids.set(ws, id)
    ws.once('close', (code, reason: Buffer) => {
      this.sockets.delete(id)
      this.post({ kind: 'close', id, code, reason: reason.toString() })
    })
  }
  enable(ws: TerminalSocket) {
    const id = randomUUID()
    this.track(ws, id)
    this.post({ kind: 'control', id })
  }
  handle(ws: TerminalSocket, cmd: TerminalCommand) {
    const id = this.ids.get(ws)
    if (!id) return
    if (cmd.type === 'attachTerminal' && cmd.transport === 'listen') {
      for (const [ticket, expires] of this.advertised)
        if (expires <= Date.now()) this.advertised.delete(ticket)
      if (this.advertised.size < 128) this.advertised.set(cmd.ticket, cmd.expires)
    }
    this.post({ kind: 'frame', id, body: Buffer.from(encodeControl(cmd)), binary: false })
  }
  expecting(ticket: unknown) {
    return (
      typeof ticket === 'string' &&
      (this.advertised.get(ticket) ?? 0) > Date.now() &&
      this.sockets.size < 48
    )
  }
  accept(ticket: string, ws: TerminalSocket) {
    if (!this.expecting(ticket)) {
      ws.terminate()
      return
    }
    const id = randomUUID()
    this.track(ws, id)
    this.post({ kind: 'incoming', id, ticket })
    let buffered = 0
    ws.on('message', (body: Buffer, binary: boolean) => {
      buffered += body.length
      if (buffered > controlLimit * 2) {
        ws.terminate()
        return
      }
      this.post({ kind: 'frame', id, body, binary }, (err) => {
        buffered -= body.length
        if (err) ws.terminate()
      })
    })
  }
  close() {
    process.off('message', this.receive)
    this.post({ kind: 'stop' })
    this.advertised.clear()
  }
}

export function commandFrom(bytes: Buffer): TerminalCommand {
  const frame = decodeControl(bytes)
  if (
    frame.type === 'attachTerminal' ||
    frame.type === 'checkTerminalQuote' ||
    frame.type === 'closeTerminal'
  )
    return frame
  throw Error('unexpected_terminal_command')
}
