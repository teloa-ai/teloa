import { createRequire } from 'node:module'
import { defaultShell } from './shells.ts'
import type { IPty } from 'node-pty'
import type { Terminal } from '@xterm/headless'
import type { SerializeAddon } from '@xterm/addon-serialize'
import { WebSocket } from 'ws'
import type { TerminalSocket } from './socket.ts'
import {
  terminalInput,
  terminalPart,
  terminalWindow,
  type TerminalOutput,
  type TerminalFailure,
} from '@teloa/protocol'
import type { TerminalIntent } from '@teloa/protocol/node'

const require = createRequire(import.meta.url)
const maxPending = terminalWindow * 2
const reservedEnvironment = new Set([
  'TELOA_DATABASE_URL',
  'TELOA_DATABASE_URL_FILE',
  'TELOA_MASTER_KEY_FILE',
  'TELOA_PLATFORM_IDENTITY_FILE',
  'TELOA_NODE_PAIRING_JSON',
  'TELOA_NODE_PAIRING',
  'TELOA_NODE_TLS_KEY',
  'TELOA_MODEL_KEY_FILE',
  'TELOA_MODEL_KEY_ENV',
  'TELOA_NODE_TOOLS_FILE',
])
function shellEnvironment() {
  const env: Record<string, string> = {}
  for (const [name, value] of Object.entries(process.env)) {
    if (
      value !== undefined &&
      !reservedEnvironment.has(name) &&
      name !== process.env.TELOA_MODEL_KEY_ENV
    )
      env[name] = value
  }
  env.TERM = 'xterm-256color'
  return env
}
export function terminalProblem(ws: TerminalSocket, reason: TerminalFailure) {
  if (ws.readyState === WebSocket.OPEN) {
    ws.send(JSON.stringify({ type: 'problem', reason }))
    ws.close(1008, reason)
  }
}
function send(ws: TerminalSocket, value: TerminalOutput) {
  if (ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify(value))
}
interface Follower {
  socket: TerminalSocket
  credit: number
  pending: Buffer[]
  bytes: number
  sequence: number
}
/** One local PTY owns its screen. The first live viewer writes; other views follow under independent byte credits. */
export class WorkingTerminal {
  private readonly proc: IPty
  private readonly screen: Terminal
  private readonly serializer: SerializeAddon
  private readonly followers = new Map<TerminalSocket, Follower>()
  private writer: TerminalSocket | undefined
  private screenPending = 0
  private detached: ReturnType<typeof setTimeout> | undefined
  private exited = false
  private exitCode: number | null = null
  private disposed = false
  constructor(
    readonly initial: TerminalIntent,
    private readonly remove: () => void,
  ) {
    const { Terminal } = require('@xterm/headless') as typeof import('@xterm/headless')
    const { SerializeAddon } =
      require('@xterm/addon-serialize') as typeof import('@xterm/addon-serialize')
    const { spawn } = require('node-pty') as typeof import('node-pty')
    const { cols, rows, directory } = initial
    this.screen = new Terminal({ cols, rows, scrollback: 200, allowProposedApi: true })
    this.serializer = new SerializeAddon()
    this.screen.loadAddon(this.serializer)
    try {
      const shell = initial.shell ?? defaultShell()
      this.proc = spawn(shell, [], {
        cols,
        rows,
        cwd: directory,
        env: shellEnvironment(),
        name: 'xterm-256color',
        encoding: null,
      })
    } catch (e) {
      this.screen.dispose()
      throw e
    }
    this.proc.pause()
    this.proc.onData((value) => this.output(Buffer.from(value)))
    this.proc.onExit(({ exitCode }) => {
      this.exited = true
      this.exitCode = exitCode
      this.finishIfDrained()
    })
  }
  private regulate() {
    if (this.disposed || this.exited) return
    // Pause the OS read even when a single viewer keeps its socket open without painting any more bytes.
    const consuming = [...this.followers.values()].some((f) => f.credit > 0 && !f.bytes)
    if (this.screenPending || !consuming) this.proc.pause()
    else this.proc.resume()
  }
  private output(bytes: Buffer) {
    if (this.disposed || !bytes.length) return
    this.proc.pause()
    this.screenPending += bytes.length
    if (this.screenPending > maxPending) {
      this.close('terminal_output_gap')
      return
    }
    this.screen.write(bytes, () => {
      if (this.disposed) return
      this.screenPending -= bytes.length
      for (const f of this.followers.values()) {
        if (f.bytes + bytes.length > maxPending) {
          terminalProblem(f.socket, 'terminal_output_gap')
          continue
        }
        f.pending.push(bytes)
        f.bytes += bytes.length
        this.flush(f)
      }
      this.finishIfDrained()
      this.regulate()
    })
  }
  private flush(f: Follower) {
    while (f.credit && f.pending.length && f.socket.readyState === WebSocket.OPEN) {
      if (f.socket.bufferedAmount > maxPending) {
        terminalProblem(f.socket, 'terminal_output_gap')
        return
      }
      const head = f.pending[0]!,
        length = Math.min(f.credit, terminalPart, head.length)
      f.socket.send(head.subarray(0, length))
      f.credit -= length
      f.bytes -= length
      if (length === head.length) f.pending.shift()
      else f.pending[0] = head.subarray(length)
    }
    this.finishIfDrained()
  }
  private finishIfDrained() {
    if (!this.exited || this.screenPending || this.disposed) return
    for (const f of this.followers.values()) {
      if (f.bytes || f.socket.readyState !== WebSocket.OPEN) continue
      send(f.socket, { type: 'exit', code: this.exitCode })
      f.socket.close(1000, 'terminal_exited')
    }
    if (!this.followers.size) this.close()
  }
  attach(socket: TerminalSocket, restored: boolean) {
    if (this.disposed || this.exited) {
      terminalProblem(socket, 'terminal_missing')
      return
    }
    if (this.followers.size >= 4) {
      terminalProblem(socket, 'terminal_busy')
      return
    }
    if (this.detached) clearTimeout(this.detached)
    this.writer ??= socket
    const f: Follower = { socket, credit: 0, pending: [], bytes: 0, sequence: 0 }
    this.followers.set(socket, f)
    // The retained screen is bounded; recovery does not rerun a shell or reapply keyboard input.
    const snapshot = Buffer.from(this.serializer.serialize({ scrollback: 200 }))
    if (snapshot.length > maxPending) {
      const visible = Buffer.from(this.serializer.serialize({ scrollback: 0 }))
      if (visible.length > maxPending) {
        this.followers.delete(socket)
        if (this.writer === socket) this.writer = undefined
        terminalProblem(socket, 'terminal_output_gap')
        this.scheduleRetention()
        return
      }
      if (visible.length) {
        f.pending.push(visible)
        f.bytes = visible.length
      }
    } else if (snapshot.length) {
      f.pending.push(snapshot)
      f.bytes = snapshot.length
    }
    send(socket, {
      type: 'ready',
      cols: this.screen.cols,
      rows: this.screen.rows,
      writable: this.writer === socket,
      restored,
      olderOutputOmitted: snapshot.length > maxPending,
    })
    socket.on('message', (raw: Buffer, binary: boolean) => {
      if (socket.readyState !== WebSocket.OPEN || this.disposed) return
      try {
        if (binary || raw.length > terminalWindow) throw Error()
        const input = terminalInput.parse(JSON.parse(raw.toString('utf8')))
        if (input.type === 'takeControl') {
          if (this.writer !== socket && !this.exited) {
            if (this.writer) send(this.writer, { type: 'writable', value: false })
            this.writer = socket
            send(socket, { type: 'writable', value: true })
          }
          return
        }
        if (input.type === 'credit') {
          if (f.credit + input.bytes > terminalWindow) throw Error()
          f.credit += input.bytes
          this.flush(f)
          this.regulate()
          return
        }
        if (socket !== this.writer || this.exited || input.sequence !== ++f.sequence) throw Error()
        if (input.type === 'write') {
          if (Buffer.byteLength(input.text) > terminalPart) throw Error()
          this.proc.write(input.text)
        } else {
          this.proc.resize(input.cols, input.rows)
          this.screen.resize(input.cols, input.rows)
          for (const peer of this.followers.keys())
            send(peer, { type: 'dimensions', cols: input.cols, rows: input.rows })
        }
        send(socket, { type: 'ack', sequence: input.sequence })
      } catch {
        terminalProblem(socket, 'terminal_transport_failed')
      }
    })
    socket.once('close', () => {
      this.followers.delete(socket)
      if (this.writer === socket) {
        this.writer = this.followers.keys().next().value
        if (this.writer) send(this.writer, { type: 'writable', value: true })
      }
      this.regulate()
      this.finishIfDrained()
      this.scheduleRetention()
    })
  }
  private scheduleRetention() {
    if (this.followers.size || this.disposed) return
    if (this.detached) clearTimeout(this.detached)
    this.detached = setTimeout(() => this.close(), 3 * 60_000).unref()
  }
  hasQuote(text: string) {
    if (this.disposed || !text.trim() || text.length > 8192) return false
    const buffer = this.screen.buffer.active,
      lines: string[] = []
    for (let i = 0; i < buffer.length; i++) {
      const line = buffer.getLine(i)
      if (!line) continue
      if (i && !line.isWrapped) lines.push('\n')
      lines.push(line.translateToString(!buffer.getLine(i + 1)?.isWrapped))
    }
    return lines.join('').includes(text)
  }
  close(reason?: TerminalFailure) {
    if (this.disposed) return
    this.disposed = true
    if (this.detached) clearTimeout(this.detached)
    for (const socket of this.followers.keys()) {
      if (reason) terminalProblem(socket, reason)
      else socket.close(1000, 'terminal_closed')
    }
    this.followers.clear()
    if (!this.exited) {
      try {
        this.proc.resume()
        this.proc.kill()
        // A detached interactive shell may defer HUP while a foreground program owns its PTY.
        const reap = setTimeout(() => {
          if (!this.exited && process.platform !== 'win32') this.proc.kill('SIGKILL')
        }, 750).unref()
        this.proc.onExit(() => clearTimeout(reap))
      } catch {
        /* Already exited. */
      }
    }
    this.screen.dispose()
    this.remove()
  }
}
