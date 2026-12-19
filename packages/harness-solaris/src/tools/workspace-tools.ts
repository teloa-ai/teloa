import { spawn } from 'node:child_process'
import { mkdir, readdir, readFile, stat, writeFile } from 'node:fs/promises'
import { dirname, extname, join, relative, sep } from 'node:path'
import {
  defineTool,
  type ApprovalPolicy,
  type ImageMediaType,
  type InputContentPart,
  type ProxyConfig,
  type ToolDefinition,
} from 'solaris-agent'
import { WorkError, webHostBlocked, type WebAccessPolicy } from '@teloa/contract'
import { writeFileAtomic } from '../credentials/atomic-file.ts'
import {
  pinnedOutboundRequest,
  resolveOutboundAddresses,
  resolveProxyRoute,
  type AddressResolver,
  type OutboundProxyRoute,
} from './public-address.ts'
import {
  readConversationIdentity,
  type WorkspaceGuard,
} from './workspace-guard.ts'

export type WebSearchHit = Readonly<{
  title: string
  url: string
  snippet: string
}>

export type WorkspaceToolsOptions = Readonly<{
  guard: WorkspaceGuard
  webPolicy?: () => WebAccessPolicy | Promise<WebAccessPolicy>
  proxyConfig?: () => ProxyConfig | undefined
  addressResolver?: AddressResolver
  proxyRouteResolver?: (url: URL) => OutboundProxyRoute
  webSearchProvider?: (
    query: string,
    limit: number,
    signal: AbortSignal,
  ) => Promise<readonly WebSearchHit[]>
  defaultWebPolicy?: WebAccessPolicy
  /** Override foreground timeout for `run_command` (useful in deterministic tests). */
  commandForegroundTimeoutMs?: number
  /** Override max lifetime for `run_command`. */
  commandMaxLifetimeMs?: number
}>

const IMAGE_EXT_MAP: Readonly<Record<string, ImageMediaType>> = {
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
}

const SKIP_DIRS = new Set([
  '.git',
  'node_modules',
  '.pnpm-store',
  'dist',
  '.next',
  '.turbo',
  'coverage',
])

const MAX_READ_BYTES = 256 * 1024
const MAX_IMAGE_BYTES = 8 * 1024 * 1024
const MAX_WEB_FETCH_BYTES = 5 * 1024 * 1024
const MAX_WEB_FETCH_CHARS = 100_000
const MAX_WEB_REDIRECTS = 3
const MAX_COMMAND_OUTPUT_CHARS = 64_000

const DEFAULT_WEB_POLICY: WebAccessPolicy = {
  version: 0,
  enabled: true,
  blocked: [],
}

function globToRegExp(pattern: string): RegExp {
  const escaped = pattern
    .replace(/[.+^${}()|[\]\\]/g, '\\$&')
    .replace(/\*\*\//g, '(?:.+/)?')
    .replace(/\*\*/g, '.*')
    .replace(/\*/g, '[^/]*')
    .replace(/\?/g, '[^/]')
  return new RegExp(`^${escaped}$`)
}

async function walkFiles(
  root: string,
  base: string,
  maxEntries: number,
  out: string[],
  signal: AbortSignal,
): Promise<void> {
  if (out.length >= maxEntries || signal.aborted) return
  const entries = await readdir(root, { withFileTypes: true }).catch(() => [])
  for (const entry of entries) {
    if (out.length >= maxEntries || signal.aborted) return
    if (entry.isDirectory()) {
      if (SKIP_DIRS.has(entry.name)) continue
      await walkFiles(join(root, entry.name), base, maxEntries, out, signal)
    } else if (entry.isFile()) {
      out.push(relative(base, join(root, entry.name)).split(sep).join('/'))
    }
  }
}

function writeApprovalPolicy(actionLabel: string): ApprovalPolicy<unknown> {
  return (_args, ctx) => {
    const identity = readConversationIdentity(ctx)
    if (identity.permissionMode === 'readonly') {
      return { status: 'deny', reason: `当前会话处于只读模式，禁止执行 ${actionLabel}。` }
    }
    if (identity.permissionMode === 'confirm') {
      return {
        status: 'require_approval',
        summary: `确认执行 ${actionLabel}`,
      }
    }
    return { status: 'allow' }
  }
}

function stripHtmlToText(html: string): string {
  return html
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/\s+/g, ' ')
    .trim()
}

export const WORKSPACE_SERIAL_TOOLS: readonly string[] = ['write_file', 'edit_file']

export function createWorkspaceTools(options: WorkspaceToolsOptions): ToolDefinition[] {
  const { guard } = options
  const getWebPolicy = async (): Promise<WebAccessPolicy> =>
    options.webPolicy ? await options.webPolicy() : (options.defaultWebPolicy ?? DEFAULT_WEB_POLICY)
  const getProxyRoute = (url: URL): OutboundProxyRoute =>
    options.proxyRouteResolver
      ? options.proxyRouteResolver(url)
      : resolveProxyRoute(url, options.proxyConfig?.())

  // 1. read_file (text + multimodal image via toModelParts)
  type ReadFileResult =
    | {
        readonly kind: 'text'
        readonly path: string
        readonly startLine: number
        readonly endLine: number
        readonly totalLines: number
        readonly truncated: boolean
        readonly content: string
      }
    | {
        readonly kind: 'image'
        readonly path: string
        readonly mediaType: ImageMediaType
        readonly bytes: number
        readonly base64: string
      }

  const readFileTool = defineTool<
    { path: string; offset?: number; limit?: number },
    ReadFileResult
  >({
    name: 'read_file',
    description:
      'Read a text file (with optional 1-based line offset & limit) or an image file (png/jpeg/webp/gif) inside the authorized workspace or local material directories.',
    parameters: {
      type: 'object',
      properties: {
        path: { type: 'string', description: 'Relative or absolute path within authorized workspace.' },
        offset: { type: 'integer', description: '1-based starting line number (text files only).' },
        limit: { type: 'integer', description: 'Maximum number of lines to return (default 400).' },
      },
      required: ['path'],
    },
    kind: 'workspace',
    idempotent: true,
    replay: 'safe',
    execute: async args => {
      const resolved = await guard.resolveReadPath(args.path)
      const info = await stat(resolved)
      if (!info.isFile()) {
        throw new WorkError('teloa/invalid-input', `目标不是普通文件：${args.path}`)
      }
      const ext = extname(resolved).toLowerCase()
      const imageMime = IMAGE_EXT_MAP[ext]
      if (imageMime) {
        if (info.size > MAX_IMAGE_BYTES) {
          throw new WorkError('teloa/invalid-input', '图片文件超过 8 MB 限制。')
        }
        const buf = await readFile(resolved)
        return {
          kind: 'image',
          path: args.path,
          mediaType: imageMime,
          bytes: buf.byteLength,
          base64: buf.toString('base64'),
        }
      }

      const raw = await readFile(resolved)
      const sliced = raw.byteLength > MAX_READ_BYTES ? raw.subarray(0, MAX_READ_BYTES) : raw
      const rawText = sliced.toString('utf8')
      const redacted = guard.redactText(rawText).text
      const lines = redacted.split(/\r?\n/)
      const start = Math.max(1, args.offset ?? 1)
      const count = Math.min(2000, Math.max(1, args.limit ?? 400))
      const slice = lines.slice(start - 1, start - 1 + count)
      const numbered = slice.map((line, i) => `${start + i}: ${line}`).join('\n')
      return {
        kind: 'text',
        path: args.path,
        startLine: start,
        endLine: start + slice.length - 1,
        totalLines: lines.length,
        truncated: raw.byteLength > MAX_READ_BYTES || start - 1 + count < lines.length,
        content: numbered,
      }
    },
    toModelParts: value => {
      if (value.kind === 'image') {
        const parts: InputContentPart[] = [
          {
            type: 'text',
            text: `Image file: ${value.path} (${value.mediaType}, ${value.bytes} bytes)`,
          },
          {
            type: 'image',
            mediaType: value.mediaType,
            data: value.base64,
          },
        ]
        return parts
      }
      return [
        {
          type: 'text',
          text: `File: ${value.path} (lines ${value.startLine}-${value.endLine} of ${value.totalLines}${value.truncated ? ', truncated' : ''})\n${value.content}`,
        },
      ]
    },
  })

  // 2. glob_files
  const globFilesTool = defineTool<
    { pattern: string; directory?: string; limit?: number },
    { files: string[]; truncated: boolean }
  >({
    name: 'glob_files',
    description: 'Find files matching a glob pattern (e.g. "**/*.ts", "docs/*.md") inside the workspace.',
    parameters: {
      type: 'object',
      properties: {
        pattern: { type: 'string', description: 'Glob pattern relative to search directory.' },
        directory: { type: 'string', description: 'Optional subdirectory inside workspace.' },
        limit: { type: 'integer', description: 'Max number of matching file paths (default 200).' },
      },
      required: ['pattern'],
    },
    kind: 'workspace',
    idempotent: true,
    replay: 'safe',
    execute: async (args, ctx) => {
      const root = args.directory ? await guard.resolveReadPath(args.directory) : guard.workspaceRoot
      const limit = Math.min(1000, Math.max(1, args.limit ?? 200))
      const all: string[] = []
      await walkFiles(root, root, 10_000, all, ctx.signal)
      const re = globToRegExp(args.pattern)
      const matched = all.filter(file => re.test(file)).sort()
      return {
        files: matched.slice(0, limit),
        truncated: matched.length > limit,
      }
    },
  })

  // 3. grep_files
  const grepFilesTool = defineTool<
    { query: string; directory?: string; regex?: boolean; limit?: number },
    { matches: Array<{ file: string; line: number; text: string }>; truncated: boolean }
  >({
    name: 'grep_files',
    description: 'Search text or regex matches across files inside the authorized workspace.',
    parameters: {
      type: 'object',
      properties: {
        query: { type: 'string', description: 'Substring or regular expression to search for.' },
        directory: { type: 'string', description: 'Optional subdirectory to scope search.' },
        regex: { type: 'boolean', description: 'Interpret query as a regular expression (default false).' },
        limit: { type: 'integer', description: 'Max number of matches (default 100).' },
      },
      required: ['query'],
    },
    kind: 'workspace',
    idempotent: true,
    replay: 'safe',
    execute: async (args, ctx) => {
      const root = args.directory ? await guard.resolveReadPath(args.directory) : guard.workspaceRoot
      const limit = Math.min(500, Math.max(1, args.limit ?? 100))
      const files: string[] = []
      await walkFiles(root, root, 5_000, files, ctx.signal)
      const pattern = args.regex ? new RegExp(args.query, 'i') : null
      const needle = args.query.toLowerCase()
      const matches: Array<{ file: string; line: number; text: string }> = []
      let truncated = false

      for (const rel of files) {
        if (ctx.signal.aborted) break
        const full = join(root, rel)
        const info = await stat(full).catch(() => undefined)
        if (!info || info.size > MAX_READ_BYTES) continue
        const buf = await readFile(full).catch(() => undefined)
        if (!buf || buf.includes(0)) continue
        const lines = buf.toString('utf8').split(/\r?\n/)
        for (let i = 0; i < lines.length; i++) {
          const line = lines[i]!
          const hit = pattern ? pattern.test(line) : line.toLowerCase().includes(needle)
          if (!hit) continue
          if (matches.length >= limit) {
            truncated = true
            break
          }
          matches.push({
            file: rel,
            line: i + 1,
            text: guard.redactText(line.slice(0, 400)).text,
          })
        }
        if (truncated) break
      }
      return { matches, truncated }
    },
  })

  // 4. write_file
  const writeFileTool = defineTool<
    { path: string; content: string },
    { path: string; bytes: number }
  >({
    name: 'write_file',
    description: 'Create or overwrite a UTF-8 text file atomically inside the authorized workspace.',
    parameters: {
      type: 'object',
      properties: {
        path: { type: 'string', description: 'Target file path within workspace.' },
        content: { type: 'string', description: 'Complete file content to write.' },
      },
      required: ['path', 'content'],
    },
    kind: 'workspace',
    replay: 'unsafe',
    idempotent: false,
    approvalPolicy: writeApprovalPolicy('write_file'),
    execute: async args => {
      guard.assertNoSecrets(args.content)
      const target = await guard.resolveWritePath(args.path)
      await mkdir(dirname(target), { recursive: true })
      await writeFileAtomic(target, args.content, { mode: 0o644, dirMode: 0o755 })
      return {
        path: args.path,
        bytes: Buffer.byteLength(args.content, 'utf8'),
      }
    },
  })

  // 5. edit_file
  const editFileTool = defineTool<
    { path: string; oldText: string; newText: string; replaceAll?: boolean },
    { path: string; replacements: number }
  >({
    name: 'edit_file',
    description: 'Replace exact text occurrences in an existing UTF-8 file inside the authorized workspace.',
    parameters: {
      type: 'object',
      properties: {
        path: { type: 'string', description: 'Target file path within workspace.' },
        oldText: { type: 'string', description: 'Exact text to find.' },
        newText: { type: 'string', description: 'Replacement text.' },
        replaceAll: { type: 'boolean', description: 'Replace all occurrences instead of requiring a unique match.' },
      },
      required: ['path', 'oldText', 'newText'],
    },
    kind: 'workspace',
    replay: 'unsafe',
    idempotent: false,
    approvalPolicy: writeApprovalPolicy('edit_file'),
    execute: async args => {
      if (!args.oldText) {
        throw new WorkError('teloa/invalid-input', 'oldText 不能为空。')
      }
      guard.assertNoSecrets(args.newText)
      const target = await guard.resolveWritePath(args.path)
      const original = await readFile(target, 'utf8')
      const parts = original.split(args.oldText)
      const count = parts.length - 1
      if (count === 0) {
        throw new WorkError('teloa/not-found', `未在 ${args.path} 中找到匹配文本。`)
      }
      if (count > 1 && !args.replaceAll) {
        throw new WorkError(
          'teloa/conflict',
          `${args.path} 中存在 ${count} 处匹配，请提供更多上下文或显式设置 replaceAll: true。`,
        )
      }
      const next = args.replaceAll
        ? parts.join(args.newText)
        : `${parts[0]}${args.newText}${parts.slice(1).join(args.oldText)}`
      await writeFile(target, next, 'utf8')
      return { path: args.path, replacements: args.replaceAll ? count : 1 }
    },
  })

  // 6. run_command (integrates natively with Solaris background_task + heartbeat + reportProgress)
  const runCommandTool = defineTool<
    { command: string; cwd?: string },
    { exitCode: number | null; signal: string | null; stdout: string; stderr: string; timedOut: boolean }
  >({
    name: 'run_command',
    description:
      'Execute a shell command inside the authorized workspace with scrubbed environment. Long-running commands automatically hand off to Solaris background_task.',
    parameters: {
      type: 'object',
      properties: {
        command: { type: 'string', description: 'Shell command string to execute via /bin/sh -c.' },
        cwd: { type: 'string', description: 'Optional working directory inside workspace.' },
      },
      required: ['command'],
    },
    kind: 'workspace',
    replay: 'unsafe',
    idempotent: false,
    background: {
      foregroundTimeoutMs: options.commandForegroundTimeoutMs ?? 15_000,
      maxLifetimeMs: options.commandMaxLifetimeMs ?? 1_800_000,
      allowDetach: true,
    },
    approvalPolicy: writeApprovalPolicy('run_command'),
    execute: async (args, ctx) => {
      guard.assertNoSecrets(args.command)
      const cwd = args.cwd ? await guard.resolveReadPath(args.cwd) : guard.workspaceRoot
      const env = guard.scrubEnv(process.env)

      return new Promise((resolveCmd, rejectCmd) => {
        const child = spawn('/bin/sh', ['-c', args.command], {
          cwd,
          env,
          stdio: ['ignore', 'pipe', 'pipe'],
        })

        let stdout = ''
        let stderr = ''
        const appendCapped = (current: string, chunk: Buffer): string => {
          const text = chunk.toString('utf8')
          if (current.length >= MAX_COMMAND_OUTPUT_CHARS) return current
          return (current + text).slice(0, MAX_COMMAND_OUTPUT_CHARS)
        }

        const heartbeatTimer = setInterval(() => {
          ctx.heartbeat?.()
        }, 5_000)
        heartbeatTimer.unref()

        child.stdout.on('data', (chunk: Buffer) => {
          stdout = appendCapped(stdout, chunk)
          ctx.heartbeat?.()
          const lastLine = chunk.toString('utf8').trim().split('\n').pop()
          if (lastLine) ctx.reportProgress?.(guard.redactText(lastLine.slice(0, 160)).text)
        })
        child.stderr.on('data', (chunk: Buffer) => {
          stderr = appendCapped(stderr, chunk)
          ctx.heartbeat?.()
        })

        const onAbort = (): void => {
          child.kill('SIGTERM')
          setTimeout(() => child.kill('SIGKILL'), 2_000).unref()
        }
        ctx.signal.addEventListener('abort', onAbort, { once: true })

        child.once('error', error => {
          clearInterval(heartbeatTimer)
          ctx.signal.removeEventListener('abort', onAbort)
          rejectCmd(error)
        })
        child.once('close', (code, sig) => {
          clearInterval(heartbeatTimer)
          ctx.signal.removeEventListener('abort', onAbort)
          resolveCmd({
            exitCode: code,
            signal: sig,
            stdout: guard.redactText(stdout).text,
            stderr: guard.redactText(stderr).text,
            timedOut: ctx.signal.aborted,
          })
        })
      })
    },
  })

  // 7. web_fetch (SSRF-safe, WebAccessPolicy-governed, 3-redirect cap, 5MB / 100k char cap)
  const webFetchTool = defineTool<
    { url: string; maxChars?: number },
    { url: string; status: number; contentType: string; content: string; truncated: boolean }
  >({
    name: 'web_fetch',
    description:
      'Fetch a public HTTP/HTTPS web page or text document subject to Teloa WebAccessPolicy and SSRF protection.',
    parameters: {
      type: 'object',
      properties: {
        url: { type: 'string', description: 'Public http:// or https:// URL to fetch.' },
        maxChars: { type: 'integer', description: 'Maximum characters returned (max 100000).' },
      },
      required: ['url'],
    },
    kind: 'web',
    idempotent: true,
    replay: 'safe',
    execute: async (args, ctx) => {
      const policy = await getWebPolicy()
      if (!policy.enabled) {
        throw new WorkError('teloa/forbidden', '上网访问已在安全策略中关闭。')
      }
      let currentUrl: URL
      try {
        currentUrl = new URL(args.url)
      } catch {
        throw new WorkError('teloa/invalid-input', 'URL 格式不正确。')
      }
      if (currentUrl.protocol !== 'http:' && currentUrl.protocol !== 'https:') {
        throw new WorkError('teloa/invalid-input', '仅支持 http 或 https 协议。')
      }

      let response: Response | undefined
      for (let hop = 0; hop <= MAX_WEB_REDIRECTS; hop++) {
        if (webHostBlocked(policy.blocked, currentUrl.hostname)) {
          throw new WorkError('teloa/forbidden', `目标域名已被策略拦截：${currentUrl.hostname}`)
        }
        const route = getProxyRoute(currentUrl)
        const addresses = await resolveOutboundAddresses(
          currentUrl.hostname,
          ctx.signal,
          options.addressResolver,
          route,
        )
        const timeoutSignal = AbortSignal.any([ctx.signal, AbortSignal.timeout(30_000)])
        response = await pinnedOutboundRequest(
          currentUrl,
          {
            method: 'GET',
            headers: {
              accept: 'text/html, text/plain, text/markdown, application/json;q=0.9, */*;q=0.1',
              'user-agent': 'Teloa-Solaris/1.5',
            },
            signal: timeoutSignal,
          },
          addresses,
          route,
        )
        if (response.status >= 300 && response.status < 400) {
          const location = response.headers.get('location')
          await response.body?.cancel().catch(() => {})
          if (!location || hop === MAX_WEB_REDIRECTS) {
            throw new WorkError('teloa/forbidden', '重定向次数过多或缺少目标地址。')
          }
          currentUrl = new URL(location, currentUrl)
          if (currentUrl.protocol !== 'http:' && currentUrl.protocol !== 'https:') {
            throw new WorkError('teloa/forbidden', '拒绝重定向到非 HTTP(S) 协议。')
          }
          continue
        }
        break
      }

      if (!response) {
        throw new WorkError('teloa/dependency-unavailable', '未能取得目标地址响应。')
      }
      const reader = response.body?.getReader()
      const chunks: Uint8Array[] = []
      let total = 0
      let byteTruncated = false
      if (reader) {
        try {
          while (true) {
            const { done, value } = await reader.read()
            if (done) break
            if (total + value.byteLength > MAX_WEB_FETCH_BYTES) {
              chunks.push(value.subarray(0, MAX_WEB_FETCH_BYTES - total))
              byteTruncated = true
              await reader.cancel().catch(() => {})
              break
            }
            chunks.push(value)
            total += value.byteLength
          }
        } finally {
          reader.releaseLock()
        }
      }
      const contentType = response.headers.get('content-type') ?? 'application/octet-stream'
      const rawText = Buffer.concat(chunks).toString('utf8')
      const cleaned = contentType.toLowerCase().includes('text/html') ? stripHtmlToText(rawText) : rawText
      const maxChars = Math.min(MAX_WEB_FETCH_CHARS, Math.max(500, args.maxChars ?? 32_000))
      const redacted = guard.redactText(cleaned).text
      return {
        url: currentUrl.toString(),
        status: response.status,
        contentType,
        content: redacted.slice(0, maxChars),
        truncated: byteTruncated || redacted.length > maxChars,
      }
    },
  })

  // 8. web_search
  const webSearchTool = defineTool<
    { query: string; limit?: number },
    { query: string; results: readonly WebSearchHit[] }
  >({
    name: 'web_search',
    description: 'Search the public web when Teloa WebAccessPolicy allows outbound browsing.',
    parameters: {
      type: 'object',
      properties: {
        query: { type: 'string', description: 'Search query string.' },
        limit: { type: 'integer', description: 'Maximum search hits (default 8).' },
      },
      required: ['query'],
    },
    kind: 'web',
    idempotent: true,
    replay: 'safe',
    execute: async (args, ctx) => {
      const policy = await getWebPolicy()
      if (!policy.enabled) {
        throw new WorkError('teloa/forbidden', '上网搜索已在安全策略中关闭。')
      }
      const limit = Math.min(20, Math.max(1, args.limit ?? 8))
      if (options.webSearchProvider) {
        const raw = await options.webSearchProvider(args.query, limit, ctx.signal)
        const filtered = raw.filter(hit => {
          try {
            return !webHostBlocked(policy.blocked, new URL(hit.url).hostname)
          } catch {
            return false
          }
        })
        return { query: args.query, results: filtered }
      }
      return {
        query: args.query,
        results: [],
      }
    },
  })

  // 9. present_deliverable (structured receipt for workbench rich cards)
  const presentDeliverableTool = defineTool<
    { title: string; summary: string; path?: string; kind?: string; artifactId?: string },
    {
      schema: 'teloa.deliverable/v1'
      title: string
      summary: string
      path?: string
      kind: string
      artifactId?: string
      presentedAt: string
    }
  >({
    name: 'present_deliverable',
    description:
      'Present a verified deliverable card (report, file, dashboard, or artifact) prominently to the user in the Teloa workbench.',
    parameters: {
      type: 'object',
      properties: {
        title: { type: 'string', description: 'Short human-readable deliverable title.' },
        summary: { type: 'string', description: 'Concise summary of what was delivered.' },
        path: { type: 'string', description: 'Optional workspace-relative file path.' },
        kind: { type: 'string', description: 'Deliverable kind (report, file, dashboard, table, code).' },
        artifactId: { type: 'string', description: 'Optional persisted Teloa artifact ID.' },
      },
      required: ['title', 'summary'],
    },
    kind: 'teloa',
    idempotent: true,
    replay: 'safe',
    execute: async args => {
      if (args.path) {
        await guard.resolveReadPath(args.path)
      }
      return {
        schema: 'teloa.deliverable/v1',
        title: args.title.trim(),
        summary: guard.redactText(args.summary.trim()).text,
        ...(args.path !== undefined ? { path: args.path } : {}),
        kind: args.kind ?? 'report',
        ...(args.artifactId !== undefined ? { artifactId: args.artifactId } : {}),
        presentedAt: new Date().toISOString(),
      }
    },
  })

  return [
    readFileTool,
    globFilesTool,
    grepFilesTool,
    writeFileTool,
    editFileTool,
    runCommandTool,
    webFetchTool,
    webSearchTool,
    presentDeliverableTool,
  ]
}
