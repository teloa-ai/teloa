import { useCallback, useEffect, useRef, useState } from 'react'
import type {
  DeploymentSession,
  VisibleMessage,
  WorkbenchNotice,
  WorkbenchSubscription,
  BackgroundRecord,
  ToolIdentity,
  ConversationPlace,
} from '@teloa/protocol'
import { teamRequest, TeamRequestError as ApiError } from '../teams-client.ts'
import { submitAssistantText } from './submit-text.ts'
import { observeWorkbench } from '../feeds/shared-events.ts'
import { useBusinessRead } from '../business/read.tsx'
import { readDraft, saveDraft, useFullDraft } from './drafts.ts'

type Owner = Extract<DeploymentSession, { status: 'signed-in' }>
interface DraftRequest {
  requestId: string
  text: string
  grantId?: string
  contextRevision?: number
}
interface Selection {
  id: string
  cursor: string
  messages: Map<string, VisibleMessage>
  fetching: boolean
  again: boolean
}
function api<T>(path: string, body?: object) {
  return teamRequest<T>(path, body ? 'POST' : 'GET', body)
}
function hashConversation() {
  const id = new URLSearchParams(location.hash.slice(1)).get('conversation')
  return id && /^[0-9a-f-]{36}$/i.test(id) ? id : undefined
}
export function useWorkbenchChat(owner: Owner, sessionLost: () => void, home: boolean) {
  const [selection, setSelection] = useState<{ id?: string; generation: number }>({ generation: 0 })
  const { id } = selection
  function setId(next?: string) {
    // Resolving the initial conversation must preserve an already open directory menu.
    // Leaving an established conversation resets its side chats and other local controls.
    setSelection((previous) =>
      previous.id === next
        ? previous
        : {
            ...(next && { id: next }),
            generation: previous.generation + (previous.id ? 1 : 0),
          },
    )
  }
  const [directoryRevision, refreshDirectory] = useState(0)
  const [messages, setMessages] = useState<VisibleMessage[]>([])
  const [historyReady, setHistoryReady] = useState(false)
  const [preview, setPreview] = useState<{ id: string; text: string }[]>([])
  const [suggestion, setSuggestion] = useState<{ anchor: string; text: string }>()
  const scope = owner.sessionId + ':' + owner.workspace.id
  const [draft, setDraft] = useFullDraft(scope, id)
  const [error, setError] = useState('')
  const [state, setState] = useState(''),
    [archived, setArchived] = useState(false)
  const [fileRevision, setFileRevision] = useState(0)
  const [placeRevision, setPlaceRevision] = useState(0)
  const refreshPlace = useCallback(() => setPlaceRevision((n) => n + 1), [])
  const place = useBusinessRead<ConversationPlace>(
    id ? '/conversations/' + id + '/context' : null,
    placeRevision,
    true,
  )
  const [executionReason, setExecutionReason] = useState<string | null>(null)
  const [sending, setSending] = useState(false)
  const [attention, setAttention] = useState(0)
  const [work, setWork] = useState<BackgroundRecord[]>([])
  const [grants, setGrants] = useState<(ToolIdentity & { id: string; environmentId: string })[]>([])
  const feed = useRef<ReturnType<typeof observeWorkbench>>()
  const row = useRef<Selection>()
  const primaryId = useRef<string>()
  const atHome = useRef(home)
  atHome.current = home
  const pending = useRef<DraftRequest>()
  const key = (id: string) => 'teloa:pending:' + scope + ':' + id
  const clear = useCallback(() => {
    row.current = undefined
    primaryId.current = undefined
    pending.current = undefined
    setMessages([])
    setHistoryReady(false)
    setSuggestion(undefined)
    setPreview([])
    setId(undefined)
    refreshDirectory((n) => n + 1)
    setAttention(0)
    setWork([])
    setGrants([])
    setState('')
    setArchived(false)
    setExecutionReason(null)
    setSending(false)
  }, [])
  const fail = (reason: unknown) => {
    if (reason instanceof ApiError && reason.status === 401) {
      clear()
      sessionLost()
    } else setError(reason instanceof Error ? reason.message : 'request_failed')
  }
  const refresh = async () => {
    const current = row.current
    if (!current) return
    if (current.fetching) {
      current.again = true
      return
    }
    current.fetching = true
    try {
      do {
        current.again = false
        const result = await api<{
          archived?: boolean
          messages: VisibleMessage[]
          cursor: string
          hasMore: boolean
          suggestions?: string[]
          suggestionAnchor?: string
          latestExecution: { state: string; reason: string | null } | null
        }>('/conversations/' + current.id + '/messages?after=' + current.cursor)
        if (row.current !== current) return
        setHistoryReady(true)
        setArchived(Boolean(result.archived))
        setState(result.latestExecution?.state ?? '')
        setExecutionReason(result.latestExecution?.reason ?? null)
        const next = result.suggestions?.[0]
        setSuggestion(
          next && result.suggestionAnchor
            ? { text: next, anchor: result.suggestionAnchor }
            : undefined,
        )
        for (const msg of result.messages) current.messages.set(msg.id, msg)
        current.cursor = result.cursor
        if (result.messages.length) {
          setMessages([...current.messages.values()])
          setPreview((prev) => prev.filter((item) => !current.messages.has(item.id)))
        }
        if (result.hasMore) current.again = true
      } while (current.again)
    } catch (reason) {
      if (row.current === current) {
        if (reason instanceof ApiError && (reason.status === 403 || reason.status === 404)) clear()
        fail(reason)
      }
    } finally {
      current.fetching = false
    }
  }
  const refreshWork = async () => {
    const selection = row.current
    if (!selection) return
    const [records, available] = await Promise.all([
      api<{ work: BackgroundRecord[] }>('/conversations/' + selection.id + '/work'),
      api<{ grants: (ToolIdentity & { id: string; environmentId: string })[] }>('/api/tool-grants'),
    ])
    if (row.current === selection) {
      setWork(records.work)
      setGrants(available.grants)
    }
  }
  const decide = async (item: BackgroundRecord, decision: 'approved' | 'rejected') => {
    try {
      await api('/api/approvals/' + item.approvalId + '/decisions', {
        decision,
        digest: item.digest,
      })
      await refreshWork()
    } catch (reason) {
      fail(reason)
      throw reason
    }
  }
  const select = (next: string, remember = true) => {
    if (remember && hashConversation() !== next)
      history.replaceState(null, '', '#conversation=' + next)
    if (row.current?.id === next) return
    const current = {
      id: next,
      cursor: '0',
      messages: new Map<string, VisibleMessage>(),
      fetching: false,
      again: false,
    }
    row.current = current
    setId(next)
    setMessages([])
    setHistoryReady(false)
    setSuggestion(undefined)
    setPreview([])
    setWork([])
    setError('')
    setState('')
    setArchived(false)
    setExecutionReason(null)
    setSending(false)
    let carry: DraftRequest | undefined
    try {
      const stored = JSON.parse(sessionStorage.getItem(key(next)) ?? 'null')
      if (typeof stored?.text === 'string' && typeof stored.requestId === 'string') carry = stored
    } catch {
      /* Private browsing can disable storage. */
    }
    pending.current = carry
    if (carry && !readDraft(scope, next, 'full')) saveDraft(scope, next, 'full', carry.text)
    feed.current?.watch([next])
    void refresh()
    void refreshWork().catch(fail)
  }
  const snapshot = (value: WorkbenchSubscription) => {
    setFileRevision((n) => n + 1)
    refreshPlace()
    setAttention(value.attention.pending)
    const current = row.current
    if (current) {
      void refreshWork().catch(fail)
      const topic = value.conversations.find((item) => item.conversationId === current.id)
      if (topic) {
        setState(topic.latestExecution?.state ?? '')
        setExecutionReason(topic.latestExecution?.reason ?? null)
        void refresh()
      }
    }
  }
  const notice = (value: WorkbenchNotice) => {
    if (
      value.type === 'text' &&
      value.conversationId === row.current?.id &&
      !row.current.messages.has(value.messageId)
    ) {
      setPreview((prev) => {
        const prior = prev.find((item) => item.id === value.messageId)
        const updated = {
          id: value.messageId,
          text: (value.reset ? '' : (prior?.text ?? '')) + value.text,
        }
        return [...prev.filter((item) => item.id !== updated.id), updated]
      })
    } else if (value.type === 'change') {
      const entry = value.change
      if (
        entry.kind === 'nodeAvailabilityChanged' ||
        entry.kind === 'projectChanged' ||
        entry.kind === 'workChanged' ||
        (entry.kind === 'conversationPlaceChanged' && entry.conversationId === row.current?.id)
      )
        refreshPlace()
      if (entry.kind === 'conversationFilesChanged' && entry.conversationId === row.current?.id)
        setFileRevision((n) => n + 1)
      if (entry.kind === 'executionChanged' && entry.conversationId === row.current?.id) {
        setExecutionReason(null)
        setState(entry.state)
        if (entry.state === 'failed' || entry.state === 'queued') void refresh()
      }
      if (
        entry.kind === 'attentionChanged' ||
        (entry.kind === 'executionChanged' && entry.conversationId === row.current?.id)
      )
        void refreshWork().catch(fail)
      if (entry.kind === 'conversationDirectoryChanged') {
        refreshDirectory((n) => n + 1)
        if (entry.editedConversationId === row.current?.id && entry.editedConversationId)
          void refresh()
      }
      if (entry.kind === 'modelSettingsChanged') {
        setSuggestion(undefined)
        void refresh()
      }
      if (
        entry.kind === 'messageChanged' ||
        (entry.kind === 'conversationAssistanceChanged' && entry.conversationId === row.current?.id)
      ) {
        void refresh()
        refreshDirectory((n) => n + 1)
      }
      if (entry.kind === 'attentionChanged' || entry.kind === 'workChanged')
        void api<{ pending: number }>('/workbench/attention')
          .then((x) => setAttention(x.pending))
          .catch(fail)
    }
  }
  useEffect(() => {
    let mounted = true
    const rescope = () => {
      if (!mounted) return
      clear()
      void api<DeploymentSession>('/api/session')
        .then(async (state) => {
          if (!mounted) return
          if (state.status !== 'signed-in' || state.sessionId !== owner.sessionId) {
            sessionLost()
            return
          }
          const primary = await api<{ id: string }>('/conversations/assistant', {})
          if (mounted) {
            primaryId.current = primary.id
            select(
              atHome.current ? primary.id : (hashConversation() ?? primary.id),
              !atHome.current,
            )
            refreshDirectory((n) => n + 1)
          }
        })
        .catch((reason) => {
          if (mounted) fail(reason)
        })
    }
    const shared = observeWorkbench(owner, {
      snapshot: (v) => {
        if (mounted) snapshot(v)
      },
      notice: (v) => {
        if (mounted) notice(v)
      },
      refresh: () => {
        if (mounted) {
          refreshPlace()
          setFileRevision((n) => n + 1)
          void refresh()
          void api<{ pending: number }>('/workbench/attention')
            .then((value) => {
              if (mounted) setAttention(value.pending)
            })
            .catch((reason) => {
              if (mounted) fail(reason)
            })
        }
      },
      clear: rescope,
    })
    feed.current = shared
    async function enter() {
      const fallback = await api<{ id: string }>('/conversations/assistant', {})
      if (!mounted) return
      primaryId.current = fallback.id
      const linked = hashConversation()
      // The user may already have opened a record while the primary conversation was loading.
      select(
        atHome.current ? fallback.id : (linked ?? fallback.id),
        !atHome.current && (!location.hash || location.hash === '#assistant' || Boolean(linked)),
      )
      refreshDirectory((n) => n + 1)
    }
    void enter().catch((reason) => {
      if (mounted) fail(reason)
    })
    const onHash = () => {
      const next = hashConversation()
      if (next) {
        select(next, false)
        refreshDirectory((n) => n + 1)
      } else if (location.hash === '#assistant' && primaryId.current) select(primaryId.current)
    }
    window.addEventListener('hashchange', onHash)
    return () => {
      mounted = false
      row.current = undefined
      shared.close()
      feed.current = undefined
      window.removeEventListener('hashchange', onHash)
    }
  }, [scope])
  useEffect(() => {
    if (home && primaryId.current) select(primaryId.current, false)
  }, [home])
  const send = async (value = draft, grantId?: string) => {
    const current = row.current,
      text = value.trim()
    if (!current || !text || sending || archived) return false
    setError('')
    setSending(true)
    const input =
      pending.current?.text === text && pending.current.grantId === grantId
        ? pending.current
        : {
            requestId: crypto.randomUUID(),
            text,
            ...(grantId ? { grantId } : {}),
            ...(place.data ? { contextRevision: place.data.revision } : {}),
          }
    pending.current = input
    try {
      sessionStorage.setItem(key(current.id), JSON.stringify(input))
    } catch {
      /* RAM still protects retries in this tab. */
    }
    try {
      if (grantId) {
        await api('/conversations/' + current.id + '/work', {
          requestId: input.requestId,
          grantId,
          ...(input.contextRevision !== undefined
            ? { contextRevision: input.contextRevision }
            : {}),
          title: text.slice(0, 256),
          parameters: { text },
        })
        await refreshWork()
      } else
        await submitAssistantText(current.id, {
          requestId: input.requestId,
          text,
          ...(input.contextRevision !== undefined
            ? { contextRevision: input.contextRevision }
            : {}),
        })
      try {
        sessionStorage.removeItem(key(current.id))
      } catch {
        /* Storage may be disabled. */
      }
      if (row.current !== current) return true
      pending.current = undefined
      if (readDraft(scope, current.id, 'full').trim() === text)
        saveDraft(scope, current.id, 'full', '')
      await refresh()
      return true
    } catch (reason) {
      if (row.current === current) {
        if (reason instanceof ApiError && reason.message === 'context_revision_changed') {
          pending.current = undefined
          try {
            sessionStorage.removeItem(key(current.id))
          } catch {
            /* The draft remains in this tab. */
          }
          refreshPlace()
        }
        fail(reason)
      }
      return false
    } finally {
      if (row.current === current) setSending(false)
    }
  }
  return {
    id,
    generation: selection.generation,
    directoryRevision,
    archived,
    workRevision: placeRevision,
    suggestion,
    historyReady,
    messages,
    fileRevision,
    place,
    refreshPlace,
    owner,
    preview,
    draft,
    setDraft,
    sending,
    send,
    select,
    attention,
    work,
    grants,
    decide,
    state,
    executionReason,
    error,
  }
}
