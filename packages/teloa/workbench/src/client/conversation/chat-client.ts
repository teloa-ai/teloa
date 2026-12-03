import { useCallback, useEffect, useRef, useState } from 'react'
import type {
  DeploymentSession,
  VisibleMessage,
  WorkbenchNotice,
  WorkbenchSubscription,
  BackgroundRecord,
  ToolIdentity,
  ConversationStopTarget,
  ConversationComposerState,
  ConversationStopReceipt,
  AssistantMode,
  AssistantModeState,
  ApplicationConnectionChoice,
} from '@teloa/protocol'
import { teamRequest, TeamRequestError as ApiError } from '../teams-client.ts'
import { conversationIdFromHash } from '../route-query.ts'
import { checkSubmittedMessage, PromptRejection, submitAssistantText } from './submit-text.ts'
import { observeWorkbench } from '../feeds/shared-events.ts'
import { useConversationPlace } from './use-conversation-place.ts'
import { forgetSentFiles } from './attachments/draft-files.ts'
import { useMessageFiles } from './attachments/use-message-files.ts'
import { draftTaskIds, readDraft, saveDraft, saveDraftTaskIds, useFullDraft } from './drafts.ts'

type Owner = Extract<DeploymentSession, { status: 'signed-in' }>
interface DraftRequest {
  requestId: string
  text: string
  grantId?: string
  fileRequestIds?: string[]
  taskDraftIds?: string[]
  reviewFiles?: true
  applicationConnections?: ApplicationConnectionChoice[]
  fileNames?: { id: string; name: string }[]
  contextRevision?: number
  expectedAssistantMode?: AssistantMode
}
interface Selection {
  reads: AbortController
  id: string
  latestExecutionId?: string | undefined
  cursor: string
  messages: Map<string, VisibleMessage>
  fetching: boolean
  again: boolean
}
function api<T>(path: string, body?: object) {
  return teamRequest<T>(path, body ? 'POST' : 'GET', body)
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
  const [homeHistory, setHomeHistory] =
    useState<Pick<ConversationComposerState, 'hasMessages' | 'failedInput'>>()
  const [preview, setPreview] = useState<{ id: string; executionId: string; text: string }[]>([])
  const [stopTarget, setStopTarget] = useState<ConversationStopTarget>()
  const [stopping, setStopping] = useState<string>()
  const [suggestion, setSuggestion] = useState<{ anchor: string; text: string }>()
  const scope = owner.sessionId + ':' + owner.workspace.id
  const [applicationConnections, setApplicationConnections] = useState<
    ApplicationConnectionChoice[]
  >([])
  const [draft, setDraft] = useFullDraft(scope, id)
  const [error, setError] = useState('')
  const [promptRejection, setPromptRejection] = useState<{ reason: string; serial: number }>()
  const rejectionSequence = useRef(0)
  const [state, setState] = useState(''),
    [archived, setArchived] = useState(false)
  const [fileRevision, setFileRevision] = useState(0)
  const [turnOutcomeRevision, setTurnOutcomeRevision] = useState(0)
  const [teamRevision, setTeamRevision] = useState(0)
  const [backgroundRevision, setBackgroundRevision] = useState(0)
  const [toolRevision, setToolRevision] = useState({ history: 0, latest: 0 })
  const [latestExecution, setLatestExecution] = useState<string>()
  const {
    place,
    bindingFailure,
    retryBinding,
    revision: placeRevision,
    refresh: refreshPlace,
    poll: pollPlace,
    request: placeRequest,
    updating: updatingPlace,
    changing: changingPlace,
  } = useConversationPlace(id, scope)
  const [modeReceipt, setModeReceipt] = useState<{
    id: string
    scope: string
    state: AssistantModeState
  }>()
  const [modeWrite, setModeWrite] = useState<string>()
  const modeWriteRef = useRef<string | undefined>(undefined)
  const publishedMode = place.data?.assistantMode
  const modeState =
    publishedMode &&
    modeReceipt &&
    modeReceipt.id === id &&
    modeReceipt.scope === scope &&
    modeReceipt.state.revision > publishedMode.revision
      ? { ...modeReceipt.state, locked: publishedMode.locked || modeReceipt.state.locked }
      : publishedMode
  async function chooseMode(mode: AssistantMode) {
    const current = row.current
    if (!current || !modeState || modeState.locked || modeWriteRef.current === current.id)
      return 'assistant_mode_locked'
    modeWriteRef.current = current.id
    setModeWrite(current.id)
    try {
      const state = await teamRequest<AssistantModeState>(
        '/conversations/' + current.id + '/assistant-mode',
        'PUT',
        { mode, expectedRevision: modeState.revision },
      )
      if (row.current === current) {
        // An unlocked receipt proves this conversation has accepted no message yet.
        if (
          !state.locked &&
          state.mode !== modeState.mode &&
          pending.current?.expectedAssistantMode &&
          pending.current.expectedAssistantMode !== state.mode
        ) {
          pending.current = undefined
          try {
            sessionStorage.removeItem(key(current.id))
          } catch {
            /* The draft stays available in this tab. */
          }
        }
        setModeReceipt({ id: current.id, scope, state })
        refreshPlace()
      }
      return undefined
    } catch (err) {
      if (row.current === current) refreshPlace()
      return err instanceof ApiError ? err.message : 'request_status_unknown'
    } finally {
      if (modeWriteRef.current === current.id) {
        modeWriteRef.current = undefined
        setModeWrite(undefined)
      }
    }
  }
  const [executionReason, setExecutionReason] = useState<string | null>(null)
  const [sending, setSending] = useState(false)
  const [work, setWork] = useState<BackgroundRecord[]>([])
  const latestWorkRead = useRef<{ selection: Selection }>()
  const [grants, setGrants] = useState<(ToolIdentity & { id: string; environmentId: string })[]>([])
  const feed = useRef<ReturnType<typeof observeWorkbench>>()
  const row = useRef<Selection>()
  const unavailable = useRef<string>()
  const primaryId = useRef<string>()
  const pending = useRef<DraftRequest>()
  const checkingText = useRef<DraftRequest>()
  const [textReceipt, setTextReceipt] = useState<'unconfirmed' | 'checking' | 'missing'>()
  const [fileReview, setFileReview] = useState<{
    requestId: string
    files: { id: string; name: string }[]
    state: 'changed' | 'checking' | 'missing'
  } | null>(null)
  const key = (id: string) => 'teloa:pending:' + scope + ':' + id
  const clear = useCallback(() => {
    row.current?.reads.abort()
    row.current = undefined
    primaryId.current = undefined
    pending.current = undefined
    setApplicationConnections([])
    setPromptRejection(undefined)
    setStopTarget(undefined)
    setStopping(undefined)
    setMessages([])
    setHistoryReady(false)
    setHomeHistory(undefined)
    setSuggestion(undefined)
    setPreview([])
    setId(undefined)
    setLatestExecution(undefined)
    refreshDirectory((n) => n + 1)
    setWork([])
    setGrants([])
    setState('')
    setArchived(false)
    setExecutionReason(null)
    setFileReview(null)
    setTextReceipt(undefined)
    setSending(false)
  }, [])
  const fail = (reason: unknown) => {
    if (reason instanceof ApiError && reason.status === 401) {
      clear()
      sessionLost()
    } else setError(reason instanceof Error ? reason.message : 'request_failed')
  }
  const messageFiles = useMessageFiles(scope, id, fail)
  async function settle(conversation: string, input: DraftRequest) {
    await forgetSentFiles(scope, conversation, input.fileRequestIds ?? [])
    if (row.current?.id === conversation && pending.current?.requestId !== input.requestId) return
    try {
      const stored = JSON.parse(sessionStorage.getItem(key(conversation)) ?? 'null')
      if (stored && stored.requestId !== input.requestId) return
      sessionStorage.removeItem(key(conversation))
    } catch {
      /* The in-memory receipt still applies in this tab. */
    }
    if (readDraft(scope, conversation, 'full').trim() === input.text) {
      saveDraft(scope, conversation, 'full', '')
      saveDraftTaskIds(scope, conversation, [])
    }
    if (row.current?.id === conversation) {
      pending.current = undefined
      setApplicationConnections([])
      setFileReview(null)
      setTextReceipt(undefined)
    }
  }
  async function checkTextReceipt() {
    const original = pending.current,
      current = row.current
    if (
      !current ||
      !original ||
      original.grantId ||
      original.fileRequestIds?.length ||
      checkingText.current === original
    )
      return
    checkingText.current = original
    setTextReceipt('checking')
    try {
      const result = await checkSubmittedMessage(current.id, original)
      if (row.current !== current || pending.current !== original) return
      if (result === 'missing') setTextReceipt('missing')
      else {
        await settle(current.id, original)
        if (row.current === current) void refresh()
      }
    } catch (reason) {
      if (row.current === current && pending.current === original) {
        setTextReceipt('unconfirmed')
        if (reason instanceof ApiError && reason.status === 401) fail(reason)
      }
    } finally {
      if (checkingText.current === original) checkingText.current = undefined
    }
  }
  async function checkFileReceipt() {
    const original = pending.current,
      current = row.current
    if (!original?.fileRequestIds || !current) return
    const review = { requestId: original.requestId, files: original.fileNames ?? [] }
    setFileReview({ ...review, state: 'checking' })
    try {
      const result = await checkSubmittedMessage(current.id, original)
      if (row.current !== current || pending.current !== original) return
      if (result === 'missing') setFileReview({ ...review, state: 'missing' })
      else await settle(current.id, original)
    } catch (reason) {
      if (row.current !== current || pending.current !== original) return
      setFileReview({ ...review, state: 'changed' })
      fail(reason)
    }
  }
  function keepCurrentDraft() {
    const current = row.current
    const original = pending.current
    if (!current || !original || original.grantId) return
    if (original.fileRequestIds?.length) {
      if (fileReview?.state !== 'missing' || original.requestId !== fileReview.requestId) return
    } else if (textReceipt !== 'missing') return
    // Keep the original id when the owner keeps exactly the same message for a later retry.
    const fileIds = messageFiles.fileDraft.snapshot().files.map((file) => file.id)
    const unchanged =
      readDraft(scope, current.id, 'full').trim() === original.text &&
      JSON.stringify(fileIds) === JSON.stringify(original.fileRequestIds ?? [])
    setFileReview(null)
    setTextReceipt(undefined)
    if (unchanged) return
    try {
      sessionStorage.removeItem(key(current.id))
    } catch {
      /* This tab still owns the draft. */
    }
    pending.current = undefined
  }
  const refresh = async () => {
    const current = row.current
    if (!current) return
    if (current.fetching) {
      current.again = true
      return
    }
    current.fetching = true
    let retry = false
    try {
      do {
        current.again = false
        const path = '/conversations/' + current.id
        const result = home
          ? await teamRequest<ConversationComposerState>(
              path + '/composer-state',
              'GET',
              undefined,
              current.reads.signal,
            )
          : await teamRequest<{
              archived?: boolean
              messages: VisibleMessage[]
              cursor: string
              hasMore: boolean
              suggestions?: string[]
              suggestionAnchor?: string
              stopTarget?: ConversationStopTarget
              latestExecution: ConversationComposerState['latestExecution']
            }>(path + '/messages?after=' + current.cursor, 'GET', undefined, current.reads.signal)
        if (row.current !== current) return
        setHistoryReady(true)
        if (result.archived && primaryId.current === current.id) {
          primaryId.current = undefined
          if (home) void selectHome(current)
        }
        current.latestExecutionId = result.latestExecution?.id
        setLatestExecution(result.latestExecution?.id)
        setArchived(Boolean(result.archived))
        setStopTarget(result.stopTarget)
        setState(result.latestExecution?.state ?? '')
        setExecutionReason(result.latestExecution?.reason ?? null)
        if (
          result.latestExecution &&
          ['failed', 'cancelled'].includes(result.latestExecution.state)
        )
          setPreview((prev) => prev.filter((p) => p.executionId !== result.latestExecution?.id))
        if ('hasMessages' in result) {
          setHomeHistory({ hasMessages: result.hasMessages, failedInput: result.failedInput })
          continue
        }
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
        const status = reason instanceof ApiError ? reason.status : undefined
        if (status === 403 || status === 404) {
          clear()
          unavailable.current = current.id
          feed.current?.watch([])
        }
        // A notice received during a failed read still calls for the next page.
        retry = current.again && status !== 401 && status !== 403 && status !== 404
        if (!retry) fail(reason)
      }
    } finally {
      current.fetching = false
    }
    if (retry) await refresh()
  }
  const refreshWork = async (trigger: 'change' | 'poll' = 'change') => {
    const selection = row.current
    if (!selection || (trigger === 'poll' && latestWorkRead.current?.selection === selection))
      return
    const read = { selection }
    latestWorkRead.current = read
    const current = () => row.current === selection && latestWorkRead.current === read
    try {
      const [records, available] = await Promise.all([
        teamRequest<{ work: BackgroundRecord[] }>(
          '/conversations/' + selection.id + '/work',
          'GET',
          undefined,
          selection.reads.signal,
        ),
        teamRequest<{ grants: (ToolIdentity & { id: string; environmentId: string })[] }>(
          '/api/tool-grants',
          'GET',
          undefined,
          selection.reads.signal,
        ),
      ])
      if (current()) {
        if (
          !Array.isArray(records.work) ||
          records.work.some((item) => item?.conversationId !== selection.id)
        ) {
          setWork([])
          throw Error('invalid_business_response')
        }
        setWork(records.work)
        setGrants(available.grants)
      }
    } catch (error) {
      if (current()) throw error
    } finally {
      if (latestWorkRead.current === read) latestWorkRead.current = undefined
    }
  }
  const stop = async (execution: string) => {
    const current = row.current
    if (
      !current ||
      stopTarget?.executionId !== execution ||
      stopTarget.requested ||
      stopping === execution
    )
      return
    setStopping(execution)
    setError('')
    try {
      const receipt = await api<ConversationStopReceipt>(
        '/conversations/' + current.id + '/executions/' + execution + '/stop',
        {},
      )
      if (receipt.executionId !== execution) throw new Error('Unconfirmed stop receipt')
      if (row.current === current && receipt.commandId)
        setStopTarget((target) =>
          target?.executionId === execution ? { ...target, requested: true } : target,
        )
    } catch (error) {
      const result = await api<{ conversationId: string; stopCommandId?: string; state: string }>(
        '/executions/' + execution,
      ).catch(() => undefined)
      if (
        row.current === current &&
        !(
          result?.conversationId === current.id &&
          (result.stopCommandId || ['completed', 'failed', 'cancelled'].includes(result.state))
        )
      )
        fail(error)
    } finally {
      if (row.current === current) {
        await refresh()
        setStopping((id) => (id === execution ? undefined : id))
      }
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
    unavailable.current = undefined
    if (remember && conversationIdFromHash() !== next)
      history.replaceState(
        location.hash === '#assistant' ? history.state : null,
        '',
        '#conversation=' + next,
      )
    if (row.current?.id === next) return
    row.current?.reads.abort()
    const current = {
      reads: new AbortController(),
      id: next,
      cursor: '0',
      messages: new Map<string, VisibleMessage>(),
      fetching: false,
      again: false,
    }
    row.current = current
    setId(next)
    setLatestExecution(undefined)
    setPromptRejection(undefined)
    setStopTarget(undefined)
    setStopping(undefined)
    setMessages([])
    setHistoryReady(false)
    setHomeHistory(undefined)
    setSuggestion(undefined)
    setPreview([])
    setWork([])
    setError('')
    setState('')
    setArchived(false)
    setExecutionReason(null)
    setFileReview(null)
    setTextReceipt(undefined)
    setSending(false)
    let carry: DraftRequest | undefined
    try {
      const stored = JSON.parse(sessionStorage.getItem(key(next)) ?? 'null')
      if (typeof stored?.text === 'string' && typeof stored.requestId === 'string') carry = stored
    } catch {
      /* Private browsing can disable storage. */
    }
    pending.current = carry
    setApplicationConnections(carry?.applicationConnections ?? [])
    if (carry && !readDraft(scope, next, 'full')) saveDraft(scope, next, 'full', carry.text)
    if (carry && !carry.grantId && !carry.fileRequestIds?.length) {
      void checkTextReceipt()
    } else if (carry && !carry.grantId) {
      const original = carry
      void checkSubmittedMessage(next, original)
        .then(async (receipt) => {
          if (row.current !== current || pending.current?.requestId !== original.requestId) return
          if (receipt === 'accepted') await settle(next, original)
        })
        .catch(() => {
          /* With no receipt the original request remains available for an explicit retry. */
        })
    }
    feed.current?.watch([next])
    void refresh()
    void refreshWork().catch(fail)
  }
  async function selectHome(previous: Selection) {
    try {
      const primary = await api<{ id: string }>('/conversations/assistant', {})
      if (row.current !== previous) return
      primaryId.current = primary.id
      select(primary.id, false)
    } catch (reason) {
      if (row.current === previous) fail(reason)
    }
  }
  const snapshot = (value: WorkbenchSubscription) => {
    // Directory changes before the new subscription cursor will not be replayed.
    refreshDirectory((n) => n + 1)
    setTurnOutcomeRevision((n) => n + 1)
    setFileRevision((n) => n + 1)
    setTeamRevision((n) => n + 1)
    setToolRevision(({ history, latest }) => ({ history: history + 1, latest: latest + 1 }))
    refreshPlace()
    const current = row.current
    if (current) {
      void refreshWork().catch(fail)
      const topic = value.conversations.find((item) => item.conversationId === current.id)
      if (topic) {
        current.latestExecutionId = topic.latestExecution?.id
        setLatestExecution(topic.latestExecution?.id)
        setState(topic.latestExecution?.state ?? '')
        setExecutionReason(topic.latestExecution?.reason ?? null)
      }
      // A shared snapshot may only contain the other tabs' still-visible topics.
      void refresh()
    }
  }
  const notice = (value: WorkbenchNotice) => {
    if (
      value.type === 'text' &&
      !home &&
      value.conversationId === row.current?.id &&
      !row.current.messages.has(value.messageId)
    ) {
      setPreview((prev) => {
        const prior = prev.find((item) => item.id === value.messageId)
        const updated = {
          id: value.messageId,
          executionId: value.executionId,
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
      if (entry.kind === 'executionTeamChanged' && entry.conversationId === row.current?.id)
        setTeamRevision((n) => n + 1)
      if (entry.kind === 'backgroundChanged') setBackgroundRevision((n) => n + 1)
      if (entry.kind === 'toolActivityChanged' && entry.conversationId === row.current?.id) {
        const range = entry.executionId === row.current.latestExecutionId ? 'latest' : 'history'
        setToolRevision((value) => ({ ...value, [range]: value[range] + 1 }))
      }
      if (entry.kind === 'executionChanged' && entry.conversationId === row.current?.id) {
        setTurnOutcomeRevision((n) => n + 1)
        if (entry.executionId === row.current?.latestExecutionId) {
          setState(entry.state)
          setExecutionReason(null)
        }
        if (entry.state === 'failed' || entry.state === 'cancelled')
          setPreview((prev) => prev.filter((p) => p.executionId !== entry.executionId))
        void refresh()
      }
      if (
        entry.kind === 'attentionChanged' ||
        (entry.kind === 'executionChanged' && entry.conversationId === row.current?.id)
      )
        void refreshWork().catch(fail)
      if (entry.kind === 'groupChanged') refreshDirectory((n) => n + 1)
      if (entry.kind === 'conversationDirectoryChanged') {
        refreshDirectory((n) => n + 1)
        if (
          entry.editedConversationId === primaryId.current &&
          row.current?.id !== primaryId.current
        )
          primaryId.current = undefined
        if (entry.editedConversationId === row.current?.id && entry.editedConversationId) {
          void refresh()
          refreshPlace()
        }
      }
      if (entry.kind === 'modelSettingsChanged') {
        setSuggestion(undefined)
        void refresh()
        refreshPlace()
      }
      if (
        entry.kind === 'messageChanged' ||
        (entry.kind === 'conversationAssistanceChanged' && entry.conversationId === row.current?.id)
      ) {
        void refresh()
        refreshDirectory((n) => n + 1)
      }
    }
  }
  useEffect(() => {
    let mounted = true
    let attempt = 0
    unavailable.current = undefined
    async function restoreSelection(recheckSession: boolean) {
      const reading = ++attempt
      const current = () => mounted && reading === attempt
      try {
        if (recheckSession) {
          clear()
          const state = await api<DeploymentSession>('/api/session')
          if (!current()) return
          if (state.status !== 'signed-in' || state.sessionId !== owner.sessionId) {
            sessionLost()
            return
          }
        }
        // A bookmarked conversation can load while the platform resolves the private assistant.
        const requested = conversationIdFromHash()
        if (requested && requested !== unavailable.current && !home) select(requested, false)
        const primary = await api<{ id: string }>('/conversations/assistant', {})
        if (!current()) return
        primaryId.current = primary.id
        const linked = conversationIdFromHash()
        // Read the current route after the reply. A directory bookmark can have its own search.
        if (home || !linked || linked !== unavailable.current)
          select(
            home ? primary.id : (linked ?? primary.id),
            !home && (!location.hash || location.hash === '#assistant' || Boolean(linked)),
          )
        refreshDirectory((n) => n + 1)
      } catch (reason) {
        if (current()) fail(reason)
      }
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
          refreshDirectory((n) => n + 1)
          setTurnOutcomeRevision((n) => n + 1)
          pollPlace()
          setToolRevision(({ history, latest }) => ({ history: history + 1, latest: latest + 1 }))
          setFileRevision((n) => n + 1)
          void refresh()
          void refreshWork('poll').catch(fail)
        }
      },
      clear: () => void restoreSelection(true),
    })
    feed.current = shared
    void restoreSelection(false)
    const onHash = () => {
      if (home) return
      const next = conversationIdFromHash()
      if (next) {
        select(next, false)
        refreshDirectory((n) => n + 1)
      } else if (location.hash === '#assistant') {
        if (primaryId.current) select(primaryId.current)
        else void restoreSelection(false)
      }
    }
    window.addEventListener('hashchange', onHash)
    return () => {
      mounted = false
      row.current?.reads.abort()
      row.current = undefined
      shared.close()
      feed.current = undefined
      window.removeEventListener('hashchange', onHash)
    }
  }, [home, scope])
  const send = async (value = draft, grantId?: string) => {
    const current = row.current,
      text = value.trim()
    const fileRequestIds = messageFiles.fileDraft.files.map((f) => f.id)
    if (
      !current ||
      current.id !== id ||
      !place.data ||
      (!text && !fileRequestIds.length) ||
      !messageFiles.fileDraft.ready ||
      modeWriteRef.current === current.id ||
      changingPlace ||
      sending ||
      archived
    )
      return false
    const taskDraftIds = draftTaskIds(scope, current.id)
    if (grantId && (fileRequestIds.length || taskDraftIds.length)) return false
    const connections =
      !grantId && place.data.fixed
        ? [...applicationConnections].sort((a, b) => a.applicationId.localeCompare(b.applicationId))
        : []
    const original = pending.current
    const sameRequest =
      original &&
      original.text === text &&
      original.grantId === grantId &&
      JSON.stringify(original.applicationConnections ?? []) === JSON.stringify(connections) &&
      JSON.stringify(original.taskDraftIds ?? []) === JSON.stringify(taskDraftIds) &&
      JSON.stringify(original.fileRequestIds ?? []) === JSON.stringify(fileRequestIds)
    if (original && !original.grantId && !original.fileRequestIds?.length && textReceipt) {
      if (textReceipt !== 'missing') {
        await checkTextReceipt()
        return false
      }
      if (!sameRequest) return false
    }
    if (original?.fileRequestIds?.length && !sameRequest) {
      await checkFileReceipt()
      return false
    }
    setError('')
    setSending(true)
    setTextReceipt(undefined)
    setPromptRejection(undefined)
    const input = sameRequest
      ? original
      : {
          requestId: crypto.randomUUID(),
          text,
          ...(taskDraftIds.length && { taskDraftIds }),
          ...(connections.length && { applicationConnections: connections }),
          ...(fileRequestIds.length
            ? {
                fileRequestIds,
                fileNames: messageFiles.fileDraft.files.map(({ id, file }) => ({
                  id,
                  name: file.name,
                })),
              }
            : {}),
          ...(grantId ? { grantId } : {}),
          ...(!grantId && modeState && { expectedAssistantMode: modeState.mode }),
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
      } else {
        const tickets = await messageFiles.tickets()
        messageFiles.fileDraft.signal?.throwIfAborted()
        await submitAssistantText(current.id, {
          ...(tickets.length ? { attachments: tickets } : {}),
          requestId: input.requestId,
          ...(input.expectedAssistantMode && {
            expectedAssistantMode: input.expectedAssistantMode,
          }),
          text,
          ...(input.reviewFiles && { reviewFiles: true }),
          ...(input.applicationConnections && {
            applicationConnections: input.applicationConnections,
          }),
          ...(input.taskDraftIds?.length && { taskDraftIds: input.taskDraftIds }),
          ...(input.contextRevision !== undefined
            ? { contextRevision: input.contextRevision }
            : {}),
        })
      }
      await settle(current.id, input)
      if (row.current !== current) return true
      await refresh()
      return true
    } catch (reason) {
      if (row.current === current) {
        const changedContext =
          (reason instanceof ApiError || reason instanceof PromptRejection) &&
          ['context_revision_changed', 'assistant_mode_changed'].includes(reason.message)
        if (
          (changedContext || (reason instanceof PromptRejection && reason.requiresNewRequest)) &&
          pending.current === input
        ) {
          pending.current = undefined
          try {
            const stored = JSON.parse(sessionStorage.getItem(key(current.id)) ?? 'null')
            if (stored?.requestId === input.requestId) sessionStorage.removeItem(key(current.id))
          } catch {
            /* The draft remains in this tab. */
          }
        }
        if (changedContext) refreshPlace()
        if (
          !grantId &&
          !input.fileRequestIds?.length &&
          reason instanceof Error &&
          reason.message === 'message_receipt_unconfirmed'
        )
          setTextReceipt('unconfirmed')
        else if (reason instanceof PromptRejection)
          setPromptRejection({ reason: reason.message, serial: ++rejectionSequence.current })
        else fail(reason)
      }
      return false
    } finally {
      if (row.current === current) setSending(false)
    }
  }
  return {
    id,
    ...messageFiles,
    fileReview,
    applicationConnections,
    setApplicationConnections,
    checkFileReceipt,
    keepCurrentDraft,
    textReceipt,
    checkSubmissionReceipt: () =>
      pending.current?.fileRequestIds?.length
        ? checkFileReceipt()
        : pending.current && !pending.current.grantId
          ? checkTextReceipt()
          : refresh(),
    generation: selection.generation,
    directoryRevision,
    archived,
    workRevision: placeRevision,
    planRevision: placeRevision + backgroundRevision,
    suggestion,
    historyReady,
    homeHistory,
    hasPendingMessage: () => Boolean(pending.current),
    messages,
    fileRevision,
    turnOutcomeRevision,
    latestExecution,
    teamRevision,
    toolRevision,
    place,
    placeRequest,
    modeState,
    choosingMode: Boolean(id && modeWrite === id),
    chooseMode,
    updatingPlace,
    bindingFailure,
    retryBinding,
    changingPlace,
    owner,
    preview,
    draft,
    setDraft,
    sending,
    send,
    stopTarget,
    stopping,
    stop,
    select,
    work,
    grants,
    decide,
    state,
    executionReason,
    error,
    promptRejection,
    dismissPromptRejection(serial: number) {
      setPromptRejection((current) => (current?.serial === serial ? undefined : current))
    },
  }
}
