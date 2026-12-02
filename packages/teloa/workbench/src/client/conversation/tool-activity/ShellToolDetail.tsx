import { useEffect, useId, useRef, useState, type ReactNode } from 'react'
import {
  matchesShellSource,
  privateFileToolName,
  shellDetailResponse,
  type ShellDetailSource,
  type ShellDetailPage,
} from '@teloa/protocol'
import { useI18n } from '../../i18n/provider.tsx'
import { IconInspectOutlineRegular } from '../primitives/icons/index.tsx'
import group from './ChatGroupSeat.module.css'
import css from './ToolOutput.module.css'

export function ShellToolDetail({
  source,
  current,
  children,
}: {
  source: Omit<ShellDetailSource, 'offset'>
  current: boolean
  children: ReactNode
}) {
  const { t } = useI18n()
  const file = privateFileToolName.safeParse(source.name).success
  const id = useId()
  const [open, setOpen] = useState(false),
    [page, setPage] = useState<ShellDetailPage | null>(null)
  const [pending, setPending] = useState(false),
    [error, setError] = useState<'offline' | 'unavailable' | 'update' | null>(null)
  const active = useRef<AbortController | null>(null)
  const detail = useRef<HTMLElement>(null)
  useEffect(() => () => active.current?.abort(), [])
  function close() {
    active.current?.abort()
    active.current = null
    setOpen(false)
    setPage(null)
    setError(null)
    setPending(false)
  }
  async function read(offset: number) {
    // Move focus before the paging or retry button is replaced by the loading state.
    if (open) detail.current?.focus({ preventScroll: true })
    active.current?.abort()
    const controller = new AbortController()
    active.current = controller
    setOpen(true)
    setError(null)
    setPending(true)
    try {
      const response = await fetch(
        `/conversations/${source.conversationId}/messages/${source.messageId}/executions/${source.executionId}/tool-calls/${source.position}/${file ? 'file' : 'shell'}-detail`,
        {
          method: 'POST',
          credentials: 'same-origin',
          cache: 'no-store',
          signal: controller.signal,
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ offset }),
        },
      )
      const value: unknown = await response.json()
      if (!response.ok) {
        if (!controller.signal.aborted) {
          setPage(null)
          const reason =
            value && typeof value === 'object' && 'error' in value ? value.error : undefined
          setError(
            reason === 'node_offline'
              ? 'offline'
              : reason === 'file_detail_unsupported'
                ? 'update'
                : 'unavailable',
          )
        }
        return
      }
      const result = shellDetailResponse.parse(value)
      if (!matchesShellSource({ ...source, offset }, result)) throw Error('shell_detail_mismatch')
      if (!controller.signal.aborted)
        setPage((prior) => ({
          input: (offset ? (prior?.input ?? '') : '') + result.page.input,
          output: (offset ? (prior?.output ?? '') : '') + result.page.output,
          next: result.page.next,
        }))
    } catch {
      if (!controller.signal.aborted) {
        setPage(null)
        setError('unavailable')
      }
    } finally {
      if (!controller.signal.aborted) setPending(false)
    }
  }
  return (
    <>
      <div className={group.receipt} data-tool-call={source.position} tabIndex={-1}>
        {children}
        {(current || open) && (
          <button
            type="button"
            className={css.inspectButton}
            aria-expanded={open}
            aria-controls={open ? id : undefined}
            onClick={() => (open ? close() : void read(0))}
          >
            <IconInspectOutlineRegular size={14} aria-hidden />
            {t('conversation.tool.inspect')}
          </button>
        )}
      </div>
      {open && (
        <section
          ref={detail}
          id={id}
          className={css.ioCard}
          aria-label={source.name}
          tabIndex={-1}
          data-private-shell-detail={file ? undefined : true}
          data-private-file-detail={file || undefined}
        >
          {current && page && (
            <>
              {(['input', 'output'] as const).map((part) => (
                <div key={part} className={css.ioSection}>
                  <span className={css.ioLabel}>
                    {t(part === 'input' ? 'conversation.shell.input' : 'conversation.tool.output')}
                  </span>
                  <span
                    className={css.ioText}
                    data-shell-part={file ? undefined : part}
                    data-file-part={file ? part : undefined}
                  >
                    {page[part]}
                  </span>
                </div>
              ))}
            </>
          )}
          {(!current || pending) && (
            <div role="status" className={css.feedback}>
              {t('capabilities.tool.loading')}
            </div>
          )}
          {current && error && (
            <div className={css.feedback}>
              <span role="alert">
                {t(
                  error === 'offline'
                    ? 'conversation.shell.offline'
                    : error === 'update'
                      ? 'conversation.file.detailUpdate'
                      : 'conversation.shell.unavailable',
                )}
              </span>
              <button type="button" onClick={() => void read(0)}>
                {t('common.retry')}
              </button>
            </div>
          )}
          {!pending && page?.next != null && (
            <button
              type="button"
              onClick={() => {
                if (page.next !== null) void read(page.next)
              }}
            >
              {t('conversation.shell.more')}
            </button>
          )}
        </section>
      )}
    </>
  )
}
