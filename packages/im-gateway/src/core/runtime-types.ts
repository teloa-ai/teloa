import type { CredentialRecord, TeloaCredentialStore } from '@teloa/harness-solaris/credentials'
import type { SolarisRuntime } from '@teloa/harness-solaris/runtime'

export type SessionId = string
export type SessionRequestId = string

export type SessionPromptRequest = Readonly<{
  sessionId: SessionId
  requestId?: SessionRequestId
  mode?: 'queue' | 'steer' | 'interrupt'
  content: string | readonly { type: 'text'; text: string }[]
  source?: string
}>

export type SessionController = Readonly<{
  prompt: (request: SessionPromptRequest, signal?: AbortSignal) => Promise<unknown>
  cancel: (request: { sessionId: SessionId }, signal?: AbortSignal) => { accepted: true }
}>

export type ImSessionEvent =
  | Readonly<{ type: 'turn/end'; data?: Record<string, unknown> }>
  | Readonly<{
      type: 'assistant/message'
      surfaceOp: 'append' | 'replace'
      data: Readonly<{
        interrupted?: boolean
        message: Readonly<{
          content: readonly (
            | { readonly type: 'text'; readonly text: string }
            | { readonly type: 'tool-call'; readonly [k: string]: unknown }
            | { readonly type: string; readonly [k: string]: unknown }
          )[]
        }>
      }>
    }>
  | Readonly<{ type: 'tool/call' | 'tool/result' | 'session/other'; surfaceOp?: string; data?: Record<string, unknown> }>

export type ApprovalOutcome = 'allowed-once' | 'rejected' | 'cancelled' | 'unavailable'

export type ApprovalRequestEvent = Readonly<{
  toolName: string
  callId?: string
  reason?: string
  arguments?: unknown
  signal?: AbortSignal
  agent?: {
    id?: string
    session?: { snapshotEvents?(): readonly { type: string; data?: unknown }[] }
  }
}>

export type AskUserQuestionOption = Readonly<{
  label: string
  description?: string
}>

export type AskUserQuestionItem = Readonly<{
  id: string
  header?: string
  question: string
  detail?: string
  options?: readonly AskUserQuestionOption[]
  multiSelect?: boolean
}>

export type AskUserQuestionAnswerItem = Readonly<{
  id: string
  selected: string[]
  custom?: string
}>

export type AskUserQuestionAnswer = Readonly<{
  answers: AskUserQuestionAnswerItem[]
}>

export type AskUserQuestionRequestEvent = Readonly<{
  questions: AskUserQuestionItem[]
  signal?: AbortSignal
}>

export type ImCredentialProvider = Readonly<{
  readRecord: (key: string) => Promise<CredentialRecord | undefined>
  describeRecord: (key: string) => Promise<{ configured: boolean; writable: boolean }>
  modifyRecord: (
    key: string,
    mutator: (current: CredentialRecord | undefined) => CredentialRecord | undefined | Promise<CredentialRecord | undefined>,
  ) => Promise<CredentialRecord | undefined>
  deleteRecord: (key: string) => Promise<boolean>
}>

export function fromSolarisCredentialStore(store: TeloaCredentialStore): ImCredentialProvider {
  return {
    readRecord: async key => store.getRecord(key),
    describeRecord: async key => {
      const st = store.status()
      return {
        configured: store.getRecord(key) !== undefined,
        writable: st.fault === null && st.tier !== null,
      }
    },
    modifyRecord: (key, mutator) => store.modifyRecord(key, mutator),
    deleteRecord: key => store.deleteRecord(key),
  }
}

function promptTextOf(content: SessionPromptRequest['content']): string {
  if (typeof content === 'string') return content
  return content.map(part => part.text).join('\n')
}

type SolarisSession = Awaited<ReturnType<SolarisRuntime['acquireSession']>>

/**
 * Bridge a Solaris `SolarisRuntime` directly to IM Gateway's `SessionController`,
 * outbound `WatchStream` listener, and native HITL `InteractionChannel` (`tool_approval` / `ask_user`).
 */
export function createSolarisImRuntimeBridge(
  runtime: SolarisRuntime,
  options: {
    onSessionEvent: (session: { id: string }, event: ImSessionEvent) => void
    onApproval?: (
      req: ApprovalRequestEvent,
      next: () => Promise<ApprovalOutcome>,
    ) => Promise<ApprovalOutcome>
    onQuestion?: (
      req: AskUserQuestionRequestEvent,
      next: () => Promise<AskUserQuestionAnswer>,
    ) => Promise<AskUserQuestionAnswer>
  },
): Readonly<{
  sessionController: SessionController
  watchSession: (session: SolarisSession) => void
  dispose: () => void
}> {
  const watched = new Map<string, AbortController>()

  const watchSession = (session: SolarisSession): void => {
    if (watched.has(session.sessionId)) return
    const ac = new AbortController()
    watched.set(session.sessionId, ac)
    void (async () => {
      try {
        for await (const event of session.watch({ signal: ac.signal })) {
          if (event.type === 'turn_completed') {
            const conv = session.getConversation(event.conversationId)
            const items = conv?.messagesPage({ limit: 10 }).items ?? []
            const lastAssistant = [...items].reverse().find(m => m.role === 'assistant')
            if (lastAssistant?.content) {
              options.onSessionEvent(
                { id: session.sessionId },
                {
                  type: 'assistant/message',
                  surfaceOp: 'append',
                  data: {
                    interrupted: false,
                    message: { content: [{ type: 'text', text: lastAssistant.content }] },
                  },
                },
              )
            }
            options.onSessionEvent({ id: session.sessionId }, { type: 'turn/end' })
          } else if (event.type === 'turn_failed' || event.type === 'turn_cancelled') {
            options.onSessionEvent({ id: session.sessionId }, { type: 'turn/end' })
          }
        }
      } catch {
        // stream closed or aborted
      } finally {
        if (watched.get(session.sessionId) === ac) watched.delete(session.sessionId)
      }
    })()
  }

  const unsubInteraction = runtime.onInteraction(async record => {
    if (record.status !== 'pending') return
    if (record.kind === 'tool_approval' && options.onApproval) {
      const payload = record.payload as Record<string, unknown>
      const req: ApprovalRequestEvent = {
        toolName: typeof payload.toolName === 'string' ? payload.toolName : 'tool',
        ...(typeof payload.callId === 'string' ? { callId: payload.callId } : {}),
        ...(typeof payload.summary === 'string' ? { reason: payload.summary } : {}),
        ...(payload.arguments !== undefined ? { arguments: payload.arguments } : {}),
        agent: { id: record.sessionId },
      }
      const outcome = await options.onApproval(req, async () => 'unavailable')
      if (outcome === 'allowed-once' || outcome === 'rejected') {
        await runtime
          .resolveInteraction(record.sessionId, record.interactionId, {
            kind: 'tool_approval',
            approved: outcome === 'allowed-once',
            ...(outcome === 'rejected' ? { reason: 'Rejected via IM channel' } : {}),
          })
          .catch(() => {})
      }
    } else if (record.kind === 'ask_user' && options.onQuestion) {
      const payload = record.payload as Record<string, unknown>
      const rawOptions = Array.isArray(payload.options)
        ? payload.options
            .filter(
              (o): o is { id?: string; label: string; description?: string } =>
                typeof o === 'object' && o !== null && typeof (o as { label?: unknown }).label === 'string',
            )
            .map(o => ({
              label: o.label,
              ...(o.description !== undefined ? { description: o.description } : {}),
            }))
        : undefined
      const item: AskUserQuestionItem = {
        id: record.interactionId,
        question: typeof payload.question === 'string' ? payload.question : '需要你的回复',
        ...(rawOptions && rawOptions.length > 0 ? { options: rawOptions } : {}),
        ...(typeof payload.multiSelect === 'boolean' ? { multiSelect: payload.multiSelect } : {}),
      }
      try {
        const answer = await options.onQuestion({ questions: [item] }, async () => {
          throw new Error('no-workbench-answer')
        })
        const first = answer.answers[0]
        if (first) {
          await runtime
            .resolveInteraction(record.sessionId, record.interactionId, {
              kind: 'ask_user',
              ...(first.custom !== undefined ? { answer: first.custom } : {}),
              ...(first.selected.length > 0 ? { selectedOptionIds: first.selected } : {}),
            })
            .catch(() => {})
        }
      } catch {
        // leave pending for workbench
      }
    }
  })

  const sessionController: SessionController = {
    async prompt(request, signal) {
      signal?.throwIfAborted()
      const session = await runtime.ensureSession(request.sessionId)
      watchSession(session)
      const main = session.getConversation('main')
      if (!main) throw new Error(`Session ${request.sessionId} missing main conversation`)
      return main.submit(
        promptTextOf(request.content),
        request.requestId ? { requestId: request.requestId } : undefined,
      )
    },
    cancel(request) {
      const session = runtime.getOpenSession(request.sessionId)
      if (session) {
        const main = session.getConversation('main')
        if (main) {
          void main.cancel({ cancelRunningTools: true }).catch(() => {})
        }
      }
      return { accepted: true }
    },
  }

  return {
    sessionController,
    watchSession,
    dispose() {
      unsubInteraction()
      for (const ac of watched.values()) ac.abort()
      watched.clear()
    },
  }
}
