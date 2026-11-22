import { useCallback, useEffect, useRef, useState } from 'react'
import type {
  DeploymentSession,
  VisibleMessage,
  WorkbenchNotice,
  WorkbenchSubscription,
} from '@teloa/protocol'
import { SharedWorkbenchEvents } from '../feeds/shared-events.ts'

type Owner = Extract<DeploymentSession, { status: 'signed-in' }>
interface DraftRequest {
  requestId: string
  text: string
}
interface Selection {
  id: string
  cursor: string
  messages: Map<string, VisibleMessage>
  fetching: boolean
  again: boolean
}
export interface ConversationEntry {
  id: string
  title: string | null
  isPrimary: boolean
}
class ApiError extends Error {
  readonly status: number
  constructor(status: number, reason: string) {
    super(reason)
    this.status = status
  }
}
async function api<T>(url: string, body?: object): Promise<T> {
  const response = await fetch(url, {
    ...(body
      ? {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify(body),
        }
      : {}),
    cache: 'no-store',
  })
  const result = await response.json()
  if (!response.ok) throw new ApiError(response.status, result.error ?? 'request_failed')
  return result
}
function hashConversation() {
  const id = new URLSearchParams(location.hash.slice(1)).get('conversation')
  return id && /^[0-9a-f-]{36}$/i.test(id) ? id : undefined
}
export function useWorkbenchChat(owner: Owner, sessionLost: () => void) {
  const [id, setId] = useState<string>()
  const [directory, setDirectory] = useState<ConversationEntry[]>([])
  const [messages, setMessages] = useState<VisibleMessage[]>([])
  const [preview, setPreview] = useState<{ id: string; text: string }[]>([])
  const [draft, setDraft] = useState('')
  const [error, setError] = useState('')
  const [state, setState] = useState('')
  const [sending, setSending] = useState(false)
  const [attention, setAttention] = useState(0)
  const feed = useRef<SharedWorkbenchEvents>()
  const row = useRef<Selection>()
  const pending = useRef<DraftRequest>()
  const scope = owner.sessionId + ':' + owner.workspace.id
  const key = (id: string) => 'teloa:pending:' + scope + ':' + id
  const clear = useCallback(() => {
    row.current = undefined
    pending.current = undefined
    setMessages([])
    setPreview([])
    setId(undefined)
    setDirectory([])
    setDraft('')
    setAttention(0)
    setState('')
    setSending(false)
  }, [])
  const fail = (reason: unknown) => {
    if (reason instanceof ApiError && reason.status === 401) {
      clear()
      sessionLost()
    } else setError(reason instanceof Error ? reason.message : 'request_failed')
  }
  const list = async () => {
    const result = await api<{ conversations: ConversationEntry[] }>('/conversations')
    setDirectory(result.conversations)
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
          messages: VisibleMessage[]
          cursor: string
          hasMore: boolean
          latestExecution: { state: string } | null
        }>('/conversations/' + current.id + '/messages?after=' + current.cursor)
        if (row.current !== current) return
        setState(result.latestExecution?.state ?? '')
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
  const select = (next: string, remember = true) => {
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
    setPreview([])
    setError('')
    setState('')
    setSending(false)
    let carry: DraftRequest | undefined
    try {
      const stored = JSON.parse(sessionStorage.getItem(key(next)) ?? 'null')
      if (typeof stored?.text === 'string' && typeof stored.requestId === 'string') carry = stored
    } catch {
      /* Private browsing can disable storage. */
    }
    pending.current = carry
    setDraft(carry?.text ?? '')
    if (remember) history.replaceState(null, '', '#conversation=' + next)
    feed.current?.watch([next])
    void refresh()
  }
  const snapshot = (value: WorkbenchSubscription) => {
    setAttention(value.attention.pending)
    const current = row.current
    if (current) {
      const topic = value.conversations.find((item) => item.conversationId === current.id)
      if (topic) {
        setState(topic.latestExecution?.state ?? '')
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
      if (entry.kind === 'executionChanged' && entry.conversationId === row.current?.id)
        setState(entry.state)
      if (entry.kind === 'messageChanged') {
        void refresh()
        void list().catch(fail)
      }
      if (entry.kind === 'attentionChanged')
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
            select(primary.id)
            await list()
          }
        })
        .catch((reason) => {
          if (mounted) fail(reason)
        })
    }
    const shared = new SharedWorkbenchEvents(owner, {
      snapshot: (v) => {
        if (mounted) snapshot(v)
      },
      notice: (v) => {
        if (mounted) notice(v)
      },
      refresh: () => {
        if (mounted) {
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
      select(hashConversation() ?? fallback.id)
      await list()
    }
    void enter().catch((reason) => {
      if (mounted) fail(reason)
    })
    const onHash = () => {
      const next = hashConversation()
      if (next) select(next, false)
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
  const send = async (value = draft) => {
    const current = row.current,
      text = value.trim()
    if (!current || !text || sending) return false
    setError('')
    setSending(true)
    const input =
      pending.current?.text === text ? pending.current : { requestId: crypto.randomUUID(), text }
    pending.current = input
    try {
      sessionStorage.setItem(key(current.id), JSON.stringify(input))
    } catch {
      /* RAM still protects retries in this tab. */
    }
    try {
      await api('/conversations/' + current.id + '/messages', input)
      try {
        sessionStorage.removeItem(key(current.id))
      } catch {
        /* Storage may be disabled. */
      }
      if (row.current !== current) return true
      pending.current = undefined
      setDraft('')
      await refresh()
      return true
    } catch (reason) {
      if (row.current === current) fail(reason)
      return false
    } finally {
      if (row.current === current) setSending(false)
    }
  }
  const create = async () => {
    try {
      const result = await api<{ id: string }>('/conversations', {})
      select(result.id)
      await list()
    } catch (reason) {
      fail(reason)
    }
  }
  return {
    id,
    directory,
    messages,
    preview,
    draft,
    setDraft,
    sending,
    send,
    create,
    select,
    attention,
    state,
    error,
  }
}
