import { randomUUID } from 'node:crypto'
import type { ChildProcess } from 'node:child_process'
import type { Context } from '@deepseek-ai/cordis'

/** The adapter owns the IPC endpoint. The paired Node alone signs the platform request. */
export function connectScopedTool<T>(
  child: ChildProcess,
  prefix: string,
  parse: (input: unknown) => T | undefined,
  perform: (call: T, signal: AbortSignal) => Promise<object>,
) {
  const calls = new Map<string, AbortController>()
  const reply = (id: string, result: object) => {
    if (child.connected) child.send({ type: prefix + 'reply', id, ...result }, () => {})
  }
  const receive = (raw: unknown) => {
    if (
      !raw ||
      typeof raw !== 'object' ||
      !('id' in raw) ||
      typeof raw.id !== 'string' ||
      !('type' in raw)
    )
      return
    const id = raw.id
    if (raw.type === prefix + 'cancel') {
      calls.get(id)?.abort()
      return
    }
    if (raw.type !== prefix + 'call' || id.length > 128 || !('call' in raw) || calls.has(id)) return
    const call = parse(raw.call)
    if (call === undefined || calls.size >= 16) return reply(id, { unavailable: true })
    const controller = new AbortController()
    calls.set(id, controller)
    void perform(call, controller.signal)
      .then(
        (value) => reply(id, { value }),
        () => reply(id, { unavailable: true }),
      )
      .finally(() => calls.delete(id))
  }
  child.on('message', receive)
  return () => {
    child.off('message', receive)
    for (const request of calls.values()) request.abort()
    calls.clear()
  }
}

export function scopedToolCaller(
  ctx: Context,
  prefix: string,
  description: string,
  decode: (value: unknown) => string | undefined,
  timeoutMs = 30_000,
) {
  const pending = new Map<string, { resolve: (value: string) => void; reject: () => void }>()
  const receive = (raw: unknown) => {
    if (
      !raw ||
      typeof raw !== 'object' ||
      !('type' in raw) ||
      raw.type !== prefix + 'reply' ||
      !('id' in raw) ||
      typeof raw.id !== 'string'
    )
      return
    const call = pending.get(raw.id)
    if (!call) return
    const text = decode('value' in raw ? raw.value : undefined)
    if (text === undefined) call.reject()
    else call.resolve(text)
  }
  const disconnect = () => {
    for (const call of pending.values()) call.reject()
  }
  process.on('message', receive)
  process.on('disconnect', disconnect)
  process.channel?.unref()
  ctx.effect(() => () => {
    process.off('message', receive)
    process.off('disconnect', disconnect)
    disconnect()
  })
  return async (request: object, caller: AbortSignal) => {
    caller.throwIfAborted()
    if (!process.connected || !process.send) throw Error(description)
    const id = randomUUID()
    let abort = () => {}
    // An idle plugin can exit. Each outstanding call keeps the child alive until it settles.
    const deadline = setTimeout(() => abort(), timeoutMs)
    try {
      return await new Promise<string>((resolve, reject) => {
        const fail = () => reject(new Error(description))
        abort = () => {
          if (process.connected) process.send?.({ type: prefix + 'cancel', id }, () => {})
          fail()
        }
        pending.set(id, { resolve, reject: fail })
        caller.addEventListener('abort', abort, { once: true })
        process.send!({ type: prefix + 'call', id, call: request }, (error: Error | null) => {
          if (error) fail()
        })
      })
    } finally {
      clearTimeout(deadline)
      caller.removeEventListener('abort', abort)
      pending.delete(id)
    }
  }
}
