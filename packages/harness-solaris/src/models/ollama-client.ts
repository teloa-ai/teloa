import { isIP } from 'node:net'

export type OllamaModelInfo = Readonly<{
  name: string
  size?: number
  modifiedAt?: string
  digest?: string
  family?: string
  parameterSize?: string
  contextTokens: number
  supportsVision: boolean
}>

export type OllamaStatus = Readonly<{
  available: boolean
  endpoint: string
  version?: string
  models: readonly OllamaModelInfo[]
  error?: string
}>

const DEFAULT_OLLAMA_BASE_URL = 'http://127.0.0.1:11434'

export function normalizeOllamaEndpoint(baseUrl?: string): string {
  const raw = (baseUrl?.trim() || DEFAULT_OLLAMA_BASE_URL).replace(/\/+$/, '')
  const parsed = new URL(raw)
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new Error('Ollama endpoint must use http or https')
  }
  return parsed.origin + parsed.pathname.replace(/\/+$/, '')
}

export function isLocalAddress(urlString: string): boolean {
  try {
    const url = new URL(urlString)
    const host = url.hostname.replace(/^\[|\]$/g, '').toLowerCase().replace(/\.$/, '')
    if (host === 'localhost' || host.endsWith('.localhost') || host === '::1') return true
    const ipKind = isIP(host)
    if (ipKind === 4) {
      return host.startsWith('127.') || host.startsWith('0.')
    }
    return false
  } catch {
    return false
  }
}

export function extractOllamaContextTokens(showPayload: unknown): number {
  if (typeof showPayload !== 'object' || showPayload === null) return 32_768
  const record = showPayload as Record<string, unknown>
  const modelInfo =
    typeof record.model_info === 'object' && record.model_info !== null
      ? (record.model_info as Record<string, unknown>)
      : undefined
  if (modelInfo) {
    for (const [key, value] of Object.entries(modelInfo)) {
      if (key.endsWith('.context_length') && typeof value === 'number' && Number.isSafeInteger(value) && value >= 1024) {
        return value
      }
    }
  }
  if (typeof record.parameters === 'string') {
    const match = /\bnum_ctx\s+(\d+)/.exec(record.parameters)
    if (match?.[1]) {
      const num = Number(match[1])
      if (Number.isSafeInteger(num) && num >= 1024) return num
    }
  }
  return 32_768
}

export function extractOllamaSupportsVision(showPayload: unknown): boolean {
  if (typeof showPayload !== 'object' || showPayload === null) return false
  const record = showPayload as Record<string, unknown>
  if (Array.isArray(record.capabilities)) {
    return record.capabilities.some(item => item === 'vision')
  }
  const modelInfo =
    typeof record.model_info === 'object' && record.model_info !== null
      ? (record.model_info as Record<string, unknown>)
      : undefined
  if (modelInfo) {
    return Object.keys(modelInfo).some(key => key.includes('vision') || key.includes('projector'))
  }
  return false
}

export class OllamaClient {
  readonly endpoint: string
  private readonly fetchImpl: typeof fetch

  constructor(options: { endpoint?: string; fetch?: typeof fetch } = {}) {
    this.endpoint = normalizeOllamaEndpoint(options.endpoint)
    this.fetchImpl = options.fetch ?? fetch
  }

  async version(signal?: AbortSignal): Promise<string> {
    const res = await this.fetchImpl(`${this.endpoint}/api/version`, {
      signal: signal ?? AbortSignal.timeout(4_000),
    })
    if (!res.ok) throw new Error(`Ollama version check failed (${res.status})`)
    const data = (await res.json()) as { version?: unknown }
    return typeof data.version === 'string' ? data.version : 'unknown'
  }

  async showModel(name: string, signal?: AbortSignal): Promise<{ contextTokens: number; supportsVision: boolean }> {
    const res = await this.fetchImpl(`${this.endpoint}/api/show`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ name }),
      signal: signal ?? AbortSignal.timeout(5_000),
    })
    if (!res.ok) return { contextTokens: 32_768, supportsVision: false }
    const data: unknown = await res.json()
    return {
      contextTokens: extractOllamaContextTokens(data),
      supportsVision: extractOllamaSupportsVision(data),
    }
  }

  async listModels(signal?: AbortSignal): Promise<OllamaModelInfo[]> {
    const res = await this.fetchImpl(`${this.endpoint}/api/tags`, {
      signal: signal ?? AbortSignal.timeout(5_000),
    })
    if (!res.ok) throw new Error(`Ollama tags request failed (${res.status})`)
    const data = (await res.json()) as {
      models?: Array<{
        name?: unknown
        size?: unknown
        modified_at?: unknown
        digest?: unknown
        details?: { family?: unknown; parameter_size?: unknown }
      }>
    }
    const items = Array.isArray(data.models) ? data.models : []
    const results: OllamaModelInfo[] = []
    for (const item of items) {
      if (typeof item.name !== 'string' || !item.name.trim()) continue
      const details = await this.showModel(item.name, signal).catch(() => ({
        contextTokens: 32_768,
        supportsVision: false,
      }))
      results.push({
        name: item.name,
        ...(typeof item.size === 'number' ? { size: item.size } : {}),
        ...(typeof item.modified_at === 'string' ? { modifiedAt: item.modified_at } : {}),
        ...(typeof item.digest === 'string' ? { digest: item.digest } : {}),
        ...(typeof item.details?.family === 'string' ? { family: item.details.family } : {}),
        ...(typeof item.details?.parameter_size === 'string'
          ? { parameterSize: item.details.parameter_size }
          : {}),
        contextTokens: details.contextTokens,
        supportsVision: details.supportsVision,
      })
    }
    return results
  }

  async inspect(signal?: AbortSignal): Promise<OllamaStatus> {
    try {
      const [ver, models] = await Promise.all([this.version(signal), this.listModels(signal)])
      return {
        available: true,
        endpoint: this.endpoint,
        version: ver,
        models,
      }
    } catch (error) {
      return {
        available: false,
        endpoint: this.endpoint,
        models: [],
        error: error instanceof Error ? error.message : String(error),
      }
    }
  }

  async pullModel(
    name: string,
    onProgress?: (event: { status: string; completed?: number; total?: number }) => void,
    signal?: AbortSignal,
  ): Promise<void> {
    const res = await this.fetchImpl(`${this.endpoint}/api/pull`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ name, stream: true }),
      ...(signal !== undefined ? { signal } : {}),
    })
    if (!res.ok || !res.body) throw new Error(`Ollama pull failed (${res.status})`)
    const reader = res.body.getReader()
    const decoder = new TextDecoder()
    let buffer = ''
    for (;;) {
      const { value, done } = await reader.read()
      if (done) break
      buffer += decoder.decode(value, { stream: true })
      let idx = buffer.indexOf('\n')
      while (idx >= 0) {
        const line = buffer.slice(0, idx).trim()
        buffer = buffer.slice(idx + 1)
        if (line) {
          try {
            const row = JSON.parse(line) as { status?: unknown; completed?: unknown; total?: unknown; error?: unknown }
            if (typeof row.error === 'string' && row.error) throw new Error(row.error)
            if (typeof row.status === 'string') {
              onProgress?.({
                status: row.status,
                ...(typeof row.completed === 'number' ? { completed: row.completed } : {}),
                ...(typeof row.total === 'number' ? { total: row.total } : {}),
              })
            }
          } catch (error) {
            if (error instanceof Error && !(error instanceof SyntaxError)) throw error
          }
        }
        idx = buffer.indexOf('\n')
      }
    }
  }

  async deleteModel(name: string, signal?: AbortSignal): Promise<void> {
    const res = await this.fetchImpl(`${this.endpoint}/api/delete`, {
      method: 'DELETE',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ name }),
      signal: signal ?? AbortSignal.timeout(10_000),
    })
    if (!res.ok) throw new Error(`Ollama delete failed (${res.status})`)
  }
}
