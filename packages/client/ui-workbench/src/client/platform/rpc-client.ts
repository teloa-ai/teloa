import { createSnapshotStore, type ObservableSnapshot } from './snapshot-store.ts'
import type { ConnectionHandle, ConnectionRpcResult } from './types.ts'

export type SolarisWatchEvent = {
  type: string
  turnId?: string
  conversationId?: string
  seq?: number
  timestamp?: string
  [key: string]: any
}

export type SolarisSessionSummary = {
  sessionId: string
  createdAt?: string
  updatedAt?: string
  title?: string
  metadata?: Record<string, unknown>
}

export type SolarisProviderView = {
  id: string
  label: string
  type: string
  baseUrl: string
  credentialRef: string
  requiresCredential: boolean
  hasCredential: boolean
  enabled: boolean
  remote: boolean
  models: ReadonlyArray<{
    id: string
    label?: string
    contextTokens?: number
    maxOutputTokens?: number
    inputModalities?: readonly string[]
    reasoningEfforts?: readonly string[]
  }>
}

export type SolarisModelSnapshot = {
  defaultModel: string | null
  defaultEffort: string | null
  routableProviders: readonly string[]
  missingCredentialProviders: readonly string[]
  groups: readonly SolarisProviderView[]
  hasRunnableModel: boolean
}

export interface SolarisApiClient {
  getModels(): Promise<SolarisModelSnapshot>
  updateDefaultModel(input: { defaultModel: string; defaultEffort?: string }): Promise<SolarisModelSnapshot>
  upsertProvider(provider: Record<string, unknown>): Promise<SolarisModelSnapshot>
  setCredential(ref: string, value: string): Promise<{ ok: boolean }>
  deleteCredential(ref: string): Promise<{ ok: boolean }>
  discoverOllama(endpoint?: string): Promise<{ endpoint: string; reachable: boolean; models: Array<{ name: string; size?: number }> }>
  listSessions(): Promise<{ sessions: SolarisSessionSummary[] }>
  createSession(input?: { sessionId?: string; profileKey?: string; metadata?: Record<string, unknown> }): Promise<{ sessionId: string }>
  getMessages(sessionId: string, conversationId?: string): Promise<{ items: any[]; nextCursor?: string }>
  getTurns(sessionId: string, conversationId?: string): Promise<{ items: any[] }>
  submitDirective(
    sessionId: string,
    body: {
      type?: 'submit' | 'steer' | 'interrupt' | 'cancel'
      text?: string
      parts?: any[]
      conversationId?: string
      model?: string
      effort?: string
      permissionMode?: string
    },
  ): Promise<any>
  resolveInteraction(sessionId: string, interactionId: string, resolution: Record<string, unknown>): Promise<any>
  getTaskBoard(sessionId: string): Promise<{ items: any[] }>
  getContext(sessionId: string, conversationId?: string): Promise<any>
  getUsage(sessionId: string): Promise<any>
  getSafePoints(sessionId: string): Promise<{ items: any[] }>
  rewindSession(sessionId: string, safePointId: string): Promise<any>
  forkSession(sessionId: string, options?: { fromSafePointId?: string; title?: string }): Promise<{ sessionId: string }>
  compactSession(sessionId: string, conversationId?: string): Promise<any>
  probeSession(sessionId: string, input: { prompt: string; outputSchema?: Record<string, unknown>; conversationId?: string }): Promise<{ output: any; rawText: string }>
  watchSession(sessionId: string, onEvent: (event: SolarisWatchEvent) => void, onError?: (err: unknown) => void): () => void
  rpc?<T = unknown>(endpoint: string, payload?: unknown): Promise<T>
}

async function fetchJson<T>(url: string, init?: RequestInit): Promise<T> {
  const response = await fetch(url, {
    credentials: 'same-origin',
    ...init,
    headers: {
      ...(init?.body ? { 'content-type': 'application/json' } : {}),
      ...(init?.headers ?? {}),
    },
  })
  const data = (await response.json().catch(() => ({}))) as any
  if (!response.ok) {
    const message = data?.error?.message ?? `HTTP ${response.status}`
    throw Object.assign(new Error(message), {
      code: data?.error?.code ?? 'http-error',
      status: response.status,
      details: data?.error?.details,
    })
  }
  return data as T
}

export function createTeloaRpcConnection(baseUrl = ''): ConnectionHandle {
  const state = createSnapshotStore<'connected' | 'connecting' | 'disconnected'>('connected')
  let generationSeq = 1
  const generation = createSnapshotStore<object>({ id: generationSeq, host: { home: 'solaris' } })

  return {
    state: state as ObservableSnapshot<'connected' | 'connecting' | 'disconnected'>,
    generation: generation as ObservableSnapshot<object>,
    reconnect() {
      state.set('connecting')
      generationSeq += 1
      generation.set({ id: generationSeq, host: { home: 'solaris' } })
      void fetch(`${baseUrl}/teloa/runtime/readiness`, {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          type: 'client-request',
          rpcId: crypto.randomUUID(),
          method: 'runtime/readiness',
          payload: {},
        }),
      })
        .then(res => state.set(res.ok ? 'connected' : 'disconnected'))
        .catch(() => state.set('disconnected'))
    },
    rpc: {
      async call<T = unknown>(
        channel: string,
        endpoint: string,
        payload: unknown = {},
        signal?: AbortSignal,
      ): Promise<ConnectionRpcResult<T>> {
        const rpcId = crypto.randomUUID()
        try {
          const response = await fetch(`${baseUrl}${channel}/${endpoint}`, {
            method: 'POST',
            credentials: 'same-origin',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ type: 'client-request', rpcId, method: endpoint, payload }),
            ...(signal ? { signal } : {}),
          })
          const body = (await response.json().catch(() => ({}))) as {
            rpcId?: string
            result?: ConnectionRpcResult<T>
            error?: { code?: string; message?: string; details?: unknown }
          }
          if (body.result) {
            if (state.getSnapshot() !== 'connected') state.set('connected')
            return body.result
          }
          return {
            ok: false,
            error: {
              code: body.error?.code ?? 'http-error',
              message: body.error?.message ?? `HTTP ${response.status}`,
              ...(body.error?.details !== undefined &&
              typeof body.error.details === 'object' &&
              body.error.details !== null
                ? { details: body.error.details as Record<string, unknown> }
                : {}),
            },
          }
        } catch (error) {
          if ((error as Error)?.name !== 'AbortError') {
            state.set('disconnected')
          }
          return {
            ok: false,
            error: { code: 'network-error', message: (error as Error)?.message ?? 'Network error' },
          }
        }
      },
    },
  }
}

export function createSolarisApiClient(baseUrl = ''): SolarisApiClient {
  const api = (path: string) => `${baseUrl}/api/solaris${path}`
  const enc = (id: string) => encodeURIComponent(id)

  return {
    getModels: () => fetchJson(api('/models')),
    updateDefaultModel: input =>
      fetchJson(api('/models/default'), { method: 'POST', body: JSON.stringify(input) }),
    upsertProvider: provider =>
      fetchJson(api('/models/providers'), { method: 'POST', body: JSON.stringify(provider) }),
    setCredential: (ref, value) =>
      fetchJson(api('/credentials'), { method: 'POST', body: JSON.stringify({ ref, value }) }),
    deleteCredential: ref =>
      fetchJson(api(`/credentials/${enc(ref)}`), { method: 'DELETE' }),
    discoverOllama: endpoint =>
      fetchJson(api(`/ollama/models${endpoint ? `?endpoint=${enc(endpoint)}` : ''}`)),
    listSessions: () => fetchJson(api('/sessions')),
    createSession: input =>
      fetchJson(api('/sessions'), { method: 'POST', body: JSON.stringify(input ?? {}) }),
    getMessages: (sessionId, conversationId) =>
      fetchJson(
        api(`/sessions/${enc(sessionId)}/messages${conversationId ? `?conversationId=${enc(conversationId)}` : ''}`),
      ),
    getTurns: (sessionId, conversationId) =>
      fetchJson(
        api(`/sessions/${enc(sessionId)}/turns${conversationId ? `?conversationId=${enc(conversationId)}` : ''}`),
      ),
    submitDirective: (sessionId, body) =>
      fetchJson(api(`/sessions/${enc(sessionId)}/directives`), {
        method: 'POST',
        body: JSON.stringify(body),
      }),
    resolveInteraction: (sessionId, interactionId, resolution) =>
      fetchJson(api(`/sessions/${enc(sessionId)}/interactions/${enc(interactionId)}/resolve`), {
        method: 'POST',
        body: JSON.stringify(resolution),
      }),
    getTaskBoard: sessionId => fetchJson(api(`/sessions/${enc(sessionId)}/task-board`)),
    getContext: (sessionId, conversationId) =>
      fetchJson(
        api(`/sessions/${enc(sessionId)}/context${conversationId ? `?conversationId=${enc(conversationId)}` : ''}`),
      ),
    getUsage: sessionId => fetchJson(api(`/sessions/${enc(sessionId)}/usage`)),
    getSafePoints: sessionId => fetchJson(api(`/sessions/${enc(sessionId)}/safe-points`)),
    rewindSession: (sessionId, safePointId) =>
      fetchJson(api(`/sessions/${enc(sessionId)}/rewind`), {
        method: 'POST',
        body: JSON.stringify({ safePointId }),
      }),
    forkSession: (sessionId, options) =>
      fetchJson(api(`/sessions/${enc(sessionId)}/fork`), {
        method: 'POST',
        body: JSON.stringify(options ?? {}),
      }),
    compactSession: (sessionId, conversationId) =>
      fetchJson(api(`/sessions/${enc(sessionId)}/compact`), {
        method: 'POST',
        body: JSON.stringify(conversationId ? { conversationId } : {}),
      }),
    probeSession: (sessionId, input) =>
      fetchJson(api(`/sessions/${enc(sessionId)}/probe`), {
        method: 'POST',
        body: JSON.stringify(input),
      }),
    async rpc<T = unknown>(endpoint: string, payload: unknown = {}): Promise<T> {
      const response = await fetch(`${baseUrl}/teloa/${endpoint}`, {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          type: 'client-request',
          rpcId: crypto.randomUUID(),
          method: endpoint,
          payload,
        }),
      })
      const body = (await response.json().catch(() => ({}))) as {
        result?: { ok: true; value: T } | { ok: false; error?: { code?: string; message?: string } }
        error?: { code?: string; message?: string }
      }
      if (body.result && body.result.ok) {
        return body.result.value
      }
      const message =
        (body.result && !body.result.ok ? body.result.error?.message : undefined) ??
        body.error?.message ??
        `RPC ${endpoint} failed (${response.status})`
      throw new Error(message)
    },
    watchSession(sessionId, onEvent, onError) {
      if (typeof EventSource === 'undefined') return () => {}
      const source = new EventSource(api(`/sessions/${enc(sessionId)}/watch`), {
        withCredentials: true,
      })
      const handleMessage = (message: MessageEvent) => {
        try {
          onEvent(JSON.parse(String(message.data)) as SolarisWatchEvent)
        } catch {
          // ignore non-JSON keepalive comments
        }
      }
      source.onmessage = handleMessage
      const canonicalEvents = [
        'snapshot',
        'activity',
        'delta',
        'turn_started',
        'turn_completed',
        'turn_failed',
        'turn_cancelled',
        'conversation_state',
        'conversation_binding',
        'tool',
        'usage',
        'attempt_retry',
        'tool_progress',
        'interaction',
        'task_board',
        'compaction_started',
        'compaction_settled',
        'tools_changed',
        'skills_changed',
      ] as const
      for (const name of canonicalEvents) {
        source.addEventListener(name, handleMessage as EventListener)
      }
      source.onerror = err => {
        onError?.(err)
      }
      return () => {
        for (const name of canonicalEvents) {
          source.removeEventListener(name, handleMessage as EventListener)
        }
        source.close()
      }
    },
  }
}
