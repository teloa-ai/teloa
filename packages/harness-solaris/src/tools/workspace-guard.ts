import { lstat, realpath } from 'node:fs/promises'
import { dirname, isAbsolute, relative, resolve, sep } from 'node:path'
import type { ApprovalEvaluationContext, ToolContext } from 'solaris-agent'
import { WorkError, detectSecrets, redactSecrets } from '@teloa/contract'

export type PermissionMode = 'auto' | 'confirm' | 'readonly'

export type TeloaConversationIdentity = Readonly<{
  ownerId: string
  sessionId: string
  conversationId: string
  runId?: string
  taskId?: string
  roleId?: string
  groupId?: string
  projectId?: string
  scopeIds?: readonly string[]
  permissionMode: PermissionMode
}>

/**
 * Extract trusted caller identity exclusively from host-populated `ToolContext.conversationMetadata`.
 * Never trusts model-supplied arguments for identity or authorization.
 */
export function readConversationIdentity(
  ctx: Pick<ToolContext | ApprovalEvaluationContext, 'sessionId' | 'conversationId' | 'conversationMetadata'>,
  fallbackOwnerId = 'owner',
): TeloaConversationIdentity {
  const meta = ctx.conversationMetadata ?? {}
  const str = (key: string): string | undefined => {
    const val = meta[key]
    return typeof val === 'string' && val.trim().length > 0 ? val.trim() : undefined
  }
  const modeRaw = str('permissionMode')
  const permissionMode: PermissionMode =
    modeRaw === 'confirm' || modeRaw === 'readonly' || modeRaw === 'auto' ? modeRaw : 'auto'
  const rawScopes = meta.scopeIds
  const scopeIds = Array.isArray(rawScopes)
    ? rawScopes.filter((item): item is string => typeof item === 'string' && item.length > 0)
    : undefined

  const runId = str('runId')
  const taskId = str('taskId')
  const roleId = str('roleId')
  const groupId = str('groupId')
  const projectId = str('projectId')

  return {
    ownerId: str('ownerId') ?? fallbackOwnerId,
    sessionId: ctx.sessionId,
    conversationId: ctx.conversationId,
    ...(runId !== undefined ? { runId } : {}),
    ...(taskId !== undefined ? { taskId } : {}),
    ...(roleId !== undefined ? { roleId } : {}),
    ...(groupId !== undefined ? { groupId } : {}),
    ...(projectId !== undefined ? { projectId } : {}),
    ...(scopeIds !== undefined ? { scopeIds } : {}),
    permissionMode,
  }
}

function isWithinRoot(candidate: string, root: string): boolean {
  const rel = relative(root, candidate)
  return rel === '' || (!rel.startsWith('..') && !isAbsolute(rel))
}

async function resolveCanonicalNearestParent(targetPath: string): Promise<string> {
  const absolute = resolve(targetPath)
  try {
    return await realpath(absolute)
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') {
      throw error
    }
  }
  // Walk upward until an existing ancestor is found, then join remaining relative segments
  const missingSegments: string[] = []
  let cursor = absolute
  while (true) {
    const parent = dirname(cursor)
    if (parent === cursor) {
      return absolute
    }
    missingSegments.unshift(cursor.slice(parent.length).replace(/^[/\\]+/, ''))
    cursor = parent
    try {
      const realAncestor = await realpath(cursor)
      return resolve(realAncestor, ...missingSegments)
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') {
        throw error
      }
    }
  }
}

export type WorkspaceGuardOptions = Readonly<{
  workspaceRoot: string
  extraReadOnlyRoots?: () => readonly string[] | Promise<readonly string[]>
  secretValues?: () => readonly string[]
}>

export type WorkspaceGuard = Readonly<{
  workspaceRoot: string
  resolveReadPath(inputPath: string): Promise<string>
  resolveWritePath(inputPath: string): Promise<string>
  redactText(text: string): { text: string; count: number }
  assertNoSecrets(text: string): void
  scrubEnv(baseEnv?: NodeJS.ProcessEnv): Record<string, string>
}>

const SENSITIVE_ENV_KEY_PATTERN =
  /(?:^|_)(?:KEY|TOKEN|SECRET|PASSWORD|PASSWD|CREDENTIAL|AUTH|COOKIE|PRIVATE)(?:$|_)|^TELOA_CREDENTIALS/i

export function createWorkspaceGuard(options: WorkspaceGuardOptions): WorkspaceGuard {
  const canonicalWorkspaceRootPromise = realpath(resolve(options.workspaceRoot)).catch(() =>
    resolve(options.workspaceRoot),
  )

  const getReadRoots = async (): Promise<string[]> => {
    const mainRoot = await canonicalWorkspaceRootPromise
    const extras = options.extraReadOnlyRoots ? await options.extraReadOnlyRoots() : []
    const resolvedExtras = await Promise.all(
      extras.map(dir => realpath(resolve(dir)).catch(() => resolve(dir))),
    )
    return [mainRoot, ...resolvedExtras]
  }

  const resolveReadPath = async (inputPath: string): Promise<string> => {
    if (!inputPath || inputPath.includes('\0')) {
      throw new WorkError('teloa/invalid-input', '文件路径无效。')
    }
    const mainRoot = await canonicalWorkspaceRootPromise
    const candidate = isAbsolute(inputPath) ? resolve(inputPath) : resolve(mainRoot, inputPath)
    const canonical = await resolveCanonicalNearestParent(candidate)
    const roots = await getReadRoots()
    if (!roots.some(root => isWithinRoot(canonical, root))) {
      throw new WorkError('teloa/forbidden', `路径越界，已拒绝读取：${inputPath}`)
    }
    return canonical
  }

  const resolveWritePath = async (inputPath: string): Promise<string> => {
    if (!inputPath || inputPath.includes('\0')) {
      throw new WorkError('teloa/invalid-input', '文件路径无效。')
    }
    const mainRoot = await canonicalWorkspaceRootPromise
    const candidate = isAbsolute(inputPath) ? resolve(inputPath) : resolve(mainRoot, inputPath)

    // Reject writing directly through a symlink pointing outside workspaceRoot
    const stat = await lstat(candidate).catch(() => undefined)
    if (stat?.isSymbolicLink()) {
      const targetReal = await realpath(candidate).catch(() => undefined)
      if (!targetReal || !isWithinRoot(targetReal, mainRoot)) {
        throw new WorkError('teloa/forbidden', `拒绝通过工作区外符号链接写入：${inputPath}`)
      }
    }

    const canonical = await resolveCanonicalNearestParent(candidate)
    if (!isWithinRoot(canonical, mainRoot)) {
      throw new WorkError('teloa/forbidden', `路径越界，只允许写入授权工作区：${inputPath}`)
    }
    // Never allow writing into sensitive hidden credential files at workspace root
    const rel = relative(mainRoot, canonical).split(sep).join('/')
    if (/^\.credentials(?:\.|$)/.test(rel)) {
      throw new WorkError('teloa/forbidden', '禁止直接修改密钥保护文件。')
    }
    return canonical
  }

  const redactText = (text: string): { text: string; count: number } => {
    const secrets = options.secretValues?.() ?? []
    if (!secrets.length || !text) return { text, count: 0 }
    const redacted = redactSecrets(text, secrets)
    return { text: redacted, count: redacted === text ? 0 : 1 }
  }

  const assertNoSecrets = (text: string): void => {
    const secrets = options.secretValues?.() ?? []
    if (!secrets.length || !text) return
    if (detectSecrets(text, secrets).length > 0) {
      throw new WorkError('teloa/forbidden', '检测到敏感密钥内容，已阻止明文传递。')
    }
  }

  const scrubEnv = (baseEnv: NodeJS.ProcessEnv = process.env): Record<string, string> => {
    const secretSet = new Set((options.secretValues?.() ?? []).filter(s => s.length >= 8))
    const clean: Record<string, string> = {}
    for (const [key, value] of Object.entries(baseEnv)) {
      if (typeof value !== 'string') continue
      if (SENSITIVE_ENV_KEY_PATTERN.test(key)) continue
      if (secretSet.size > 0 && detectSecrets(value, [...secretSet]).length > 0) continue
      clean[key] = value
    }
    return clean
  }

  return {
    workspaceRoot: resolve(options.workspaceRoot),
    resolveReadPath,
    resolveWritePath,
    redactText,
    assertNoSecrets,
    scrubEnv,
  }
}
