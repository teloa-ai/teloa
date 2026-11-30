import { useCallback, useEffect, useRef, useState } from 'react'
import { ArrowUp } from 'lucide-react'
import type { SideChatHistory, SideMessage } from '@teloa/protocol'
import { useI18n } from '../i18n/provider.tsx'
import { MarkdownPreview } from '../artifacts/knowledge-markdown.tsx'
import { teamRequest } from '../teams-client.ts'
import { useWorkbenchWrite } from '../use-workbench-write.ts'
import { QuoteRegion } from './selection.tsx'
import css from './AssistantMiniChat.module.css'
import act from './SideActions.module.css'

const active = (state?: string) => !!state && ['queued', 'accepted', 'running'].includes(state)
function merge(rows: SideMessage[], other: SideMessage[]) {
  const byId = new Map(rows.map((m) => [m.id, m]))
  for (const m of other) byId.set(m.id, m)
  return [...byId.values()].sort((a, b) => (BigInt(a.cursor) < BigInt(b.cursor) ? -1 : 1))
}
export function SideThread({
  path,
  session,
  access,
}: {
  path: string
  session: string
  access: string
}) {
  const { t } = useI18n(),
    [saved, setHistory] = useState<SideChatHistory>(),
    [error, setError] = useState(''),
    [draft, setDraft] = useState(''),
    [revision, setRevision] = useState(0),
    [older, setOlder] = useState(false)
  const write = useWorkbenchWrite(session, 'side'),
    seen = useRef<SideChatHistory>(),
    input = useRef<HTMLTextAreaElement>(null)
  const history =
    saved &&
    saved.chat.source.kind !== 'message' &&
    !access.split(',').includes(saved.chat.environmentId)
      ? undefined
      : saved
  const refresh = useCallback(() => setRevision((x) => x + 1), [])
  useEffect(() => {
    const controller = new AbortController()
    const expire = () => {
      setHistory(undefined)
      seen.current = undefined
    }
    let running = false,
      timer: ReturnType<typeof setTimeout>
    const read = async () => {
      if (running || controller.signal.aborted) return
      clearTimeout(timer)
      running = true
      try {
        const data = await teamRequest<SideChatHistory>(path, 'GET', undefined, controller.signal)
        if (controller.signal.aborted) return
        const previous = seen.current
        if (
          previous &&
          previous.messages[0] &&
          data.messages[0] &&
          BigInt(previous.messages[0].cursor) < BigInt(data.messages[0].cursor)
        ) {
          const overlap = previous.messages.some((m) => m.id === data.messages[0]!.id)
          if (overlap) {
            data.messages = merge(previous.messages, data.messages)
            data.next = previous.next
          }
        }
        seen.current = data
        setHistory(data)
        setError('')
      } catch (e) {
        if (controller.signal.aborted) return
        expire()
        setError((e as Error).message)
      } finally {
        running = false
        if (!controller.signal.aborted)
          timer = setTimeout(
            () => {
              if (!document.hidden) void read()
            },
            active(seen.current?.latest?.state) ? 550 : 7000,
          )
      }
    }
    const focus = () => {
      if (!document.hidden) void read()
    }
    void read()
    window.addEventListener('focus', focus)
    document.addEventListener('visibilitychange', focus)
    return () => {
      controller.abort()
      clearTimeout(timer)
      window.removeEventListener('focus', focus)
      document.removeEventListener('visibilitychange', focus)
    }
  }, [path, access, revision])
  const lifetime = useRef<AbortController>()
  useEffect(() => {
    const controller = new AbortController()
    lifetime.current = controller
    return () => controller.abort()
  }, [path])
  async function loadOlder() {
    const cursor = seen.current?.next,
      signal = lifetime.current?.signal
    if (!cursor || older || !signal) return
    setOlder(true)
    try {
      const page = await teamRequest<SideChatHistory>(
        path + '?before=' + cursor,
        'GET',
        undefined,
        signal,
      )
      if (signal.aborted || seen.current?.next !== cursor) return
      const next = {
        ...seen.current,
        messages: merge(page.messages, seen.current.messages),
        next: page.next,
      }
      seen.current = next
      setHistory(next)
    } catch (e) {
      if (!signal.aborted) {
        seen.current = undefined
        setHistory(undefined)
        setError((e as Error).message)
      }
    } finally {
      if (!signal.aborted) setOlder(false)
    }
  }
  async function send() {
    const text = draft.trim()
    if (!text || write.busy || active(history?.latest?.state)) return
    if (await write.send(path + '/questions', { text })) {
      setDraft((current) => (current === draft ? '' : current))
      refresh()
      input.current?.focus()
    }
  }
  return (
    <>
      <div className={css.log} role="log" aria-live="polite">
        {history && (
          <>
            <blockquote className={act.excerpt}>{history.chat.quote}</blockquote>
            {history.next && (
              <button className={css.older} disabled={older} onClick={() => void loadOlder()}>
                {t('side.older')}
              </button>
            )}
            {history.messages.map((m) => (
              <article
                key={m.id}
                className={css.message}
                data-role={m.role}
                data-side-message-id={m.id}
              >
                <QuoteRegion
                  origin={{
                    kind: 'return',
                    messageId: m.id,
                    ...(history.chat.source.kind !== 'message'
                      ? { fileEnvironmentId: history.chat.environmentId }
                      : {}),
                  }}
                  text={m.body}
                >
                  {m.role === 'assistant' ? (
                    <div className={css.markdown}>
                      <MarkdownPreview markdown={m.body} images={false} />
                    </div>
                  ) : (
                    <p className={css.bubble}>{m.body}</p>
                  )}
                </QuoteRegion>
              </article>
            ))}
            {active(history.latest?.state) && (
              <p role="status" className={css.working}>
                {t('side.answering')}
              </p>
            )}
            {history.latest &&
              ['failed', 'cancelled', 'needs-review'].includes(history.latest.state) && (
                <p role="status">{t('side.incomplete')}</p>
              )}
          </>
        )}
        {!history && !error && <p role="status">{t('workingFile.loading')}</p>}
        {error && (
          <div className={css.state}>
            <p role="alert">{t('side.unavailable')}</p>
            <button onClick={refresh}>{t('common.retry')}</button>
          </div>
        )}
      </div>
      {write.error && (
        <p className={css.notice} role="alert">
          {t(
            write.error === 'node_offline'
              ? 'place.offline'
              : write.error === 'node_question_capability_required'
                ? 'side.upgrade'
                : 'side.sendError',
          )}
        </p>
      )}
      <form
        className={css.composer}
        onSubmit={(e) => {
          e.preventDefault()
          void send()
        }}
      >
        <textarea
          ref={input}
          rows={1}
          maxLength={8192}
          value={draft}
          aria-label={t('side.question')}
          placeholder={t('side.question')}
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={(e) => {
            if (
              e.key === 'Enter' &&
              !e.shiftKey &&
              !e.nativeEvent.isComposing &&
              e.keyCode !== 229
            ) {
              e.preventDefault()
              void send()
            }
          }}
          disabled={!history}
        />
        <button
          type="submit"
          className={css.send}
          aria-label={t('side.send')}
          disabled={!history || !draft.trim() || write.busy || active(history.latest?.state)}
        >
          <ArrowUp size={16} />
        </button>
      </form>
    </>
  )
}
