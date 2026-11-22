import { on, type EventEmitter } from 'node:events'
import { ControlError, decodeControl } from './wire.ts'

// ws exposes pause/resume. Limit queued frames while the receiver commits a database transaction.
export async function* readControlFrames(socket: EventEmitter) {
  for await (const [raw, binary] of on(socket, 'message', {
    close: ['close'],
    highWaterMark: 8,
    lowWaterMark: 2,
  })) {
    if (binary) throw new ControlError('text_frame_required', 1003)
    const data = Array.isArray(raw)
      ? Buffer.concat(raw)
      : raw instanceof ArrayBuffer
        ? new Uint8Array(raw)
        : raw
    if (!(data instanceof Uint8Array)) throw new ControlError('invalid_frame', 1007)
    yield decodeControl(data)
  }
}
