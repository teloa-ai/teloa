import type { EventEmitter } from 'node:events'

/** A physical WebSocket or the private, bounded container-parent connection carrying its frames. */
export interface TerminalSocket extends EventEmitter {
  readonly readyState: number
  readonly bufferedAmount: number
  send(data: string | Buffer): void
  close(code?: number, reason?: string): void
  terminate(): void
}
