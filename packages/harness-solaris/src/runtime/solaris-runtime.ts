import { mkdir, readdir, readFile, rename } from 'node:fs/promises'
import { join } from 'node:path'
import {
  SESSION_SCHEMA_VERSION,
  ServiceError,
  createAgentServer,
  createDefaultProtocol,
  createSkillLoader,
  type AgentServer,
  type CreateSessionOptions,
  type ForkSessionOptions,
  type InteractionRecord,
  type InteractionResolution,
  type McpToolSource,
  type ModelErrorPolicy,
  type ProfileDefinition,
  type ProviderProtocol,
  type ResolveSpawn,
  type RewindOptions,
  type RewindResult,
  type Session,
  type SessionInspector,
  type SessionSummary,
  type SettlePolicyFn,
  type SkillLoader,
  type ToolDefinition,
  type ToolGroupUpdate,
  type UpdateSurfaceResult,
} from 'solaris-agent'
import type { TeloaCredentialStore } from '../credentials/store.ts'
import type { TeloaModelCatalog } from '../models/catalog.ts'
import {
  TELOA_PROFILE_IDS,
  buildTeloaProfiles,
  type GroupRoutingDecisionOutput,
} from './profiles.ts'

export type SolarisRuntimeOptions = Readonly<{
  runtimeRoot: string
  workspaceRoot: string
  credentials: TeloaCredentialStore
  modelCatalog: TeloaModelCatalog
  registeredTools?: readonly ToolDefinition[]
  serialTools?: readonly string[]
  toolGroups?: Readonly<Record<string, ToolGroupUpdate>>
  mcpSources?: readonly McpToolSource[]
  skillRoots?: readonly string[]
  protocol?: ProviderProtocol
  workspaceInstructions?: string
  resolveSpawn?: ResolveSpawn
  onBeforeTaskRunSettle?: SettlePolicyFn
  settlePresets?: Readonly<Record<string, SettlePolicyFn>>
  validateGroupRouting?: Parameters<typeof buildTeloaProfiles>[0]['validateGroupRouting']
  modelErrorPolicy?: ModelErrorPolicy
}>

export type InteractionListener = (interaction: InteractionRecord) => void | Promise<void>

const CONTEXT_OVERFLOW_BODY_RE =
  /maximum context length|prompt is too long|context_length_exceeded|context window/i

function parseRetryAfterMs(retryAfter: string | undefined): number | undefined {
  if (typeof retryAfter !== 'string') return undefined
  const trimmed = retryAfter.trim()
  if (!trimmed) return undefined
  const seconds = Number(trimmed)
  if (Number.isFinite(seconds) && seconds > 0) {
    return Math.min(30_000, Math.max(0, Math.round(seconds * 1000)))
  }
  const targetTs = Date.parse(trimmed)
  if (Number.isFinite(targetTs)) {
    const delta = targetTs - Date.now()
    if (delta > 0) {
      return Math.min(30_000, Math.max(0, Math.round(delta)))
    }
  }
  return undefined
}

export function defaultTeloaModelErrorPolicy(): ModelErrorPolicy {
  return ctx => {
    const rawBody = typeof ctx.error.raw?.body === 'string' ? ctx.error.raw.body : ''
    const isContextOverflow =
      ctx.error.code === 'context-overflow' ||
      ((ctx.error.code === 'invalid-request' || ctx.error.code === 'model-error') &&
        CONTEXT_OVERFLOW_BODY_RE.test(rawBody))
    if (isContextOverflow && ctx.purpose === 'turn' && !ctx.overflowCompacted && ctx.compactionAvailable) {
      return { action: 'compact_and_retry' }
    }

    if (ctx.attemptNumber < ctx.maxAttempts && (!ctx.hadDelta || ctx.retryOnMidStream)) {
      const rawStatus = ctx.error.raw?.httpStatus
      const isTransientGatewayStatus =
        rawStatus === 429 || rawStatus === 502 || rawStatus === 503 || rawStatus === 504
      const hintMs = parseRetryAfterMs(ctx.error.raw?.retryAfter)
      if ((ctx.error.retryable || isTransientGatewayStatus) && hintMs !== undefined) {
        return { action: 'retry', delayMs: hintMs }
      }
      if (!ctx.error.retryable && isTransientGatewayStatus) {
        return {
          action: 'retry',
          delayMs: Math.min(30_000, 500 * 2 ** Math.max(0, ctx.attemptNumber - 1)),
        }
      }
    }

    return { action: 'default' }
  }
}

export class SolarisRuntime {
  readonly dataDir: string
  readonly workspaceRoot: string
  readonly credentials: TeloaCredentialStore
  readonly modelCatalog: TeloaModelCatalog
  private readonly options: SolarisRuntimeOptions
  private server: AgentServer | undefined
  private skillLoader: SkillLoader | undefined
  private readonly openSessions = new Map<string, Session>()
  private readonly opening = new Map<string, Promise<Session>>()
  private readonly archivedLegacyMetadata = new Map<string, Readonly<Record<string, unknown>>>()
  private readonly interactionListeners = new Set<InteractionListener>()
  private readonly registeredTools: ToolDefinition[]
  private readonly serialTools: string[]
  private unsubModelChange: (() => void) | undefined
  private unsubCredentialChange: (() => void) | undefined
  private closed = false

  constructor(options: SolarisRuntimeOptions) {
    this.options = options
    this.dataDir = join(options.runtimeRoot, 'solaris')
    this.workspaceRoot = options.workspaceRoot
    this.credentials = options.credentials
    this.modelCatalog = options.modelCatalog
    this.registeredTools = [...(options.registeredTools ?? [])]
    this.serialTools = [...(options.serialTools ?? [])]
  }

  get isStarted(): boolean {
    return this.server !== undefined && !this.closed
  }

  private requireServer(): AgentServer {
    if (!this.server || this.closed) {
      throw new Error('SolarisRuntime is not started or has been closed')
    }
    return this.server
  }

  private buildProfiles(): ProfileDefinition[] {
    const effective = this.modelCatalog.resolveEffectiveDefaultModel()
    return buildTeloaProfiles({
      defaultModel: effective.model,
      ...(effective.effort !== undefined ? { defaultEffort: effective.effort } : {}),
      allowedModels: this.modelCatalog.allAllowedModelRefs(),
      coreTools: this.registeredTools.map(tool => tool.name),
      serialTools: this.serialTools,
      ...(this.options.onBeforeTaskRunSettle !== undefined
        ? { onBeforeTaskRunSettle: this.options.onBeforeTaskRunSettle }
        : {}),
      ...(this.options.settlePresets !== undefined ? { settlePresets: this.options.settlePresets } : {}),
      ...(this.options.validateGroupRouting !== undefined
        ? { validateGroupRouting: this.options.validateGroupRouting }
        : {}),
    })
  }

  private async readLegacySessionMeta(
    sessionDir: string,
  ): Promise<{ schemaVersion?: number; metadata?: Readonly<Record<string, unknown>> } | undefined> {
    try {
      const raw = await readFile(join(sessionDir, 'journal.jsonl'), 'utf8')
      const newline = raw.indexOf('\n')
      const firstLine = (newline >= 0 ? raw.slice(0, newline) : raw).trim()
      if (!firstLine) return undefined
      const parsed = JSON.parse(firstLine) as {
        changes?: Array<{ id?: unknown; value?: Record<string, unknown> }>
      }
      const metaChange = parsed.changes?.find(ch => ch.id === 'session:meta')
      const meta = metaChange?.value
      if (!meta || typeof meta !== 'object') return undefined
      const schemaVersion = typeof meta.schemaVersion === 'number' ? meta.schemaVersion : undefined
      const metadata =
        meta.metadata && typeof meta.metadata === 'object' && !Array.isArray(meta.metadata)
          ? (meta.metadata as Readonly<Record<string, unknown>>)
          : undefined
      return {
        ...(schemaVersion !== undefined ? { schemaVersion } : {}),
        ...(metadata !== undefined ? { metadata } : {}),
      }
    } catch {
      return undefined
    }
  }

  private async archiveLegacySessionDir(
    sessionId: string,
    schemaTag: string,
    metadata?: Readonly<Record<string, unknown>>,
  ): Promise<void> {
    const srcDir = join(this.dataDir, 'sessions', sessionId)
    if (metadata) {
      this.archivedLegacyMetadata.set(sessionId, metadata)
    }
    const archiveRoot = join(this.dataDir, '.archived-legacy-schema')
    await mkdir(archiveRoot, { recursive: true, mode: 0o700 })
    const destDir = join(archiveRoot, `${schemaTag}-${sessionId}-${Date.now()}`)
    await rename(srcDir, destDir)
  }

  private async archiveUnsupportedSchemaSessions(): Promise<void> {
    const sessionsDir = join(this.dataDir, 'sessions')
    let entries
    try {
      entries = await readdir(sessionsDir, { withFileTypes: true })
    } catch (error) {
      if ((error as NodeJS.ErrnoException)?.code === 'ENOENT') return
      throw error
    }
    for (const entry of entries) {
      if (!entry.isDirectory()) continue
      const sessionId = entry.name
      const meta = await this.readLegacySessionMeta(join(sessionsDir, sessionId))
      if (meta?.schemaVersion !== undefined && meta.schemaVersion !== SESSION_SCHEMA_VERSION) {
        await this.archiveLegacySessionDir(sessionId, `v${meta.schemaVersion}`, meta.metadata)
      }
    }
  }

  async start(): Promise<void> {
    if (this.server) return
    this.closed = false
    const skillsDir = join(this.options.runtimeRoot, 'skills')
    await mkdir(this.dataDir, { recursive: true, mode: 0o700 })
    await mkdir(skillsDir, { recursive: true, mode: 0o700 })
    await this.archiveUnsupportedSchemaSessions()

    const skillRoots = this.options.skillRoots ?? [skillsDir]
    this.skillLoader = createSkillLoader({
      roots: skillRoots,
      discoverOptions: {
        validation: 'lenient',
        idStrategy: 'relative-path',
        onDuplicate: 'last-wins',
      },
    })
    await this.skillLoader.reload()

    const proxy = this.modelCatalog.proxyConfig()
    const protocol =
      this.options.protocol ??
      createDefaultProtocol(proxy !== undefined ? { proxy } : undefined)

    const providers = this.modelCatalog.buildSolarisProviders()
    const profiles = this.buildProfiles()

    this.server = await createAgentServer({
      dataDir: this.dataDir,
      storage: {
        lockScope: 'session',
        layout: 'per-session-dir',
      },
      providers,
      profiles,
      defaultProfileId: TELOA_PROFILE_IDS.assistant,
      registeredTools: this.registeredTools,
      ...(this.options.toolGroups !== undefined ? { toolGroups: this.options.toolGroups } : {}),
      skillLoader: this.skillLoader,
      ...(this.options.mcpSources !== undefined && this.options.mcpSources.length > 0
        ? { mcpSources: this.options.mcpSources }
        : {}),
      resolveCredential: this.modelCatalog.resolveCredential,
      protocol,
      workspaceInstructions:
        this.options.workspaceInstructions ??
        `Workspace root: ${this.workspaceRoot}. All local file operations must remain within authorized workspace boundaries.`,
      onInteraction: async interaction => {
        for (const listener of this.interactionListeners) {
          try {
            await listener(interaction)
          } catch {
            // isolate interaction listener failures
          }
        }
      },
      ...(this.options.resolveSpawn !== undefined ? { resolveSpawn: this.options.resolveSpawn } : {}),
      bindingFallback: 'fallback',
      modelErrorPolicy: this.options.modelErrorPolicy ?? defaultTeloaModelErrorPolicy(),
      watch: {
        coalesceDeltas: true,
        maxQueueItems: 512,
        maxQueueBytes: 4 * 1024 * 1024,
      },
    })

    this.unsubModelChange = this.modelCatalog.onChange(() => {
      void this.refreshModelSurface().catch(() => {})
    })
    this.unsubCredentialChange = this.credentials.onChange(() => {
      void this.refreshModelSurface().catch(() => {})
    })
  }

  onInteraction(listener: InteractionListener): () => void {
    this.interactionListeners.add(listener)
    return () => {
      this.interactionListeners.delete(listener)
    }
  }

  getAgentServer(): AgentServer {
    return this.requireServer()
  }

  getSkillLoader(): SkillLoader {
    if (!this.skillLoader) throw new Error('SolarisRuntime skillLoader not initialized')
    return this.skillLoader
  }

  async reloadSkills(): Promise<void> {
    if (this.skillLoader) {
      await this.skillLoader.reload()
    }
  }

  async refreshModelSurface(): Promise<UpdateSurfaceResult> {
    const server = this.requireServer()
    return server.updateSurface({
      providers: this.modelCatalog.buildSolarisProviders(),
      profiles: this.buildProfiles(),
      defaultProfileId: TELOA_PROFILE_IDS.assistant,
    })
  }

  async upsertToolGroup(groupId: string, update: ToolGroupUpdate): Promise<UpdateSurfaceResult> {
    const server = this.requireServer()
    return server.updateSurface({
      toolGroups: {
        [groupId]: update,
      },
    })
  }

  async removeToolGroup(groupId: string): Promise<UpdateSurfaceResult> {
    const server = this.requireServer()
    return server.updateSurface({
      toolGroups: {
        [groupId]: null,
      },
    })
  }

  async createSession(options: CreateSessionOptions = {}): Promise<Session> {
    const server = this.requireServer()
    const session = await server.createSession(options)
    this.openSessions.set(session.sessionId, session)
    return session
  }

  async acquireSession(sessionId: string): Promise<Session> {
    const existing = this.openSessions.get(sessionId)
    if (existing && !existing.isClosed) return existing
    const inFlight = this.opening.get(sessionId)
    if (inFlight) return inFlight

    const promise = (async () => {
      const server = this.requireServer()
      let session: Session
      try {
        session = await server.openSession(sessionId)
      } catch (error) {
        if (error instanceof ServiceError && error.code === 'session-schema-unsupported') {
          const sessionDir = join(this.dataDir, 'sessions', sessionId)
          const legacyMeta = await this.readLegacySessionMeta(sessionDir)
          const foundVersion =
            legacyMeta?.schemaVersion ??
            (typeof (error.details as { found?: unknown } | undefined)?.found === 'number'
              ? (error.details as { found: number }).found
              : undefined)
          const schemaTag = foundVersion !== undefined ? `v${foundVersion}` : 'legacy'
          await this.archiveLegacySessionDir(sessionId, schemaTag, legacyMeta?.metadata)
          const preservedMeta = this.archivedLegacyMetadata.get(sessionId)
          session = await server.createSession({
            sessionId,
            ...(preservedMeta ? { metadata: preservedMeta } : {}),
          })
          this.openSessions.set(sessionId, session)
          return session
        }
        throw error
      }
      const view = session.view()
      if (view.implementation && view.implementation.compatible === false) {
        await session.rebind()
      }
      await session.recover()
      this.openSessions.set(sessionId, session)
      return session
    })()
    this.opening.set(sessionId, promise)
    try {
      return await promise
    } finally {
      if (this.opening.get(sessionId) === promise) {
        this.opening.delete(sessionId)
      }
    }
  }

  async ensureSession(
    sessionId: string,
    createOptions: Omit<CreateSessionOptions, 'sessionId'> = {},
  ): Promise<Session> {
    const existing = this.openSessions.get(sessionId)
    if (existing && !existing.isClosed) return existing
    const stored = this.requireServer().listSessions()
    if (stored.includes(sessionId)) {
      return this.acquireSession(sessionId)
    }
    const archivedMeta = this.archivedLegacyMetadata.get(sessionId)
    const mergedMeta = archivedMeta
      ? { ...archivedMeta, ...(createOptions.metadata ?? {}) }
      : createOptions.metadata
    return this.createSession({
      ...createOptions,
      ...(mergedMeta !== undefined ? { metadata: mergedMeta } : {}),
      sessionId,
    })
  }

  getOpenSession(sessionId: string): Session | undefined {
    const session = this.openSessions.get(sessionId)
    return session && !session.isClosed ? session : undefined
  }

  async releaseSession(sessionId: string): Promise<void> {
    const session = this.openSessions.get(sessionId)
    if (!session) return
    this.openSessions.delete(sessionId)
    if (!session.isClosed) {
      await session.close()
    }
  }

  async forkSession(sourceSessionId: string, options: ForkSessionOptions = {}): Promise<Session> {
    const server = this.requireServer()
    const forked = await server.forkSession(sourceSessionId, options)
    this.openSessions.set(forked.sessionId, forked)
    return forked
  }

  async rewindSession(sessionId: string, options: string | RewindOptions): Promise<RewindResult> {
    const session = await this.acquireSession(sessionId)
    return session.rewind(options)
  }

  async deleteSession(sessionId: string): Promise<void> {
    await this.releaseSession(sessionId)
    await this.requireServer().deleteSession(sessionId)
  }

  listSessions(): string[] {
    return this.requireServer().listSessions()
  }

  listSessionSummaries(): Promise<SessionSummary[]> {
    return this.requireServer().listSessionSummaries()
  }

  async withInspector<T>(
    sessionId: string,
    fn: (inspector: SessionInspector) => T | Promise<T>,
  ): Promise<T> {
    const inspector = await this.requireServer().inspectSession(sessionId)
    try {
      return await fn(inspector)
    } finally {
      inspector.close()
    }
  }

  async listPendingInteractions(sessionId?: string): Promise<InteractionRecord[]> {
    if (sessionId !== undefined) {
      const session = await this.acquireSession(sessionId)
      return session.interactions.listPending()
    }
    const all: InteractionRecord[] = []
    for (const session of this.openSessions.values()) {
      if (!session.isClosed) {
        all.push(...session.interactions.listPending())
      }
    }
    return all
  }

  async resolveInteraction(
    sessionId: string,
    interactionId: string,
    resolution: InteractionResolution,
  ): Promise<InteractionRecord> {
    const session = await this.acquireSession(sessionId)
    return session.interactions.resolve(interactionId, resolution)
  }

  activeSessionCount(): number {
    let count = 0
    for (const session of this.openSessions.values()) {
      if (!session.isClosed && session.hasActiveWork()) count++
    }
    return count
  }

  hasActiveWork(): boolean {
    return this.activeSessionCount() > 0
  }

  async close(): Promise<void> {
    if (this.closed) return
    this.closed = true
    this.unsubModelChange?.()
    this.unsubModelChange = undefined
    this.unsubCredentialChange?.()
    this.unsubCredentialChange = undefined

    const sessions = [...this.openSessions.values()]
    this.openSessions.clear()
    await Promise.allSettled(sessions.map(session => (session.isClosed ? Promise.resolve() : session.close())))

    if (this.server) {
      const srv = this.server
      this.server = undefined
      await srv.close()
    }
    if (this.skillLoader) {
      const loader = this.skillLoader
      this.skillLoader = undefined
      await loader.close()
    }
  }
}

export type { GroupRoutingDecisionOutput }
