import { defineTool, type ToolDefinition } from 'solaris-agent'
import {
  WorkError,
  encodedForms,
  isForbiddenModelHeader,
  normalizedHeaderName,
  redactSecrets,
  skillSecretPathAllowed,
  webHostBlocked,
  type MarketCatalogSkillSecret,
  type WebAccessPolicy,
} from '@teloa/contract'
import {
  pinnedHttpsRequest,
  resolveOutboundAddresses,
  type PinnedInit,
  type PublicAddress,
} from '../public-address.ts'
import { readConversationIdentity } from '../workspace-guard.ts'

export const SKILL_HTTP_TOOL_NAME = 'teloa_skill_http'

export type SkillHttpDenyReason =
  | 'input'
  | 'rate'
  | 'visibility'
  | 'policy'
  | 'endpoint'
  | 'method'
  | 'header'
  | 'binding'
  | 'missing'
  | 'store-locked'
  | 'address'
  | 'redirect'
  | 'approval'
  | 'caller'

export type SkillHttpAuditEvent =
  | Readonly<{
      event: 'skill-secret.use'
      skill: string
      envVarNames: readonly string[]
      origin: string
      pathPrefix: string
      method: string
      status: number
      bytes: number
      redacted: number
      sessionId: string
      runId?: string
      roleId?: string
      group?: string
    }>
  | Readonly<{
      event: 'skill-secret.deny'
      skill: string
      reason: SkillHttpDenyReason
      origin: string
      method: string
      sessionId: string
      runId?: string
      roleId?: string
      group?: string
    }>

export type SkillHttpPorts = Readonly<{
  skillVisible: (skill: string, identity: ReturnType<typeof readConversationIdentity>) => Promise<boolean>
  readForUse: (
    skill: string,
    identity: ReturnType<typeof readConversationIdentity>,
  ) => Promise<{
    secrets: readonly MarketCatalogSkillSecret[]
    values: Readonly<Record<string, string>>
    stale: boolean
    group?: string
  }>
  webPolicy: () => Promise<WebAccessPolicy>
  resolve?: (host: string, signal: AbortSignal) => Promise<PublicAddress[]>
  request?: (url: URL, init: PinnedInit, addresses: readonly PublicAddress[]) => Promise<Response>
  audit?: (event: SkillHttpAuditEvent) => void
  allSecretValues?: () => readonly string[]
  rateLimitPerMinute?: number
}>

const METHODS = ['GET', 'POST', 'PUT', 'PATCH', 'DELETE'] as const
type HttpMethod = (typeof METHODS)[number]

const SKILL_NAME_RE = /^[a-z][a-z0-9-]{0,63}$/
const HEADER_NAME_RE = /^[A-Za-z0-9_-]{1,64}$/
const HEADER_VALUE_RE = /^[\t\x20-\x7e]{0,1024}$/
const BASE_ALLOWED_HEADERS = ['accept', 'accept-language', 'content-type', 'user-agent', 'idempotency-key']
const ALLOWED_RESPONSE_TYPES = new Set([
  'text/plain',
  'text/html',
  'text/csv',
  'text/markdown',
  'text/xml',
  'text/javascript',
  'text/css',
  'application/json',
  'application/xml',
  'application/x-ndjson',
])
const VENDOR_JSON_RE = /^application\/[a-z0-9.-]{1,50}\+json$/
const MAX_BODY_BYTES = 256 * 1024
const READ_MARGIN = 16 * 1024
const MAX_REDIRECTS = 3

export function createSkillRateLimiter(
  limit = 30,
  windowMs = 60_000,
  nowFn: () => number = () => Date.now(),
): (skill: string) => boolean {
  const hits = new Map<string, number[]>()
  return (skill: string): boolean => {
    const t = nowFn()
    const recent = (hits.get(skill) ?? []).filter(x => t - x < windowMs)
    const ok = recent.length < limit
    if (ok) recent.push(t)
    hits.set(skill, recent)
    return ok
  }
}

function readableContentType(raw: string): string | undefined {
  const mime = raw.split(';')[0]?.trim().toLowerCase() ?? ''
  if (ALLOWED_RESPONSE_TYPES.has(mime)) return mime
  if (VENDOR_JSON_RE.test(mime)) return 'application/json'
  return undefined
}

async function readCapped(response: Response): Promise<{ data: Buffer; over: boolean; bytes: number }> {
  const reader = response.body?.getReader()
  if (!reader) return { data: Buffer.alloc(0), over: false, bytes: 0 }
  const chunks: Uint8Array[] = []
  const cap = MAX_BODY_BYTES + READ_MARGIN
  let size = 0
  let finished = false
  try {
    while (true) {
      const { done, value } = await reader.read()
      if (done) {
        finished = true
        break
      }
      if (size + value.byteLength > cap) {
        chunks.push(value.subarray(0, cap - size))
        size = cap + 1
        break
      }
      chunks.push(value)
      size += value.byteLength
    }
  } finally {
    if (!finished) await reader.cancel().catch(() => {})
    reader.releaseLock()
  }
  return { data: Buffer.concat(chunks), over: size > MAX_BODY_BYTES, bytes: Math.min(size, cap) }
}

function parseHeadersText(raw: string | undefined): Record<string, string> {
  const headers: Record<string, string> = {}
  if (raw === undefined) return headers
  if (raw.length > 8192) {
    throw new WorkError('teloa/invalid-input', 'headers 超过 8192 字符上限。')
  }
  for (const line of raw
    .split('\n')
    .map(item => item.trim())
    .filter(Boolean)) {
    const match = /^([^:\s]+):[\t ]*(.*)$/.exec(line)
    if (!match || !HEADER_NAME_RE.test(match[1]!) || !HEADER_VALUE_RE.test(match[2]!)) {
      throw new WorkError('teloa/invalid-input', 'headers 须为每行一个 Name: value 的 ASCII 文本。')
    }
    const norm = normalizedHeaderName(match[1]!)
    if (Object.keys(headers).some(name => normalizedHeaderName(name) === norm)) {
      throw new WorkError('teloa/invalid-input', `请求头重复：${match[1]}`)
    }
    headers[match[1]!.toLowerCase()] = match[2]!
  }
  return headers
}

type SkillHttpArgs = {
  skill: string
  method: HttpMethod
  url: string
  headers?: string
  body?: string
}

export function createSkillHttpTool(ports: SkillHttpPorts): ToolDefinition {
  const allowRate = createSkillRateLimiter(ports.rateLimitPerMinute ?? 30)
  const resolveAddresses = ports.resolve ?? ((host, signal) => resolveOutboundAddresses(host, signal))
  const doRequest = ports.request ?? ((url, init, addresses) => pinnedHttpsRequest(url, init, addresses))

  return defineTool<
    SkillHttpArgs,
    {
      status: number
      contentType: string
      body: string
      truncated: boolean
      redacted: number
    }
  >({
    name: SKILL_HTTP_TOOL_NAME,
    description:
      'Call an HTTPS endpoint declared by an installed Teloa skill with host-injected skill credentials. Credentials are never exposed to the model and responses are secret-redacted.',
    parameters: {
      type: 'object',
      properties: {
        skill: { type: 'string', description: 'Skill identifier declaring the authorized endpoint.' },
        method: { type: 'string', enum: [...METHODS], description: 'HTTP method.' },
        url: { type: 'string', description: 'HTTPS URL matching the skill endpoint origin and path prefix.' },
        headers: { type: 'string', description: 'Optional newline-separated "Name: value" headers.' },
        body: { type: 'string', description: 'Optional UTF-8 request body (forbidden for GET).' },
      },
      required: ['skill', 'method', 'url'],
    },
    kind: 'teloa',
    replay: 'unsafe',
    idempotent: false,
    approvalPolicy: (args, ctx) => {
      const identity = readConversationIdentity(ctx)
      if (identity.permissionMode === 'readonly' && args.method !== 'GET') {
        return { status: 'deny', reason: '只读模式禁止执行非 GET 技能 HTTP 请求。' }
      }
      if (args.method === 'GET') {
        return { status: 'allow' }
      }
      return {
        status: 'require_approval',
        summary: `确认通过技能 ${args.skill} 发起 ${args.method} 请求至 ${args.url}`,
      }
    },
    execute: async (args, ctx) => {
      const identity = readConversationIdentity(ctx)
      const deny = (reason: SkillHttpDenyReason, origin: string, message: string): never => {
        ports.audit?.({
          event: 'skill-secret.deny',
          skill: args.skill,
          reason,
          origin,
          method: args.method,
          sessionId: identity.sessionId,
          ...(identity.runId !== undefined ? { runId: identity.runId } : {}),
          ...(identity.roleId !== undefined ? { roleId: identity.roleId } : {}),
        })
        throw new WorkError(reason === 'input' ? 'teloa/invalid-input' : 'teloa/forbidden', message)
      }

      if (!SKILL_NAME_RE.test(args.skill)) {
        deny('input', '', 'skill 格式不正确。')
      }
      let url: URL
      try {
        if (args.url.length > 2048) throw new Error('url too long')
        url = new URL(args.url)
      } catch {
        deny('input', '', 'url 格式不正确。')
      }
      if (url!.protocol !== 'https:' || url!.username || url!.password || url!.port) {
        deny('input', url!.origin, 'url 只允许不带账号与端口的 https 地址。')
      }
      if (args.body !== undefined && (args.method === 'GET' || args.body.length > 1_000_000)) {
        deny('input', url!.origin, 'body 须在 1 MB 以内且 GET 不允许携带 body。')
      }
      const userHeaders = parseHeadersText(args.headers)

      if (!allowRate(args.skill)) {
        deny('rate', url!.origin, `技能 ${args.skill} 请求过于频繁，请稍后重试。`)
      }
      const visible = await ports.skillVisible(args.skill, identity)
      if (!visible) {
        deny('visibility', url!.origin, `当前会话无权调用技能 ${args.skill}。`)
      }

      const policy = await ports.webPolicy()
      if (!policy.enabled || webHostBlocked(policy.blocked, url!.hostname)) {
        deny('policy', url!.origin, '当前网络策略禁止访问该目标地址。')
      }

      const loaded = await ports.readForUse(args.skill, identity)
      if (loaded.stale) {
        deny('caller', url!.origin, `技能 ${args.skill} 安装快照已过期，请刷新后重试。`)
      }

      const applicable = loaded.secrets.filter(secret =>
        secret.endpoints.some(
          ep => ep.origin === url!.origin && skillSecretPathAllowed(url!.pathname, ep.pathPrefixes),
        ),
      )
      if (applicable.length === 0) {
        deny('endpoint', url!.origin, `目标地址不在技能 ${args.skill} 声明的授权端点范围内。`)
      }

      const matchedEndpoint = applicable[0]!.endpoints.find(ep => ep.origin === url!.origin)!
      const pathPrefix =
        matchedEndpoint.pathPrefixes.find(prefix => skillSecretPathAllowed(url!.pathname, [prefix])) ?? '/'

      // Check method & header allowlists
      const extraAllowedHeaders = new Set<string>()
      for (const secret of applicable) {
        if (secret.methods.length > 0 && !secret.methods.includes(args.method)) {
          deny('method', url!.origin, `端点不允许使用 HTTP 方法 ${args.method}。`)
        }
        for (const h of secret.allowHeaders ?? []) {
          extraAllowedHeaders.add(normalizedHeaderName(h))
        }
      }

      for (const name of Object.keys(userHeaders)) {
        const norm = normalizedHeaderName(name)
        if (isForbiddenModelHeader(name)) {
          deny('header', url!.origin, `禁止模型设置请求头：${name}`)
        }
        if (!BASE_ALLOWED_HEADERS.includes(norm) && !extraAllowedHeaders.has(norm)) {
          deny('header', url!.origin, `未在允许清单中的请求头：${name}`)
        }
      }

      // Inject host-managed secrets
      const finalHeaders: Record<string, string> = { ...userHeaders }
      const targetUrl = new URL(url!.toString())
      const injectedEnvNames: string[] = []
      const injectedValues: string[] = []

      for (const secret of applicable) {
        const value = loaded.values[secret.envVarName]
        if (!value) {
          if (secret.required) {
            deny('missing', url!.origin, `技能 ${args.skill} 缺少必填密钥 ${secret.envVarName}。`)
          }
          continue
        }
        injectedEnvNames.push(secret.envVarName)
        injectedValues.push(value)
        if (secret.target === 'bearer') {
          finalHeaders['authorization'] = `Bearer ${value}`
        } else if (secret.target === 'header' && secret.name) {
          finalHeaders[secret.name.toLowerCase()] = value
        } else if (secret.target === 'query' && secret.name) {
          targetUrl.searchParams.set(secret.name, value)
        }
      }

      // Execute request with strict same-origin redirect verification
      let currentUrl = targetUrl
      let response: Response | undefined
      for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
        const addresses = await resolveAddresses(currentUrl.hostname, ctx.signal)
        const timeoutSignal = AbortSignal.any([ctx.signal, AbortSignal.timeout(30_000)])
        response = await doRequest(
          currentUrl,
          {
            method: args.method,
            headers: finalHeaders,
            ...(args.body !== undefined ? { body: args.body } : {}),
            signal: timeoutSignal,
          },
          addresses,
        )
        if (response.status >= 300 && response.status < 400) {
          const location = response.headers.get('location')
          await response.body?.cancel().catch(() => {})
          if (!location || hop === MAX_REDIRECTS) {
            deny('redirect', currentUrl.origin, '重定向次数超过限制。')
          }
          const nextUrl = new URL(location!, currentUrl)
          if (nextUrl.origin !== url!.origin) {
            deny('redirect', nextUrl.origin, '禁止携带技能凭据跨源重定向。')
          }
          currentUrl = nextUrl
          continue
        }
        break
      }

      if (!response) {
        throw new WorkError('teloa/dependency-unavailable', '未收到技能上游响应。')
      }

      const mime = readableContentType(response.headers.get('content-type') ?? '')
      if (!mime) {
        await response.body?.cancel().catch(() => {})
        ports.audit?.({
          event: 'skill-secret.use',
          skill: args.skill,
          envVarNames: injectedEnvNames,
          origin: url!.origin,
          pathPrefix,
          method: args.method,
          status: response.status,
          bytes: 0,
          redacted: 0,
          sessionId: identity.sessionId,
          ...(identity.runId !== undefined ? { runId: identity.runId } : {}),
          ...(identity.roleId !== undefined ? { roleId: identity.roleId } : {}),
          ...(loaded.group !== undefined ? { group: loaded.group } : {}),
        })
        return {
          status: response.status,
          contentType: 'application/octet-stream',
          body: '[non-text response omitted]',
          truncated: false,
          redacted: 0,
        }
      }

      const read = await readCapped(response)
      const decoded = read.data.subarray(0, MAX_BODY_BYTES).toString('utf8')
      const allSecrets = [
        ...injectedValues,
        ...injectedValues.flatMap(val => encodedForms(val)),
        ...(ports.allSecretValues?.() ?? []),
      ]
      const redactedText = redactSecrets(decoded, allSecrets)
      const redactedCount = redactedText === decoded ? 0 : 1

      ports.audit?.({
        event: 'skill-secret.use',
        skill: args.skill,
        envVarNames: injectedEnvNames,
        origin: url!.origin,
        pathPrefix,
        method: args.method,
        status: response.status,
        bytes: read.bytes,
        redacted: redactedCount,
        sessionId: identity.sessionId,
        ...(identity.runId !== undefined ? { runId: identity.runId } : {}),
        ...(identity.roleId !== undefined ? { roleId: identity.roleId } : {}),
        ...(loaded.group !== undefined ? { group: loaded.group } : {}),
      })

      return {
        status: response.status,
        contentType: mime,
        body: redactedText,
        truncated: read.over,
        redacted: redactedCount,
      }
    },
  })
}
