import type { WebSocket } from 'ws'
import {
  contextPartBytes,
  contextPayloadLimit,
  type ControlFrame,
  type ChatDriver,
  type ContextSource,
} from '@teloa/protocol/node'

type Query = Extract<ControlFrame, { type: 'contextReadQuery' }>
type Reply = Extract<ControlFrame, { type: 'contextReadReply' }>['result']
type PendingRead = { source: string; bytes?: Buffer; offset: number; timeout?: NodeJS.Timeout }
/** Retain one immutable read on this connection while its numbered parts are in flight. */
export class NativeContextReader {
  private readonly clients = new WeakMap<WebSocket, Map<string, PendingRead>>()
  async read(
    socket: WebSocket,
    frame: Query,
    inspect: ChatDriver['inspectContext'],
    bound: (source: ContextSource) => boolean,
  ): Promise<Reply> {
    if (!inspect || !bound(frame.source)) return { error: 'context_unavailable' }
    let reads = this.clients.get(socket)
    if (!reads) {
      const pending = new Map<string, PendingRead>()
      reads = pending
      this.clients.set(socket, pending)
      socket.once('close', () => {
        for (const read of pending.values()) clearTimeout(read.timeout)
        pending.clear()
      })
    }
    const source = JSON.stringify(frame.source)
    let entry = reads.get(frame.ticket)
    if (frame.offset === 0 && !entry) {
      if (reads.size >= 2) return { error: 'context_busy' }
      entry = { source, offset: 0 }
      reads.set(frame.ticket, entry)
      const controller = new AbortController(),
        abort = () => controller.abort()
      socket.once('close', abort)
      try {
        const result = await inspect({
          sessionId: frame.source.sessionId,
          workspace: frame.source.directory,
          view: frame.source.view,
          ...(frame.source.query && { query: frame.source.query }),
          signal: controller.signal,
        })
        if (!result || controller.signal.aborted || !bound(frame.source)) {
          reads.delete(frame.ticket)
          return { error: 'context_unavailable' }
        }
        const bytes = Buffer.from(JSON.stringify(result))
        if (bytes.length > contextPayloadLimit) {
          reads.delete(frame.ticket)
          return { error: 'context_too_large' }
        }
        entry.bytes = bytes
        const retained = reads
        entry.timeout = setTimeout(() => retained.delete(frame.ticket), 60_000).unref()
      } catch (error) {
        reads.delete(frame.ticket)
        return {
          error:
            error instanceof Error && error.message === 'context_too_large'
              ? 'context_too_large'
              : 'context_unavailable',
        }
      } finally {
        socket.off('close', abort)
      }
    }
    if (!entry?.bytes || entry.source !== source || entry.offset !== frame.offset)
      return { error: 'context_unavailable' }
    const end = Math.min(frame.offset + contextPartBytes, entry.bytes.length)
    const bytes = entry.bytes.subarray(frame.offset, end).toString('base64')
    entry.offset = end
    const next = end < entry.bytes.length ? end : null
    if (next === null) {
      clearTimeout(entry.timeout)
      reads.delete(frame.ticket)
    } else entry.timeout?.refresh()
    return { ticket: frame.ticket, offset: frame.offset, bytes, next }
  }
}
