import { totalmem } from 'node:os'
import { z } from 'zod'
import { WebSocket } from 'ws'
import {
  isLoopbackModelOrigin,
  installedModelName,
  localModelPage,
  localModelPageSize,
  type LocalModelPage,
} from '@teloa/protocol'
import {
  controlLimit,
  encodeControl,
  type LocalModelQuery,
  type LocalModelResponse,
} from '@teloa/protocol/node'
import { InventoryFailure, ollamaRead } from './ollama-read.ts'

const digest = z
  .string()
  .regex(/^(?:sha256:)?[0-9a-f]{64}$/u)
  .transform((s) => (s.startsWith('sha256:') ? s : 'sha256:' + s))
const tags = z.object({
  models: z.array(
    z.object({
      name: installedModelName,
      size: z.int().nonnegative(),
      digest,
      details: z
        .object({
          parameter_size: z.string().max(64).nullish(),
          quantization_level: z.string().max(64).nullish(),
        })
        .nullish(),
    }),
  ),
})
const running = z.object({
  models: z.array(
    z.object({
      name: installedModelName,
      digest: digest.nullish(),
      context_length: z.int().nonnegative().nullish(),
    }),
  ),
})
export async function readModelInventory(
  query: Pick<LocalModelQuery, 'address' | 'after'>,
  signal: AbortSignal,
): Promise<LocalModelPage> {
  const version = z
    .object({ version: z.string().min(1).max(64) })
    .parse(await ollamaRead(query.address, '/api/version', signal)).version
  const [installed, active] = await Promise.all([
    ollamaRead(query.address, '/api/tags', signal).then((value) => tags.parse(value).models),
    ollamaRead(query.address, '/api/ps', signal).then((value) =>
      value === null ? null : running.parse(value).models,
    ),
  ])
  const loaded = active && new Map(active.map((row) => [row.name, row]))
  const names = new Set(installed.map((row) => row.name))
  if (names.size !== installed.length) throw new InventoryFailure('invalid_model_inventory')
  const remaining = installed
    .filter((row) => !query.after || row.name > query.after)
    .sort((a, b) => (a.name < b.name ? -1 : 1))
  const models = remaining.slice(0, localModelPageSize).map((row) => {
    const activeModel = loaded?.get(row.name)
    const matches = !!activeModel && (!activeModel.digest || activeModel.digest === row.digest)
    return {
      name: row.name,
      bytes: row.size,
      digest: row.digest,
      parameterSize: row.details?.parameter_size ?? null,
      quantization: row.details?.quantization_level ?? null,
      loaded: loaded ? matches : null,
      contextLength: matches && activeModel.context_length ? activeModel.context_length : null,
    }
  })
  const constrained = process.constrainedMemory()
  const nodeMemory = isLoopbackModelOrigin(query.address)
    ? {
        bytes: constrained ? Math.min(totalmem(), constrained) : totalmem(),
        unified: process.platform === 'darwin' && process.arch === 'arm64',
      }
    : null
  return localModelPage.parse({
    version,
    nodeMemory,
    models,
    next: remaining.length > models.length ? models.at(-1)!.name : null,
  })
}
export class LocalModelInventory {
  private readonly sockets = new WeakMap<WebSocket, { active: number; closed: AbortController }>()
  enable(socket: WebSocket) {
    const closed = new AbortController()
    this.sockets.set(socket, { active: 0, closed })
    socket.once('close', () => {
      closed.abort()
      this.sockets.delete(socket)
    })
  }
  async respond(socket: WebSocket, query: LocalModelQuery) {
    const connection = this.sockets.get(socket)
    if (!connection) throw Error('model_inventory_not_negotiated')
    let result: LocalModelResponse['result']
    if (connection.active >= 2 || socket.bufferedAmount > controlLimit * 8)
      result = { error: 'model_inventory_busy' }
    else {
      connection.active++
      const controller = new AbortController()
      const signal = AbortSignal.any([
        connection.closed.signal,
        controller.signal,
        AbortSignal.timeout(4500),
      ])
      try {
        result = await readModelInventory(query, signal)
      } catch (error) {
        result = {
          error:
            error instanceof InventoryFailure
              ? error.code
              : error instanceof z.ZodError
                ? 'invalid_model_inventory'
                : 'model_service_unavailable',
        }
      } finally {
        controller.abort()
        connection.active--
      }
    }
    if (socket.readyState === WebSocket.OPEN)
      socket.send(encodeControl({ type: 'localModelResponse', id: query.id, result }))
  }
}
