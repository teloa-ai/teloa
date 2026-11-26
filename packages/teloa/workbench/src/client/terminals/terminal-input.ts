import { terminalPart, terminalWindow, type TerminalInput } from '@teloa/protocol'

type PendingInput =
  { type: 'write'; text: string; bytes: number } | { type: 'resize'; cols: number; rows: number }

/** A queue belongs to one live PTY attachment. Only an acknowledgement advances it. */
export function terminalInputQueue(send: (frame: TerminalInput) => void) {
  const queue: PendingInput[] = []
  const encoder = new TextEncoder()
  let sequence = 0
  let inFlight: { sequence: number; bytes: number } | undefined
  let bufferedBytes = 0

  function flush() {
    if (inFlight || !queue.length) return
    const next = queue.shift()!
    inFlight = { sequence: ++sequence, bytes: next.type === 'write' ? next.bytes : 0 }
    if (next.type === 'write') send({ type: 'write', text: next.text, sequence })
    else send({ ...next, sequence })
  }

  return {
    write(text: string) {
      if (!text) return true
      if (text.length > terminalWindow - bufferedBytes) return false
      const bytes = encoder.encode(text).byteLength
      if (bufferedBytes + bytes > terminalWindow) return false
      bufferedBytes += bytes
      let tail = queue.at(-1)
      if (tail?.type === 'write' && tail.bytes + bytes <= terminalPart) {
        tail.text += text
        tail.bytes += bytes
      } else if (bytes <= terminalPart) {
        queue.push({ type: 'write', text, bytes })
      } else {
        // Split pastes at Unicode character boundaries, including when filling a preceding write.
        for (const char of text) {
          const size = encoder.encode(char).byteLength
          if (tail?.type !== 'write' || tail.bytes + size > terminalPart) {
            tail = { type: 'write', text: '', bytes: 0 }
            queue.push(tail)
          }
          tail.text += char
          tail.bytes += size
        }
      }
      if (queue.length > 48) return false
      flush()
      return true
    },
    resize(cols: number, rows: number) {
      const tail = queue.at(-1)
      if (tail?.type === 'resize') {
        tail.cols = cols
        tail.rows = rows
      } else {
        if (queue.length >= 48) return false
        queue.push({ type: 'resize', cols, rows })
      }
      flush()
      return true
    },
    acknowledge(id: number) {
      if (inFlight?.sequence !== id) return false
      bufferedBytes -= inFlight.bytes
      inFlight = undefined
      flush()
      return true
    },
    discardQueued() {
      queue.length = 0
      bufferedBytes = inFlight?.bytes ?? 0
    },
  }
}
