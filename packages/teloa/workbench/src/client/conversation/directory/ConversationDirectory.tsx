import { useOpenEmployeeDialogue } from '../EmployeeChatButton.tsx'
import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import clsx from 'clsx'
import { Plus, Search, X } from 'lucide-react'
import type { ConversationDirectoryItem, DialogueEmployee } from '@teloa/protocol'
import { useI18n } from '../../i18n/provider.tsx'
import { useDirectoryPages } from '../../work/directory-data.ts'
import { DirectoryFilterPopover } from '../../DirectoryFilterPopover.tsx'
import { RequestStatus } from '../../business/read.tsx'
import { conversationHeaderCopy } from '../../conversation-header-copy.ts'
import { EmployeeAvatar } from '../../EmployeeAvatar.tsx'
import { groupLink } from '../../groups/route.ts'
import css from './WorkDirectory.module.css'
import folder from './DialogueDirectory.module.css'
import directory from '../../DirectoryPane.module.css'

export function ConversationDirectory({
  query,
  kind,
  setKind,
  actor,
  session,
  search,
  selected,
  open,
  create,
  revision,
  focus,
  onFocus,
  children,
}: {
  actor: DialogueEmployee | undefined
  session: string
  kind: 'assistant' | 'employee'
  setKind: (kind: 'assistant' | 'employee') => void
  query: string
  search: (value: string) => void
  selected: string | undefined
  open: (id: string, message?: string) => void
  create: () => void
  revision: number
  focus: boolean
  onFocus: () => void
  children: ReactNode
}) {
  const employeeChat = useOpenEmployeeDialogue(session)
  const { t, locale, dateTime } = useI18n(),
    input = useRef<HTMLInputElement>(null)
  const [applied, setApplied] = useState(query.trim()),
    [retry, setRetry] = useState(0)
  useEffect(() => {
    const timer = setTimeout(() => setApplied(query.trim()), 160)
    return () => clearTimeout(timer)
  }, [query])
  useLayoutEffect(() => {
    if (focus && selected && input.current?.getClientRects().length) {
      input.current.focus()
      input.current.select()
      onFocus()
    }
  }, [focus, onFocus, selected])
  function shortTime(value: string) {
    const date = new Date(value),
      today = new Date()
    return dateTime(
      value,
      date.toDateString() === today.toDateString()
        ? { hour: '2-digit', minute: '2-digit' }
        : {
            month: 'numeric',
            day: 'numeric',
            ...(date.getFullYear() === today.getFullYear() ? {} : { year: '2-digit' }),
          },
    )
  }
  const path =
    '/api/work/conversations?' + new URLSearchParams({ query: applied, kind, limit: '50' })
  const { page, error, more } = useDirectoryPages<ConversationDirectoryItem>(path, revision + retry)
  const ready = query.trim() === applied
  return (
    <section
      data-teloa-pane="directory"
      className={clsx(css.directory, directory.pane)}
      aria-label={t('shell.conversationDirectory')}
    >
      <div className={css.searchRow}>
        <label data-teloa-field-shell className={clsx(css.search, directory.search)}>
          <Search size={14} />
          <input
            ref={input}
            aria-label={t('workDirectory.search.aria')}
            placeholder={t('workDirectory.search.placeholder')}
            value={query}
            maxLength={240}
            onChange={(e) => search(e.target.value)}
          />
          {query && (
            <button
              type="button"
              aria-label={t('workDirectory.search.clear')}
              onClick={() => {
                search('')
                input.current?.focus()
              }}
            >
              <X size={14} />
            </button>
          )}
        </label>
        <DirectoryFilterPopover
          label={t('conversationDirectory.new')}
          icon={<Plus size={18} />}
          closeOnSelect
          panelClassName={css.createPanel}
        >
          {kind === 'employee' && actor ? (
            <button
              type="button"
              disabled={employeeChat.busy}
              onClick={() =>
                void employeeChat.open(
                  { team: actor.teamId, employee: actor.id, project: actor.projectId },
                  'new',
                )
              }
            >
              {t('navigation.newConversation')}
            </button>
          ) : kind === 'employee' ? (
            <button
              type="button"
              onClick={() => {
                location.hash = 'employees'
              }}
            >
              {t('navigation.v2.colleagues')}
            </button>
          ) : (
            <button type="button" onClick={create}>
              {t('navigation.newConversation')}
            </button>
          )}
        </DirectoryFilterPopover>
      </div>
      {employeeChat.error && <p role="alert">{t('employeeDialogue.unavailable')}</p>}
      <div className={folder.types} role="group" aria-label={t('shell.conversationDirectory')}>
        <button
          type="button"
          aria-pressed={kind === 'assistant'}
          onClick={() => setKind('assistant')}
        >
          {t('conversationDirectory.chats')}
        </button>
        <button
          type="button"
          aria-pressed={kind === 'employee'}
          onClick={() => setKind('employee')}
        >
          {t('business.scope.stat.staff')}
        </button>
        <button
          type="button"
          aria-pressed={false}
          onClick={() => {
            location.hash = groupLink()
          }}
        >
          {t('conversationDirectory.groups')}
        </button>
      </div>
      <div className={css.directoryScroll}>
        {!ready || (!page && !error) ? (
          <p role="status">{t('workDirectory.syncing')}</p>
        ) : error ? (
          <>
            <RequestStatus error={error} />
            <button type="button" onClick={() => setRetry((n) => n + 1)}>
              {t('common.retry')}
            </button>
          </>
        ) : (
          page && (
            <>
              {!page.items.length && (
                <p role="status">
                  {t(
                    query.trim()
                      ? 'workDirectory.empty.noMatch'
                      : 'workDirectory.empty.conversationTitle',
                  )}
                </p>
              )}
              <div className={clsx(css.rows, directory.rows)}>
                {page.items.map((row) => {
                  const title =
                    row.title ??
                    (row.employee
                      ? t('conversationDirectory.employeeTitle', { name: row.employee.name })
                      : null) ??
                    (row.isPrimary
                      ? conversationHeaderCopy(locale, 'main')
                      : t('navigation.newConversation'))
                  return (
                    <div
                      key={row.id}
                      className={clsx(css.row, directory.row)}
                      data-session-id={row.id}
                      data-active={row.id === selected ? true : undefined}
                    >
                      <button
                        type="button"
                        className={css.open}
                        aria-current={row.id === selected ? 'page' : undefined}
                        onClick={() => open(row.id, row.match?.messageId)}
                      >
                        <span className={css.mailRow}>
                          <EmployeeAvatar assistant={!row.employee} size="sm" />
                          <span className={clsx(css.mailBody, directory.rowBody)}>
                            <span className={css.rowTop}>
                              <strong>{title}</strong>
                              <time
                                dateTime={row.updatedAt}
                                title={dateTime(row.updatedAt, {
                                  year: 'numeric',
                                  month: 'long',
                                  day: 'numeric',
                                  hour: '2-digit',
                                  minute: '2-digit',
                                })}
                              >
                                {shortTime(row.updatedAt)}
                              </time>
                            </span>
                            {row.employee && (
                              <small>
                                {[row.employee.name, row.employee.projectTitle]
                                  .filter(Boolean)
                                  .join(' · ')}
                              </small>
                            )}
                            {row.match && (
                              <small className={directory.summary}>
                                {t('workDirectory.contentMatch', { snippet: row.match.snippet })}
                              </small>
                            )}
                          </span>
                        </span>
                      </button>
                    </div>
                  )
                })}
              </div>
              {page.next && (
                <button type="button" onClick={() => void more()}>
                  {t('plan.directory.more')}
                </button>
              )}
            </>
          )
        )}
      </div>
      {children}
    </section>
  )
}
