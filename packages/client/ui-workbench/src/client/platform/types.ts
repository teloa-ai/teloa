import type { ObservableSnapshot } from './snapshot-store.ts'
import type { SlotRegistry, Translate } from './slots.ts'
import type { Brand } from './brand.ts'

export type SessionId = Brand<string, 'SessionId'>
export type SessionSeq = Brand<number, 'SessionSeq'>
export function SessionSeq(n: number): SessionSeq {
  return n as SessionSeq
}
export type WorkspaceId = Brand<string, 'WorkspaceId'>
export type MainPanelId = Brand<string, 'MainPanelId'>
export type DraftAttachmentId = Brand<string, 'DraftAttachmentId'>
export type TabId = Brand<string, 'TabId'>

export type SessionContentBlock =
  | { type: 'text'; text: string; [key: string]: any }
  | { type: 'image'; attachment: any; [key: string]: any }
  | { type: 'other'; text?: string; [key: string]: any }

export type TurnEndReason =
  | { kind: 'completed' }
  | { kind: 'aborted'; reason?: any }
  | { kind: 'error'; error?: any }
  | { kind: string; [key: string]: any }

export type SessionEventData = {
  content: readonly SessionContentBlock[]
  message: {
    id: string
    content: readonly SessionContentBlock[]
    [key: string]: any
  }
  [key: string]: any
}

export type SessionEvent = {
  type: any
  seq: SessionSeq
  time: number
  surfaceOp?: string | { op: string; [key: string]: any } | undefined
  data: SessionEventData
  [key: string]: any
}

export type SessionEventLikeEntry =
  | { type: 'event'; event: SessionEvent; [key: string]: any }
  | { type: 'transient'; event: SessionEvent; [key: string]: any }
  | { type: 'gap'; event: SessionEvent; [key: string]: any }

export interface SessionEventSourceSnapshot {
  entries: readonly SessionEventLikeEntry[]
  hasMore: boolean
  revision?: number
  change: {
    kind?: string
    entries: readonly SessionEventLikeEntry[]
    [key: string]: any
  }
}

export interface SessionEventSource extends ObservableSnapshot<SessionEventSourceSnapshot> {}

export interface SubagentAddress {
  parentSessionId: SessionId
  childSessionId: SessionId
  mode: 'one-shot' | 'continuable' | 'external' | 'unknown'
  [key: string]: any
}

export interface SubagentCatalogEntry {
  id: SessionId
  createdAt: number
  mode: 'one-shot' | 'continuable' | 'external' | 'unknown'
  [key: string]: any
}

export interface SessionSnapshot {
  id: SessionId
  sessionId?: SessionId
  origin?: 'subagent'
  blank: boolean
  running: boolean
  removed: boolean
  updatedAt: number
  createdAt?: number
  openState: string
  cwd?: string
  title?: string
  loadingOlder: boolean
  hasMore?: boolean
  lastAgentError?: any
  promptError?: any
  awaitingFirstTurn?: boolean
  promptAttempted?: boolean
  subagent?: {
    address: SubagentAddress
    parentAvailable?: boolean
    [key: string]: any
  } | null
  pendingSubmissions: readonly any[]
  [key: string]: any
}

export interface SessionObservable extends ObservableSnapshot<SessionSnapshot> {
  sessionId: SessionId
  projections: {
    faceOf(name: string): ObservableSnapshot<any>
  }
  loadOlder(): Promise<void>
  loadThrough(seq: SessionSeq): Promise<void>
  cancel(): Promise<void>
  rename(title: string): Promise<ConnectionRpcResult<any>>
}

export interface SessionBinding {
  sessionId: SessionId
  ctx: any
  session: SessionObservable
  eventSource: SessionEventSource
  [key: string]: any
}

export interface SessionReference {
  ready: Promise<SessionBinding>
  binding: SessionBinding
  sessionId: SessionId
  release(): void
  dispose?(): void
  [Symbol.dispose]?(): void
  [key: string]: any
}

export interface SessionSummary {
  id: SessionId
  sessionId?: SessionId
  displayTitle?: string
  origin?: 'subagent'
  blank: boolean
  running: boolean
  removed?: boolean
  updatedAt: number
  createdAt?: number
  openState?: string
  cwd?: string
  title?: string
  retainedBy?: Record<string, any>
  [key: string]: any
}

export interface SessionsListState {
  phase: 'loading' | 'ready' | 'failed' | string
  byId: Record<string, SessionSummary>
  ids: readonly SessionId[]
  [key: string]: any
}

export type SessionListState = SessionsListState

export interface ISessions {
  list: ObservableSnapshot<SessionsListState>
  binding(sessionId: SessionId | SubagentAddress | string): SessionBinding | undefined
  scope(sessionId: SessionId | string): any
  subagentAddress(sessionId: SessionId | string): SubagentAddress | undefined
  refresh(): Promise<void>
  retain(
    sessionId: SessionId | SubagentAddress | string,
    options?: { source?: string; signal?: AbortSignal },
  ): SessionReference
  acquire(
    sessionId: SessionId | SubagentAddress | string,
    options?: { source?: string; signal?: AbortSignal },
  ): SessionReference
  using<T>(
    sessionId: SessionId | SubagentAddress | string,
    options: { source?: string; signal?: AbortSignal } | undefined,
    fn: (ref: SessionReference) => Promise<T>,
  ): Promise<T>
  open(sessionId: SessionId | SubagentAddress | string): Promise<void> | void
  [key: string]: any
}

export type UseSessions = <T = SessionsListState>(selector: (state: SessionsListState) => T) => T

export interface UiSession {
  adapter: any
  activeSessionId?: ObservableSnapshot<SessionId | undefined>
  mainSession?: ObservableSnapshot<SessionId | undefined>
  sessionStatus: ObservableSnapshot<ReadonlyMap<string, { pendingInteraction?: unknown; [key: string]: any }>>
  [key: string]: any
}

export interface WorkspaceView {
  id?: WorkspaceId
  workspaceId: WorkspaceId
  title: string
  cwd: string
  path: string
  sessionIds: readonly SessionId[]
  [key: string]: any
}

export interface IWorkspaces {
  list: ObservableSnapshot<{
    phase: string
    state: string
    items: readonly WorkspaceView[]
    archivedSessionIds: readonly SessionId[]
    error: { message?: string } | undefined
  }>
  create(input: { path: string }): Promise<any>
  rename(id: WorkspaceId, title: string): Promise<any>
  delete(id: WorkspaceId): Promise<any>
  insertBefore(id: WorkspaceId, before?: WorkspaceId): Promise<any>
  insertSessionBefore(...args: any[]): Promise<any>
  archiveSession(id: SessionId): Promise<any>
  unarchiveSession(id: SessionId): Promise<any>
}

export type ConnectionRpcResult<T = unknown> =
  | { ok: true; value: T; receipt?: { requestId: string } }
  | { ok: false; error: { code: string; message: string; details?: Record<string, unknown> } }

export interface ConnectionHandle {
  state: ObservableSnapshot<'connected' | 'connecting' | 'disconnected'>
  generation: ObservableSnapshot<object>
  reconnect(): void
  rpc: {
    call<T = unknown>(
      channel: string,
      endpoint: string,
      payload?: unknown,
      signal?: AbortSignal,
    ): Promise<ConnectionRpcResult<T>>
  }
}

export interface BundleInfo {
  id?: string
  name: string
  version?: string
  enabled?: boolean
  status?: string
  error?: string
  rows: Array<{ entryId?: string; id?: string; name?: string; [key: string]: any }>
  [key: string]: any
}

export interface PluginInfo {
  id?: string
  entryId: string
  name?: string
  version?: string
  enabled?: boolean
  fiberPhase?: 'active' | 'failed' | 'loading' | 'unloading' | 'inactive' | string
  status?: string
  [key: string]: any
}

export interface ClientRemote {
  $host: { isLoopback: boolean; [key: string]: any }
  $on(event: string, listener: (...args: any[]) => void): () => void
  pluginManager: {
    listBundles(): Promise<ConnectionRpcResult<BundleInfo[]>>
    listPlugins(): Promise<ConnectionRpcResult<PluginInfo[]>>
  }
  settings: {
    openSettingsDocument(): Promise<ConnectionRpcResult<unknown>>
    update(...args: any[]): Promise<ConnectionRpcResult<any>>
    [key: string]: any
  }
  agentPresets: Record<string, any>
  [key: string]: any
}

export interface ComposerAttachment {
  id: DraftAttachmentId
  kind?: string
  file: File
  attachmentId?: DraftAttachmentId
  name?: string
  filename?: string
  mimeType?: string
  mediaType?: string
  size?: number
  [key: string]: any
}

export interface InputOccurrence {
  source: string
  ref: string
  invalid?: boolean
  start?: number
  end?: number
  [key: string]: any
}

export interface InputState {
  phase: 'plain' | string
  draft: string
  draftRev: number
  focused?: boolean
  attachmentIds: readonly DraftAttachmentId[]
  attachments?: readonly ComposerAttachment[]
  occurrences: readonly InputOccurrence[]
  references?: readonly any[]
  queue: readonly any[]
  [key: string]: any
}

export interface InsertTextRequest {
  text: string
  span?: { start: number; end: number; draftRev?: number }
  [key: string]: any
}

export interface InsertReferenceRequest {
  reference?: any
  source?: string
  ref?: string
  label?: string
  appearance?: string
  clipboardText?: string
  text?: string
  span?: { start: number; end: number; draftRev?: number }
  [key: string]: any
}

export interface AssistantMessageNode {
  type?: string
  data?: any
  turnId?: string
  turn?: number
  step?: number
  messageId?: string
  seq: SessionSeq | number
  [key: string]: any
}

export interface UserTextRule<T = any> {
  id?: string
  name?: string
  kind?: string
  pattern?: RegExp
  match?: (text: string, from: number) => any
  parse?: (text: string) => T
  [key: string]: any
}

export interface UiConversation {
  imageUrl(sessionId: SessionId | string, attachment: { attachmentId: any; [key: string]: any }): Promise<string>
  userText: {
    register(rule: UserTextRule<any>): () => void
  }
  [key: string]: any
}

export interface ConversationController {
  input: {
    for(ctx: any): {
      state: ObservableSnapshot<InputState>
      addAttachments(ids: readonly DraftAttachmentId[]): boolean
      notify(level: string, message: string): void
      [key: string]: any
    }
    requestDraftInitialization(binding: any, options: any): any
  }
  blocks: {
    storeFor(sessionId: SessionId | string): ObservableSnapshot<{ readonly reason: string } | undefined>
    set(sessionId: SessionId | string, value: { readonly reason: string } | undefined): void
  }
  createDrafts(sessionId: string, files: readonly File[]): readonly ComposerAttachment[]
  resolveDraftAttachments(ids: readonly DraftAttachmentId[]): readonly ComposerAttachment[]
  releaseDraftAttachments(rows: readonly any[]): void
  [key: string]: any
}

export interface ReferenceInsert {
  source?: string
  ref: string
  type?: string
  label?: string
  appearance?: string
  clipboardText?: string
  value?: string
  text?: string
  data?: any
  [key: string]: any
}

export interface InputTriggerSource {
  id?: string
  trigger: string
  name: string
  order?: number
  showGroupTitle?: boolean
  candidates: (
    session: { sessionId: SessionId; [key: string]: any },
    context: { query: string; signal: AbortSignal; quoted?: boolean; drilled?: boolean; [key: string]: any },
  ) => Promise<readonly any[]> | readonly any[]
  onPick: (ctx: {
    candidate: any
    session: { sessionId: SessionId; [key: string]: any }
    position?: any
    [key: string]: any
  }) => { insert?: ReferenceInsert } | undefined
  codec: {
    clipboardText: (value: string) => string
    serialize: (ref: string, signal: AbortSignal) => Promise<string>
  }
  [key: string]: any
}

export interface InputTriggerServiceContract {
  register?(source: InputTriggerSource): () => void
  registerSource(source: InputTriggerSource): () => void
  sessionOf(scope: any): {
    menu: ObservableSnapshot<{ open: boolean; hit: { trigger?: string } | null; groups: readonly any[] }>
    dismiss(): void
  }
}

export interface ILayout {
  panelInfo: ObservableSnapshot<{ activePanelId: MainPanelId | null }>
  selectPanel(id: MainPanelId | null): void
  beginNavigation(): AbortSignal
  toggleSidebar(): void
  openRightbar(): void
  closeRightbar(): void
}

export type FontRole = 'text' | 'code' | 'terminal'
export type ThemePreference = 'light' | 'dark' | 'system'

export interface ThemeSnapshot {
  active: {
    id?: string
    colorScheme: 'light' | 'dark'
    tokens: Record<string, string>
  }
  fontSizes: {
    text: number
    code?: number
    terminal?: number
  }
  fontFamilies?: Partial<Record<FontRole, string>>
}

export interface ThemeSettings {
  preference: ObservableSnapshot<ThemePreference>
  setPreference(value: ThemePreference): Promise<void> | void
  [key: string]: any
}

export interface ConfigForms {
  developerTools: {
    enabled: ObservableSnapshot<boolean>
    setEnabled(next: boolean): Promise<void>
  }
  get<T = any>(id: string): ObservableSnapshot<{ value?: Partial<T> }> & {
    set(field: any, value: any): Promise<boolean>
  }
  describe(): SettingsDescribeFace
  [key: string]: any
}

export interface SettingsDescribeFace
  extends ObservableSnapshot<{ view?: { hasDocument?: boolean }; [key: string]: any }> {
  path?: string
  ensure(): Promise<void>
  [key: string]: any
}

export interface TabRecord {
  id: TabId
  kind: string
  params?: unknown
  [key: string]: any
}

export interface SidebarRightTabDefinition {
  id: string
  kind: string
  keepMounted?: boolean
  patterns?: readonly string[]
  canOpen?: (address: string) => boolean
  title: (address?: any) => string
  match?: (address: string) => boolean
  [key: string]: any
}

export interface ISidebarRight {
  active(): TabRecord | undefined
  mounted: ObservableSnapshot<string | undefined>
  isExpanded(): boolean
  toggleExpanded(): void
  openResource(address: string): void
  openTab(...args: any[]): any
  openTabIn(...args: any[]): any
  replaceTab(...args: any[]): any
  closeTab(...args: any[]): any
  close(tabId?: TabId): void
  registerCloseHandler(
    kind: string,
    handler: (sessionId: string, tab: { kind: string; id?: TabId }) => void,
  ): () => void
  [key: string]: any
}

export type ToolCallBlock =
  | { kind: string; content: readonly SessionContentBlock[]; isError?: boolean; name?: string; input?: any; [key: string]: any }
  | { content: readonly SessionContentBlock[]; isError?: boolean; name?: string; input?: any; [key: string]: any }

export interface ToolCallViewProps {
  block: ToolCallBlock
  call?: any
  result?: {
    content: readonly SessionContentBlock[]
    [key: string]: any
  }
  input?: any
  output?: any
  sessionId: SessionId
  [key: string]: any
}

export interface IJobs {
  list(caller?: string): readonly { id: string; kind: string; label: string; status: string; startedAt: number; [key: string]: any }[]
  state: ObservableSnapshot<{
    rows: Readonly<Record<string, readonly { id: string; kind: string; label: string; status: string; startedAt: number; [key: string]: any }[]>>
    observed: Record<string, { text?: string; gapBefore?: boolean; error?: any } | undefined>
    [key: string]: any
  }>
  observe(sessionId: SessionId, jobId: string): () => void
  subscribe?(listener: () => void): () => void
  [key: string]: any
}

export interface SessionReferenceSourceMap {
  [source: string]: unknown
}

export interface UserTextDataMap {
  [kind: string]: unknown
}

export interface SidebarRightTabMap {
  [kind: string]: unknown
}

export interface Events {
  [event: string]: (...args: any[]) => void
}

/** Lightweight runtime context shape replacing Cordis `Context` for internal Teloa modules. */
export interface Context {
  slots: SlotRegistry
  theme: {
    getTheme(): ThemeSnapshot
    setTheme(value: 'light' | 'dark' | 'system'): void
  }
  locale: ObservableSnapshot<{ active: string; revision: number }> & {
    resolveText(value: unknown): string
    bind(namespace: string): Translate
    addLanguage(input: { id: string; label: string; fallback: string }): () => void
    register(namespace: string, locale: string, dictionary: Readonly<Record<string, string>>): () => void
    setLocale?(locale: string): void
  }
  connection: ConnectionHandle
  remote: ClientRemote
  uiSession: UiSession
  sessions: ISessions
  workspaces: IWorkspaces
  conversation: ConversationController
  uiConversation: UiConversation
  sidebarRight: ISidebarRight
  sidebarRightTabs: { register(def: SidebarRightTabDefinition): () => void }
  configForms: ConfigForms
  inputTriggers: InputTriggerServiceContract
  jobs: IJobs
  reflect: { provide(name: string, value: unknown): () => void }
  effect(fn: () => (() => void) | void, label?: string): () => void
  on(event: string, listener: (...args: any[]) => void): () => void
  inject(deps: readonly string[], fn: (child: Context) => (() => void) | void): () => void
  get<T = any>(key: string): T
  [key: string]: any
}
