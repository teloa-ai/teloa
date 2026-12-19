import type { CapabilitySnapshot, Conversation } from '@teloa/contract'
import { createSnapshotStore, type ObservableSnapshot } from '../platform/snapshot-store.ts'
import type { SolarisApiClient, SolarisWatchEvent } from '../platform/rpc-client.ts'
import type { WorkPort } from '../binding-client.ts'

export type SolarisToolCallState = Readonly<{
  callId: string
  name: string
  lane?: string
  status: 'running' | 'completed' | 'failed'
  args?: unknown
  progress?: string
  output?: unknown
  isError?: boolean
  startedAt: string
  completedAt?: string
}>

export type SolarisInteractionItem = Readonly<{
  interactionId: string
  sessionId: string
  conversationId: string
  kind: 'tool_approval' | 'ask_user' | string
  status: 'pending' | 'resolved' | 'cancelled' | string
  payload: Record<string, unknown>
  createdAt?: string
}>

export type SolarisTaskBoardItem = Readonly<{
  id: string
  title: string
  status: 'pending' | 'in_progress' | 'done' | 'blocked' | 'skipped' | string
  conversationId?: string
  notes?: string
}>

export type SolarisSubagentNode = Readonly<{
  conversationId: string
  parentConversationId?: string | undefined
  profileKey?: string | undefined
  status: 'idle' | 'running' | 'completed' | 'failed'
  title?: string | undefined
}>

export type SolarisTurnView = Readonly<{
  turnId: string
  conversationId: string
  status: 'running' | 'completed' | 'failed' | 'cancelled'
  userText?: string | undefined
  reasoningText: string
  assistantText: string
  partialOutput?: string | undefined
  errorCode?: string | undefined
  errorMessage?: string | undefined
  toolCalls: readonly SolarisToolCallState[]
  notices: readonly string[]
}>

export type SolarisPurposeUsageItem = Readonly<{
  purpose: 'turn' | 'compaction' | 'probe' | 'sideband' | string
  attempts: number
  totalTokens: number
}>

export type SolarisCompactionSpanView = Readonly<{
  summaryId: string
  startUnitId: string
  endUnitId: string
  unitCount: number
  absorbedSummaries: number
  summaryPreview: string
}>

export type SolarisUsageMetrics = Readonly<{
  input: number
  output: number
  cacheRead: number
  cacheWrite: number
  reasoning: number
  contextTokens?: number
  contextBudget?: number
  budgetRatio?: number
  hitRate?: number
  byPurpose?: readonly SolarisPurposeUsageItem[]
  compactionSpans?: readonly SolarisCompactionSpanView[]
}>

export type SolarisSafePointItem = Readonly<{
  id: string
  turnId?: string
  label?: string
  createdAt?: string
  messageCount?: number
}>

export type SolarisSessionState = Readonly<{
  sessionId: string
  conversationId: string
  status: 'idle' | 'loading' | 'running' | 'error'
  connected: boolean
  turns: readonly SolarisTurnView[]
  messages: readonly any[]
  interactions: readonly SolarisInteractionItem[]
  taskBoard: readonly SolarisTaskBoardItem[]
  subagents: readonly SolarisSubagentNode[]
  usage: SolarisUsageMetrics
  safePoints: readonly SolarisSafePointItem[]
  compacting: boolean
  retryNotice?: string | undefined
  error?: string | undefined
  inboxCount: number
  limits?: Record<string, unknown> | undefined
}>

export function initialSolarisSessionState(sessionId: string): SolarisSessionState {
  return {
    sessionId,
    conversationId: 'main',
    status: 'idle',
    connected: false,
    turns: [],
    messages: [],
    interactions: [],
    taskBoard: [],
    subagents: [{ conversationId: 'main', status: 'idle', title: '主会话' }],
    usage: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, reasoning: 0 },
    safePoints: [],
    compacting: false,
    inboxCount: 0,
  }
}

/**
 * Pure reducer handling all 19 Solaris Agent v2.0.1 `WatchEvent` variants.
 */
export function reduceSolarisWatchEvent(
  prev: SolarisSessionState,
  event: SolarisWatchEvent,
): SolarisSessionState {
  const turnId = typeof event.turnId === 'string' ? event.turnId : prev.turns.at(-1)?.turnId ?? 'turn-0'
  const convId = typeof event.conversationId === 'string' ? event.conversationId : prev.conversationId

  const upsertTurn = (
    updater: (turn: SolarisTurnView) => SolarisTurnView,
    fallback?: Partial<SolarisTurnView>,
  ): SolarisTurnView[] => {
    const idx = prev.turns.findIndex(t => t.turnId === turnId)
    if (idx < 0) {
      const created: SolarisTurnView = {
        turnId,
        conversationId: convId,
        status: 'running',
        reasoningText: '',
        assistantText: '',
        toolCalls: [],
        notices: [],
        ...fallback,
      }
      return [...prev.turns, updater(created)]
    }
    const copy = [...prev.turns]
    copy[idx] = updater(copy[idx]!)
    return copy
  }

  switch (event.type) {
    case 'turn_started':
      return {
        ...prev,
        status: 'running',
        retryNotice: undefined,
        error: undefined,
        turns: upsertTurn(t => ({
          ...t,
          status: 'running',
          ...(typeof event.userText === 'string' ? { userText: event.userText } : {}),
        })),
      }

    case 'delta': {
      const delta = typeof event.text === 'string' ? event.text : typeof event.delta === 'string' ? event.delta : ''
      if (!delta) return prev
      const isReasoning = event.kind === 'thinking' || event.kind === 'reasoning'
      return {
        ...prev,
        turns: upsertTurn(t =>
          isReasoning
            ? { ...t, reasoningText: t.reasoningText + delta }
            : { ...t, assistantText: t.assistantText + delta },
        ),
      }
    }

    case 'assistant_reasoning_delta': {
      const delta = typeof event.delta === 'string' ? event.delta : typeof event.text === 'string' ? event.text : ''
      return {
        ...prev,
        turns: upsertTurn(t => ({ ...t, reasoningText: t.reasoningText + delta })),
      }
    }

    case 'assistant_text_delta': {
      const delta = typeof event.delta === 'string' ? event.delta : typeof event.text === 'string' ? event.text : ''
      return {
        ...prev,
        turns: upsertTurn(t => ({ ...t, assistantText: t.assistantText + delta })),
      }
    }

    case 'tool': {
      const callId = String(event.callId ?? event.callRef ?? `call-${Date.now()}`)
      const name = String(event.name ?? event.toolName ?? 'tool')
      const rawStatus = String(event.status ?? 'running')
      const mappedStatus: SolarisToolCallState['status'] =
        rawStatus === 'succeeded' || rawStatus === 'completed'
          ? 'completed'
          : rawStatus === 'failed' || rawStatus === 'cancelled' || rawStatus === 'rejected'
            ? 'failed'
            : 'running'
      const isError = mappedStatus === 'failed' || Boolean(event.error || event.errorCode)
      return {
        ...prev,
        turns: upsertTurn(t => {
          const exists = t.toolCalls.some(c => c.callId === callId)
          if (!exists) {
            return {
              ...t,
              toolCalls: [
                ...t.toolCalls,
                {
                  callId,
                  name,
                  status: mappedStatus,
                  args: event.rawArguments ?? event.args,
                  ...(mappedStatus !== 'running'
                    ? {
                        isError,
                        output: event.error ?? event.output,
                        completedAt: event.timestamp ?? new Date().toISOString(),
                      }
                    : {}),
                  startedAt: event.timestamp ?? new Date().toISOString(),
                },
              ],
            }
          }
          return {
            ...t,
            toolCalls: t.toolCalls.map(c =>
              c.callId === callId
                ? {
                    ...c,
                    status: mappedStatus,
                    ...(event.rawArguments !== undefined ? { args: event.rawArguments } : {}),
                    ...(mappedStatus !== 'running'
                      ? {
                          isError,
                          output: event.error ?? event.output ?? c.output,
                          completedAt: event.timestamp ?? new Date().toISOString(),
                        }
                      : {}),
                  }
                : c,
            ),
          }
        }),
      }
    }

    case 'tool_progress': {
      const callId = String(event.callId ?? event.callRef ?? '')
      const progress =
        typeof event.summary === 'string'
          ? event.summary
          : typeof event.message === 'string'
            ? event.message
            : ''
      return {
        ...prev,
        turns: upsertTurn(t => ({
          ...t,
          toolCalls: t.toolCalls.map(c => (c.callId === callId ? { ...c, progress } : c)),
        })),
      }
    }

    case 'interaction': {
      const record = event.interaction as Record<string, unknown> | undefined
      if (!record || typeof record !== 'object') return prev
      const interactionId = String(record.interactionId ?? record.id ?? '')
      if (!interactionId) return prev
      const item: SolarisInteractionItem = {
        interactionId,
        sessionId: prev.sessionId,
        conversationId: String(record.conversationId ?? convId),
        kind: String(record.kind ?? 'tool_approval'),
        status: String(record.status ?? 'pending'),
        payload: ((record.request ?? record.payload ?? {}) as Record<string, unknown>),
        createdAt: typeof record.createdAt === 'string' ? record.createdAt : new Date().toISOString(),
      }
      const next = prev.interactions.filter(i => i.interactionId !== interactionId)
      return { ...prev, interactions: [...next, item] }
    }

    case 'task_board': {
      const items = Array.isArray(event.items) ? (event.items as SolarisTaskBoardItem[]) : prev.taskBoard
      return { ...prev, taskBoard: items }
    }

    case 'compaction_settled':
      return {
        ...prev,
        compacting: false,
        turns: upsertTurn(t => ({
          ...t,
          notices: [
            ...t.notices,
            event.compacted
              ? '上下文压缩已完成（支持 recall_context 回溯）'
              : `上下文压缩状态：${String(event.status ?? 'noop')}`,
          ],
        })),
      }

    case 'usage': {
      const u = (event.usage ?? {}) as Record<string, unknown>
      const num = (a: unknown, b: unknown) =>
        typeof a === 'number' ? a : typeof b === 'number' ? b : 0
      return {
        ...prev,
        usage: {
          ...prev.usage,
          input: prev.usage.input + num(u.inputTokens, u.input),
          output: prev.usage.output + num(u.outputTokens, u.output),
          cacheRead: prev.usage.cacheRead + num(u.cacheReadTokens, u.cacheRead),
          cacheWrite: prev.usage.cacheWrite + num(u.cacheWriteTokens, u.cacheWrite),
          reasoning: prev.usage.reasoning + num(u.reasoningTokens, u.reasoning),
        },
      }
    }

    case 'attempt_retry': {
      const notice = `模型调用重试中（第 ${event.attempt ?? 1} 次）…`
      return {
        ...prev,
        retryNotice: notice,
        turns: upsertTurn(t => ({ ...t, notices: [...t.notices, notice] })),
      }
    }

    case 'tool_call_started': {
      const callId = String(event.callId ?? event.toolCallId ?? `call-${Date.now()}`)
      const name = String(event.toolName ?? event.name ?? 'tool')
      return {
        ...prev,
        turns: upsertTurn(t => {
          if (t.toolCalls.some(c => c.callId === callId)) return t
          return {
            ...t,
            toolCalls: [
              ...t.toolCalls,
              {
                callId,
                name,
                ...(typeof event.lane === 'string' ? { lane: event.lane } : {}),
                status: 'running',
                args: event.arguments ?? event.args,
                startedAt: event.timestamp ?? new Date().toISOString(),
              },
            ],
          }
        }),
      }
    }

    case 'tool_call_progress': {
      const callId = String(event.callId ?? event.toolCallId ?? '')
      const progress = typeof event.message === 'string' ? event.message : typeof event.progress === 'string' ? event.progress : ''
      return {
        ...prev,
        turns: upsertTurn(t => ({
          ...t,
          toolCalls: t.toolCalls.map(c => (c.callId === callId ? { ...c, progress } : c)),
        })),
      }
    }

    case 'tool_call_completed': {
      const callId = String(event.callId ?? event.toolCallId ?? '')
      const isError = event.isError === true || event.status === 'failed'
      return {
        ...prev,
        turns: upsertTurn(t => ({
          ...t,
          toolCalls: t.toolCalls.map(c =>
            c.callId === callId
              ? {
                  ...c,
                  status: isError ? 'failed' : 'completed',
                  output: event.output ?? event.result,
                  isError,
                  completedAt: event.timestamp ?? new Date().toISOString(),
                }
              : c,
          ),
        })),
      }
    }

    case 'interaction_requested': {
      const interaction: SolarisInteractionItem = {
        interactionId: String(event.interactionId ?? ''),
        sessionId: prev.sessionId,
        conversationId: convId,
        kind: String(event.kind ?? 'tool_approval'),
        status: 'pending',
        payload: (typeof event.payload === 'object' && event.payload !== null ? event.payload : {}) as Record<
          string,
          unknown
        >,
        createdAt: event.timestamp ?? new Date().toISOString(),
      }
      const next = prev.interactions.filter(i => i.interactionId !== interaction.interactionId)
      return { ...prev, interactions: [...next, interaction] }
    }

    case 'interaction_resolved': {
      const interactionId = String(event.interactionId ?? '')
      return {
        ...prev,
        interactions: prev.interactions.map(i =>
          i.interactionId === interactionId ? { ...i, status: 'resolved' } : i,
        ),
      }
    }

    case 'task_board_updated': {
      const items = Array.isArray(event.items) ? (event.items as SolarisTaskBoardItem[]) : prev.taskBoard
      return { ...prev, taskBoard: items }
    }

    case 'compaction_started':
      return {
        ...prev,
        compacting: true,
        turns: upsertTurn(t => ({ ...t, notices: [...t.notices, '正在自动压缩上下文…'] })),
      }

    case 'compaction_completed':
      return {
        ...prev,
        compacting: false,
        turns: upsertTurn(t => ({ ...t, notices: [...t.notices, '上下文压缩已完成（支持 recall_context 回溯）'] })),
      }

    case 'retry_scheduled': {
      const notice =
        typeof event.reason === 'string'
          ? `请求重试中：${event.reason}`
          : `模型响应异常，正在重试（第 ${event.attempt ?? 1} 次）…`
      return {
        ...prev,
        retryNotice: notice,
        turns: upsertTurn(t => ({ ...t, notices: [...t.notices, notice] })),
      }
    }

    case 'turn_completed': {
      const usageDelta = event.usage as Partial<SolarisUsageMetrics> | undefined
      return {
        ...prev,
        status: 'idle',
        retryNotice: undefined,
        usage: usageDelta
          ? {
              ...prev.usage,
              input: prev.usage.input + (usageDelta.input ?? 0),
              output: prev.usage.output + (usageDelta.output ?? 0),
              cacheRead: prev.usage.cacheRead + (usageDelta.cacheRead ?? 0),
              cacheWrite: prev.usage.cacheWrite + (usageDelta.cacheWrite ?? 0),
              reasoning: prev.usage.reasoning + (usageDelta.reasoning ?? 0),
            }
          : prev.usage,
        turns: upsertTurn(t => {
          const completedText =
            typeof event.text === 'string'
              ? event.text
              : typeof event.output === 'string'
                ? event.output
                : undefined
          return {
            ...t,
            status: 'completed',
            ...(completedText && !t.assistantText ? { assistantText: completedText } : {}),
          }
        }),
      }
    }

    case 'turn_failed': {
      const message = typeof event.message === 'string' ? event.message : '本轮执行失败'
      const code = typeof event.code === 'string' ? event.code : 'turn-failed'
      return {
        ...prev,
        status: 'error',
        retryNotice: undefined,
        error: message,
        turns: upsertTurn(t => ({
          ...t,
          status: 'failed',
          errorCode: code,
          errorMessage: message,
        })),
      }
    }

    case 'turn_cancelled': {
      const partial =
        typeof event.partialOutput === 'string'
          ? event.partialOutput
          : typeof event.partialText === 'string'
            ? event.partialText
            : undefined
      return {
        ...prev,
        status: 'idle',
        retryNotice: undefined,
        turns: upsertTurn(t => ({
          ...t,
          status: 'cancelled',
          partialOutput: partial ?? (t.assistantText || undefined),
        })),
      }
    }

    case 'conversation_spawned': {
      const childId = String(event.childConversationId ?? event.targetId ?? event.conversationId ?? '')
      if (!childId || prev.subagents.some(s => s.conversationId === childId)) return prev
      return {
        ...prev,
        subagents: [
          ...prev.subagents,
          {
            conversationId: childId,
            parentConversationId: typeof event.parentConversationId === 'string' ? event.parentConversationId : convId,
            profileKey: typeof event.profileKey === 'string' ? event.profileKey : undefined,
            status: 'running',
            title: typeof event.title === 'string' ? event.title : childId,
          },
        ],
      }
    }

    case 'inbox_updated':
      return {
        ...prev,
        inboxCount: typeof event.count === 'number' ? event.count : prev.inboxCount + 1,
      }

    case 'limits_updated':
      return {
        ...prev,
        limits: (typeof event.limits === 'object' && event.limits !== null
          ? event.limits
          : prev.limits) as Record<string, unknown> | undefined,
      }

    case 'error':
      return {
        ...prev,
        status: 'error',
        error: typeof event.message === 'string' ? event.message : '连接或流事件异常',
      }

    default:
      return prev
  }
}

export function computeKvCacheHitRate(usage: SolarisUsageMetrics): number {
  if (typeof usage.hitRate === 'number' && Number.isFinite(usage.hitRate)) {
    return Math.round(usage.hitRate)
  }
  const denom = usage.input + usage.cacheRead
  if (denom <= 0) return 0
  return Math.round((usage.cacheRead / denom) * 100)
}

function readObservedToken(usageRes: any, field: 'input' | 'output' | 'cacheRead' | 'cacheWrite' | 'reasoning', fallback: number): number {
  const fromView = usageRes?.totals?.tokens?.[field]?.observed
  if (typeof fromView === 'number' && Number.isFinite(fromView)) return fromView
  const direct = usageRes?.[field]
  if (typeof direct === 'number' && Number.isFinite(direct)) return direct
  return fallback
}

export function parseSolarisUsageAndContext(
  usageRes: any,
  contextRes: any,
  fallback: SolarisUsageMetrics,
): SolarisUsageMetrics {
  const input = readObservedToken(usageRes, 'input', fallback.input)
  const output = readObservedToken(usageRes, 'output', fallback.output)
  const cacheRead = readObservedToken(usageRes, 'cacheRead', fallback.cacheRead)
  const cacheWrite = readObservedToken(usageRes, 'cacheWrite', fallback.cacheWrite)
  const reasoning = readObservedToken(usageRes, 'reasoning', fallback.reasoning)

  const rawHitRate = usageRes?.totals?.cache?.hitRate
  const hitRate =
    typeof rawHitRate === 'number' && Number.isFinite(rawHitRate)
      ? Math.round(rawHitRate * 100)
      : fallback.hitRate

  const byPurpose: SolarisPurposeUsageItem[] | undefined = Array.isArray(usageRes?.byPurpose)
    ? usageRes.byPurpose
        .filter((entry: any) => entry && typeof entry.purpose === 'string')
        .map((entry: any) => {
          const attempts = typeof entry.usage?.attempts === 'number' ? entry.usage.attempts : 0
          const observedTotal =
            typeof entry.usage?.tokens?.total === 'number'
              ? entry.usage.tokens.total
              : (typeof entry.usage?.tokens?.input?.observed === 'number' ? entry.usage.tokens.input.observed : 0) +
                (typeof entry.usage?.tokens?.output?.observed === 'number' ? entry.usage.tokens.output.observed : 0)
          return {
            purpose: String(entry.purpose),
            attempts,
            totalTokens: observedTotal,
          }
        })
    : fallback.byPurpose ? [...fallback.byPurpose] : undefined

  const budgetObj = contextRes?.budget
  const contextTokens =
    typeof budgetObj?.estimatedInputTokens === 'number'
      ? budgetObj.estimatedInputTokens
      : typeof usageRes?.contextTokens === 'number'
        ? usageRes.contextTokens
        : fallback.contextTokens
  const contextBudget =
    typeof budgetObj?.availableInputBudget === 'number'
      ? budgetObj.availableInputBudget
      : typeof usageRes?.contextBudget === 'number'
        ? usageRes.contextBudget
        : fallback.contextBudget
  const budgetRatio =
    typeof budgetObj?.ratio === 'number' && Number.isFinite(budgetObj.ratio)
      ? budgetObj.ratio
      : fallback.budgetRatio

  const rawEntries = contextRes?.compaction?.entries
  const compactionSpans: SolarisCompactionSpanView[] | undefined = Array.isArray(rawEntries)
    ? rawEntries
        .filter((entry: any) => entry && entry.kind === 'compact')
        .map((entry: any) => ({
          summaryId: String(entry.summaryId ?? ''),
          startUnitId: String(entry.startUnitId ?? ''),
          endUnitId: String(entry.endUnitId ?? ''),
          unitCount: Array.isArray(entry.unitRanges) ? entry.unitRanges.length : 0,
          absorbedSummaries: Array.isArray(entry.summaryRanges) ? entry.summaryRanges.length : 0,
          summaryPreview: typeof entry.summary === 'string' ? entry.summary.trim().slice(0, 180) : '',
        }))
    : fallback.compactionSpans ? [...fallback.compactionSpans] : undefined

  return {
    input,
    output,
    cacheRead,
    cacheWrite,
    reasoning,
    ...(contextTokens !== undefined ? { contextTokens } : {}),
    ...(contextBudget !== undefined ? { contextBudget } : {}),
    ...(budgetRatio !== undefined ? { budgetRatio } : {}),
    ...(hitRate !== undefined ? { hitRate } : {}),
    ...(byPurpose !== undefined ? { byPurpose } : {}),
    ...(compactionSpans !== undefined ? { compactionSpans } : {}),
  }
}

export class SolarisSessionStore {
  private readonly api: SolarisApiClient
  private readonly states = new Map<string, ReturnType<typeof createSnapshotStore<SolarisSessionState>>>()
  private readonly watchers = new Map<string, () => void>()
  private readonly blocks = new Map<string, string | undefined>()
  private activeSessionId: string | undefined

  constructor(api: SolarisApiClient) {
    this.api = api
  }

  getActiveSessionId(): string | undefined {
    return this.activeSessionId
  }

  getStore(sessionId: string): ObservableSnapshot<SolarisSessionState> {
    let store = this.states.get(sessionId)
    if (!store) {
      store = createSnapshotStore(initialSolarisSessionState(sessionId))
      this.states.set(sessionId, store)
    }
    return store
  }

  applyEvent(sessionId: string, event: SolarisWatchEvent): void {
    let store = this.states.get(sessionId)
    if (!store) {
      store = createSnapshotStore(initialSolarisSessionState(sessionId))
      this.states.set(sessionId, store)
    }
    store.set(prev => reduceSolarisWatchEvent(prev, event))
    if (event.type === 'turn_completed' || event.type === 'compaction_settled') {
      void this.refreshTelemetry(sessionId)
    }
  }

  async refreshTelemetry(sessionId: string): Promise<void> {
    const store = this.states.get(sessionId)
    if (!store) return
    try {
      const [usageRes, contextRes] = await Promise.all([
        this.api.getUsage(sessionId).catch(() => ({})),
        this.api.getContext(sessionId).catch(() => ({})),
      ])
      store.set(prev => ({
        ...prev,
        usage: parseSolarisUsageAndContext(usageRes, contextRes, prev.usage),
      }))
    } catch {
      // ignore transient telemetry refresh errors
    }
  }

  async openSession(sessionId: string): Promise<void> {
    this.activeSessionId = sessionId
    let store = this.states.get(sessionId)
    if (!store) {
      store = createSnapshotStore(initialSolarisSessionState(sessionId))
      this.states.set(sessionId, store)
    }
    store.set(prev => ({ ...prev, status: 'loading', error: undefined }))

    try {
      const [messagesRes, turnsRes, boardRes, usageRes, contextRes, safePointsRes] = await Promise.all([
        this.api.getMessages(sessionId).catch(() => ({ items: [] })),
        this.api.getTurns(sessionId).catch(() => ({ items: [] })),
        this.api.getTaskBoard(sessionId).catch(() => ({ items: [] })),
        this.api.getUsage(sessionId).catch(() => ({})),
        this.api.getContext(sessionId).catch(() => ({})),
        this.api.getSafePoints(sessionId).catch(() => ({ items: [] })),
      ])

      const hydratedTurns: SolarisTurnView[] = (turnsRes.items ?? []).map((t: any) => ({
        turnId: String(t.turnId ?? t.id ?? ''),
        conversationId: String(t.conversationId ?? 'main'),
        status: t.status ?? 'completed',
        userText: typeof t.userText === 'string' ? t.userText : undefined,
        reasoningText: typeof t.reasoning === 'string' ? t.reasoning : '',
        assistantText: typeof t.output === 'string' ? t.output : typeof t.text === 'string' ? t.text : '',
        ...(typeof t.partialOutput === 'string' ? { partialOutput: t.partialOutput } : {}),
        ...(typeof t.code === 'string' ? { errorCode: t.code } : {}),
        ...(typeof t.error === 'string' ? { errorMessage: t.error } : {}),
        toolCalls: Array.isArray(t.toolCalls) ? t.toolCalls : [],
        notices: [],
      }))

      store.set(prev => ({
        ...prev,
        status: 'idle',
        connected: true,
        messages: messagesRes.items ?? [],
        turns: hydratedTurns.length ? hydratedTurns : prev.turns,
        taskBoard: boardRes.items ?? prev.taskBoard,
        usage: parseSolarisUsageAndContext(usageRes, contextRes, prev.usage),
        safePoints: safePointsRes.items ?? prev.safePoints,
      }))
    } catch (error) {
      store.set(prev => ({
        ...prev,
        status: 'error',
        error: error instanceof Error ? error.message : '加载 Solaris 会话失败',
      }))
    }

    if (!this.watchers.has(sessionId)) {
      const stop = this.api.watchSession(
        sessionId,
        event => this.applyEvent(sessionId, event),
        () => {
          store!.set(prev => ({ ...prev, connected: false }))
        },
      )
      this.watchers.set(sessionId, stop)
    }
  }

  async sendMessage(
    sessionId: string,
    text: string,
    options?: {
      type?: 'submit' | 'steer' | 'interrupt'
      model?: string | undefined
      effort?: string | undefined
      permissionMode?: string | undefined
    },
  ): Promise<void> {
    const mode = options?.type ?? 'submit'
    const result = await this.api.submitDirective(sessionId, {
      type: mode,
      text,
      ...(options?.model ? { model: options.model } : {}),
      ...(options?.effort ? { effort: options.effort } : {}),
      ...(options?.permissionMode ? { permissionMode: options.permissionMode } : {}),
    })
    if (mode === 'submit' && text.trim()) {
      const turnId =
        result && typeof result === 'object' && typeof (result as { turnId?: unknown }).turnId === 'string'
          ? (result as { turnId: string }).turnId
          : undefined
      this.applyEvent(sessionId, {
        type: 'turn_started',
        ...(turnId ? { turnId } : {}),
        userText: text,
      })
    }
  }

  async cancelTurn(sessionId: string): Promise<void> {
    await this.api.submitDirective(sessionId, { type: 'cancel' })
  }

  async resolveInteraction(
    sessionId: string,
    interactionId: string,
    resolution: Record<string, unknown>,
  ): Promise<void> {
    await this.api.resolveInteraction(sessionId, interactionId, resolution)
    this.applyEvent(sessionId, { type: 'interaction_resolved', interactionId })
  }

  async compact(sessionId: string): Promise<void> {
    await this.api.compactSession(sessionId)
  }

  async rewind(sessionId: string, safePointId: string): Promise<void> {
    await this.api.rewindSession(sessionId, safePointId)
    await this.openSession(sessionId)
  }

  async fork(sessionId: string, fromSafePointId?: string): Promise<string> {
    const res = await this.api.forkSession(sessionId, fromSafePointId ? { fromSafePointId } : undefined)
    await this.openSession(res.sessionId)
    return res.sessionId
  }

  /**
   * Build a Teloa `WorkPort` backed directly by Solaris sessions for `BindingClient`.
   */
  toWorkPort(ownerId = 'local:teloa-owner'): WorkPort {
    const toConversation = (sessionId: string, title?: string): Conversation => ({
      id: sessionId,
      ownerId,
      sessionId,
      requestedSessionId: sessionId,
      title: title ?? '新对话',
      scopeIds: ['general'],
      version: 1,
      status: 'ready',
      createdAt: new Date().toISOString(),
    })

    return {
      list: async () => {
        const res = await this.api.listSessions()
        return (res.sessions ?? []).map(s => toConversation(s.sessionId, s.title))
      },
      read: async sessionId => toConversation(sessionId),
      ensure: async sessionId => {
        await this.openSession(sessionId)
        return toConversation(sessionId)
      },
      isNativeChild: () => false,
      catalog: async sessionId =>
        ({
          sessionId,
          skills: [],
          tools: [],
        }) as unknown as CapabilitySnapshot,
      block: (sessionId, reason) => {
        this.blocks.set(sessionId, reason)
      },
      create: async input => {
        const created = await this.api.createSession({
          metadata: { ownerId, ...(input.title ? { title: input.title } : {}) },
        })
        await this.openSession(created.sessionId)
        return {
          ...toConversation(created.sessionId, input.title),
          requestId: input.requestId,
          ...(input.workspaceId ? { requestedWorkspaceId: input.workspaceId } : {}),
        }
      },
      adopt: async sessionId => {
        await this.openSession(sessionId)
        return sessionId
      },
      open: sessionId => {
        void this.openSession(sessionId)
      },
      current: () => this.activeSessionId,
    }
  }

  dispose(): void {
    for (const stop of this.watchers.values()) stop()
    this.watchers.clear()
  }
}
