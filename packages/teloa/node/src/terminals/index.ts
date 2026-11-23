import type { KeyObject } from 'node:crypto'
import { WebSocket } from 'ws'
import type { TerminalSocket } from './socket.ts'
import { terminalWindow } from '@teloa/protocol'
import {
  authenticateTerminal,
  checkRequestProof,
  ControlError,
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
  type TerminalOffer,
} from '@teloa/protocol/node'
import type { NodeWorkspace } from '../workspace.ts'
import { terminalProblem, WorkingTerminal } from './pty.ts'
import { availableShells } from './shells.ts'

interface Pending {
  control: TerminalSocket
  intent: TerminalIntent
  connections: Set<TerminalSocket>
  used: boolean
}
export type TerminalCommand = Extract<
  ControlFrame,
  { type: 'attachTerminal' | 'closeTerminal' | 'checkTerminalQuote' }
>

/** Only the already paired control socket can commission a dedicated human terminal connection. */
export class NodeTerminals {
  private readonly origins = new Map<TerminalSocket, URL | undefined>()
  private readonly tickets = new Map<string, Pending>()
  private readonly channels = new Map<TerminalSocket, TerminalSocket>()
  private readonly sessions = new Map<string, WorkingTerminal>()
  constructor(
    private readonly workspace: NodeWorkspace,
    private readonly pairing: Pairing,
    private readonly key: KeyObject,
  ) {}
  enable(control: TerminalSocket, origin?: URL) {
    this.origins.set(control, origin)
    control.once('close', (code, reason: Buffer) => {
      this.origins.delete(control)
      for (const [socket, owner] of this.channels) if (owner === control) socket.terminate()
      for (const entry of this.tickets.values()) if (entry.control === control) this.forget(entry)
      if (code === 1008 && reason.toString() === 'node_pairing_revoked') this.close()
    })
  }
  private forget(entry: Pending) {
    if (this.tickets.get(entry.intent.ticket) === entry) this.tickets.delete(entry.intent.ticket)
    for (const socket of entry.connections) socket.terminate()
    entry.connections.clear()
  }
  handle(control: TerminalSocket, cmd: TerminalCommand) {
    if (!this.origins.has(control)) throw new ControlError('terminal_not_negotiated')
    const now = Date.now()
    if (cmd.expires <= now) return
    if (cmd.expires - now > 20_000) throw new ControlError('terminal_grant_rejected')
    if (cmd.type === 'attachTerminal') {
      this.offer(control, cmd)
      return
    }
    const binding = this.pairing.binding
    if (cmd.type === 'closeTerminal') {
      const digest = terminalCloseDigest(binding, cmd.terminalId, cmd.expires)
      if (
        !checkRequestProof(
          this.pairing.platformKey,
          cmd.terminalId,
          'TERMINAL-CLOSE',
          nodeTerminalPath,
          digest,
          cmd.proof,
        )
      )
        throw new ControlError('terminal_grant_rejected')
      for (const entry of this.tickets.values())
        if (entry.intent.terminalId === cmd.terminalId) this.forget(entry)
      this.sessions.get(cmd.terminalId)?.close()
      return
    }
    const digest = quoteDigest(binding, cmd.terminalId, cmd.text, cmd.expires)
    if (
      !checkRequestProof(
        this.pairing.platformKey,
        cmd.id,
        'TERMINAL-QUOTE',
        nodeTerminalPath,
        digest,
        cmd.proof,
      )
    )
      throw new ControlError('terminal_grant_rejected')
    const visible = this.sessions.get(cmd.terminalId)?.hasQuote(cmd.text) ?? false
    control.send(
      encodeControl({
        type: 'terminalQuoteResult',
        id: cmd.id,
        visible,
        proof: requestProof(
          this.key,
          cmd.id,
          'TERMINAL-QUOTED',
          nodeTerminalPath,
          sha256(JSON.stringify([digest, visible])),
        ),
      }),
    )
  }
  private offer(control: TerminalSocket, { proof, ...intent }: TerminalOffer) {
    const digest = terminalDigest(this.pairing.binding, intent)
    if (
      !checkRequestProof(
        this.pairing.platformKey,
        intent.ticket,
        'TERMINAL-ATTACH',
        nodeTerminalPath,
        digest,
        proof,
      )
    )
      throw new ControlError('terminal_grant_rejected')
    if (this.tickets.has(intent.ticket) || this.tickets.size >= 128) return
    const entry: Pending = { control, intent, used: false, connections: new Set() }
    this.tickets.set(intent.ticket, entry)
    setTimeout(() => this.forget(entry), Math.max(1, intent.expires - Date.now())).unref()
    if (intent.transport === 'listen') {
      control.send(encodeControl({ type: 'terminalListening', ticket: intent.ticket }))
      return
    }
    const origin = this.origins.get(control)
    if (!origin) return
    const url = new URL(nodeTerminalPath, origin)
    url.protocol = url.protocol === 'https:' ? 'wss:' : 'ws:'
    const socket = new WebSocket(url, {
      headers: { 'x-teloa-terminal': intent.ticket },
      handshakeTimeout: 5000,
      maxPayload: terminalWindow,
      perMessageDeflate: false,
      followRedirects: false,
    })
    socket.on('error', () => {})
    entry.connections.add(socket)
    socket.once('close', () => entry.connections.delete(socket))
    socket.once('open', () => this.authenticate(entry, socket))
  }
  expecting(ticket: unknown) {
    const entry = typeof ticket === 'string' ? this.tickets.get(ticket) : undefined
    return (
      !!entry &&
      !entry.used &&
      entry.intent.transport === 'listen' &&
      entry.intent.expires > Date.now() &&
      entry.connections.size < 3
    )
  }
  accept(ticket: string, socket: TerminalSocket) {
    const entry = this.tickets.get(ticket)
    if (!entry || !this.expecting(ticket)) {
      socket.close(1008, 'terminal_access_changed')
      return
    }
    entry.connections.add(socket)
    socket.once('close', () => entry.connections.delete(socket))
    socket.on('error', () => {})
    this.authenticate(entry, socket)
  }
  private authenticate(entry: Pending, socket: TerminalSocket) {
    authenticateTerminal('node', socket, this.pairing, this.key, entry.intent, () => {
      if (
        entry.used ||
        this.tickets.get(entry.intent.ticket) !== entry ||
        !this.origins.has(entry.control)
      ) {
        terminalProblem(socket, 'terminal_access_changed')
        return
      }
      entry.used = true
      entry.connections.delete(socket)
      for (const other of entry.connections) other.terminate()
      this.channels.set(socket, entry.control)
      socket.once('close', () => this.channels.delete(socket))
      void this.attach(entry, socket).catch(() => terminalProblem(socket, 'terminal_unavailable'))
    })
  }
  private async attach(entry: Pending, socket: TerminalSocket) {
    const { intent } = entry
    if (intent.create) {
      if (intent.shell && !(await availableShells()).includes(intent.shell)) {
        terminalProblem(socket, 'terminal_unavailable')
        return
      }
      const profile = await this.workspace.profile()
      if (
        this.pairing.binding.teamId &&
        (profile.kind !== 'container' || process.getuid?.() !== 0)
      ) {
        terminalProblem(socket, 'terminal_identity_unavailable')
        return
      }
      try {
        await this.workspace.requireDirectory(intent.directory)
      } catch {
        terminalProblem(socket, 'terminal_directory_changed')
        return
      }
    }
    if (
      socket.readyState !== WebSocket.OPEN ||
      entry.control.readyState !== WebSocket.OPEN ||
      this.tickets.get(intent.ticket) !== entry
    )
      return
    let session = this.sessions.get(intent.terminalId)
    if (!session && intent.create) {
      if (this.sessions.size >= 8) {
        terminalProblem(socket, 'terminal_busy')
        return
      }
      session = new WorkingTerminal(intent, () => this.sessions.delete(intent.terminalId))
      this.sessions.set(intent.terminalId, session)
    } else if (!session || intent.create || session.initial.directory !== intent.directory) {
      terminalProblem(socket, 'terminal_missing')
      return
    }
    session.attach(socket, !intent.create)
  }
  close() {
    for (const entry of this.tickets.values()) this.forget(entry)
    for (const session of this.sessions.values()) session.close('terminal_access_changed')
    for (const socket of this.channels.keys()) socket.terminate()
  }
}
