import {
  createElement,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type KeyboardEvent,
} from 'react'
import { ArrowUp, Square, Pause, X, Sparkles, SlidersHorizontal } from 'lucide-react'
import {
  brandString,
  createSlotRegistry,
  createSnapshotStore,
  createSolarisApiClient,
  createTeloaRpcConnection,
  type ComposerAttachment,
  type ConfigForms,
  type Context,
  type ConversationController,
  type DraftAttachmentId,
  type IJobs,
  type ISessions,
  type ISidebarRight,
  type IWorkspaces,
  type InputState,
  type InputTriggerServiceContract,
  type InputTriggerSource,
  type ObservableSnapshot,
  type SessionBinding,
  type SessionEventLikeEntry,
  type SessionEventSourceSnapshot,
  type SessionId,
  type SessionObservable,
  type SessionReference,
  type SessionSeq,
  type SessionSnapshot,
  type SessionSummary,
  type SessionsListState,
  type SidebarRightTabDefinition,
  type SlotRuntimeHooks,
  type SnapshotStore,
  type SolarisApiClient,
  type SolarisModelSnapshot,
  type TabId,
  type TabRecord,
  type ThemeSnapshot,
  type Translate,
  type UiConversation,
  type UiSession,
  type WorkspaceId,
  type WorkspaceView,
} from '../platform/index.ts'
import { fallbackChain } from '../i18n/locale.js'
import { SolarisSessionStore, type SolarisSessionState } from './SolarisSessionStore.ts'
import { SolarisInteractionCard } from './SolarisInteractionCard.tsx'
import { SolarisModelSettings } from './SolarisModelSettings.tsx'
import { SolarisRightRail } from './SolarisRightRail.tsx'
import css from './SolarisNativeShell.module.css'

declare const __SOLARIS_VERSION__: string | undefined
const SOLARIS_VERSION =
  typeof __SOLARIS_VERSION__ === 'string' && __SOLARIS_VERSION__.length > 0 ? __SOLARIS_VERSION__ : '2.0.1'

const DEFAULT_WORKSPACE_ID = brandString<WorkspaceId>('default')

function readStored(key: string): string | null {
  try {
    return globalThis.localStorage?.getItem(key) ?? null
  } catch {
    return null
  }
}

function writeStored(key: string, value: string): void {
  try {
    globalThis.localStorage?.setItem(key, value)
  } catch {
    // ignore storage quota / private mode
  }
}

function detectInitialLocale(): string {
  const saved = readStored('teloa.locale')
  if (saved) return saved
  const nav = typeof navigator !== 'undefined' ? (navigator.language || navigator.languages?.[0] || 'zh-CN') : 'zh-CN'
  const lower = nav.toLowerCase()
  if (lower.startsWith('zh')) {
    if (lower.includes('tw')) return 'zh-TW'
    if (lower.includes('hk') || lower.includes('mo')) return 'zh-HK'
    if (lower.includes('hant')) return 'zh-Hant'
    return 'zh'
  }
  return 'en'
}

function resolveColorScheme(pref: 'light' | 'dark' | 'system'): 'light' | 'dark' {
  if (pref === 'light' || pref === 'dark') return pref
  return globalThis.matchMedia?.('(prefers-color-scheme: dark)').matches ? 'dark' : 'light'
}

function interpolate(template: string, params?: Record<string, string | number>): string {
  if (!params) return template
  return template
    .replace(/\{\{\s*([a-zA-Z0-9_.-]+)\s*\}\}/g, (match, key) =>
      Object.prototype.hasOwnProperty.call(params, key) ? String(params[key]) : match,
    )
    .replace(/\{([a-zA-Z0-9_.-]+)\}/g, (match, key) =>
      Object.prototype.hasOwnProperty.call(params, key) ? String(params[key]) : match,
    )
}

function makeBlankSessionSnapshot(sessionId: SessionId, title?: string): SessionSnapshot {
  const now = Date.now()
  return {
    id: sessionId,
    sessionId,
    blank: true,
    running: false,
    removed: false,
    updatedAt: now,
    createdAt: now,
    openState: 'open',
    cwd: '.',
    ...(title ? { title } : {}),
    loadingOlder: false,
    hasMore: false,
    awaitingFirstTurn: false,
    promptAttempted: false,
    subagent: null,
    pendingSubmissions: [],
  }
}

function makeEmptyInputState(): InputState {
  return {
    phase: 'plain',
    draft: '',
    draftRev: 0,
    focused: false,
    attachmentIds: [],
    attachments: [],
    occurrences: [],
    queue: [],
  }
}

function projectSolarisEvents(state: SolarisSessionState, prevRevision: number): SessionEventSourceSnapshot {
  const entries: SessionEventLikeEntry[] = []
  let seq = 1
  const now = Date.now()

  for (const turn of state.turns) {
    if (turn.userText) {
      const userBlocks = [{ type: 'text' as const, text: turn.userText }]
      entries.push({
        type: 'event',
        event: {
          type: 'user/message',
          seq: seq++ as SessionSeq,
          time: now,
          surfaceOp: 'append',
          data: {
            source: { kind: 'user', rpcId: turn.turnId },
            content: userBlocks,
            message: { id: `${turn.turnId}-user`, content: userBlocks },
          },
        },
      })
    }

    for (const tc of turn.toolCalls) {
      entries.push({
        type: 'event',
        event: {
          type: 'tool/call',
          seq: seq++ as SessionSeq,
          time: Date.parse(tc.startedAt) || now,
          surfaceOp: 'append',
          data: {
            callId: tc.callId,
            name: tc.name,
            input: tc.args,
            content: [],
            message: { id: tc.callId, content: [] },
          },
        },
      })
      if (tc.status !== 'running') {
        const outText = typeof tc.output === 'string' ? tc.output : JSON.stringify(tc.output ?? '')
        const resBlocks = [{ type: 'text' as const, text: outText }]
        entries.push({
          type: 'event',
          event: {
            type: 'tool/result',
            seq: seq++ as SessionSeq,
            time: tc.completedAt ? Date.parse(tc.completedAt) || now : now,
            surfaceOp: 'append',
            data: {
              callId: tc.callId,
              name: tc.name,
              isError: Boolean(tc.isError || tc.status === 'failed'),
              output: tc.output,
              content: resBlocks,
              message: { id: `${tc.callId}-result`, content: resBlocks },
            },
          },
        })
      }
    }

    const bodyText = turn.assistantText || turn.partialOutput || ''
    if (bodyText) {
      const blocks = [{ type: 'text' as const, text: bodyText }]
      entries.push({
        type: 'event',
        event: {
          type: 'assistant/message',
          seq: seq++ as SessionSeq,
          time: now,
          surfaceOp: 'append',
          data: {
            turnId: turn.turnId,
            content: blocks,
            message: { id: `${turn.turnId}-assistant`, content: blocks },
          },
        },
      })
    }
  }

  return {
    entries,
    hasMore: false,
    revision: prevRevision + 1,
    change: { kind: 'replace', entries },
  }
}

type ManagedSessionRecord = {
  sessionId: SessionId
  sessionStore: SnapshotStore<SessionSnapshot>
  eventSourceStore: SnapshotStore<SessionEventSourceSnapshot>
  inputStore: SnapshotStore<InputState>
  blockStore: SnapshotStore<{ readonly reason: string } | undefined>
  scope: {
    sessionId: SessionId
    bail: (scope: unknown, event: string, request: any) => boolean
  }
  binding: SessionBinding
  focusHandler?: (() => void) | undefined
  unsubscribeSolaris?: (() => void) | undefined
}

type RightTabEntry = {
  id: TabId
  kind: string
  defId: string
  title: string
  params?: unknown
  address?: string | undefined
}

export type SolarisClientHost = Readonly<{
  ctx: Context
  api: SolarisApiClient
  sessionStore: SolarisSessionStore
  dispose(): void
}>

export type SolarisClientHostOptions = Readonly<{
  api?: SolarisApiClient
  baseUrl?: string
}>

export async function createSolarisClientHost(
  options: SolarisClientHostOptions = {},
): Promise<SolarisClientHost> {
  const baseUrl = options.baseUrl ?? ''
  const api = options.api ?? createSolarisApiClient(baseUrl)
  const connection = createTeloaRpcConnection(baseUrl)
  const solarisSessionStore = new SolarisSessionStore(api)
  const slots = createSlotRegistry()

  const disposers: Array<() => void> = []
  const eventListeners = new Map<string, Set<(...args: any[]) => void>>()
  const emitEvent = (event: string, ...args: any[]) => {
    const set = eventListeners.get(event)
    if (!set) return
    for (const fn of [...set]) {
      try {
        fn(...args)
      } catch {
        // isolate listener failure
      }
    }
  }

  // ---- Locale Service ----
  const dictionaries = new Map<string, Map<string, Record<string, string>>>()
  const languageFallbacks = new Map<string, string>()
  const localeListeners = new Set<() => void>()
  let activeLocale = detectInitialLocale()
  let localeRevision = 1
  let localeSnapshot = Object.freeze({ active: activeLocale, revision: localeRevision })

  const bumpLocale = () => {
    localeRevision += 1
    localeSnapshot = Object.freeze({ active: activeLocale, revision: localeRevision })
    for (const fn of [...localeListeners]) fn()
  }

  const lookupDict = (ns: string, key: string): string | undefined => {
    const nsMap = dictionaries.get(ns)
    if (!nsMap) return undefined
    const candidates: string[] = [activeLocale]
    if (activeLocale === 'zh-CN') candidates.push('zh')
    if (activeLocale === 'zh') candidates.push('zh-CN')
    const explicitFb = languageFallbacks.get(activeLocale)
    if (explicitFb) candidates.push(explicitFb)
    for (const fb of fallbackChain(activeLocale)) {
      candidates.push(fb)
      if (fb === 'zh-CN') candidates.push('zh')
    }
    candidates.push('zh', 'en')
    for (const loc of candidates) {
      const dict = nsMap.get(loc)
      if (dict && Object.prototype.hasOwnProperty.call(dict, key)) return dict[key]
    }
    return undefined
  }

  const localeService = {
    getSnapshot: () => localeSnapshot,
    subscribe: (listener: () => void) => {
      localeListeners.add(listener)
      return () => {
        localeListeners.delete(listener)
      }
    },
    addLanguage: (input: { id: string; label: string; fallback: string }) => {
      languageFallbacks.set(input.id, input.fallback)
      bumpLocale()
      return () => {
        languageFallbacks.delete(input.id)
      }
    },
    register: (namespace: string, locale: string, dictionary: Readonly<Record<string, string>>) => {
      let nsMap = dictionaries.get(namespace)
      if (!nsMap) {
        nsMap = new Map()
        dictionaries.set(namespace, nsMap)
      }
      const existing = nsMap.get(locale) ?? {}
      nsMap.set(locale, { ...existing, ...dictionary })
      bumpLocale()
      return () => {
        nsMap?.delete(locale)
        bumpLocale()
      }
    },
    bind: (namespace: string): Translate => {
      return (key, params) => {
        const raw = lookupDict(namespace, key) ?? lookupDict('teloa.workbench', key) ?? key
        return interpolate(raw, params)
      }
    },
    resolveText: (value: unknown): string => {
      if (typeof value === 'string') return value
      if (value && typeof value === 'object' && !Array.isArray(value)) {
        const rec = value as Record<string, unknown>
        for (const loc of [activeLocale, activeLocale === 'zh' ? 'zh-CN' : activeLocale, 'zh-CN', 'zh', 'en']) {
          if (typeof rec[loc] === 'string') return rec[loc] as string
        }
        const first = Object.values(rec).find(v => typeof v === 'string')
        if (typeof first === 'string') return first
      }
      return ''
    },
    setLocale: (next: string) => {
      if (!next || next === activeLocale) return
      activeLocale = next
      writeStored('teloa.locale', next)
      bumpLocale()
    },
  }

  // ---- Theme Service ----
  const initialPrefRaw = readStored('teloa.theme')
  let themePreference: 'light' | 'dark' | 'system' =
    initialPrefRaw === 'light' || initialPrefRaw === 'dark' || initialPrefRaw === 'system'
      ? initialPrefRaw
      : 'light'
  const themePrefStore = createSnapshotStore<'light' | 'dark' | 'system'>(themePreference)

  const buildThemeSnapshot = (): ThemeSnapshot => {
    const scheme = resolveColorScheme(themePreference)
    return {
      active: { id: scheme, colorScheme: scheme, tokens: {} },
      fontSizes: { text: 14, code: 12, terminal: 13 },
    }
  }
  let currentThemeSnapshot = buildThemeSnapshot()

  const themeService = {
    getTheme: () => currentThemeSnapshot,
    setTheme: (value: 'light' | 'dark' | 'system') => {
      themePreference = value
      writeStored('teloa.theme', value)
      themePrefStore.set(value)
      currentThemeSnapshot = buildThemeSnapshot()
      emitEvent('theme/change', currentThemeSnapshot)
    },
  }

  const themeSettingsService = {
    preference: themePrefStore,
    setPreference: (value: 'light' | 'dark' | 'system') => {
      themeService.setTheme(value)
    },
  }

  // ---- Model Snapshot Store ----
  const modelSnapshotStore = createSnapshotStore<SolarisModelSnapshot | undefined>(undefined)
  const selectedModelStore = createSnapshotStore<string>('')
  const effortStore = createSnapshotStore<'low' | 'medium' | 'high'>('medium')
  const permissionModeStore = createSnapshotStore<'auto' | 'confirm' | 'readonly'>('auto')

  const refreshModels = async () => {
    const snap = await api.getModels().catch(() => undefined)
    if (!snap) return
    modelSnapshotStore.set(snap)
    if (!selectedModelStore.getSnapshot() && snap.defaultModel) {
      selectedModelStore.set(snap.defaultModel)
    }
  }

  // ---- Sessions, Workspaces, UiSession & Conversation Controller ----
  const sessionRecords = new Map<string, ManagedSessionRecord>()
  const bindingVersionStore = createSnapshotStore<number>(0)
  const currentAdapterStore = createSnapshotStore<{ key: string | undefined }>({ key: undefined })
  const activeSessionIdStore = createSnapshotStore<SessionId | undefined>(undefined)
  const sessionStatusStore = createSnapshotStore<
    ReadonlyMap<string, { pendingInteraction?: unknown; [key: string]: any }>
  >(new Map())
  const sessionsListStore = createSnapshotStore<SessionsListState>({
    phase: 'ready',
    byId: {},
    ids: [],
  })
  const workspacesListStore = createSnapshotStore<{
    phase: string
    state: string
    items: readonly WorkspaceView[]
    archivedSessionIds: readonly SessionId[]
    error: { message?: string } | undefined
  }>({
    phase: 'ready',
    state: 'idle',
    items: [
      {
        id: DEFAULT_WORKSPACE_ID,
        workspaceId: DEFAULT_WORKSPACE_ID,
        title: '默认工作区',
        cwd: '.',
        path: '.',
        sessionIds: [],
      },
    ],
    archivedSessionIds: [],
    error: undefined,
  })

  const draftAttachments = new Map<string, ComposerAttachment>()

  const syncSessionIntoCatalog = (sessionId: SessionId, patch?: Partial<SessionSummary>) => {
    const prev = sessionsListStore.getSnapshot()
    const existing = prev.byId[sessionId]
    const nextSummary: SessionSummary = {
      id: sessionId,
      sessionId,
      blank: existing?.blank ?? true,
      running: existing?.running ?? false,
      removed: false,
      updatedAt: existing?.updatedAt ?? Date.now(),
      createdAt: existing?.createdAt ?? Date.now(),
      openState: 'open',
      cwd: '.',
      ...(existing?.title ? { title: existing.title } : {}),
      ...patch,
    }
    const ids = prev.ids.includes(sessionId) ? prev.ids : [sessionId, ...prev.ids]
    sessionsListStore.set({
      phase: 'ready',
      byId: { ...prev.byId, [sessionId]: nextSummary },
      ids,
    })

    const wsPrev = workspacesListStore.getSnapshot()
    const firstWs = wsPrev.items[0]
    if (firstWs && !firstWs.sessionIds.includes(sessionId)) {
      const updatedWs: WorkspaceView = {
        ...firstWs,
        sessionIds: [sessionId, ...firstWs.sessionIds],
      }
      workspacesListStore.set({
        ...wsPrev,
        items: [updatedWs, ...wsPrev.items.slice(1)],
      })
    }
  }

  const updateDraftWithText = (
    inputStore: SnapshotStore<InputState>,
    request: { text?: string; span?: { start: number; end: number } },
  ) => {
    const text = typeof request?.text === 'string' ? request.text : ''
    inputStore.set(prev => {
      const start = request.span ? Math.max(0, Math.min(prev.draft.length, request.span.start)) : prev.draft.length
      const end = request.span ? Math.max(start, Math.min(prev.draft.length, request.span.end)) : prev.draft.length
      const nextDraft = prev.draft.slice(0, start) + text + prev.draft.slice(end)
      return {
        ...prev,
        draft: nextDraft,
        draftRev: prev.draftRev + 1,
      }
    })
  }

  const ensureSessionRecord = (rawId: string, title?: string): ManagedSessionRecord => {
    const existing = sessionRecords.get(rawId)
    if (existing) return existing

    const sessionId = brandString<SessionId>(rawId)
    const sessionStore = createSnapshotStore<SessionSnapshot>(makeBlankSessionSnapshot(sessionId, title))
    const eventSourceStore = createSnapshotStore<SessionEventSourceSnapshot>({
      entries: [],
      hasMore: false,
      revision: 0,
      change: { kind: 'init', entries: [] },
    })
    const inputStore = createSnapshotStore<InputState>(makeEmptyInputState())
    const blockStore = createSnapshotStore<{ readonly reason: string } | undefined>(undefined)

    const scope = {
      sessionId,
      bail(_scope: unknown, event: string, request: any): boolean {
        if (event === 'slash/input-insert-text') {
          updateDraftWithText(inputStore, request ?? {})
          return true
        }
        if (event === 'slash/input-insert-reference') {
          const text =
            request?.clipboardText ??
            request?.text ??
            request?.label ??
            request?.reference?.clipboardText ??
            request?.reference?.label ??
            ''
          if (text) updateDraftWithText(inputStore, { text: `${text} `, span: request?.span })
          const source = request?.source ?? request?.reference?.source ?? 'reference'
          const ref = request?.ref ?? request?.reference?.ref ?? text
          inputStore.set(prev => ({
            ...prev,
            occurrences: [...prev.occurrences, { source, ref }],
          }))
          return true
        }
        return false
      },
    }

    const projectionsMap = new Map<string, SnapshotStore<any>>()
    const sessionObservable: SessionObservable = {
      sessionId,
      getSnapshot: sessionStore.getSnapshot,
      subscribe: sessionStore.subscribe,
      projections: {
        faceOf(name: string) {
          let face = projectionsMap.get(name)
          if (!face) {
            face = createSnapshotStore(undefined)
            projectionsMap.set(name, face)
          }
          return face
        },
      },
      async loadOlder() {},
      async loadThrough() {},
      async cancel() {
        await solarisSessionStore.cancelTurn(rawId)
      },
      async rename(nextTitle: string) {
        sessionStore.set(prev => ({ ...prev, title: nextTitle, updatedAt: Date.now() }))
        syncSessionIntoCatalog(sessionId, { title: nextTitle, displayTitle: nextTitle })
        return { ok: true, value: { sessionId, title: nextTitle } }
      },
    }

    const binding: SessionBinding = {
      sessionId,
      ctx: scope,
      session: sessionObservable,
      eventSource: eventSourceStore,
    }

    const record: ManagedSessionRecord = {
      sessionId,
      sessionStore,
      eventSourceStore,
      inputStore,
      blockStore,
      scope,
      binding,
    }
    sessionRecords.set(rawId, record)
    syncSessionIntoCatalog(sessionId, title ? { title, displayTitle: title } : undefined)

    // Subscribe to SolarisSessionStore updates for this session
    const sStore = solarisSessionStore.getStore(rawId)
    const syncFromSolaris = () => {
      const sState = sStore.getSnapshot()
      const hasTurns = sState.turns.length > 0 || sState.messages.length > 0
      const running = sState.status === 'running'
      const prevSnap = sessionStore.getSnapshot()
      const nextBlank = !hasTurns && !prevSnap.promptAttempted
      if (
        prevSnap.blank !== nextBlank ||
        prevSnap.running !== running ||
        prevSnap.lastAgentError?.message !== sState.error
      ) {
        sessionStore.set({
          ...prevSnap,
          blank: nextBlank,
          running,
          updatedAt: Date.now(),
          lastAgentError: sState.error ? { message: sState.error } : undefined,
        })
        syncSessionIntoCatalog(sessionId, { blank: nextBlank, running, updatedAt: Date.now() })
      }
      const nextEvents = projectSolarisEvents(sState, eventSourceStore.getSnapshot().revision ?? 0)
      eventSourceStore.set(nextEvents)

      const pendingInteraction = sState.interactions.find(i => i.status === 'pending')
      const currentStatusMap = sessionStatusStore.getSnapshot()
      const hadPending = currentStatusMap.get(rawId)?.pendingInteraction
      if (pendingInteraction !== hadPending) {
        const nextMap = new Map(currentStatusMap)
        if (pendingInteraction) nextMap.set(rawId, { pendingInteraction })
        else nextMap.delete(rawId)
        sessionStatusStore.set(nextMap)
      }
    }
    record.unsubscribeSolaris = sStore.subscribe(syncFromSolaris)
    bindingVersionStore.set(v => v + 1)

    return record
  }

  const submitSessionInput = async (rawId: string) => {
    const record = ensureSessionRecord(rawId)
    const currentInput = record.inputStore.getSnapshot()
    const text = currentInput.draft.trim()
    if (!text) return
    if (record.blockStore.getSnapshot()?.reason) return

    record.inputStore.set(prev => ({
      ...prev,
      draft: '',
      draftRev: prev.draftRev + 1,
      attachmentIds: [],
      attachments: [],
      occurrences: [],
    }))
    record.sessionStore.set(prev => ({
      ...prev,
      blank: false,
      promptAttempted: true,
      running: true,
      updatedAt: Date.now(),
    }))
    syncSessionIntoCatalog(record.sessionId, { blank: false, running: true, updatedAt: Date.now() })

    const model = selectedModelStore.getSnapshot() || undefined
    const effort = effortStore.getSnapshot()
    const permissionMode = permissionModeStore.getSnapshot()
    try {
      await solarisSessionStore.openSession(rawId)
      await solarisSessionStore.sendMessage(rawId, text, {
        type: 'submit',
        ...(model ? { model } : {}),
        effort,
        permissionMode,
      })
    } catch (error) {
      record.sessionStore.set(prev => ({
        ...prev,
        running: false,
        promptError: { op: 'send', error: { code: 'teloa/send-failed', message: (error as Error).message } },
      }))
    }
  }

  const inputFacadeCache = new Map<string, ReturnType<ConversationController['input']['for']>>()

  const conversationController: ConversationController = {
    input: {
      for(scopeOrCtx: any) {
        const rawId =
          typeof scopeOrCtx === 'string'
            ? scopeOrCtx
            : typeof scopeOrCtx?.sessionId === 'string'
              ? scopeOrCtx.sessionId
              : activeSessionIdStore.getSnapshot() ?? 'default'
        const cached = inputFacadeCache.get(rawId)
        if (cached) return cached
        const record = ensureSessionRecord(rawId)
        const facade = {
          state: record.inputStore,
          setDraft(text: string) {
            record.inputStore.set(prev => ({
              ...prev,
              draft: text,
              draftRev: prev.draftRev + 1,
            }))
          },
          submit() {
            void submitSessionInput(rawId)
          },
          focus() {
            record.focusHandler?.()
          },
          addAttachments(ids: readonly DraftAttachmentId[]) {
            const added = ids
              .map(id => draftAttachments.get(id))
              .filter((row): row is ComposerAttachment => row !== undefined)
            record.inputStore.set(prev => ({
              ...prev,
              attachmentIds: [...prev.attachmentIds, ...ids],
              attachments: [...(prev.attachments ?? []), ...added],
            }))
            return true
          },
          notify(_level: string, _message: string) {},
        }
        inputFacadeCache.set(rawId, facade)
        return facade
      },
      requestDraftInitialization() {
        return () => {}
      },
    },
    blocks: {
      storeFor(sessionId) {
        return ensureSessionRecord(String(sessionId)).blockStore
      },
      set(sessionId, value) {
        ensureSessionRecord(String(sessionId)).blockStore.set(value)
      },
    },
    createDrafts(_sessionId, files) {
      return files.map(file => {
        const id = brandString<DraftAttachmentId>(crypto.randomUUID())
        const att: ComposerAttachment = {
          id,
          attachmentId: id,
          kind: file.type.startsWith('image/') ? 'image' : 'file',
          file,
          name: file.name,
          filename: file.name,
          mimeType: file.type,
          mediaType: file.type,
          size: file.size,
        }
        draftAttachments.set(id, att)
        return att
      })
    },
    resolveDraftAttachments(ids) {
      return ids
        .map(id => draftAttachments.get(id))
        .filter((row): row is ComposerAttachment => row !== undefined)
    },
    releaseDraftAttachments(rows) {
      for (const row of rows) {
        const id = typeof row === 'string' ? row : row?.id
        if (typeof id === 'string') draftAttachments.delete(id)
      }
    },
  }

  const uiConversation: UiConversation = {
    async imageUrl(_sessionId, attachment) {
      if (typeof attachment?.url === 'string') return attachment.url
      const cached = draftAttachments.get(String(attachment?.attachmentId ?? ''))
      if (cached?.file) return URL.createObjectURL(cached.file)
      return ''
    },
    userText: {
      register() {
        return () => {}
      },
    },
  }

  const openSession = async (rawSessionId: SessionId | string) => {
    const id = String(rawSessionId)
    const record = ensureSessionRecord(id)
    currentAdapterStore.set({ key: id })
    activeSessionIdStore.set(record.sessionId)
    sidebarRightMountedStore.set(id)
    await solarisSessionStore.openSession(id).catch(() => {})
  }

  const makeReference = (rawId: string): SessionReference => {
    const record = ensureSessionRecord(rawId)
    const ready = solarisSessionStore
      .openSession(rawId)
      .catch(() => {})
      .then(() => record.binding)
    return {
      sessionId: record.sessionId,
      binding: record.binding,
      ready,
      release() {},
      dispose() {},
    }
  }

  const sessionsService: ISessions = {
    list: sessionsListStore,
    binding(sessionId) {
      const id = typeof sessionId === 'string' ? sessionId : (sessionId as any)?.childSessionId
      if (!id) return undefined
      return ensureSessionRecord(String(id)).binding
    },
    scope(sessionId) {
      return ensureSessionRecord(String(sessionId)).scope
    },
    subagentAddress() {
      return undefined
    },
    async refresh() {
      const res = await api.listSessions().catch(() => ({ sessions: [] }))
      for (const s of res.sessions ?? []) {
        ensureSessionRecord(s.sessionId, s.title)
      }
    },
    async refreshProjections() {},
    async create(input?: { sessionId?: string; workspaceId?: WorkspaceId }) {
      const created = await api.createSession({
        ...(input?.sessionId ? { sessionId: input.sessionId } : {}),
        metadata: { title: '通用工作会话' },
      })
      const id = created.sessionId
      ensureSessionRecord(id, '通用工作会话')
      await solarisSessionStore.openSession(id).catch(() => {})
      return brandString<SessionId>(id)
    },
    retain(sessionId) {
      const id = typeof sessionId === 'string' ? sessionId : (sessionId as any)?.childSessionId
      return makeReference(String(id))
    },
    acquire(sessionId) {
      const id = typeof sessionId === 'string' ? sessionId : (sessionId as any)?.childSessionId
      return makeReference(String(id))
    },
    async using(sessionId, _options, fn) {
      const id = typeof sessionId === 'string' ? sessionId : (sessionId as any)?.childSessionId
      const ref = makeReference(String(id))
      try {
        return await fn(ref)
      } finally {
        ref.release()
      }
    },
    open(sessionId) {
      const id = typeof sessionId === 'string' ? sessionId : (sessionId as any)?.childSessionId
      return openSession(String(id))
    },
  }

  const uiSession: UiSession = {
    adapter: { current: currentAdapterStore },
    activeSessionId: activeSessionIdStore,
    mainSession: activeSessionIdStore,
    sessionStatus: sessionStatusStore,
  }

  const uiWorkspace = {
    openSession,
  }

  const workspacesService: IWorkspaces = {
    list: workspacesListStore,
    async create(input) {
      const id = brandString<WorkspaceId>(crypto.randomUUID())
      const next: WorkspaceView = {
        id,
        workspaceId: id,
        title: input.path.split('/').filter(Boolean).pop() || input.path,
        cwd: input.path,
        path: input.path,
        sessionIds: [],
      }
      workspacesListStore.set(prev => ({ ...prev, items: [...prev.items, next] }))
      return { ok: true, value: next }
    },
    async rename(id, title) {
      workspacesListStore.set(prev => ({
        ...prev,
        items: prev.items.map(item => (item.workspaceId === id ? { ...item, title } : item)),
      }))
      return { ok: true, value: { workspaceId: id, title } }
    },
    async delete(id) {
      workspacesListStore.set(prev => ({
        ...prev,
        items: prev.items.filter(item => item.workspaceId !== id),
      }))
      return { ok: true, value: {} }
    },
    async insertBefore() {
      return { ok: true, value: {} }
    },
    async insertSessionBefore() {
      return { ok: true, value: {} }
    },
    async archiveSession(id) {
      workspacesListStore.set(prev => ({
        ...prev,
        archivedSessionIds: prev.archivedSessionIds.includes(id)
          ? prev.archivedSessionIds
          : [...prev.archivedSessionIds, id],
      }))
      return { ok: true, value: {} }
    },
    async unarchiveSession(id) {
      workspacesListStore.set(prev => ({
        ...prev,
        archivedSessionIds: prev.archivedSessionIds.filter(row => row !== id),
      }))
      return { ok: true, value: {} }
    },
  }

  // ---- Sidebar Right & Tabs ----
  const registeredRightTabs = new Map<string, SidebarRightTabDefinition>()
  const closeHandlers = new Map<string, Set<(sessionId: string, tab: { kind: string; id?: TabId }) => void>>()
  const sidebarRightMountedStore = createSnapshotStore<string | undefined>(undefined)
  let rightTabCounter = 1

  type RightbarState = Readonly<{
    expanded: boolean
    tabsBySession: Readonly<Record<string, readonly RightTabEntry[]>>
    activeBySession: Readonly<Record<string, TabId | undefined>>
  }>
  const rightbarStore = createSnapshotStore<RightbarState>({
    expanded: false,
    tabsBySession: {},
    activeBySession: {},
  })

  const openRightTabIn = (
    targetSessionId: string,
    kind: string,
    opts?: { params?: unknown; address?: string; replaceTab?: TabId; title?: string },
  ) => {
    const def = registeredRightTabs.get(kind)
    const defId = def?.id ?? kind
    const title = opts?.title ?? (def ? def.title(opts?.address ?? opts?.params) : kind)
    const prev = rightbarStore.getSnapshot()
    let list = [...(prev.tabsBySession[targetSessionId] ?? [])]

    if (opts?.replaceTab) {
      const old = list.find(t => t.id === opts.replaceTab)
      if (old) {
        const handlers = closeHandlers.get(old.kind)
        if (handlers) {
          for (const h of handlers) h(targetSessionId, { kind: old.kind, id: old.id })
        }
        list = list.filter(t => t.id !== old.id)
      }
    }

    const existing = list.find(t => t.kind === kind && (opts?.address ? t.address === opts.address : true))
    let activeId: TabId
    if (existing) {
      const updated: RightTabEntry = {
        ...existing,
        params: opts?.params ?? existing.params,
        address: opts?.address ?? existing.address,
        title,
      }
      list = list.map(t => (t.id === existing.id ? updated : t))
      activeId = existing.id
    } else {
      activeId = brandString<TabId>(`tab-${rightTabCounter++}`)
      list.push({
        id: activeId,
        kind,
        defId,
        title,
        params: opts?.params,
        address: opts?.address,
      })
    }

    rightbarStore.set({
      expanded: true,
      tabsBySession: { ...prev.tabsBySession, [targetSessionId]: list },
      activeBySession: { ...prev.activeBySession, [targetSessionId]: activeId },
    })
  }

  const closeRightTabIn = (targetSessionId: string, tabId?: TabId) => {
    const prev = rightbarStore.getSnapshot()
    const list = prev.tabsBySession[targetSessionId] ?? []
    const idToClose = tabId ?? prev.activeBySession[targetSessionId]
    if (!idToClose) {
      rightbarStore.set({ ...prev, expanded: false })
      return
    }
    const target = list.find(t => t.id === idToClose)
    if (target) {
      const handlers = closeHandlers.get(target.kind)
      if (handlers) {
        for (const h of handlers) h(targetSessionId, { kind: target.kind, id: target.id })
      }
    }
    const remaining = list.filter(t => t.id !== idToClose)
    const nextActive =
      prev.activeBySession[targetSessionId] === idToClose
        ? remaining.at(-1)?.id
        : prev.activeBySession[targetSessionId]
    rightbarStore.set({
      expanded: remaining.length > 0 ? prev.expanded : false,
      tabsBySession: { ...prev.tabsBySession, [targetSessionId]: remaining },
      activeBySession: { ...prev.activeBySession, [targetSessionId]: nextActive },
    })
  }

  const sidebarRight: ISidebarRight = {
    mounted: sidebarRightMountedStore,
    active() {
      const sid = activeSessionIdStore.getSnapshot()
      if (!sid) return undefined
      const state = rightbarStore.getSnapshot()
      const activeId = state.activeBySession[sid]
      const found = (state.tabsBySession[sid] ?? []).find(t => t.id === activeId)
      return found ? { id: found.id, kind: found.kind, params: found.params } : undefined
    },
    isExpanded: () => rightbarStore.getSnapshot().expanded,
    toggleExpanded: () => rightbarStore.set(prev => ({ ...prev, expanded: !prev.expanded })),
    openResource(address: string) {
      const sid = activeSessionIdStore.getSnapshot()
      if (!sid) return
      for (const def of registeredRightTabs.values()) {
        if (def.canOpen?.(address) || def.match?.(address)) {
          openRightTabIn(sid, def.kind, { address })
          return
        }
      }
    },
    openTab(kind: string, opts?: any) {
      const sid = activeSessionIdStore.getSnapshot()
      if (!sid) return
      openRightTabIn(sid, kind, opts)
    },
    openTabIn(sessionId: SessionId | string, kind: string, opts?: any) {
      openRightTabIn(String(sessionId), kind, opts)
    },
    replaceTab(kind: string, opts?: any) {
      const sid = activeSessionIdStore.getSnapshot()
      if (!sid) return
      openRightTabIn(sid, kind, opts)
    },
    closeTab(tabId?: TabId) {
      const sid = activeSessionIdStore.getSnapshot()
      if (sid) closeRightTabIn(sid, tabId)
    },
    close(tabId?: TabId) {
      const sid = activeSessionIdStore.getSnapshot()
      if (sid) closeRightTabIn(sid, tabId)
    },
    registerCloseHandler(kind, handler) {
      let set = closeHandlers.get(kind)
      if (!set) {
        set = new Set()
        closeHandlers.set(kind, set)
      }
      set.add(handler)
      return () => {
        set?.delete(handler)
      }
    },
  }

  const sidebarRightTabs = {
    register(def: SidebarRightTabDefinition) {
      registeredRightTabs.set(def.kind, def)
      return () => {
        if (registeredRightTabs.get(def.kind) === def) registeredRightTabs.delete(def.kind)
      }
    },
  }

  // ---- Input Triggers ----
  const triggerSources: InputTriggerSource[] = []
  const triggerMenus = new Map<
    string,
    SnapshotStore<{ open: boolean; hit: { trigger?: string } | null; groups: readonly any[] }>
  >()
  const getTriggerMenuStore = (sid: string) => {
    let store = triggerMenus.get(sid)
    if (!store) {
      store = createSnapshotStore<{ open: boolean; hit: { trigger?: string } | null; groups: readonly any[] }>({
        open: false,
        hit: null,
        groups: [],
      })
      triggerMenus.set(sid, store)
    }
    return store
  }

  const inputTriggers: InputTriggerServiceContract = {
    registerSource(source) {
      triggerSources.push(source)
      triggerSources.sort((a, b) => (a.order ?? 0) - (b.order ?? 0))
      return () => {
        const idx = triggerSources.indexOf(source)
        if (idx >= 0) triggerSources.splice(idx, 1)
      }
    },
    register(source) {
      return inputTriggers.registerSource(source)
    },
    sessionOf(scope) {
      const sid = String(scope?.sessionId ?? activeSessionIdStore.getSnapshot() ?? 'default')
      const menu = getTriggerMenuStore(sid)
      return {
        menu,
        dismiss: () => menu.set({ open: false, hit: null, groups: [] }),
      }
    },
  }

  // ---- ConfigForms & Jobs & Remote ----
  const devToolsStore = createSnapshotStore<boolean>(readStored('teloa.devTools') === 'true')
  const describeStore = createSnapshotStore<{ view?: { hasDocument?: boolean } }>({
    view: { hasDocument: false },
  })
  const formStores = new Map<string, SnapshotStore<{ value?: any }> & { set: (field: any, value: any) => Promise<boolean> }>()

  const configForms: ConfigForms = {
    developerTools: {
      enabled: devToolsStore,
      async setEnabled(next: boolean) {
        writeStored('teloa.devTools', String(next))
        devToolsStore.set(next)
      },
    },
    get<T = any>(id: string) {
      let existing = formStores.get(id)
      if (!existing) {
        const inner = createSnapshotStore<{ value?: Partial<T> }>({ value: {} })
        existing = Object.assign(inner, {
          async set(field: any, value: any) {
            inner.set(prev => ({ value: { ...(prev.value ?? {}), [field]: value } }))
            return true
          },
        })
        formStores.set(id, existing)
      }
      return existing
    },
    describe: () => ({
      getSnapshot: describeStore.getSnapshot,
      subscribe: describeStore.subscribe,
      async ensure() {},
    }),
  }

  const jobsStore = createSnapshotStore<{
    rows: Readonly<Record<string, readonly { id: string; kind: string; label: string; status: string; startedAt: number }[]>>
    observed: Record<string, { text?: string; gapBefore?: boolean; error?: any } | undefined>
  }>({ rows: {}, observed: {} })

  const jobs: IJobs = {
    list(caller) {
      const rows = jobsStore.getSnapshot().rows
      if (caller) return rows[caller] ?? []
      return Object.values(rows).flat()
    },
    state: jobsStore,
    observe: () => () => {},
  }

  const isLoopback = ['127.0.0.1', 'localhost', '[::1]'].includes(globalThis.location?.hostname ?? '127.0.0.1')
  const remote = {
    $host: { isLoopback },
    $on: () => () => {},
    pluginManager: {
      async listBundles() {
        return {
          ok: true as const,
          value: [
            {
              id: 'solaris-agent-core',
              name: 'Solaris Agent Core',
              version: SOLARIS_VERSION,
              enabled: true,
              status: 'active',
              rows: [
                { entryId: 'solaris-runtime', id: 'solaris-runtime', name: 'Solaris Agent Runtime' },
                { entryId: 'teloa-workspace-tools', id: 'teloa-workspace-tools', name: 'Workspace Tools' },
                { entryId: 'teloa-domain-tools', id: 'teloa-domain-tools', name: 'Teloa Domain Tool Groups' },
                { entryId: 'teloa-mcp-reference', id: 'teloa-mcp-reference', name: 'MCP Reference Bridge' },
              ],
            },
          ],
        }
      },
      async listPlugins() {
        return {
          ok: true as const,
          value: [
            { id: 'solaris-runtime', entryId: 'solaris-runtime', name: 'Solaris Agent Runtime', version: SOLARIS_VERSION, enabled: true, fiberPhase: 'active', status: 'active' },
            { id: 'teloa-workspace-tools', entryId: 'teloa-workspace-tools', name: 'Workspace Guard & Tools', version: SOLARIS_VERSION, enabled: true, fiberPhase: 'active', status: 'active' },
            { id: 'teloa-domain-tools', entryId: 'teloa-domain-tools', name: 'Teloa Deferred Domain Tools', version: SOLARIS_VERSION, enabled: true, fiberPhase: 'active', status: 'active' },
            { id: 'teloa-mcp-reference', entryId: 'teloa-mcp-reference', name: 'MCP Reference Server', version: SOLARIS_VERSION, enabled: true, fiberPhase: 'active', status: 'active' },
          ],
        }
      },
    },
    settings: {
      async openSettingsDocument() {
        return { ok: true as const, value: {} }
      },
      async update() {
        return { ok: true as const, value: {} }
      },
    },
    agentPresets: {
      async list() {
        return {
          ok: true as const,
          value: {
            presets: [
              { id: 'teloa-default', isDefault: true, order: 0, name: '标准工作预设', description: 'Teloa 默认多车道工作预设' },
              { id: 'teloa-employee', isDefault: false, order: 1, name: '数字同事预设', description: '带有角色记忆与授权约束的员工执行预设' },
              { id: 'teloa-task-worker', isDefault: false, order: 2, name: '任务专员预设', description: '面向结构化任务交付与产出的执行预设' },
              { id: 'teloa-subagent-research', isDefault: false, order: 3, name: '深度调研子代理', description: '侧重资料检索、证据核对与摘要整理' },
              { id: 'teloa-subagent-verifier', isDefault: false, order: 4, name: '质量复核子代理', description: '只读核验产出质量与一致性' },
            ],
          },
        }
      },
    },
  }

  // ---- Dynamic Service Registry & `ctx.inject` ----
  const services = new Map<string, unknown>([
    ['slots', slots],
    ['theme', themeService],
    ['themeSettings', themeSettingsService],
    ['locale', localeService],
    ['connection', connection],
    ['remote', remote],
    ['remote.pluginManager', remote.pluginManager],
    ['remote.agentPresets', remote.agentPresets],
    ['remote.settings', remote.settings],
    ['uiSession', uiSession],
    ['uiWorkspace', uiWorkspace],
    ['sessions', sessionsService],
    ['workspaces', workspacesService],
    ['conversation', conversationController],
    ['uiConversation', uiConversation],
    ['sidebarRight', sidebarRight],
    ['sidebarRightTabs', sidebarRightTabs],
    ['configForms', configForms],
    ['inputTriggers', inputTriggers],
    ['jobs', jobs],
    ['pluginNavigation', { openBundle: () => {} }],
  ])

  type PendingInject = {
    deps: readonly string[]
    fn: (child: Context) => (() => void) | void
    cleanup?: (() => void) | void
    active: boolean
    disposed: boolean
  }
  const pendingInjects = new Set<PendingInject>()

  const hasDep = (dep: string): boolean => {
    if (services.has(dep)) return true
    if (dep.includes('.')) {
      const [head, ...rest] = dep.split('.')
      let cur: any = services.get(head!)
      for (const seg of rest) {
        if (cur && typeof cur === 'object' && seg in cur) cur = cur[seg]
        else return false
      }
      return cur !== undefined
    }
    return false
  }

  const flushInjects = () => {
    for (const item of [...pendingInjects]) {
      if (item.disposed || item.active) continue
      if (item.deps.every(hasDep)) {
        item.active = true
        try {
          item.cleanup = item.fn(ctx)
        } catch (err) {
          console.error('[teloa-solaris] inject callback error:', err)
        }
      }
    }
  }

  const ctx: Context = {
    slots,
    theme: themeService,
    themeSettings: themeSettingsService,
    locale: localeService,
    connection,
    remote,
    uiSession,
    uiWorkspace,
    sessions: sessionsService,
    workspaces: workspacesService,
    conversation: conversationController,
    uiConversation,
    sidebarRight,
    sidebarRightTabs,
    configForms,
    inputTriggers,
    jobs,
    pluginNavigation: services.get('pluginNavigation'),
    reflect: {
      provide(name: string, value: unknown) {
        services.set(name, value)
        ;(ctx as any)[name] = value
        flushInjects()
        return () => {
          if (services.get(name) === value) {
            services.delete(name)
            delete (ctx as any)[name]
          }
        }
      },
    },
    effect(fn: () => (() => void) | void) {
      let cleanup: (() => void) | void
      try {
        cleanup = fn()
      } catch (err) {
        console.error('[teloa-solaris] effect error:', err)
      }
      const dispose = () => {
        if (typeof cleanup === 'function') {
          const run = cleanup
          cleanup = undefined
          run()
        }
      }
      disposers.push(dispose)
      return dispose
    },
    on(event: string, listener: (...args: any[]) => void) {
      let set = eventListeners.get(event)
      if (!set) {
        set = new Set()
        eventListeners.set(event, set)
      }
      set.add(listener)
      return () => {
        set?.delete(listener)
      }
    },
    inject(deps: readonly string[], fn: (child: Context) => (() => void) | void) {
      const entry: PendingInject = { deps, fn, active: false, disposed: false }
      pendingInjects.add(entry)
      flushInjects()
      const dispose = () => {
        entry.disposed = true
        pendingInjects.delete(entry)
        if (typeof entry.cleanup === 'function') {
          const run = entry.cleanup
          entry.cleanup = undefined
          run()
        }
      }
      disposers.push(dispose)
      return dispose
    },
    get<T = any>(key: string): T {
      return services.get(key) as T
    },
  }

  // ---- Bind Live Runtime Hooks into SlotRegistry ----
  const fallbackEmptyInput = makeEmptyInputState()
  const noopSubscribe = () => () => {}

  slots.bindRuntime!((slotName, entry, explicitSessionId): SlotRuntimeHooks => {
    const activeSid = useSyncExternalStore(
      activeSessionIdStore.subscribe,
      activeSessionIdStore.getSnapshot,
      activeSessionIdStore.getSnapshot,
    )
    const bindRev = useSyncExternalStore(
      bindingVersionStore.subscribe,
      bindingVersionStore.getSnapshot,
      bindingVersionStore.getSnapshot,
    )
    useSyncExternalStore(
      localeService.subscribe,
      localeService.getSnapshot,
      localeService.getSnapshot,
    )

    const effectiveSid = (explicitSessionId ? brandString<SessionId>(explicitSessionId) : activeSid) as
      | SessionId
      | undefined
    const record = effectiveSid ? sessionRecords.get(effectiveSid) : undefined
    const allowUndefinedSession = slotName === 'teloa.conversation'
    const fallbackSnap = useMemo(
      () => (effectiveSid ? makeBlankSessionSnapshot(effectiveSid) : undefined),
      [effectiveSid],
    )

    const useSession = <R = SessionSnapshot | undefined,>(selector: (state: any) => R): R => {
      const snap = useSyncExternalStore(
        record ? record.sessionStore.subscribe : noopSubscribe,
        () => (record ? record.sessionStore.getSnapshot() : allowUndefinedSession ? undefined : fallbackSnap),
        () => (record ? record.sessionStore.getSnapshot() : allowUndefinedSession ? undefined : fallbackSnap),
      )
      return selector(snap)
    }

    const useSessions = <T = SessionsListState,>(selector: (state: SessionsListState) => T): T => {
      const listState = useSyncExternalStore(
        sessionsListStore.subscribe,
        sessionsListStore.getSnapshot,
        sessionsListStore.getSnapshot,
      )
      return selector(listState)
    }

    const useInput = <R = InputState,>(selector: (state: InputState) => R): R => {
      const inputState = useSyncExternalStore(
        record ? record.inputStore.subscribe : noopSubscribe,
        () => (record ? record.inputStore.getSnapshot() : fallbackEmptyInput),
        () => (record ? record.inputStore.getSnapshot() : fallbackEmptyInput),
      )
      return selector(inputState)
    }

    const t = useMemo(() => localeService.bind(entry.locale ?? 'teloa.workbench'), [entry.locale, localeRevision])

    return {
      sessionId: effectiveSid,
      injectVersion: bindRev,
      t,
      useSession,
      useSessions,
      useInput,
    }
  })

  // ---- Native Solaris Slots Registered onto ctx.slots ----

  function SolarisNativeConversationPane({ renderSlot }: { renderSlot: Context['slots']['renderSlot'] }) {
    const activeSid = useSyncExternalStore(
      activeSessionIdStore.subscribe,
      activeSessionIdStore.getSnapshot,
      activeSessionIdStore.getSnapshot,
    )
    const sessionId = activeSid ?? brandString<SessionId>('default')
    const record = ensureSessionRecord(sessionId)
    const sStore = useMemo(() => solarisSessionStore.getStore(sessionId), [sessionId])
    const sState = useSyncExternalStore(sStore.subscribe, sStore.getSnapshot, sStore.getSnapshot)
    const sessionSnap = useSyncExternalStore(
      record.sessionStore.subscribe,
      record.sessionStore.getSnapshot,
      record.sessionStore.getSnapshot,
    )
    const inputSnap = useSyncExternalStore(
      record.inputStore.subscribe,
      record.inputStore.getSnapshot,
      record.inputStore.getSnapshot,
    )
    const blockSnap = useSyncExternalStore(
      record.blockStore.subscribe,
      record.blockStore.getSnapshot,
      record.blockStore.getSnapshot,
    )
    const modelsSnap = useSyncExternalStore(
      modelSnapshotStore.subscribe,
      modelSnapshotStore.getSnapshot,
      modelSnapshotStore.getSnapshot,
    )
    const selectedModel = useSyncExternalStore(
      selectedModelStore.subscribe,
      selectedModelStore.getSnapshot,
      selectedModelStore.getSnapshot,
    )
    const effort = useSyncExternalStore(effortStore.subscribe, effortStore.getSnapshot, effortStore.getSnapshot)
    const permissionMode = useSyncExternalStore(
      permissionModeStore.subscribe,
      permissionModeStore.getSnapshot,
      permissionModeStore.getSnapshot,
    )

    const textareaRef = useRef<HTMLTextAreaElement>(null)
    const chatBottomRef = useRef<HTMLDivElement>(null)
    const [triggerCandidates, setTriggerCandidates] = useState<
      Array<{ source: InputTriggerSource; candidate: any; queryStart: number }>
    >([])

    useEffect(() => {
      record.focusHandler = () => textareaRef.current?.focus()
      return () => {
        if (record.focusHandler) record.focusHandler = undefined
      }
    }, [record])

    useEffect(() => {
      chatBottomRef.current?.scrollIntoView({ block: 'end' })
    }, [sState.turns.length, sState.interactions.length])

    const availableModels = useMemo(
      () => (modelsSnap?.groups ?? []).flatMap(g => g.models.map(m => `${g.id}/${m.id}`)),
      [modelsSnap],
    )

    const isHero = sessionSnap.blank && sState.turns.length === 0 && !sessionSnap.promptAttempted
    const running = sState.status === 'running' || sessionSnap.running
    const blockedReason = blockSnap?.reason
    const inputFacade = conversationController.input.for(record.scope)
    const pendingInteractions = sState.interactions.filter(i => i.status === 'pending')

    // Handle @ and / trigger candidates
    useEffect(() => {
      const draft = inputSnap.draft
      const match = /(?:^|\s)([/@])([^\s]*)$/.exec(draft)
      if (!match) {
        setTriggerCandidates([])
        getTriggerMenuStore(sessionId).set({ open: false, hit: null, groups: [] })
        return
      }
      const triggerChar = match[1]!
      const query = match[2] ?? ''
      const queryStart = draft.length - query.length - 1
      const matchingSources = triggerSources.filter(s => s.trigger === triggerChar)
      if (matchingSources.length === 0) {
        setTriggerCandidates([])
        getTriggerMenuStore(sessionId).set({ open: false, hit: null, groups: [] })
        return
      }
      const abort = new AbortController()
      void Promise.all(
        matchingSources.map(async src => {
          try {
            const rows = await src.candidates(
              { sessionId },
              { query, signal: abort.signal },
            )
            return rows.slice(0, 8).map(candidate => ({ source: src, candidate, queryStart }))
          } catch {
            return []
          }
        }),
      ).then(groups => {
        if (abort.signal.aborted) return
        const flat = groups.flat()
        setTriggerCandidates(flat)
        getTriggerMenuStore(sessionId).set({
          open: flat.length > 0,
          hit: flat.length > 0 ? { trigger: triggerChar } : null,
          groups: flat.length > 0 ? [{ source: triggerChar === '/' ? 'command' : 'reference', items: flat }] : [],
        })
      })
      return () => abort.abort()
    }, [inputSnap.draft, sessionId])

    const handlePickTrigger = (item: { source: InputTriggerSource; candidate: any; queryStart: number }) => {
      const picked = item.source.onPick({ candidate: item.candidate, session: { sessionId } })
      const label =
        picked?.insert?.clipboardText ??
        picked?.insert?.text ??
        picked?.insert?.label ??
        item.candidate?.label ??
        item.candidate?.title ??
        item.candidate?.name ??
        ''
      if (label) {
        updateDraftWithText(record.inputStore, {
          text: `${label} `,
          span: { start: item.queryStart, end: record.inputStore.getSnapshot().draft.length },
        })
      }
      setTriggerCandidates([])
      getTriggerMenuStore(sessionId).set({ open: false, hit: null, groups: [] })
      textareaRef.current?.focus()
    }

    const handleKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
      if (e.key === 'Escape' && triggerCandidates.length > 0) {
        e.preventDefault()
        setTriggerCandidates([])
        getTriggerMenuStore(sessionId).set({ open: false, hit: null, groups: [] })
        return
      }
      if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
        e.preventDefault()
        if (running && inputSnap.draft.trim()) {
          const text = inputSnap.draft.trim()
          inputFacade.setDraft('')
          void solarisSessionStore.sendMessage(sessionId, text, { type: 'steer' })
        } else if (!running && inputSnap.draft.trim() && !blockedReason) {
          inputFacade.submit()
        }
      }
    }

    const composerOwner = {
      session: sessionSnap,
      input: inputSnap,
      inputActions: {
        setDraft: inputFacade.setDraft,
        submit: inputFacade.submit,
        focus: inputFacade.focus,
      },
    }

    const composerElement = (
      <div className={isHero ? css.heroComposerSeat : css.composerSeat} data-composer-seat="">
        <div className={css.composerDock}>
          {renderSlot('conversation.input.dock', composerOwner, { sessionId })}
          {renderSlot('conversation.input.rejection', composerOwner, { sessionId })}
        </div>

        <div className={css.composerCard} data-composer-card="">
          {triggerCandidates.length > 0 && (
            <div className={css.triggerMenu} role="listbox">
              {triggerCandidates.map((item, idx) => (
                <button
                  key={`${item.source.name}-${idx}`}
                  type="button"
                  role="option"
                  className={css.triggerItem}
                  onMouseDown={ev => {
                    ev.preventDefault()
                    handlePickTrigger(item)
                  }}
                >
                  <span>{item.candidate?.label ?? item.candidate?.title ?? item.candidate?.name ?? String(item.candidate)}</span>
                  {(item.candidate?.detail || item.candidate?.description) && (
                    <small>{item.candidate.detail ?? item.candidate.description}</small>
                  )}
                </button>
              ))}
            </div>
          )}

          {blockedReason && (
            <div className={css.composerBlocked} role="status">
              {blockedReason}
            </div>
          )}

          <textarea
            ref={textareaRef}
            className={css.composerTextarea}
            value={inputSnap.draft}
            disabled={Boolean(blockedReason)}
            onChange={ev => inputFacade.setDraft(ev.target.value)}
            onFocus={() => record.inputStore.set(prev => ({ ...prev, focused: true }))}
            onBlur={() => record.inputStore.set(prev => ({ ...prev, focused: false }))}
            onKeyDown={handleKeyDown}
            rows={isHero ? 3 : 2}
            placeholder={
              running
                ? '运行中：输入引导内容按 Enter 随时转向（Steer）…'
                : '交代一项工作，或输入 @ 引用员工与资料、/ 使用技能…'
            }
          />

          <div className={css.composerFooter}>
            <div className={css.composerLeft}>
              {renderSlot('conversation.input.left', composerOwner, { sessionId })}
            </div>

            <div className={css.composerRight}>
              {availableModels.length > 0 && (
                <select
                  aria-label="选择模型"
                  className={css.composerSelect}
                  value={selectedModel}
                  onChange={ev => selectedModelStore.set(ev.target.value)}
                >
                  {availableModels.map(m => (
                    <option key={m} value={m}>
                      {m}
                    </option>
                  ))}
                </select>
              )}
              <select
                aria-label="思考深度"
                className={css.composerSelect}
                value={effort}
                onChange={ev => effortStore.set(ev.target.value as 'low' | 'medium' | 'high')}
              >
                <option value="low">快速</option>
                <option value="medium">均衡</option>
                <option value="high">深度</option>
              </select>
              <select
                aria-label="执行权限"
                className={css.composerSelect}
                value={permissionMode}
                onChange={ev => permissionModeStore.set(ev.target.value as 'auto' | 'confirm' | 'readonly')}
              >
                <option value="auto">自动执行</option>
                <option value="confirm">敏感确认</option>
                <option value="readonly">只读</option>
              </select>
              {renderSlot('conversation.input.right', composerOwner, { sessionId })}
              {running ? (
                <>
                  <button
                    type="button"
                    className={css.secondaryBtn}
                    onClick={() => void solarisSessionStore.sendMessage(sessionId, '', { type: 'interrupt' })}
                    title="暂停本轮"
                  >
                    <Pause size={13} /> 暂停
                  </button>
                  <button
                    type="button"
                    className={css.secondaryBtn}
                    onClick={() => void solarisSessionStore.cancelTurn(sessionId)}
                    title="停止"
                  >
                    <Square size={12} /> 停止
                  </button>
                </>
              ) : (
                <button
                  type="button"
                  className={css.sendBtn}
                  disabled={!inputSnap.draft.trim() || Boolean(blockedReason)}
                  onClick={() => inputFacade.submit()}
                  aria-label="发送"
                >
                  <ArrowUp size={15} />
                </button>
              )}
            </div>
          </div>

          {renderSlot('conversation.input.overlay', composerOwner, { sessionId })}
        </div>
      </div>
    )

    return (
      <div
        className={css.conversationRoot}
        data-conversation-region="chat"
        data-content-phase={isHero ? 'hero' : 'chat'}
      >
        {!isHero && (
          <header className={css.sessionHeader}>
            <div className={css.headerTitle}>
              {renderSlot('conversation.session.header.title', {}, { sessionId }) || (
                <span>{sessionSnap.title || '工作会话'}</span>
              )}
            </div>
            <div className={css.headerUtilities}>
              {renderSlot('conversation.session.header.utilities', {}, { sessionId })}
            </div>
          </header>
        )}

        {isHero ? (
          <div className={css.heroStage} data-conversation-scroll="">
            <div className={css.heroBrandWrap}>
              {renderSlot('conversation.hero.brand.mark', {}, { sessionId })}
            </div>
            {composerElement}
          </div>
        ) : (
          <>
            <div className={css.chatScroll} data-conversation-scroll="" data-chat-flow="">
              <div className={css.chatInner}>
                {sState.turns.map((turn, idx) => {
                  const turnMeta = {
                    turn: idx + 1,
                    turnId: turn.turnId,
                    status: turn.status === 'running' ? 'open' : 'closed',
                    data: new Map<string, unknown>(),
                  }
                  return (
                    <article key={turn.turnId} className={css.turnBlock}>
                      {turn.userText && (
                        <div className={css.userBubbleRow}>
                          <div className={css.userBubble}>{turn.userText}</div>
                        </div>
                      )}

                      <div className={css.assistantBlock}>
                        {turn.reasoningText && (
                          <details className={css.reasoningBox} open={turn.status === 'running'}>
                            <summary>思考过程</summary>
                            <div className={css.reasoningBody}>{turn.reasoningText}</div>
                          </details>
                        )}

                        {turn.toolCalls.map(tc => {
                          const customView = slots.entries('tool.call.toolview').some(e => e.options.key === tc.name)
                          if (customView) {
                            const outText = typeof tc.output === 'string' ? tc.output : JSON.stringify(tc.output ?? '')
                            return (
                              <div key={tc.callId}>
                                {renderSlot(
                                  'tool.call.toolview',
                                  {
                                    phase: tc.status === 'running' ? 'call' : 'result',
                                    block: {
                                      kind: tc.name,
                                      name: tc.name,
                                      input: tc.args,
                                      isError: Boolean(tc.isError || tc.status === 'failed'),
                                      content: [{ type: 'text', text: outText }],
                                    },
                                    input: tc.args,
                                    output: tc.output,
                                  },
                                  { entryKey: tc.name, sessionId },
                                )}
                              </div>
                            )
                          }
                          return (
                            <details key={tc.callId} className={css.toolCard}>
                              <summary className={css.toolCardHeader}>
                                <span>{tc.name}</span>
                                <span className={css.toolBadge}>
                                  {tc.status === 'running' ? '执行中…' : tc.status === 'failed' ? '未完成' : '已完成'}
                                </span>
                              </summary>
                              {tc.output !== undefined && (
                                <pre className={css.toolOutput}>
                                  {typeof tc.output === 'string' ? tc.output : JSON.stringify(tc.output, null, 2)}
                                </pre>
                              )}
                            </details>
                          )
                        })}

                        {(turn.assistantText || turn.partialOutput) && (
                          <div className={css.assistantText}>{turn.assistantText || turn.partialOutput}</div>
                        )}

                        {turn.status === 'cancelled' && turn.partialOutput && (
                          <span className={css.partialNotice}>已停止 · 保留已生成内容</span>
                        )}

                        {turn.status === 'failed' && turn.errorMessage && (
                          <div className={css.turnError} role="alert">
                            {turn.errorMessage}
                          </div>
                        )}

                        {renderSlot(
                          'conversation.chat.turnTail',
                          { turn: turnMeta, seq: idx + 1, openFile: () => {} },
                          { sessionId },
                        )}
                      </div>
                    </article>
                  )
                })}

                {pendingInteractions.map(interaction => (
                  <SolarisInteractionCard
                    key={interaction.interactionId}
                    interaction={interaction}
                    onResolve={async (iid, resolution) => {
                      await solarisSessionStore.resolveInteraction(sessionId, iid, resolution)
                    }}
                  />
                ))}

                <div ref={chatBottomRef} />
              </div>
            </div>
            {composerElement}
          </>
        )}
      </div>
    )
  }

  function SolarisWorkbenchRightbar({ renderSlot }: { renderSlot: Context['slots']['renderSlot'] }) {
    const activeSid = useSyncExternalStore(
      activeSessionIdStore.subscribe,
      activeSessionIdStore.getSnapshot,
      activeSessionIdStore.getSnapshot,
    )
    const rbState = useSyncExternalStore(
      rightbarStore.subscribe,
      rightbarStore.getSnapshot,
      rightbarStore.getSnapshot,
    )
    const [showSolarisInspector, setShowSolarisInspector] = useState(false)

    const sessionId = activeSid ?? brandString<SessionId>('default')
    const tabs = rbState.tabsBySession[sessionId] ?? []
    const activeTabId = rbState.activeBySession[sessionId]
    const activeTab = tabs.find(t => t.id === activeTabId) ?? tabs[0]
    const sStore = useMemo(() => solarisSessionStore.getStore(sessionId), [sessionId])
    const sState = useSyncExternalStore(sStore.subscribe, sStore.getSnapshot, sStore.getSnapshot)

    if (!rbState.expanded && tabs.length === 0 && !showSolarisInspector) {
      return null
    }

    return (
      <aside className={css.rightbar} aria-label="右侧栏">
        <div className={css.rightbarTabs}>
          {tabs.map(tab => {
            const isSelected = !showSolarisInspector && activeTab?.id === tab.id
            const tabInfoHook = () => ({
              tab: {
                id: tab.id,
                kind: tab.kind,
                title: tab.title,
                navigation: { params: tab.params, address: tab.address ?? '' },
                visible: isSelected,
              },
            })
            const hasLiveTitle = slots.entries('sidebar.right.pane.tab.title').some(e => e.options.key === tab.defId)
            return (
              <div key={tab.id} style={{ display: 'inline-flex', alignItems: 'center', gap: 2 }}>
                <button
                  type="button"
                  className={css.rightbarTabBtn}
                  data-active={isSelected}
                  onClick={() => {
                    setShowSolarisInspector(false)
                    rightbarStore.set(prev => ({
                      ...prev,
                      expanded: true,
                      activeBySession: { ...prev.activeBySession, [sessionId]: tab.id },
                    }))
                  }}
                >
                  {hasLiveTitle
                    ? renderSlot('sidebar.right.pane.tab.title', { useTabInfo: tabInfoHook }, { entryKey: tab.defId, sessionId })
                    : tab.title}
                </button>
                <button
                  type="button"
                  className={css.rightbarTabClose}
                  aria-label="关闭页签"
                  onClick={() => closeRightTabIn(sessionId, tab.id)}
                >
                  <X size={12} />
                </button>
              </div>
            )
          })}
          <button
            type="button"
            className={css.rightbarTabBtn}
            data-active={showSolarisInspector}
            onClick={() => setShowSolarisInspector(v => !v)}
          >
            <Sparkles size={12} /> 运行态势
          </button>
        </div>

        <div className={css.rightbarBody}>
          {showSolarisInspector ? (
            <SolarisRightRail
              state={sState}
              onRewind={async spId => {
                await solarisSessionStore.rewind(sessionId, spId)
              }}
              onFork={async spId => {
                const forked = await solarisSessionStore.fork(sessionId, spId)
                await openSession(forked)
              }}
              onCompact={async () => {
                await solarisSessionStore.compact(sessionId)
              }}
            />
          ) : activeTab ? (
            renderSlot(
              'sidebar.right.pane.tab',
              {
                useTabInfo: () => ({
                  tab: {
                    id: activeTab.id,
                    kind: activeTab.kind,
                    title: activeTab.title,
                    navigation: { params: activeTab.params, address: activeTab.address ?? '' },
                    visible: true,
                  },
                }),
              },
              { entryKey: activeTab.defId, sessionId },
            )
          ) : null}
        </div>
      </aside>
    )
  }

  function GeneralAppearanceAndLanguage() {
    const loc = useSyncExternalStore(
      localeService.subscribe,
      localeService.getSnapshot,
      localeService.getSnapshot,
    )
    const pref = useSyncExternalStore(
      themePrefStore.subscribe,
      themePrefStore.getSnapshot,
      themePrefStore.getSnapshot,
    )
    const isZh = loc.active.startsWith('zh')
    return (
      <>
        <div className={css.settingRow}>
          <div>
            <strong>{isZh ? '界面语言' : 'Language'}</strong>
            <p>{isZh ? '切换工作台界面和系统提示的显示语言' : 'Choose the display language for Teloa'}</p>
          </div>
          <select
            aria-label={isZh ? '界面语言' : 'Language'}
            className={css.composerSelect}
            value={loc.active === 'zh-CN' ? 'zh' : loc.active}
            onChange={ev => localeService.setLocale(ev.target.value)}
          >
            <option value="zh">简体中文</option>
            <option value="zh-Hant">繁體中文</option>
            <option value="en">English</option>
          </select>
        </div>
        <div className={css.settingRow}>
          <div>
            <strong>{isZh ? '外观主题' : 'Appearance'}</strong>
            <p>{isZh ? '切换浅色、深色或跟随系统外观' : 'Switch between light, dark, or system theme'}</p>
          </div>
          <select
            aria-label={isZh ? '外观主题' : 'Appearance'}
            className={css.composerSelect}
            value={pref}
            onChange={ev => themeService.setTheme(ev.target.value as 'light' | 'dark' | 'system')}
          >
            <option value="light">{isZh ? '浅色' : 'Light'}</option>
            <option value="dark">{isZh ? '深色' : 'Dark'}</option>
            <option value="system">{isZh ? '跟随系统' : 'System'}</option>
          </select>
        </div>
      </>
    )
  }

  function SolarisModelsSection() {
    return (
      <section className={css.settingSection} aria-label="模型与服务商">
        <SolarisModelSettings api={api} />
      </section>
    )
  }

  function SolarisAgentPresetsSection() {
    const [presets, setPresets] = useState<Array<{ id: string; name?: string; description?: string; isDefault: boolean }>>([])
    useEffect(() => {
      void remote.agentPresets.list().then(res => {
        if (res.ok) setPresets(res.value.presets)
      })
    }, [])
    return (
      <section className={css.settingSection} aria-label="智能体预设">
        <header style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
          <SlidersHorizontal size={16} />
          <h2 style={{ margin: 0, fontSize: 16 }}>智能体执行预设</h2>
        </header>
        {presets.map(preset => (
          <div key={preset.id} className={css.settingCard}>
            <div className={css.settingCardHeader}>
              <strong>{preset.name ?? preset.id}</strong>
              <span className={css.statusPill}>{preset.isDefault ? '默认启用' : preset.id}</span>
            </div>
            {preset.description && (
              <p style={{ margin: 0, fontSize: 13, color: 'var(--teloa-muted)' }}>{preset.description}</p>
            )}
          </div>
        ))}
      </section>
    )
  }

  function SolarisComponentsTab() {
    const [plugins, setPlugins] = useState<Array<{ id?: string; name?: string; version?: string; status?: string }>>([])
    useEffect(() => {
      void remote.pluginManager.listPlugins().then(res => {
        if (res.ok) setPlugins(res.value)
      })
    }, [])
    return (
      <div className={css.settingSection}>
        {plugins.map(p => (
          <div key={p.id} className={css.settingCard}>
            <div className={css.settingCardHeader}>
              <strong>{p.name}</strong>
              <span className={css.statusPill}>运行中 · v{p.version}</span>
            </div>
          </div>
        ))}
      </div>
    )
  }

  function SolarisNativePluginsPanel() {
    return (
      <section className={css.settingSection} style={{ padding: 20 }}>
        <div className={css.settingCard}>
          <div className={css.settingCardHeader}>
            <strong>Solaris Agent 运行引擎</strong>
            <span className={css.statusPill}>已就绪 · v{SOLARIS_VERSION}</span>
          </div>
          <p style={{ margin: 0, fontSize: 13, color: 'var(--teloa-muted)' }}>
            内置多车道工具调度、按需工具组、安全回退点、上下文压缩及 MCP 资料桥接。
          </p>
        </div>
        <SolarisComponentsTab />
      </section>
    )
  }

  // Register core slots owned by Solaris host
  disposers.push(
    slots.register({ name: 'main', key: 'conversation', order: 0 }, SolarisNativeConversationPane),
    slots.register({ name: 'main', key: 'plugins', order: 10 }, SolarisNativePluginsPanel),
    slots.register({ name: 'rightbar', order: 0 }, SolarisWorkbenchRightbar),
    slots.register(
      { name: 'settings.general.item', id: 'solaris-appearance-language', order: -50 },
      GeneralAppearanceAndLanguage,
    ),
    slots.register(
      {
        name: 'settings.section',
        id: 'models',
        order: 20,
        label: () => (localeService.getSnapshot().active.startsWith('zh') ? '模型与服务商' : 'Models'),
      },
      SolarisModelsSection,
    ),
    slots.register(
      {
        name: 'settings.section',
        id: 'agent-presets',
        order: 50,
        label: () => (localeService.getSnapshot().active.startsWith('zh') ? '智能体预设' : 'Agent Presets'),
      },
      SolarisAgentPresetsSection,
    ),
    slots.register(
      { name: 'settings.plugins.tab', id: 'solaris-runtime-components', order: 0 },
      SolarisComponentsTab,
    ),
  )

  // Bootstrap initial models & sessions so mainSession is immediately ready for WorkbenchFrame / HomeNativeConversation
  await Promise.all([
    refreshModels(),
    sessionsService.refresh().catch(() => {}),
  ])

  const existingIds = sessionsListStore.getSnapshot().ids
  if (existingIds.length > 0) {
    await openSession(existingIds[0]!)
  } else {
    try {
      const createdId = await sessionsService.create({})
      await openSession(createdId)
    } catch {
      const fallbackId = brandString<SessionId>(crypto.randomUUID())
      ensureSessionRecord(fallbackId, '通用工作会话')
      await openSession(fallbackId)
    }
  }

  return {
    ctx,
    api,
    sessionStore: solarisSessionStore,
    dispose() {
      for (const rec of sessionRecords.values()) rec.unsubscribeSolaris?.()
      sessionRecords.clear()
      for (const fn of disposers.reverse()) {
        try {
          fn()
        } catch {
          // ignore cleanup errors
        }
      }
      solarisSessionStore.dispose()
    },
  }
}

export function SolarisHostRoot({ host }: { host: SolarisClientHost }) {
  return createElement('div', { style: { width: '100%', height: '100dvh', minHeight: 0, display: 'flex', flexDirection: 'column' } }, host.ctx.slots.renderSlot('root', {}))
}
