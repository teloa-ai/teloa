import type { Terminal } from '@xterm/xterm'
import {
  terminalOutput,
  terminalPart,
  terminalStreamPath,
  terminalWindow,
  type TerminalInput,
  type TerminalView,
} from '@teloa/protocol'
import { teamRequest } from '../teams-client.ts'

export type TerminalState =
  | 'connecting'
  | 'connected'
  | 'readonly'
  | 'disconnected'
  | 'missing'
  | 'access'
  | 'gap'
  | 'exited'
  | 'busy'
  | 'unavailable'
export function connectScreen(
  tab: TerminalView,
  screen: Terminal,
  changed: (s: TerminalState) => void,
  fit: () => void,
  omitted: () => void,
) {
  const controller = new AbortController(),
    encoder = new TextEncoder()
  let socket: WebSocket | undefined,
    sequence = 0,
    acked = 0,
    writable = false,
    stopped = false,
    lastBytes = 0,
    knownIssue = false
  const pending = new Map<number, number>()
  function send(input: TerminalInput) {
    if (socket?.readyState === WebSocket.OPEN) socket.send(JSON.stringify(input))
  }
  const flow = (text: string) => {
    if (!writable || socket?.readyState !== WebSocket.OPEN) return
    const bytes = encoder.encode(text).byteLength
    if (
      lastBytes + bytes > terminalWindow ||
      pending.size + Math.ceil(bytes / terminalPart) + 1 >= 48
    ) {
      fail('busy')
      return
    }
    // A paste may contain multibyte characters. Each accepted frame ends at a character boundary.
    let piece = '',
      length = 0
    function flush() {
      if (!length) return
      pending.set(++sequence, length)
      lastBytes += length
      send({ type: 'write', text: piece, sequence })
      piece = ''
      length = 0
    }
    for (const ch of text) {
      const size = encoder.encode(ch).byteLength
      if (length + size > terminalPart) flush()
      piece += ch
      length += size
    }
    flush()
  }
  function fail(state: TerminalState) {
    knownIssue = true
    writable = false
    screen.options.disableStdin = true
    changed(state)
    socket?.close()
  }
  function writeable(next: boolean) {
    writable = next
    screen.options.disableStdin = !next
    changed(next ? 'connected' : 'readonly')
    if (next) fit()
  }
  async function connect() {
    const { token } = await teamRequest<{ token: string }>(
      '/conversations/' + tab.conversationId + '/terminals/' + tab.id + '/attach',
      'POST',
      {},
      controller.signal,
    )
    if (stopped) return
    const url = new URL(terminalStreamPath, location.href)
    url.protocol = location.protocol === 'https:' ? 'wss:' : 'ws:'
    const live = new WebSocket(url)
    socket = live
    live.binaryType = 'arraybuffer'
    live.onopen = () => live.send(JSON.stringify({ type: 'attach', terminalId: tab.id, token }))
    live.onmessage = (event) => {
      if (stopped || live.readyState !== WebSocket.OPEN) return
      if (event.data instanceof ArrayBuffer) {
        const bytes = new Uint8Array(event.data)
        if (!bytes.byteLength || bytes.length > terminalPart) {
          fail('gap')
          return
        }
        screen.write(bytes, () => {
          if (!stopped && live.readyState === WebSocket.OPEN)
            send({ type: 'credit', bytes: bytes.byteLength })
        })
        return
      }
      try {
        const frame = terminalOutput.parse(JSON.parse(event.data))
        switch (frame.type) {
          case 'ready':
            screen.reset()
            screen.resize(frame.cols, frame.rows)
            send({ type: 'credit', bytes: terminalWindow })
            writeable(frame.writable)
            if (frame.olderOutputOmitted) omitted()
            break
          case 'writable':
            writeable(frame.value)
            break
          case 'dimensions':
            screen.resize(frame.cols, frame.rows)
            break
          case 'ack':
            if (frame.sequence !== acked + 1 || !pending.has(frame.sequence)) {
              fail('disconnected')
              break
            }
            acked = frame.sequence
            lastBytes -= pending.get(acked)!
            pending.delete(acked)
            break
          case 'exit':
            fail('exited')
            break
          case 'problem':
            fail(
              frame.reason === 'terminal_missing'
                ? 'missing'
                : frame.reason === 'terminal_access_changed'
                  ? 'access'
                  : frame.reason === 'terminal_output_gap'
                    ? 'gap'
                    : frame.reason === 'terminal_busy'
                      ? 'busy'
                      : 'unavailable',
            )
            break
        }
      } catch {
        fail('gap')
      }
    }
    live.onclose = () => {
      if (!stopped && !knownIssue) {
        writable = false
        screen.options.disableStdin = true
        changed('disconnected')
      }
    }
    live.onerror = () => {
      /* close supplies the recovery action. */
    }
  }
  screen.options.disableStdin = true
  void connect().catch(() => {
    if (!stopped) fail('unavailable')
  })
  const input = screen.onData(flow)
  return {
    takeControl() {
      send({ type: 'takeControl' })
    },
    resize(cols: number, rows: number) {
      if (
        !writable ||
        socket?.readyState !== WebSocket.OPEN ||
        (cols === screen.cols && rows === screen.rows)
      )
        return
      if (pending.size >= 48) {
        fail('busy')
        return
      }
      screen.resize(cols, rows)
      pending.set(++sequence, 0)
      send({ type: 'resize', sequence, cols, rows })
    },
    dispose() {
      stopped = true
      controller.abort()
      input.dispose()
      socket?.close()
    },
  }
}
