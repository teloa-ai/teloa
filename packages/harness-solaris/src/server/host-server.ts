import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http'
import { readFile } from 'node:fs/promises'
import { extname, join, resolve } from 'node:path'
import type { Duplex } from 'node:stream'
import {
  SESSION_SCHEMA_VERSION,
  ServiceError,
  type ConfigureConversationPatch,
  type DirectiveBehavior,
  type DirectiveControl,
  type DirectiveOptions,
  type InputContentPart,
  type InteractionResolution,
  type PostToInboxOptions,
  type ProbeOptions,
  type SessionOverridesPatch,
} from 'solaris-agent'
import { WorkError } from '@teloa/contract'
import type { SolarisRuntime } from '../runtime/solaris-runtime.ts'
import { OllamaClient, type StoredProviderConfig } from '../models/index.ts'
import { createBrowserAuth, type BrowserAuth } from './auth.ts'

export const TELOA_RPC_ENVELOPE = Symbol.for('teloa.rpc.envelope')

export type TeloaRpcEnvelope<T = unknown> = {
  readonly [TELOA_RPC_ENVELOPE]: true
  readonly value: T
  readonly receipt?: { readonly requestId: string }
}

export function withRpcReceipt<T>(value: T, requestId?: string): TeloaRpcEnvelope<T> {
  return {
    [TELOA_RPC_ENVELOPE]: true,
    value,
    ...(requestId ? { receipt: { requestId: requestId.toLowerCase() } } : {}),
  }
}

export type RpcHandler = (
  payload: unknown,
  context: Readonly<{ method: string; signal: AbortSignal; req: IncomingMessage }>,
) => unknown | Promise<unknown>

export type CustomRoute = Readonly<{
  kind: 'exact' | 'prefix'
  path: string
  auth: 'browser' | 'custom' | 'public'
  handler: (req: IncomingMessage, res: ServerResponse, url: URL) => void | Promise<void>
}>

export type UpgradeRoute = Readonly<{
  path: string
  handler: (req: IncomingMessage, socket: Duplex, head: Buffer) => void | Promise<void>
}>

export type SolarisHostOptions = Readonly<{
  runtime: SolarisRuntime
  host?: string
  port?: number
  startupToken?: string
  clientAssetsDir?: string
  checkReadiness?: () => Promise<void>
  extraActiveWork?: () => number | Promise<number>
  onStartupUrl?: (url: string) => void
}>

export type TeloaSolarisHost = Readonly<{
  server: Server
  auth: BrowserAuth
  runtime: SolarisRuntime
  registerRpc(method: string, handler: RpcHandler): () => void
  registerRpcPrefix(prefix: string, handler: RpcHandler): () => void
  registerRoute(route: CustomRoute): () => void
  registerUpgrade(route: UpgradeRoute): () => void
  listen(): Promise<{ host: string; port: number; origin: string; startupUrl: string }>
  close(): Promise<void>
}>

const MAX_JSON_BODY_BYTES = 10 * 1024 * 1024

const MIME_BY_EXT: Readonly<Record<string, string>> = {
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.webp': 'image/webp',
  '.woff2': 'font/woff2',
  '.map': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
}

async function readJsonBody(req: IncomingMessage, maxBytes = MAX_JSON_BODY_BYTES): Promise<unknown> {
  const chunks: Buffer[] = []
  let total = 0
  for await (const chunk of req) {
    const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)
    total += buf.length
    if (total > maxBytes) {
      throw new WorkError('teloa/invalid-input', 'Request body too large')
    }
    chunks.push(buf)
  }
  const text = Buffer.concat(chunks).toString('utf8').trim()
  if (!text) return {}
  try {
    return JSON.parse(text)
  } catch {
    throw new WorkError('teloa/invalid-input', 'Request body must be valid JSON')
  }
}

function sendJson(res: ServerResponse, status: number, body: unknown): void {
  if (res.writableEnded) return
  res.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'cache-control': 'no-store',
    'x-content-type-options': 'nosniff',
  })
  res.end(JSON.stringify(body))
}

function sendError(res: ServerResponse, error: unknown): void {
  if (error instanceof ServiceError) {
    sendJson(res, error.status, {
      error: {
        code: error.code,
        message: error.message,
        ...(error.details !== undefined ? { details: error.details } : {}),
      },
    })
    return
  }
  if (error instanceof WorkError) {
    const status =
      error.code === 'teloa/not-found'
        ? 404
        : error.code === 'teloa/forbidden'
          ? 403
          : error.code === 'teloa/conflict' || error.code === 'teloa/version-conflict'
            ? 409
            : error.code === 'teloa/invalid-input'
              ? 400
              : 500
    sendJson(res, status, {
      error: {
        code: error.code,
        message: error.message,
        ...(error.details !== undefined ? { details: error.details } : {}),
      },
    })
    return
  }
  sendJson(res, 500, {
    error: {
      code: 'internal-error',
      message: error instanceof Error ? error.message : String(error),
    },
  })
}

function defaultIndexHtml(): string {
  return [
    '<!doctype html>',
    '<html lang="zh-CN">',
    '<head>',
    '  <meta charset="utf-8">',
    '  <meta name="viewport" content="width=device-width, initial-scale=1">',
    '  <title>Teloa</title>',
    '  <link rel="icon" href="/favicon.svg" type="image/svg+xml">',
    '  <link rel="manifest" href="/manifest.webmanifest">',
    '</head>',
    '<body>',
    '  <div id="root"></div>',
    '  <script type="module" src="/assets/app.js"></script>',
    '</body>',
    '</html>',
  ].join('\n')
}

export function createTeloaSolarisHost(options: SolarisHostOptions): TeloaSolarisHost {
  const host = options.host ?? '127.0.0.1'
  const requestedPort = options.port ?? 3100
  const auth = createBrowserAuth(
    options.startupToken !== undefined ? { startupToken: options.startupToken } : {},
  )
  const runtime = options.runtime

  const exactRpc = new Map<string, RpcHandler>()
  const prefixRpc: Array<{ prefix: string; handler: RpcHandler }> = []
  const customRoutes: CustomRoute[] = []
  const upgradeRoutes: UpgradeRoute[] = []

  let quiesced = false
  let sealed = false
  let inFlightRequests = 0
  let actualPort = requestedPort

  const registerRpc = (method: string, handler: RpcHandler): (() => void) => {
    exactRpc.set(method, handler)
    return () => {
      if (exactRpc.get(method) === handler) exactRpc.delete(method)
    }
  }

  const registerRpcPrefix = (prefix: string, handler: RpcHandler): (() => void) => {
    const entry = { prefix, handler }
    prefixRpc.push(entry)
    return () => {
      const idx = prefixRpc.indexOf(entry)
      if (idx >= 0) prefixRpc.splice(idx, 1)
    }
  }

  const registerRoute = (route: CustomRoute): (() => void) => {
    customRoutes.push(route)
    return () => {
      const idx = customRoutes.indexOf(route)
      if (idx >= 0) customRoutes.splice(idx, 1)
    }
  }

  const registerUpgrade = (route: UpgradeRoute): (() => void) => {
    upgradeRoutes.push(route)
    return () => {
      const idx = upgradeRoutes.indexOf(route)
      if (idx >= 0) upgradeRoutes.splice(idx, 1)
    }
  }

  // Built-in /teloa RPC handlers for Phase 1
  registerRpc('runtime/readiness', async () => {
    if (options.checkReadiness) await options.checkReadiness()
    return { schema: 'teloa.runtime-readiness/v1', ready: true } as const
  })

  registerRpc('credential-store/status', () => ({
    ...runtime.credentials.status(),
    copies: [],
  }))

  registerRpc('model-options/list', () => runtime.modelCatalog.snapshot())

  registerRpc('local-models/status', async payload => {
    const endpoint =
      typeof payload === 'object' && payload !== null && typeof (payload as { endpoint?: unknown }).endpoint === 'string'
        ? (payload as { endpoint: string }).endpoint
        : undefined
    const client = new OllamaClient(endpoint !== undefined ? { endpoint } : {})
    return client.inspect()
  })

  const dispatchRpcEnvelope = async (
    channel: '/teloa' | '/teloa-local-runtime',
    methodFromPath: string,
    req: IncomingMessage,
    res: ServerResponse,
  ): Promise<void> => {
    if (req.method !== 'POST') {
      res.writeHead(405)
      res.end()
      return
    }
    if (!auth.isAuthorized(req) || !auth.isSameOriginAllowed(req)) {
      sendJson(res, 401, { error: { code: 'unauthorized', message: 'Unauthorized' } })
      return
    }
    const abort = new AbortController()
    res.once('close', () => {
      if (!res.writableEnded) abort.abort()
    })

    let rpcId = ''
    try {
      const raw = (await readJsonBody(req)) as Record<string, unknown>
      rpcId = typeof raw.rpcId === 'string' ? raw.rpcId : ''
      const method = typeof raw.method === 'string' && raw.method.length > 0 ? raw.method : methodFromPath
      const payload = raw.payload ?? {}

      if (channel === '/teloa-local-runtime') {
        let value: unknown
        if (method === 'readiness') {
          if (options.checkReadiness) await options.checkReadiness()
          value = { ready: true, runtime: 'solaris-agent' }
        } else if (method === 'activity') {
          const extra = options.extraActiveWork ? await options.extraActiveWork() : 0
          value = { active: runtime.activeSessionCount() + extra, quiesced, sealed }
        } else if (method === 'quiesce') {
          quiesced = true
          value = { quiesced: true }
        } else if (method === 'sealed') {
          sealed = true
          value = { sealed: true }
        } else if (method === 'resume') {
          quiesced = false
          sealed = false
          value = { quiesced: false, sealed: false }
        } else {
          throw new WorkError('teloa/not-found', `Unknown runtime control method: ${method}`)
        }
        sendJson(res, 200, { type: 'server-response', rpcId, result: { ok: true, value } })
        return
      }

      if (quiesced && method !== 'runtime/readiness') {
        throw new WorkError('teloa/conflict', 'Host is quiescing for maintenance')
      }

      const handler =
        exactRpc.get(method) ?? prefixRpc.find(entry => method.startsWith(entry.prefix))?.handler
      if (!handler) {
        throw new WorkError('teloa/not-found', `Unknown Teloa RPC method: ${method}`)
      }
      const rawResult = await handler(payload, { method, signal: abort.signal, req })
      if (
        typeof rawResult === 'object' &&
        rawResult !== null &&
        TELOA_RPC_ENVELOPE in rawResult &&
        (rawResult as TeloaRpcEnvelope)[TELOA_RPC_ENVELOPE] === true
      ) {
        const envelope = rawResult as TeloaRpcEnvelope
        sendJson(res, 200, {
          type: 'server-response',
          rpcId,
          result: {
            ok: true,
            value: envelope.value,
            ...(envelope.receipt ? { receipt: envelope.receipt } : {}),
          },
        })
      } else {
        sendJson(res, 200, { type: 'server-response', rpcId, result: { ok: true, value: rawResult } })
      }
    } catch (error) {
      const code =
        error instanceof WorkError
          ? error.code
          : error instanceof ServiceError
            ? error.code
            : 'teloa/internal'
      const message = error instanceof Error ? error.message : String(error)
      const details =
        error instanceof WorkError || error instanceof ServiceError ? error.details : undefined
      sendJson(res, 200, {
        type: 'server-response',
        rpcId,
        result: {
          ok: false,
          error: {
            code,
            message,
            ...(details !== undefined ? { details } : {}),
          },
        },
      })
    }
  }

  const handleSolarisApi = async (
    req: IncomingMessage,
    res: ServerResponse,
    url: URL,
  ): Promise<void> => {
    if (!auth.isAuthorized(req)) {
      sendJson(res, 401, { error: { code: 'unauthorized', message: 'Unauthorized' } })
      return
    }
    if (req.method !== 'GET' && req.method !== 'HEAD' && !auth.isSameOriginAllowed(req)) {
      sendJson(res, 403, { error: { code: 'forbidden', message: 'Cross-origin request blocked' } })
      return
    }
    if (quiesced && req.method !== 'GET' && req.method !== 'HEAD') {
      sendJson(res, 503, { error: { code: 'quiesced', message: 'Host is quiescing' } })
      return
    }

    const pathname = url.pathname
    const method = req.method ?? 'GET'
    const server = runtime.getAgentServer()

    // Catalog, models, providers, credentials, ollama
    if (method === 'GET' && pathname === '/api/solaris/models') {
      sendJson(res, 200, runtime.modelCatalog.snapshot())
      return
    }

    if (method === 'GET' && pathname === '/api/solaris/ollama/models') {
      const endpoint = url.searchParams.get('endpoint') ?? undefined
      const client = new OllamaClient(endpoint ? { endpoint } : {})
      const result = await client.inspect()
      if (result.available && result.models.length > 0) {
        await runtime.modelCatalog.syncOllamaModels(
          endpoint ?? 'http://127.0.0.1:11434',
          result.models,
        )
        await runtime.refreshModelSurface()
      }
      sendJson(res, 200, { ...result, reachable: result.available })
      return
    }

    if (method === 'GET' && pathname === '/api/solaris/catalog') {
      sendJson(res, 200, {
        sdkVersion: '2.0.1',
        sessionSchemaVersion: SESSION_SCHEMA_VERSION,
        models: runtime.modelCatalog.snapshot(),
        defaults: server.modelDefaults(),
        profiles: server.profiles().map(p => ({
          id: p.id,
          retention: p.retention,
          models: p.models,
          tools: p.tools,
          toolPool: p.toolPool,
          taskBoard: p.taskBoard,
        })),
        tools: server.listTools(),
        skills: server.listSkills(),
        credentials: {
          status: runtime.credentials.status(),
          refs: runtime.credentials.listRefs(),
        },
      })
      return
    }

    if (
      method === 'POST' &&
      (pathname === '/api/solaris/providers' || pathname === '/api/solaris/models/providers')
    ) {
      const body = (await readJsonBody(req)) as StoredProviderConfig
      await runtime.modelCatalog.upsertProvider(body)
      const surface = await runtime.refreshModelSurface()
      const snapshot = runtime.modelCatalog.snapshot()
      sendJson(res, 200, { ...snapshot, catalog: snapshot, generation: surface.generation })
      return
    }

    const providerMatch = /^\/api\/solaris\/providers\/([^/]+)$/.exec(pathname)
    if (method === 'DELETE' && providerMatch?.[1]) {
      const providerId = decodeURIComponent(providerMatch[1])
      const removed = await runtime.modelCatalog.removeProvider(providerId)
      const surface = await runtime.refreshModelSurface()
      const snapshot = runtime.modelCatalog.snapshot()
      sendJson(res, 200, { removed, ...snapshot, catalog: snapshot, generation: surface.generation })
      return
    }

    if (
      method === 'POST' &&
      (pathname === '/api/solaris/default-model' || pathname === '/api/solaris/models/default')
    ) {
      const body = (await readJsonBody(req)) as {
        model?: string
        defaultModel?: string
        effort?: string
      }
      await runtime.modelCatalog.setDefaultModel(
        body.model ?? body.defaultModel,
        body.effort as Parameters<typeof runtime.modelCatalog.setDefaultModel>[1],
      )
      const surface = await runtime.refreshModelSurface()
      const snapshot = runtime.modelCatalog.snapshot()
      sendJson(res, 200, { ...snapshot, catalog: snapshot, generation: surface.generation })
      return
    }

    const credentialDeleteMatch = /^\/api\/solaris\/credentials\/([^/]+)$/.exec(pathname)
    if (method === 'DELETE' && credentialDeleteMatch?.[1]) {
      await runtime.credentials.deleteSecret(decodeURIComponent(credentialDeleteMatch[1]))
      const surface = await runtime.refreshModelSurface()
      sendJson(res, 200, {
        status: runtime.credentials.status(),
        catalog: runtime.modelCatalog.snapshot(),
        generation: surface.generation,
      })
      return
    }

    if (method === 'POST' && pathname === '/api/solaris/credentials') {
      const body = (await readJsonBody(req)) as { ref?: unknown; value?: unknown; delete?: unknown }
      if (typeof body.ref !== 'string' || !body.ref.trim()) {
        throw new WorkError('teloa/invalid-input', 'ref is required')
      }
      if (body.delete === true) {
        await runtime.credentials.deleteSecret(body.ref)
      } else {
        if (typeof body.value !== 'string') {
          throw new WorkError('teloa/invalid-input', 'value must be a string')
        }
        await runtime.credentials.setSecret(body.ref, body.value)
      }
      const surface = await runtime.refreshModelSurface()
      sendJson(res, 200, {
        status: runtime.credentials.status(),
        catalog: runtime.modelCatalog.snapshot(),
        generation: surface.generation,
      })
      return
    }

    // Sessions list & create
    if (method === 'GET' && pathname === '/api/solaris/sessions') {
      const summaries = await runtime.listSessionSummaries()
      sendJson(res, 200, { sessions: summaries })
      return
    }

    if (method === 'POST' && pathname === '/api/solaris/sessions') {
      const body = (await readJsonBody(req)) as Record<string, unknown>
      const session = await runtime.createSession(body as Parameters<SolarisRuntime['createSession']>[0])
      sendJson(res, 201, session.view())
      return
    }

    // Session-scoped endpoints
    const sessionMatch = /^\/api\/solaris\/sessions\/([^/]+)(?:\/(.*))?$/.exec(pathname)
    if (!sessionMatch?.[1]) {
      sendJson(res, 404, { error: { code: 'not-found', message: `Unknown Solaris endpoint: ${pathname}` } })
      return
    }
    const sessionId = decodeURIComponent(sessionMatch[1])
    const subPath = sessionMatch[2] ?? ''

    if (subPath === '' && method === 'GET') {
      const session = await runtime.acquireSession(sessionId)
      sendJson(res, 200, session.view())
      return
    }

    if (subPath === '' && method === 'DELETE') {
      await runtime.deleteSession(sessionId)
      sendJson(res, 200, { deleted: true, sessionId })
      return
    }

    if (subPath === 'fork' && method === 'POST') {
      const body = (await readJsonBody(req)) as {
        pointId?: string
        fromSafePointId?: string
        safePointId?: string
        newSessionId?: string
        metadata?: Record<string, unknown>
      }
      const pointId = body.pointId ?? body.fromSafePointId ?? body.safePointId
      const forked = await runtime.forkSession(sessionId, {
        ...(pointId !== undefined ? { pointId } : {}),
        ...(body.newSessionId !== undefined ? { newSessionId: body.newSessionId } : {}),
        ...(body.metadata !== undefined ? { metadata: body.metadata } : {}),
      })
      sendJson(res, 201, forked.view())
      return
    }

    if (subPath === 'compact' && method === 'POST') {
      const body = (await readJsonBody(req)) as { conversationId?: string; focus?: string }
      const session = await runtime.acquireSession(sessionId)
      const convId = body.conversationId ?? 'main'
      const conv = session.getConversation(convId)
      if (!conv) throw new ServiceError('conversation-not-found', 404, { conversationId: convId })
      const result = await conv.compact(
        typeof body.focus === 'string' && body.focus ? { focus: body.focus } : undefined,
      )
      sendJson(res, 200, result)
      return
    }

    if (subPath === 'safe-points' && method === 'GET') {
      const branchId = url.searchParams.get('branchId') ?? undefined
      const limit = url.searchParams.get('limit')
      const cursor = url.searchParams.get('cursor')
      const page = await runtime.withInspector(sessionId, inspector =>
        inspector.listSafePoints({
          ...(branchId !== undefined ? { branchId } : {}),
          ...(limit !== null ? { limit: Number(limit) } : {}),
          ...(cursor !== null ? { cursor: Number(cursor) } : {}),
        }),
      )
      const branches = await runtime.withInspector(sessionId, inspector => inspector.branches())
      sendJson(res, 200, { ...page, branches })
      return
    }

    if (subPath === 'rewind' && method === 'POST') {
      const body = (await readJsonBody(req)) as { pointId?: string; safePointId?: string; branchId?: string }
      const pointId = body.pointId ?? body.safePointId
      if (typeof pointId !== 'string' || !pointId) {
        throw new WorkError('teloa/invalid-input', 'pointId is required')
      }
      const result = await runtime.rewindSession(sessionId, pointId)
      sendJson(res, 200, result)
      return
    }

    if (subPath === 'conversations' && method === 'GET') {
      const session = await runtime.acquireSession(sessionId)
      sendJson(res, 200, { conversations: session.listConversations() })
      return
    }

    if (subPath === 'conversations' && method === 'POST') {
      const body = (await readJsonBody(req)) as Parameters<
        Awaited<ReturnType<SolarisRuntime['acquireSession']>>['conversations']['create']
      >[0]
      const session = await runtime.acquireSession(sessionId)
      const handle = await session.conversations.create(body)
      sendJson(res, 201, handle.record())
      return
    }

    const convDeleteMatch = /^conversations\/([^/]+)$/.exec(subPath)
    if (convDeleteMatch?.[1] && method === 'DELETE') {
      const convId = decodeURIComponent(convDeleteMatch[1])
      const session = await runtime.acquireSession(sessionId)
      const record = await session.conversations.terminate(convId)
      sendJson(res, 200, record)
      return
    }

    if (subPath === 'directives' && method === 'POST') {
      const body = (await readJsonBody(req)) as Record<string, unknown>
      const session = await runtime.acquireSession(sessionId)
      const conversationId =
        typeof body.conversationId === 'string' && body.conversationId.length > 0
          ? body.conversationId
          : 'main'
      const conv = session.getConversation(conversationId)
      if (!conv) {
        throw new ServiceError('conversation-not-found', 404, { conversationId })
      }
      const action =
        typeof body.action === 'string'
          ? body.action
          : typeof body.type === 'string'
            ? body.type
            : 'directive'
      const directiveOptions = (body.options ?? {}) as DirectiveOptions

      if (
        (action === 'submit' || action === 'steer' || action === 'interrupt') &&
        ((typeof body.model === 'string' && body.model.trim().length > 0) ||
          (typeof body.effort === 'string' && body.effort.trim().length > 0))
      ) {
        const patch: {
          model?: string
          effort?: NonNullable<ConfigureConversationPatch['effort']>
        } = {}
        if (typeof body.model === 'string' && body.model.trim().length > 0) {
          patch.model = body.model.trim()
        }
        if (typeof body.effort === 'string' && body.effort.trim().length > 0) {
          patch.effort = body.effort.trim() as NonNullable<ConfigureConversationPatch['effort']>
        }
        await conv.configure(patch as ConfigureConversationPatch).catch(() => {})
      }

      if (action === 'submit') {
        const content = (body.content ?? body.text ?? '') as string | readonly InputContentPart[]
        const result = await conv.submit(content, directiveOptions)
        sendJson(res, 200, result)
        return
      }
      if (action === 'steer') {
        const input = (body.content ?? body.text ?? '') as string | readonly DirectiveBehavior[]
        const result = await conv.steer(input, directiveOptions)
        sendJson(res, 200, result)
        return
      }
      if (action === 'interrupt') {
        const behaviors = Array.isArray(body.behaviors)
          ? (body.behaviors as readonly DirectiveBehavior[])
          : []
        if (behaviors.length === 0 && typeof body.text === 'string' && body.text.trim().length > 0) {
          await conv.interrupt([], directiveOptions)
          const result = await conv.submit(body.text, directiveOptions)
          sendJson(res, 200, result)
          return
        }
        const result = await conv.interrupt(behaviors, directiveOptions)
        sendJson(res, 200, result)
        return
      }
      if (action === 'cancel') {
        const result = await conv.cancel(directiveOptions)
        sendJson(res, 200, result)
        return
      }
      if (action === 'configure') {
        const patch = (body.patch ?? {}) as ConfigureConversationPatch
        const result = await conv.configure(patch)
        sendJson(res, 200, result)
        return
      }
      if (action === 'compact') {
        const focus = typeof body.focus === 'string' ? body.focus : undefined
        const result = await conv.compact(focus !== undefined ? { focus } : undefined)
        sendJson(res, 200, result)
        return
      }
      if (action === 'postToInbox') {
        const inboxOpts = body.inbox as PostToInboxOptions
        const result = await conv.postToInbox(inboxOpts)
        sendJson(res, 200, result)
        return
      }
      if (action === 'setOverrides') {
        const patch = (body.patch ?? {}) as SessionOverridesPatch
        const scope = body.scope === 'session' ? 'session' : 'memory'
        const result = await session.setOverrides(patch, { scope })
        sendJson(res, 200, result)
        return
      }
      if (action === 'updateLimits') {
        const maxSessionTokens =
          body.maxSessionTokens === null || typeof body.maxSessionTokens === 'number'
            ? body.maxSessionTokens
            : null
        const result = await session.updateLimits({ maxSessionTokens })
        sendJson(res, 200, result)
        return
      }
      const control = body.control as DirectiveControl
      const behaviors = (Array.isArray(body.behaviors) ? body.behaviors : []) as readonly DirectiveBehavior[]
      const result = await conv.directive(control, behaviors, directiveOptions)
      sendJson(res, 200, result)
      return
    }

    if (subPath === 'watch' && method === 'GET') {
      const session = await runtime.acquireSession(sessionId)
      const conversationId = url.searchParams.get('conversationId') ?? undefined
      const ac = new AbortController()
      req.once('close', () => ac.abort())

      res.writeHead(200, {
        'content-type': 'text/event-stream; charset=utf-8',
        'cache-control': 'no-cache, no-transform',
        connection: 'keep-alive',
        'x-accel-buffering': 'no',
      })
      res.flushHeaders()

      const keepAlive = setInterval(() => {
        if (!res.writableEnded) res.write(': keepalive\n\n')
      }, 15_000)
      keepAlive.unref()

      const stream = session.watch({
        ...(conversationId !== undefined ? { conversationId } : {}),
        signal: ac.signal,
        coalesceDeltas: true,
      })
      try {
        for await (const event of stream) {
          if (res.writableEnded || ac.signal.aborted) break
          res.write(`event: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`)
        }
      } catch {
        // client disconnect or stream termination
      } finally {
        clearInterval(keepAlive)
        await stream.return().catch(() => {})
        if (!res.writableEnded) res.end()
      }
      return
    }

    if (subPath === 'messages' && method === 'GET') {
      const conversationId = url.searchParams.get('conversationId') ?? 'main'
      const branchId = url.searchParams.get('branchId') ?? undefined
      const mode = url.searchParams.get('mode') as 'latest' | 'before' | 'after' | 'around' | null
      const limit = url.searchParams.get('limit')
      const index = url.searchParams.get('index')
      const page = await runtime.withInspector(sessionId, inspector =>
        inspector.messagesPage({
          conversationId,
          ...(branchId !== undefined ? { branchId } : {}),
          ...(mode !== null ? { mode } : {}),
          ...(limit !== null ? { limit: Number(limit) } : {}),
          ...(index !== null ? { index: Number(index) } : {}),
        }),
      )
      sendJson(res, 200, page)
      return
    }

    if (subPath === 'turns' && method === 'GET') {
      const conversationId = url.searchParams.get('conversationId') ?? undefined
      const branchId = url.searchParams.get('branchId') ?? undefined
      const turns = await runtime.withInspector(sessionId, inspector =>
        inspector.turns({
          ...(conversationId !== undefined ? { conversationId } : {}),
          ...(branchId !== undefined ? { branchId } : {}),
        }),
      )
      sendJson(res, 200, { turns, items: turns })
      return
    }

    if (subPath === 'task-board' && method === 'GET') {
      const session = await runtime.acquireSession(sessionId)
      const conversationId = url.searchParams.get('conversationId') ?? 'main'
      const taskBoard = session.taskBoard(conversationId)
      sendJson(res, 200, {
        conversationId,
        taskBoard,
        items: taskBoard?.items ?? [],
        allBoards: session.listConversations().map(conv => ({
          conversationId: conv.conversationId,
          parentId: conv.parentId,
          profileKey: conv.profileKey,
          lifecycle: conv.lifecycle,
          taskBoard: session.taskBoard(conv.conversationId),
        })),
      })
      return
    }

    if (subPath === 'context' && method === 'GET') {
      const session = await runtime.acquireSession(sessionId)
      const conversationId = url.searchParams.get('conversationId') ?? 'main'
      const conv = session.getConversation(conversationId)
      if (!conv) throw new ServiceError('conversation-not-found', 404, { conversationId })
      const compactionView = conv.activeCompactionView()
      sendJson(res, 200, {
        schemaVersion: SESSION_SCHEMA_VERSION,
        context: conv.context(),
        budget: conv.contextBudget(),
        compaction: compactionView,
        tools: conv.listTools(),
      })
      return
    }

    if (subPath === 'usage' && method === 'GET') {
      const conversationId = url.searchParams.get('conversationId') ?? undefined
      const turnId = url.searchParams.get('turnId') ?? undefined
      const purpose = url.searchParams.get('purpose') ?? undefined
      const validPurposes = new Set(['turn', 'sideband', 'probe', 'compaction'])
      if (purpose !== undefined && !validPurposes.has(purpose)) {
        throw new ServiceError('invalid-usage-purpose', 400, {
          purpose,
          allowed: ['turn', 'sideband', 'probe', 'compaction'],
        })
      }
      const usage = await runtime.withInspector(sessionId, inspector =>
        inspector.usage({
          ...(conversationId !== undefined ? { conversationId } : {}),
          ...(turnId !== undefined ? { turnId } : {}),
          ...(purpose !== undefined ? { purpose } : {}),
        }),
      )
      sendJson(res, 200, usage)
      return
    }

    if (subPath === 'tool-facts' && method === 'GET') {
      const conversationId = url.searchParams.get('conversationId') ?? undefined
      const includeValues = url.searchParams.get('includeValues') !== 'false'
      const includeArguments = url.searchParams.get('includeArguments') === 'true'
      const facts = await runtime.withInspector(sessionId, inspector =>
        inspector.toolFacts({
          ...(conversationId !== undefined ? { conversationId } : {}),
          includeValues,
          includeArguments,
        }),
      )
      sendJson(res, 200, { facts })
      return
    }

    const artifactMatch = /^artifacts\/(.+)$/.exec(subPath)
    if (artifactMatch?.[1] && method === 'GET') {
      const artifactRef = decodeURIComponent(artifactMatch[1])
      const offset = url.searchParams.get('offset')
      const limit = url.searchParams.get('limit')
      const slice = await runtime.withInspector(sessionId, inspector =>
        inspector.readArtifact(artifactRef, {
          ...(offset !== null ? { offset: Number(offset) } : {}),
          ...(limit !== null ? { limit: Number(limit) } : {}),
        }),
      )
      sendJson(res, 200, slice)
      return
    }

    if (subPath === 'interactions' && method === 'GET') {
      const conversationId = url.searchParams.get('conversationId') ?? undefined
      const session = await runtime.acquireSession(sessionId)
      sendJson(res, 200, {
        interactions: session.interactions.listPending(
          conversationId !== undefined ? { conversationId } : undefined,
        ),
      })
      return
    }

    const resolveMatch = /^interactions\/([^/]+)\/resolve$/.exec(subPath)
    if (resolveMatch?.[1] && method === 'POST') {
      const interactionId = decodeURIComponent(resolveMatch[1])
      const resolution = (await readJsonBody(req)) as InteractionResolution
      const settled = await runtime.resolveInteraction(sessionId, interactionId, resolution)
      sendJson(res, 200, settled)
      return
    }

    if (subPath === 'probe' && method === 'POST') {
      const body = (await readJsonBody(req)) as ProbeOptions & { conversationId?: string }
      const session = await runtime.acquireSession(sessionId)
      const convId = body.conversationId ?? 'main'
      const conv = session.getConversation(convId)
      if (!conv) throw new ServiceError('conversation-not-found', 404, { conversationId: convId })
      const probeOpts: ProbeOptions = {
        prompt: body.prompt,
        ...(body.outputSchema !== undefined ? { outputSchema: body.outputSchema } : {}),
        ...(body.model !== undefined ? { model: body.model } : {}),
        ...(body.effort !== undefined ? { effort: body.effort } : {}),
        ...(body.maxOutputTokens !== undefined ? { maxOutputTokens: body.maxOutputTokens } : {}),
        ...(body.toolsMode !== undefined ? { toolsMode: body.toolsMode } : {}),
      }
      const result = await conv.probe(probeOpts)
      sendJson(res, 200, result)
      return
    }

    sendJson(res, 404, { error: { code: 'not-found', message: `Unknown Solaris route: ${pathname}` } })
  }

  const serveClientStatic = async (
    req: IncomingMessage,
    res: ServerResponse,
    url: URL,
  ): Promise<boolean> => {
    if (req.method !== 'GET' && req.method !== 'HEAD') return false
    if (url.pathname === '/favicon.svg') {
      const svg =
        '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32"><rect width="32" height="32" rx="7" fill="#18181b"/><path d="M8 10h16v3h-6.5v11h-3V13H8z" fill="#fafafa"/></svg>'
      res.writeHead(200, { 'content-type': 'image/svg+xml', 'cache-control': 'public, max-age=3600' })
      res.end(req.method === 'HEAD' ? undefined : svg)
      return true
    }
    if (url.pathname === '/manifest.webmanifest') {
      const manifest = JSON.stringify({
        name: 'Teloa',
        short_name: 'Teloa',
        start_url: '/',
        display: 'standalone',
        background_color: '#fbfaf7',
        theme_color: '#1c1b19',
      })
      res.writeHead(200, {
        'content-type': 'application/manifest+json; charset=utf-8',
        'cache-control': 'public, max-age=3600',
      })
      res.end(req.method === 'HEAD' ? undefined : manifest)
      return true
    }
    if (url.pathname === '/' || url.pathname === '/index.html') {
      const html = options.clientAssetsDir
        ? await readFile(join(options.clientAssetsDir, 'index.html'), 'utf8').catch(() => defaultIndexHtml())
        : defaultIndexHtml()
      res.writeHead(200, {
        'content-type': 'text/html; charset=utf-8',
        'cache-control': 'no-store',
      })
      res.end(req.method === 'HEAD' ? undefined : html)
      return true
    }
    if (options.clientAssetsDir && url.pathname.startsWith('/assets/')) {
      const rel = url.pathname.slice('/assets/'.length)
      if (!rel || rel.includes('..') || rel.includes('\0')) return false
      const root = resolve(options.clientAssetsDir)
      const target = resolve(root, rel)
      if (!target.startsWith(root)) return false
      const bytes = await readFile(target).catch(() => undefined)
      if (!bytes) return false
      const contentType = MIME_BY_EXT[extname(target)] ?? 'application/octet-stream'
      res.writeHead(200, { 'content-type': contentType, 'cache-control': 'no-cache' })
      res.end(req.method === 'HEAD' ? undefined : bytes)
      return true
    }
    return false
  }

  const server = createServer(async (req, res) => {
    inFlightRequests++
    try {
      const url = new URL(req.url ?? '/', `http://${req.headers.host ?? `${host}:${actualPort}`}`)

      if (auth.handleTokenLogin(req, res, url)) return

      // Custom registered routes (e.g. /api/v1/*, /mcp, /favicon.svg, /manifest.webmanifest)
      for (const route of customRoutes) {
        const matched =
          route.kind === 'exact'
            ? url.pathname === route.path
            : url.pathname === route.path || url.pathname.startsWith(route.path + '/')
        if (!matched) continue
        if (route.auth === 'browser') {
          if (!auth.isAuthorized(req)) {
            sendJson(res, 401, { error: { code: 'unauthorized', message: 'Unauthorized' } })
            return
          }
          if (req.method !== 'GET' && req.method !== 'HEAD' && !auth.isSameOriginAllowed(req)) {
            sendJson(res, 403, { error: { code: 'forbidden', message: 'Cross-origin request blocked' } })
            return
          }
        }
        await route.handler(req, res, url)
        return
      }

      if (url.pathname.startsWith('/teloa-local-runtime/')) {
        await dispatchRpcEnvelope(
          '/teloa-local-runtime',
          url.pathname.slice('/teloa-local-runtime/'.length),
          req,
          res,
        )
        return
      }

      if (url.pathname.startsWith('/teloa/')) {
        await dispatchRpcEnvelope('/teloa', url.pathname.slice('/teloa/'.length), req, res)
        return
      }

      if (url.pathname === '/api/teloa/session-diagnostic' && req.method === 'GET') {
        if (!auth.isAuthorized(req)) {
          sendJson(res, 401, { error: { code: 'unauthorized', message: 'Unauthorized' } })
          return
        }
        const sessionId = url.searchParams.get('sessionId') ?? ''
        if (!/^[A-Za-z0-9_-]{1,128}$/.test(sessionId)) {
          sendJson(res, 400, { error: { code: 'invalid-session', message: 'Invalid sessionId' } })
          return
        }
        const session = await runtime.acquireSession(sessionId).catch(() => undefined)
        if (!session) {
          sendJson(res, 404, { error: { code: 'not-found', message: 'Session not found' } })
          return
        }
        const schema = 'teloa.session-diagnostic/v1'
        const lines: string[] = [
          JSON.stringify({ kind: 'manifest', schema, rootSessionId: sessionId }),
          ...session.listConversations().map(conv =>
            JSON.stringify({
              kind: 'conversation',
              schema,
              conversationId: conv.conversationId,
              parentId: conv.parentId,
              profileKey: conv.profileKey,
              lifecycle: conv.lifecycle,
            }),
          ),
          JSON.stringify({ kind: 'summary', schema, complete: true, truncated: false }),
        ]
        res.writeHead(200, {
          'content-type': 'application/x-ndjson; charset=utf-8',
          'cache-control': 'no-store',
          'x-content-type-options': 'nosniff',
        })
        res.end(lines.join('\n') + '\n')
        return
      }

      if (url.pathname.startsWith('/api/solaris/')) {
        await handleSolarisApi(req, res, url)
        return
      }

      if (await serveClientStatic(req, res, url)) return

      res.writeHead(404, { 'content-type': 'application/json; charset=utf-8' })
      res.end(JSON.stringify({ error: { code: 'not-found', message: 'Not Found' } }))
    } catch (error) {
      sendError(res, error)
    } finally {
      inFlightRequests--
    }
  })

  server.on('upgrade', (req, socket, head) => {
    const url = new URL(req.url ?? '/', `http://${req.headers.host ?? `${host}:${actualPort}`}`)
    const matched = upgradeRoutes.find(route => route.path === url.pathname)
    if (!matched) {
      socket.end('HTTP/1.1 404 Not Found\r\nConnection: close\r\nContent-Length: 0\r\n\r\n')
      return
    }
    void Promise.resolve(matched.handler(req, socket, head)).catch(() => {
      socket.destroy()
    })
  })

  return {
    server,
    auth,
    runtime,
    registerRpc,
    registerRpcPrefix,
    registerRoute,
    registerUpgrade,
    async listen() {
      await new Promise<void>((resolveListen, rejectListen) => {
        server.once('error', rejectListen)
        server.listen(requestedPort, host, () => {
          server.off('error', rejectListen)
          resolveListen()
        })
      })
      const addr = server.address()
      if (addr && typeof addr === 'object') {
        actualPort = addr.port
      }
      const origin = `http://${host}:${actualPort}`
      const startupUrl = `${origin}/?token=${auth.startupToken}`
      options.onStartupUrl?.(startupUrl)
      return { host, port: actualPort, origin, startupUrl }
    },
    async close() {
      await new Promise<void>(resolveClose => {
        server.close(() => resolveClose())
        server.closeAllConnections()
      })
      void inFlightRequests
    },
  }
}
