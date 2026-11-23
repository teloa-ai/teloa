import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { ChevronLeft, MessagesSquare, X } from 'lucide-react'
import type { SideChatSummary, SideSource } from '@teloa/protocol'
import { useI18n } from '../i18n/provider.tsx'
import { teamRequest } from '../teams-client.ts'
import { useWorkbenchWrite } from '../use-workbench-write.ts'
import { SideSelection, type PickText } from './selection.tsx'
import { SideThread } from './SideThread.tsx'
import css from './AssistantMiniChat.module.css'
import act from './SideActions.module.css'

function Picker({
  group,
  value,
  accept,
  busy,
}: {
  group: boolean
  value: PickText
  accept: (start: number, end: number) => void
  busy: boolean
}) {
  const { t } = useI18n(),
    field = useRef<HTMLTextAreaElement>(null)
  // Textareas normalize CRLF. Translate the chosen range back to the exact source bytes.
  const raw = value.text,
    dom = raw.replace(/\r\n?/g, '\n')
  const domIndex = (n: number) => raw.slice(0, n).replace(/\r\n?/g, '\n').length
  const rawIndex = (n: number) => {
    let index = 0
    for (let i = 0; i < n; i++) {
      if (raw[index] === '\r' && raw[index + 1] === '\n') index++
      index++
    }
    return index
  }
  const [range, setRange] = useState([domIndex(value.start), domIndex(value.end)] as [
    number,
    number,
  ])
  useLayoutEffect(() => {
    const el = field.current
    if (!el) return
    const track = () =>
      setRange((old) =>
        old[0] === el.selectionStart && old[1] === el.selectionEnd
          ? old
          : [el.selectionStart, el.selectionEnd],
      )
    el.addEventListener('select', track)
    el.addEventListener('selectionchange', track)
    el.focus()
    el.setSelectionRange(range[0], range[1])
    return () => {
      el.removeEventListener('select', track)
      el.removeEventListener('selectionchange', track)
    }
  }, [])
  const start = rawIndex(range[0]),
    end = rawIndex(range[1]),
    quote = raw.slice(start, end)
  return (
    <div className={act.picker}>
      <label htmlFor="side-source-text">{t('side.select')}</label>
      <textarea
        id="side-source-text"
        ref={field}
        value={dom}
        readOnly
        onSelect={(e) => setRange([e.currentTarget.selectionStart, e.currentTarget.selectionEnd])}
      />
      <button
        className={css.older}
        type="button"
        disabled={busy || !quote.trim() || quote.length > 8192}
        onClick={() => accept(start, end)}
      >
        {t(
          value.origin.kind === 'return' ? (group ? 'side.bringGroup' : 'side.bring') : 'side.ask',
        )}
      </button>
    </div>
  )
}
function Directory({
  path,
  access,
  open,
}: {
  path: string
  access: string
  open: (id: string) => void
}) {
  const { t } = useI18n(),
    [items, setItems] = useState<SideChatSummary[]>([]),
    [next, setNext] = useState<string | null>(null),
    [after, setAfter] = useState<string | null>(null),
    [error, setError] = useState(false),
    [ready, setReady] = useState(false),
    [revision, setRevision] = useState(0)
  useEffect(() => {
    setAfter(null)
    setItems([])
    setReady(false)
  }, [access])
  useEffect(() => {
    const controller = new AbortController()
    setError(false)
    void teamRequest<{ chats: SideChatSummary[]; next: string | null }>(
      path + (after ? '?before=' + after : ''),
      'GET',
      undefined,
      controller.signal,
    ).then(
      (data) => {
        if (controller.signal.aborted) return
        setItems((previous) =>
          after
            ? [...new Map([...previous, ...data.chats].map((x) => [x.id, x])).values()]
            : data.chats,
        )
        setNext(data.next)
        setReady(true)
      },
      () => {
        if (!controller.signal.aborted) {
          setItems([])
          setError(true)
          setReady(false)
        }
      },
    )
    return () => controller.abort()
  }, [path, access, after, revision])
  return (
    <div className={css.log}>
      {items
        .filter((s) => s.source.kind === 'message' || access.split(',').includes(s.environmentId))
        .map((s) => (
          <button className={act.entry} type="button" key={s.id} onClick={() => open(s.id)}>
            {s.quote}
          </button>
        ))}
      {ready && !items.length && <p className={css.state}>{t('side.empty')}</p>}
      {ready && next && (
        <button className={css.older} onClick={() => setAfter(next)}>
          {t('side.older')}
        </button>
      )}
      {error && (
        <div className={css.state}>
          <p role="alert">{t('side.unavailable')}</p>
          <button onClick={() => setRevision((n) => n + 1)}>{t('common.retry')}</button>
        </div>
      )}
      {!error && !ready && <p role="status">{t('workingFile.loading')}</p>}
    </div>
  )
}
export function SideConversations({
  parent,
  group = false,
  session,
  access,
  children,
}: {
  group?: boolean
  parent: string | undefined
  session: string
  access: string
  children: ReactNode
}) {
  const { t } = useI18n(),
    [open, setOpen] = useState(false),
    [thread, setThread] = useState<string | null>(null),
    [pick, setPick] = useState<PickText | null>(null),
    [returned, setReturned] = useState(false)
  const opener = useRef<HTMLElement | null>(null),
    dialog = useRef<HTMLDivElement>(null),
    write = useWorkbenchWrite(session, 'side')
  const path = (group ? '/api/groups/' : '/conversations/') + parent + '/side-chats'
  function show() {
    if (!open)
      opener.current = document.activeElement instanceof HTMLElement ? document.activeElement : null
    setOpen(true)
    setReturned(false)
  }
  function close() {
    setOpen(false)
    setPick(null)
    setThread(null)
    if (opener.current?.isConnected) opener.current.focus()
  }
  useEffect(() => {
    if (open && !pick) dialog.current?.focus({ preventScroll: true })
  }, [open, !!pick])
  const pickEnvironment =
    pick?.origin.kind === 'file' || pick?.origin.kind === 'terminal'
      ? pick.origin.environmentId
      : pick?.origin.kind === 'return'
        ? pick.origin.fileEnvironmentId
        : null
  const canReadPick = !pickEnvironment || access.split(',').includes(pickEnvironment)
  useEffect(() => {
    if (!canReadPick) setPick(null)
  }, [canReadPick])
  async function accept(start: number, end: number) {
    if (!pick) return
    const { origin, text } = pick,
      quote = text.slice(start, end)
    if (origin.kind === 'return') {
      if (
        thread &&
        (await write.send(path + '/' + thread + '/return', {
          messageId: origin.messageId,
          text: quote,
        }))
      ) {
        setPick(null)
        setReturned(true)
      }
    } else {
      const source: SideSource =
        origin.kind !== 'file'
          ? origin
          : { ...origin, offset: new TextEncoder().encode(text.slice(0, start)).length }
      const result = await write.send<SideChatSummary>(path, { source, quote })
      if (result) {
        setThread(result.id)
        setPick(null)
      }
    }
  }
  const allowedPick = canReadPick ? pick : null
  return (
    <SideSelection.Provider
      value={
        parent
          ? {
              group,
              pick: (value) => {
                show()
                setPick(value)
              },
              openList: () => {
                show()
                setThread(null)
                setPick(null)
              },
            }
          : null
      }
    >
      {children}
      {open && parent && (
        <div
          ref={dialog}
          role="dialog"
          aria-modal="false"
          aria-label={t('side.title')}
          tabIndex={-1}
          data-private-side-chat
          className={css.window}
          style={{ insetInlineEnd: 12, bottom: 12, zIndex: 90 }}
          onKeyDown={(e) => {
            if (e.key === 'Escape') {
              e.stopPropagation()
              close()
            }
          }}
        >
          <header className={css.header}>
            <MessagesSquare size={18} />
            <div>
              <strong>{t('side.title')}</strong>
            </div>
            {(thread || allowedPick) && (
              <button
                type="button"
                className={css.icon}
                aria-label={t('side.history')}
                onClick={() => {
                  if (allowedPick) setPick(null)
                  else setThread(null)
                  setReturned(false)
                }}
              >
                <ChevronLeft size={16} />
              </button>
            )}
            <button
              type="button"
              className={css.icon}
              aria-label={t('about.close')}
              onClick={close}
            >
              <X size={16} />
            </button>
          </header>
          {allowedPick ? (
            <Picker
              group={group}
              key={JSON.stringify(allowedPick.origin)}
              value={allowedPick}
              accept={(a, b) => void accept(a, b)}
              busy={write.busy}
            />
          ) : thread ? (
            <SideThread key={thread} session={session} path={path + '/' + thread} access={access} />
          ) : (
            <Directory path={path} access={access} open={setThread} />
          )}
          {returned && !allowedPick && (
            <p role="status" className={css.notice}>
              {t(group ? 'side.returnedGroup' : 'side.returned')}
            </p>
          )}
          {write.error && allowedPick && (
            <p role="alert" className={css.notice}>
              {t(
                write.error === 'side_selection_changed' || write.error === 'working_file_changed'
                  ? 'workingFile.changed'
                  : 'side.unavailable',
              )}
            </p>
          )}
        </div>
      )}
    </SideSelection.Provider>
  )
}
