import type { Transport } from '@modelcontextprotocol/sdk/shared/transport.js'
import { JSONRPCMessageSchema, type JSONRPCMessage } from '@modelcontextprotocol/sdk/types.js'
import type { createContainerExecutor, RunningProgram } from './containers.ts'
import { unavailable, type ContainerProgram } from './protocol.ts'

type Driver = Pick<ReturnType<typeof createContainerExecutor>, 'open'>

/** The SDK talks to an authorized container over its attached streams. It never spawns a host process. */
export function containerMcpTransport(
  driver: Driver,
  program: ContainerProgram,
  assertCurrent: () => Promise<void>,
  lifetime: AbortSignal,
  beforeCall: (message: JSONRPCMessage) => Promise<void>,
): Transport {
  const stop = new AbortController()
  const signal = AbortSignal.any([lifetime, stop.signal])
  let opened: Promise<RunningProgram> | undefined, running: RunningProgram | undefined
  let prepared = false,
    ended = false
  let responsesInFlight = 0
  const pending = new Set<string | number>()
  let wake!: () => void
  const ready = new Promise<void>((done) => {
    wake = done
  })
  function end() {
    if (ended) return
    ended = true
    pending.clear()
    stop.abort()
    wake()
    transport.onclose?.()
  }
  function receive(raw: unknown) {
    if (signal.aborted) return
    if (!prepared) {
      if (
        raw &&
        typeof raw === 'object' &&
        Object.keys(raw).length === 1 &&
        'kind' in raw &&
        raw.kind === 'prepared'
      ) {
        prepared = true
        wake()
        return
      }
    } else {
      const parsed = JSONRPCMessageSchema.safeParse(raw)
      if (parsed.success) {
        const frame = parsed.data
        if ('method' in frame) {
          if (!('id' in frame)) {
            transport.onmessage?.(frame)
            return
          }
          // No roots, sampling or other host callbacks are advertised.
          if (running && responsesInFlight < 8) {
            const reply =
              frame.method === 'ping'
                ? { result: {} }
                : { error: { code: -32601, message: 'Method not found' } }
            responsesInFlight++
            void running
              .send({ jsonrpc: '2.0', id: frame.id, ...reply })
              .catch(() => transport.close())
              .catch(() => {})
              .finally(() => {
                responsesInFlight--
              })
            return
          }
        } else if (frame.id !== undefined && pending.delete(frame.id)) {
          transport.onmessage?.(frame)
          return
        }
      }
    }
    transport.onerror?.(unavailable())
    void transport.close().catch(() => {})
  }
  const transport: Transport = {
    async start() {
      signal.throwIfAborted()
      if (opened) throw unavailable()
      opened = driver.open(program, { assertCurrent, message: receive, closed: end }, signal)
      try {
        running = await opened
        if (!prepared && !signal.aborted) await ready
        signal.throwIfAborted()
        if (!prepared) throw unavailable()
        await assertCurrent()
        signal.throwIfAborted()
        await running.send({ kind: 'activate' })
      } catch (error) {
        await transport.close()
        throw error
      }
    },
    async send(message: JSONRPCMessage) {
      signal.throwIfAborted()
      if (!running || !prepared || !('method' in message)) throw unavailable()
      if (message.method === 'notifications/cancelled') {
        const id = message.params?.requestId
        if ((typeof id === 'number' || typeof id === 'string') && pending.has(id))
          await transport.close()
        return
      }
      if (
        !['initialize', 'notifications/initialized', 'tools/list', 'tools/call'].includes(
          message.method,
        )
      )
        throw unavailable()
      try {
        await assertCurrent()
      } catch (error) {
        await transport.close()
        throw error
      }
      // A denied operation never entered the pipe and has no reply to wait for.
      if (message.method === 'tools/call') await beforeCall(message)
      signal.throwIfAborted()
      if ('id' in message) {
        if (pending.has(message.id) || pending.size >= 32) throw unavailable()
        pending.add(message.id)
      }
      try {
        await running.send(message)
      } catch (error) {
        await transport.close()
        throw error
      }
    },
    async close() {
      end()
      const active = running ?? (await opened?.catch(() => undefined))
      await active?.close()
    },
  }
  signal.addEventListener('abort', end, { once: true })
  return transport
}
