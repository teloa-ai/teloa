import { createHash } from 'node:crypto'
import { lstat, readdir, readFile } from 'node:fs/promises'
import { join, relative, sep } from 'node:path'

export type PreparedMaintenanceNativeSnapshot = Readonly<{
  schema: 'teloa.prepared-native-snapshot/v1'
  original: Readonly<{
    snapshotSha256: string
    fileSha256: string
  }>
  files: ReadonlyArray<Readonly<{ path: string; sha256: string; bytes: number }>>
  allInboxesEmpty: true
  noOpenTurnOrTool: true
}>

export type StoppedSubmissionSnapshot = Readonly<{
  path: string
  device: number
  inode: number
  size: number
  fileSha256: string
  logCut: number
  logSha256: string
  notPublished?: true
}>

function sha256(data: Buffer | string): string {
  return createHash('sha256').update(data).digest('hex')
}

async function collectSessionFiles(
  rootDir: string,
  baseDir: string,
  out: Array<{ path: string; sha256: string; bytes: number }>,
): Promise<void> {
  const entries = await readdir(rootDir, { withFileTypes: true }).catch((error: NodeJS.ErrnoException) => {
    if (error.code === 'ENOENT') return []
    throw error
  })
  for (const entry of entries) {
    const full = join(rootDir, entry.name)
    if (entry.isDirectory()) {
      await collectSessionFiles(full, baseDir, out)
    } else if (entry.isFile()) {
      const bytes = await readFile(full)
      out.push({
        path: relative(baseDir, full).split(sep).join('/'),
        sha256: sha256(bytes),
        bytes: bytes.length,
      })
    }
  }
}

async function resolveSessionDirectory(homeDir: string, sessionId: string): Promise<string> {
  const candidates = [
    join(homeDir, 'solaris', 'sessions', sessionId),
    join(homeDir, 'sessions', sessionId),
  ]
  for (const dir of candidates) {
    const info = await lstat(dir).catch(() => undefined)
    if (info?.isDirectory()) return dir
  }
  return candidates[0]!
}

function inspectJournalLines(raw: string, nativeRequestId?: string): {
  hasOpenTurnOrTool: boolean
  hasPendingInbox: boolean
  publishedRequest: boolean
  lineCount: number
} {
  let activeTurns = 0
  let activeTools = 0
  let pendingInbox = 0
  let publishedRequest = false
  const lines = raw.split('\n').filter(line => line.trim().length > 0)
  for (const line of lines) {
    if (nativeRequestId && line.includes(nativeRequestId)) {
      publishedRequest = true
    }
    let parsed: Record<string, unknown> | undefined
    try {
      parsed = JSON.parse(line) as Record<string, unknown>
    } catch {
      continue
    }
    const kind = typeof parsed.type === 'string' ? parsed.type : typeof parsed.kind === 'string' ? parsed.kind : ''
    if (kind === 'turn_started' || kind === 'turn.started') activeTurns++
    else if (
      kind === 'turn_completed' ||
      kind === 'turn_failed' ||
      kind === 'turn_cancelled' ||
      kind === 'turn.settled' ||
      kind === 'boundary_commit'
    ) {
      activeTurns = Math.max(0, activeTurns - 1)
    }
    if (kind === 'tool_call_started') activeTools++
    else if (kind === 'tool_call_completed') activeTools = Math.max(0, activeTools - 1)
    if (kind === 'inbox_posted') pendingInbox++
    else if (kind === 'inbox_drained' || kind === 'inbox_consumed') pendingInbox = Math.max(0, pendingInbox - 1)
  }
  return {
    hasOpenTurnOrTool: activeTurns > 0 || activeTools > 0,
    hasPendingInbox: pendingInbox > 0,
    publishedRequest,
    lineCount: lines.length,
  }
}

/**
 * Read-only Solaris session inspection for `teloa maintain-prepared`.
 * Confirms the stopped session has no active open turn/tool and empty inbox,
 * and computes deterministic SHA-256 digests over persisted session files.
 */
export async function inspectPreparedMaintenanceNative(input: {
  solarisHome?: string
  dshHome?: string
  expectedCwd: string
  sessionId: string
  agentPresetId: string
}): Promise<PreparedMaintenanceNativeSnapshot> {
  const homeDir = input.solarisHome ?? input.dshHome
  if (!homeDir || !input.sessionId) {
    throw new Error('缺少 Solaris 会话目录或会话标识，无法核对准备执行状态。')
  }
  const sessionDir = await resolveSessionDirectory(homeDir, input.sessionId)
  const files: Array<{ path: string; sha256: string; bytes: number }> = []
  await collectSessionFiles(sessionDir, homeDir, files)
  files.sort((a, b) => a.path.localeCompare(b.path))

  for (const file of files) {
    if (file.path.endsWith('.jsonl') || file.path.endsWith('.ndjson')) {
      const content = await readFile(join(homeDir, file.path), 'utf8')
      const state = inspectJournalLines(content)
      if (state.hasOpenTurnOrTool) {
        throw new Error('会话仍有未收口的轮次或工具调用，不能进入准备执行保全。')
      }
      if (state.hasPendingInbox) {
        throw new Error('会话仍有待处理收件箱消息，不能进入准备执行保全。')
      }
    }
  }

  const fileSha256 = sha256(
    files.map(file => `${file.path}:${file.sha256}:${file.bytes}`).join('\n'),
  )
  const snapshotSha256 = sha256(
    JSON.stringify({
      sessionId: input.sessionId,
      agentPresetId: input.agentPresetId,
      expectedCwd: input.expectedCwd,
      fileSha256,
    }),
  )

  return {
    schema: 'teloa.prepared-native-snapshot/v1',
    original: { snapshotSha256, fileSha256 },
    files,
    allInboxesEmpty: true,
    noOpenTurnOrTool: true,
  }
}

/**
 * Read-only stopped Solaris session snapshot for `teloa resolve-submission`.
 */
export async function readStoppedSubmissionSnapshot(input: {
  solarisHome?: string
  dshHome?: string
  expectedCwd: string
  run: { sessionId: string; agentPresetId: string; nativeRequestId?: string }
  requireNotPublished?: true
}): Promise<StoppedSubmissionSnapshot> {
  const homeDir = input.solarisHome ?? input.dshHome
  if (!homeDir || !input.run?.sessionId) {
    throw new Error('缺少 Solaris 会话目录或运行会话标识。')
  }
  const sessionDir = await resolveSessionDirectory(homeDir, input.run.sessionId)
  const files: Array<{ path: string; sha256: string; bytes: number }> = []
  await collectSessionFiles(sessionDir, homeDir, files)
  files.sort((a, b) => a.path.localeCompare(b.path))

  const primaryRel =
    files.find(file => file.path.endsWith('journal.jsonl') || file.path.endsWith('.jsonl'))?.path ??
    files[0]?.path
  if (!primaryRel) {
    throw new Error('无法定位已停止会话的 Solaris 日志文件。')
  }
  const primaryPath = join(homeDir, primaryRel)
  const info = await lstat(primaryPath)
  if (!info.isFile() || info.isSymbolicLink()) {
    throw new Error('会话日志文件类型无效。')
  }
  const rawBytes = await readFile(primaryPath)
  const text = rawBytes.toString('utf8')
  const inspected = inspectJournalLines(text, input.run.nativeRequestId)
  if (input.requireNotPublished && inspected.publishedRequest) {
    throw new Error('会话日志已出现该提交请求记录，不能按未发布取消。')
  }

  const fileSha256 = sha256(rawBytes)
  return {
    path: primaryPath,
    device: info.dev,
    inode: info.ino,
    size: info.size,
    fileSha256,
    logCut: inspected.lineCount,
    logSha256: fileSha256,
    ...(input.requireNotPublished ? { notPublished: true as const } : {}),
  }
}
