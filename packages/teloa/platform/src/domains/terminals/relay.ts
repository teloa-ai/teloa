import { WebSocket } from 'ws'
import {
  terminalInput,
  terminalOutput,
  terminalPart,
  terminalWindow,
  type TerminalFailure,
} from '@teloa/protocol'

export function halt(socket: WebSocket, reason: TerminalFailure) {
  if (socket.readyState !== WebSocket.OPEN) return
  socket.send(JSON.stringify({ type: 'problem', reason }))
  socket.close(1008, reason)
}
/** The browser returns byte credit only after its screen consumes output. Both directions have a bounded queue. */
export function relay(
  browser: WebSocket,
  node: WebSocket,
  authorize: () => Promise<void>,
  exited: () => void,
) {
  if (browser.readyState !== WebSocket.OPEN) {
    node.close()
    return
  }
  let ready = false,
    credit = 0,
    queued = 0,
    frames = 0,
    last = Promise.resolve(),
    checking = false
  function stop(reason: TerminalFailure) {
    halt(browser, reason)
    node.close(1008, reason)
  }
  node.on('message', (raw: Buffer, binary: boolean) => {
    if (browser.readyState !== WebSocket.OPEN) return
    try {
      if (browser.bufferedAmount > 2 * terminalWindow) throw Error()
      if (binary) {
        if (!ready || !raw.length || raw.length > terminalPart || raw.length > credit) throw Error()
        credit -= raw.length
        browser.send(raw)
        return
      }
      if (raw.length > 1024) throw Error()
      const msg = terminalOutput.parse(JSON.parse(raw.toString('utf8')))
      if (msg.type === 'ready') {
        if (ready) throw Error()
        ready = true
      } else if (!ready && msg.type !== 'problem') throw Error()
      browser.send(JSON.stringify(msg))
      if (msg.type === 'exit') exited()
    } catch {
      stop('terminal_output_gap')
    }
  })
  browser.on('message', (raw: Buffer, binary: boolean) => {
    if (browser.readyState !== WebSocket.OPEN) return
    try {
      if (
        !ready ||
        binary ||
        raw.length > terminalWindow ||
        ++frames > 64 ||
        (queued += raw.length) > terminalWindow
      )
        throw Error()
      const input = terminalInput.parse(JSON.parse(raw.toString('utf8')))
      if (input.type === 'write' && Buffer.byteLength(input.text) > terminalPart) throw Error()
      last = last
        .then(async () => {
          if (browser.readyState !== WebSocket.OPEN || node.readyState !== WebSocket.OPEN) return
          await authorize()
          if (browser.readyState !== WebSocket.OPEN || node.readyState !== WebSocket.OPEN) return
          if (input.type === 'credit') {
            credit += input.bytes
            if (credit > terminalWindow) {
              stop('terminal_transport_failed')
              return
            }
          }
          if (node.bufferedAmount > terminalWindow) {
            stop('terminal_transport_failed')
            return
          }
          node.send(JSON.stringify(input))
        })
        .catch(() => stop('terminal_access_changed'))
        .finally(() => {
          frames--
          queued -= raw.length
        })
    } catch {
      stop('terminal_transport_failed')
    }
  })
  const timer = setInterval(() => {
    if (checking || browser.readyState !== WebSocket.OPEN) return
    checking = true
    void authorize()
      .catch(() => stop('terminal_access_changed'))
      .finally(() => {
        checking = false
      })
  }, 1500).unref()
  browser.once('close', () => {
    clearInterval(timer)
    node.close()
  })
  node.once('close', (code, reason: Buffer) => {
    clearInterval(timer)
    if (browser.readyState === WebSocket.OPEN)
      browser.close(
        code === 1000 ? 1000 : 1011,
        reason.length <= 100 ? reason.toString() : 'terminal_disconnected',
      )
  })
}
