import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import {
  ChevronLeft,
  ChevronRight,
  FileText,
  MessageSquareText,
  MessagesSquare,
  Terminal,
  X,
} from 'lucide-react'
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
type DirectoryPage = { chats: SideChatSummary[]; next: string | null }

const sources = {
  message: { icon: MessageSquareText, label: 'memory.messageSource' },
  file: { icon: FileText, label: 'market.forms.upload' },
  terminal: { icon: Terminal, label: 'pty.title' },
} as const

function Directory({
  path,
  access,
  open,
}: {
  path: string
  access: string
  open: (id: string) => void
}) {
  const { t, dateTime } = useI18n(),
    [pages, setPages] = useState<DirectoryPage[]>([]),
    [requested, setRequested] = useState(1),
    [error, setError] = useState(false)
  const before = pages.at(-1)?.next
  useEffect(() => {
    if (error || pages.length >= requested || before === null) return
    const controller = new AbortController()
    void teamRequest<DirectoryPage>(
      path + (before ? '?before=' + encodeURIComponent(before) : ''),
      'GET',
      undefined,
      controller.signal,
    ).then(
      (data) => {
        if (controller.signal.aborted) return
        setPages((previous) => [...previous, data])
      },
      () => {
        if (!controller.signal.aborted) {
          setPages([])
          setError(true)
        }
      },
    )
    return () => controller.abort()
  }, [path, before, pages.length, requested, error])
  const items = [
    ...new Map(
      pages.flatMap((page) => page.chats.map((chat) => [chat.id, chat] as const)),
    ).values(),
  ].filter((s) => s.source.kind === 'message' || access.split(',').includes(s.environmentId))
  return (
    <div className={act.directory}>
      {items.map((s) => {
        const { icon: Icon, label } = sources[s.source.kind]
        return (
          <button
            className={act.entry}
            type="button"
            key={s.id}
            onClick={() => open(s.id)}
            aria-label={s.quote}
            aria-describedby={'side-source-' + s.id}
            data-side-history-entry
          >
            <Icon size={16} aria-hidden />
            <span className={act.entryText}>
              <span className={act.quoteText}>{s.quote}</span>
              <small id={'side-source-' + s.id}>
                {t(label)} ·{' '}
                <time dateTime={s.createdAt}>
                  {dateTime(new Date(s.createdAt), { dateStyle: 'medium', timeStyle: 'short' })}
                </time>
              </small>
            </span>
            <ChevronRight size={14} aria-hidden />
          </button>
        )
      })}
      {!!pages.length && !items.length && !before && (
        <div className={act.empty} role="status">
          <strong>{t('side.empty')}</strong>
          <p>{t('side.emptyHint')}</p>
        </div>
      )}
      {before && (
        <button
          className={css.older}
          disabled={pages.length < requested}
          onClick={() => setRequested(pages.length + 1)}
        >
          {t('side.older')}
        </button>
      )}
      {error && (
        <div className={css.state}>
          <p role="alert">{t('side.unavailable')}</p>
          <button onClick={() => setError(false)}>{t('common.retry')}</button>
        </div>
      )}
      {!error && !pages.length && <p role="status">{t('workingFile.loading')}</p>}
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
  function show(trigger?: HTMLElement) {
    if (!open)
      opener.current =
        trigger ?? (document.activeElement instanceof HTMLElement ? document.activeElement : null)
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
  }, [open, !!pick, thread])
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
  const view = allowedPick ? 'selection' : thread ? 'thread' : 'history'
  const title = t(view === 'history' ? 'side.history' : 'side.title')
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
              openList: (trigger) => {
                show(trigger)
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
          aria-label={title}
          data-side-view={view}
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
              <strong>{title}</strong>
            </div>
            {(thread || allowedPick) && (
              <button
                type="button"
                className={css.icon}
                aria-label={t(allowedPick && thread ? 'collaboration.action.back' : 'side.history')}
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
            <Directory key={path + ':' + access} path={path} access={access} open={setThread} />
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
