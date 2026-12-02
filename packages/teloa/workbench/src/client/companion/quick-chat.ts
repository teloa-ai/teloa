import {
  hasPlaceRecovery,
  placeRecoveryChanged,
  placeRecoveryKey,
} from '../conversation/place-recovery.ts'
import type {
  BackgroundRecord,
  ConversationPlace,
  DeploymentSession,
  WorkbenchNotice,
} from '@teloa/protocol'
import { observeWorkbench } from '../feeds/shared-events.ts'
import { readDraft, saveDraft } from '../conversation/drafts.ts'
import { submitAssistantText, type AssistantText } from '../conversation/submit-text.ts'
import { TeamRequestError, teamRequest } from '../teams-client.ts'
import type { AssistantMiniChatPort, AssistantMiniChatSnapshot } from './assistant-mini-chat.ts'
import { QuickHistory } from './quick-history.ts'

type Owner = Extract<DeploymentSession, { status: 'signed-in' }>
export type AssistantCompanionActivitySnapshot = {
  status: 'idle' | 'processing' | 'completed' | 'waiting' | 'stopped' | 'failed' | 'unknown'
  pose: 'standing' | 'reading' | 'celebrating'
}
const blank = (): AssistantMiniChatSnapshot => ({
  phase: 'closed',
  messages: [],
  running: false,
  waiting: false,
  hasMore: false,
  loadingOlder: false,
  olderFailed: false,
  agentFailed: false,
  draft: '',
  sending: false,
  sendFailed: false,
})

/** The companion follows only the owner's primary conversation, regardless of the current page. */
export class QuickChat implements AssistantMiniChatPort {
  private value = blank()
  private readonly listeners = new Set<() => void>()
  private readonly scope: string
  private life?: AbortController
  private feed?: ReturnType<typeof observeWorkbench>
  private view: {
    controller: AbortController
    history: QuickHistory
    reading: boolean
    again: boolean
  } | null = null
  private visible = false
  private identifying = false
  private place: ConversationPlace | null = null
  private pending: AssistantText | null = null
  private activity: AssistantCompanionActivitySnapshot = { status: 'unknown', pose: 'standing' }
  constructor(
    private readonly owner: Owner,
    private readonly sessionLost: () => void,
    private readonly environmentText: (
      reason: 'place.offline' | 'place.revoked' | 'place.noTarget' | 'place.pendingChange',
    ) => string,
  ) {
    this.scope = owner.sessionId + ':' + owner.workspace.id
  }
  getSnapshot = () => this.value
  getActivity = () => this.activity
  subscribe = (listener: () => void) => {
    this.listeners.add(listener)
    return () => {
      this.listeners.delete(listener)
    }
  }
  private update(fields: Partial<AssistantMiniChatSnapshot>) {
    this.value = { ...this.value, ...fields }
    for (const listen of this.listeners) listen()
  }
  private selectionChanged = (event: Event) => {
    const id = this.value.sessionId
    if (id && (event as CustomEvent<string>).detail === placeRecoveryKey(this.scope, id)) {
      if (hasPlaceRecovery(this.scope, id))
        this.update({ block: this.environmentText('place.pendingChange') })
      this.refresh()
    }
  }
  start() {
    if (this.life) return
    window.addEventListener(placeRecoveryChanged, this.selectionChanged)
    this.life = new AbortController()
    this.feed = observeWorkbench(this.owner, {
      snapshot: (snapshot) => {
        const mine = snapshot.conversations.find(
          (row) => row.conversationId === this.value.sessionId,
        )
        if (mine) {
          this.setActivity(mine.latestExecution?.state ?? '', false)
          this.refresh()
        }
      },
      notice: (notice) => this.notice(notice),
      refresh: () => void this.identify(),
      clear: () => this.checkAccess(),
    })
    void this.identify()
  }
  private setActivity(state: string, newEvent: boolean) {
    const status = ['queued', 'accepted', 'running'].includes(state)
      ? 'processing'
      : state === 'failed'
        ? 'failed'
        : state === 'cancelled'
          ? 'stopped'
          : state === 'needs-review'
            ? 'waiting'
            : state === 'completed' && (newEvent || this.activity.status === 'completed')
              ? 'completed'
              : 'idle'
    if (status === this.activity.status) return
    this.activity = {
      status,
      pose:
        status === 'processing' ? 'reading' : status === 'completed' ? 'celebrating' : 'standing',
    }
    this.update({ running: status === 'processing', agentFailed: status === 'failed' })
  }
  private notice(value: WorkbenchNotice) {
    if (value.type === 'text') {
      if (value.conversationId !== this.value.sessionId || !this.view) return
      this.view.history.preview(value.messageId, value.text, Boolean(value.reset))
      this.update({ messages: this.view.history.messages() })
      return
    }
    if (value.type !== 'change') return
    const change = value.change
    if (
      change.kind === 'conversationDirectoryChanged' &&
      change.editedConversationId === this.value.sessionId
    ) {
      void this.identify()
      return
    }
    if (!this.value.sessionId && change.kind === 'messageChanged') {
      void this.identify()
      return
    }
    if ('conversationId' in change && change.conversationId !== this.value.sessionId) return
    if (change.kind === 'executionChanged') this.setActivity(change.state, true)
    if (
      [
        'messageChanged',
        'executionChanged',
        'attentionChanged',
        'workChanged',
        'conversationPlaceChanged',
        'nodeAvailabilityChanged',
      ].includes(change.kind)
    )
      this.refresh()
  }
  private checkAccess() {
    this.life?.abort()
    this.life = new AbortController()
    this.identifying = false
    this.view?.controller.abort()
    this.view = null
    this.place = null
    this.pending = null
    this.feed?.watch([])
    this.activity = { status: 'unknown', pose: 'standing' }
    this.value = blank()
    this.update({ phase: this.visible ? 'checking' : 'closed' })
    void this.identify()
  }
  private async identify() {
    const signal = this.life?.signal
    if (!signal || signal.aborted || this.identifying) return
    this.identifying = true
    try {
      const signed = await teamRequest<DeploymentSession>('/api/session', 'GET', undefined, signal)
      if (
        signed.status !== 'signed-in' ||
        signed.sessionId !== this.owner.sessionId ||
        signed.workspace.id !== this.owner.workspace.id
      ) {
        if (!signal.aborted) {
          this.dispose()
          this.sessionLost()
        }
        return
      }
      let { id } = await teamRequest<{ id: string | null }>(
        '/conversations/assistant',
        'GET',
        undefined,
        signal,
      )
      if (!id && this.visible)
        ({ id } = await teamRequest<{ id: string }>('/conversations/assistant', 'POST', {}, signal))
      if (signal.aborted) return
      if (id !== (this.value.sessionId ?? null)) {
        this.view?.controller.abort()
        this.view = null
        this.place = null
        this.pending = id ? this.storedRequest(id) : null
        this.activity = { status: 'unknown', pose: 'standing' }
        this.update({
          ...blank(),
          sessionId: id ?? undefined,
          pendingText: this.pending?.text,
          draft: id ? readDraft(this.scope, id, 'quick') || this.pending?.text || '' : '',
          environment: undefined,
          block: undefined,
          contextChanged: false,
        })
        this.feed?.watch(id ? [id] : [])
      }
      if (!id) {
        this.update({ phase: this.visible ? 'missing' : 'closed' })
        return
      }
      if (this.visible && !this.view) this.loadView(id)
      else this.refresh()
    } catch (error) {
      if (!signal.aborted) this.error(error)
    } finally {
      if (!signal.aborted) this.identifying = false
    }
  }
  private error(cause: unknown, read: 'current' | 'older' = 'current') {
    if (cause instanceof TeamRequestError && [401, 403, 404].includes(cause.status)) {
      this.view?.controller.abort()
      this.view = null
      this.update({
        ...blank(),
        sessionId: undefined,
        block: undefined,
        environment: undefined,
        phase: 'unavailable',
      })
      this.feed?.watch([])
      if (cause.status === 401) this.sessionLost()
    } else if (read === 'older') this.update({ olderFailed: true })
    else this.update({ phase: cause instanceof TypeError ? 'offline' : 'unavailable' })
  }
  private loadView(id: string) {
    this.view = {
      controller: new AbortController(),
      history: new QuickHistory('/conversations/' + id + '/messages'),
      reading: false,
      again: false,
    }
    this.update({ phase: 'loading' })
    this.refresh()
  }
  open() {
    this.visible = true
    if (!this.value.sessionId) this.update({ phase: 'checking' })
    void this.identify()
  }
  close() {
    this.visible = false
    this.view?.controller.abort()
    this.view = null
    this.place = null
    this.update({
      phase: 'closed',
      messages: [],
      hasMore: false,
      loadingOlder: false,
      olderFailed: false,
      environment: undefined,
      block: undefined,
    })
  }
  dispose() {
    window.removeEventListener(placeRecoveryChanged, this.selectionChanged)
    this.life?.abort()
    delete this.life
    this.feed?.close()
    delete this.feed
    this.identifying = false
    this.close()
    this.pending = null
    this.value = blank()
    this.update({})
  }
  private refresh() {
    const view = this.view,
      id = this.value.sessionId
    if (!view || !id) return
    if (view.reading) {
      view.again = true
      return
    }
    view.reading = true
    const signal = view.controller.signal
    const read = async () => {
      do {
        view.again = false
        const [latest, place, work] = await Promise.all([
          view.history.update(signal),
          teamRequest<ConversationPlace>(
            '/conversations/' + id + '/context',
            'GET',
            undefined,
            signal,
          ),
          teamRequest<{ work: BackgroundRecord[] }>(
            '/conversations/' + id + '/work',
            'GET',
            undefined,
            signal,
          ),
        ])
        if (signal.aborted) return
        this.place = place
        const environment = place.environments.find((row) => row.id === place.environmentId)
        const reason = hasPlaceRecovery(this.scope, id)
          ? 'place.pendingChange'
          : !environment
            ? 'place.noTarget'
            : !environment.available
              ? 'place.revoked'
              : !environment.online
                ? 'place.offline'
                : null
        this.setActivity(latest?.state ?? '', false)
        this.update({
          phase: 'ready',
          messages: view.history.messages(),
          hasMore: view.history.hasEarlier,
          environment,
          block: reason ? this.environmentText(reason) : undefined,
          waiting: work.work.some((row) => row.approval === 'pending'),
        })
      } while (view.again)
    }
    void read()
      .catch((error) => {
        if (!signal.aborted) this.error(error)
      })
      .finally(() => {
        view.reading = false
      })
  }
  async loadOlder() {
    const view = this.view
    if (!view || this.value.loadingOlder || !view.history.hasEarlier) return
    const signal = view.controller.signal
    this.update({ loadingOlder: true, olderFailed: false })
    try {
      await view.history.earlier(signal)
      if (!signal.aborted)
        this.update({ messages: view.history.messages(), hasMore: view.history.hasEarlier })
    } catch (error) {
      if (!signal.aborted) this.error(error, 'older')
    } finally {
      if (!signal.aborted) this.update({ loadingOlder: false })
    }
  }
  setDraft(text: string) {
    const id = this.value.sessionId
    if (!id) return
    saveDraft(this.scope, id, 'quick', text)
    this.update({ draft: text })
  }
  private pendingKey(id: string) {
    return 'teloa:pending:' + this.scope + ':quick:' + id
  }
  private storedRequest(id: string): AssistantText | null {
    try {
      const value = JSON.parse(sessionStorage.getItem(this.pendingKey(id)) ?? 'null')
      return typeof value?.requestId === 'string' && typeof value?.text === 'string' ? value : null
    } catch {
      return null
    }
  }
  async send() {
    const { sessionId: id, draft, phase, block, sending } = this.value
    const text = draft.trim()
    if (id && hasPlaceRecovery(this.scope, id)) {
      this.update({ block: this.environmentText('place.pendingChange') })
      return false
    }
    if (
      !id ||
      !text ||
      phase !== 'ready' ||
      !this.place ||
      (block && this.pending?.text !== text) ||
      sending
    )
      return false
    const request =
      this.pending?.text === text
        ? this.pending
        : { requestId: crypto.randomUUID(), text, contextRevision: this.place.revision }
    this.pending = request
    try {
      sessionStorage.setItem(this.pendingKey(id), JSON.stringify(request))
    } catch {
      /* Retain the request in memory. */
    }
    this.update({
      sending: true,
      sendFailed: false,
      contextChanged: false,
      pendingText: request.text,
    })
    try {
      await submitAssistantText(id, request)
      if (this.value.sessionId !== id || this.pending !== request) return true
      this.pending = null
      this.update({ pendingText: undefined })
      try {
        sessionStorage.removeItem(this.pendingKey(id))
      } catch {
        /* Session storage is optional. */
      }
      if (this.value.draft.trim() === text) this.setDraft('')
      this.refresh()
      return true
    } catch (cause) {
      if (this.value.sessionId !== id || this.pending !== request) return false
      if (cause instanceof TeamRequestError && cause.message === 'conversation_archived') {
        await this.identify()
        return false
      }
      if (cause instanceof TeamRequestError && cause.message === 'context_revision_changed') {
        this.pending = null
        try {
          sessionStorage.removeItem(this.pendingKey(id))
        } catch {
          /* The unsent text stays in the draft. */
        }
        this.refresh()
        this.update({ contextChanged: true, sendFailed: false, pendingText: undefined })
        return false
      }
      if (cause instanceof TeamRequestError && [401, 403, 404].includes(cause.status))
        this.error(cause)
      else this.update({ sendFailed: true })
      return false
    } finally {
      if (this.value.sessionId === id) this.update({ sending: false })
    }
  }
  handoffDraft() {
    const { sessionId: id, draft } = this.value
    if (!draft) return 'empty' as const
    if (!id || this.pending || this.value.sending) return 'blocked' as const
    const existing = readDraft(this.scope, id, 'full')
    if (existing && existing !== draft) return 'preserved' as const
    saveDraft(this.scope, id, 'full', draft)
    this.setDraft('')
    return 'applied' as const
  }
}
