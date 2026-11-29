import { FolderDialogs, FolderSection, EntryFolderMenu } from './FolderControls.tsx'
import { useDialogueFolders, draggableEntry } from './folder-state.ts'
import {
  useConversationManagement,
  ManagementMenuItems,
  ConversationManagementStatus,
} from './ConversationManagement.tsx'
import { useOpenEmployeeDialogue } from '../EmployeeChatButton.tsx'
import { useEffect, useId, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import clsx from 'clsx'
import { ArchiveRestore, Plus, RefreshCw, Search, X } from 'lucide-react'
import type {
  ConversationDirectoryItem,
  ConversationPresentation,
  DialogueEmployee,
} from '@teloa/protocol'
import { useI18n } from '../../i18n/provider.tsx'
import { useDirectoryPages } from '../../work/directory-data.ts'
import { conversationIdFromHash } from '../../route-query.ts'
import { DirectoryFilterPopover } from '../../DirectoryFilterPopover.tsx'
import { useKeyboard, useKeyboardTarget } from '../../shortcuts/use-shortcuts.ts'
import { RequestStatus, useBusinessRead } from '../../business/read.tsx'
import { conversationHeaderCopy } from '../../conversation-header-copy.ts'
import { EmployeeAvatar } from '../../EmployeeAvatar.tsx'
import { DirectoryTypeButtons } from './DirectoryTypeButtons.tsx'
import { directoryVisit, rememberDirectoryType, visitDirectoryType } from './type-navigation.ts'
import css from './WorkDirectory.module.css'
import folder from './DialogueDirectory.module.css'
import directory from '../../DirectoryPane.module.css'

export function ConversationDirectory({
  query,
  kind,
  setKind,
  actor,
  topicChanged,
  session,
  search,
  selected,
  open,
  create,
  revision,
  focus,
  onFocus,
  close,
  children,
}: {
  actor: DialogueEmployee | undefined
  topicChanged: (topic: string | undefined) => void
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
  close: () => void
  children: ReactNode
}) {
  const employeeChat = useOpenEmployeeDialogue(session)
  const { t, locale, dateTime } = useI18n(),
    input = useRef<HTMLInputElement>(null)
  const [applied, setApplied] = useState(query.trim()),
    [retry, setRetry] = useState(0),
    [archived, showArchived] = useState(false)
  const org = useDialogueFolders(session, revision + retry)
  const stateName = useId()
  const manage = useConversationManagement(session, () => setRetry((n) => n + 1))
  const keyboard = useKeyboard()
  const presentation = useBusinessRead<ConversationPresentation>(
    selected ? '/api/work/conversations/' + encodeURIComponent(selected) + '/presentation' : null,
    revision + retry,
    true,
  )
  const current = presentation.data
  function titleFor(row: Pick<ConversationPresentation, 'title' | 'isPrimary'>, employee?: string) {
    if (row.title?.trim()) return row.title
    if (employee) return t('conversationDirectory.employeeTitle', { name: employee })
    return row.isPrimary ? conversationHeaderCopy(locale, 'main') : t('navigation.newConversation')
  }
  const currentTitle = current && titleFor(current, actor?.name)
  useLayoutEffect(() => {
    topicChanged(currentTitle)
    return () => topicChanged(undefined)
  }, [currentTitle, topicChanged])
  type Shortcut = 'rename' | 'archive'
  const pendingShortcut = useRef<{ id: string; action: Shortcut }>()
  function applyShortcut() {
    const request = pendingShortcut.current
    if (!request) return
    if (request.id !== selected || presentation.error || manage.write.busy) {
      pendingShortcut.current = undefined
      return
    }
    if (!current) return
    pendingShortcut.current = undefined
    if (current.archived || (request.action === 'archive' && current.isPrimary)) return
    const target = {
      id: current.id,
      title: titleFor(current, actor?.name),
      revision: current.revision,
    }
    if (request.action === 'rename') manage.begin(target)
    else void manage.apply(target, { kind: 'archive' })
  }
  function command(action: Shortcut) {
    if (!selected || presentation.error || manage.write.busy || current?.archived) return
    if (action === 'archive' && current?.isPrimary) return
    return () => {
      pendingShortcut.current = { id: selected, action }
      applyShortcut()
    }
  }
  useKeyboardTarget(keyboard, 'session.rename', () => command('rename'))
  useKeyboardTarget(keyboard, 'session.archive', () => command('archive'))
  // The first visible message can arrive before the selected conversation's management revision.
  useEffect(applyShortcut, [selected, current, presentation.error])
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
    '/api/work/conversations?' +
    new URLSearchParams({
      query: applied,
      kind,
      limit: '50',
      ...(archived ? { state: 'archived' } : {}),
    })
  const hasFolders = !!org.state?.folders.length
  const groupResults = !!applied || archived
  const unfiledPath = groupResults ? path : path + '&folder=unfiled'
  const { page, fresh, error, more, loadingMore } = useDirectoryPages<ConversationDirectoryItem>(
    unfiledPath,
    revision + retry + (org.state?.revision ?? 0),
    { preserveVisibleRange: true },
  )
  const ready = query.trim() === applied
  function renderRow(row: ConversationDirectoryItem) {
    const title = titleFor(row, row.employee?.name)
    if (row.archived)
      return (
        <div key={row.id} className={clsx(css.row, directory.row)} data-session-id={row.id}>
          <div className={clsx(css.archived, directory.rowBody)}>
            <span>{title}</span>
            <small className={directory.metadata}>{t('status.archived')}</small>
            {row.match && (
              <small className={directory.summary}>
                {t('workDirectory.contentMatch', { snippet: row.match.snippet })}
              </small>
            )}
          </div>
          <button
            type="button"
            className={css.more}
            aria-label={t('conversationManagement.restore') + ' · ' + title}
            disabled={manage.write.busy}
            onClick={() =>
              void manage.apply(
                { id: row.id, title, revision: row.managementRevision },
                { kind: 'restore' },
              )
            }
          >
            <ArchiveRestore size={16} />
          </button>
        </div>
      )
    return (
      <div
        key={row.id}
        {...draggableEntry(org, { kind: 'conversation', id: row.id }, row.folderId)}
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
            <EmployeeAvatar
              assistant={!row.employee}
              avatarKey={row.employee?.avatarKey ?? undefined}
              size="sm"
            />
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
                  {[row.employee.name, row.employee.projectTitle].filter(Boolean).join(' · ')}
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
        <EntryFolderMenu
          org={org}
          entry={{ kind: 'conversation', id: row.id }}
          title={title}
          folderId={row.folderId}
        >
          <ManagementMenuItems row={row} title={title} manage={manage} />
        </EntryFolderMenu>
      </div>
    )
  }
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
          <button
            type="button"
            disabled={!org.state || org.busy}
            onClick={() => org.open({ kind: 'create' })}
          >
            {t('folders.create')}
          </button>
        </DirectoryFilterPopover>
        <DirectoryFilterPopover label={t('conversationDirectory.filters')}>
          {(closeFilter) => (
            <>
              <fieldset>
                <legend>{t('conversationDirectory.state')}</legend>
                {[false, true].map((value) => (
                  <label key={String(value)}>
                    <input
                      type="radio"
                      name={stateName}
                      checked={archived === value}
                      onChange={() => showArchived(value)}
                    />
                    {t(value ? 'workDirectory.tab.archived' : 'workDirectory.tab.active')}
                  </label>
                ))}
              </fieldset>
              <div className={css.panelActions}>
                <button
                  type="button"
                  disabled={!ready || (!fresh && !error)}
                  onClick={() => setRetry((n) => n + 1)}
                >
                  <RefreshCw size={16} />
                  {t('workDirectory.refresh')}
                </button>
                <button
                  type="button"
                  onClick={() => {
                    closeFilter()
                    close()
                  }}
                >
                  <X size={16} />
                  {t('workDirectory.close')}
                </button>
              </div>
            </>
          )}
        </DirectoryFilterPopover>
      </div>
      {employeeChat.error && <p role="alert">{t('employeeDialogue.unavailable')}</p>}
      <DirectoryTypeButtons
        active={kind}
        focusOnMount={directoryVisit(session)?.keyboard === true}
        choose={(type, keyboard) => {
          // The route already names the conversation while its first response is still in flight.
          const conversation = conversationIdFromHash() ?? selected ?? null
          const visit = { session, conversation, keyboard, type }
          if (type === 'group') {
            rememberDirectoryType({ ...visit, type: kind })
            visitDirectoryType(visit)
          } else {
            rememberDirectoryType(visit)
            setKind(type)
          }
        }}
      />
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
              {!page.items.length && (!hasFolders || groupResults) && (
                <p role="status">
                  {t(
                    query.trim()
                      ? 'workDirectory.empty.noMatch'
                      : 'workDirectory.empty.conversationTitle',
                  )}
                </p>
              )}
              <div className={clsx(css.rows, directory.rows)}>
                {org.state?.folders.map((f) => {
                  const matches = groupResults
                    ? page.items.filter((row) => row.folderId === f.id)
                    : []
                  if (archived && !matches.length) return null
                  return (
                    <FolderSection
                      key={f.id}
                      org={org}
                      folder={f}
                      count={groupResults ? matches.length : f[kind]}
                      query={applied}
                    >
                      {groupResults ? (
                        matches.map(renderRow)
                      ) : f[kind] > 0 ? (
                        <FiledConversations
                          path={path + '&folder=' + f.id}
                          revision={revision + retry + (org.state?.revision ?? 0)}
                          renderRow={renderRow}
                        />
                      ) : (
                        <p className={folder.empty}>{t('workDirectory.empty.conversationTitle')}</p>
                      )}
                    </FolderSection>
                  )
                })}
                <FolderSection org={org} count={page.items.length} query={applied}>
                  {page.items.filter((row) => !hasFolders || !row.folderId).map(renderRow)}
                </FolderSection>
              </div>
              {page.next && (
                <MoreConversations
                  key={unfiledPath}
                  fresh={fresh}
                  loading={loadingMore}
                  more={more}
                />
              )}
            </>
          )
        )}
      </div>
      <ConversationManagementStatus manage={manage} revision={revision + retry} />
      <FolderDialogs org={org} />
      {children}
    </section>
  )
}

function MoreConversations({
  fresh,
  loading,
  more,
}: {
  fresh: boolean
  loading: boolean
  more: () => Promise<void>
}) {
  const { t } = useI18n()
  const [queued, setQueued] = useState(false)
  useEffect(() => {
    if (queued && fresh && !loading) {
      setQueued(false)
      void more()
    }
  }, [queued, fresh, loading, more])

  return (
    <button type="button" disabled={loading || queued} onClick={() => setQueued(true)}>
      {t('plan.directory.more')}
    </button>
  )
}

function FiledConversations({
  path,
  revision,
  renderRow,
}: {
  path: string
  revision: number
  renderRow: (item: ConversationDirectoryItem) => ReactNode
}) {
  const { t } = useI18n(),
    [retry, setRetry] = useState(0)
  const { page, fresh, error, more, loadingMore } = useDirectoryPages<ConversationDirectoryItem>(
    path,
    revision + retry,
    {
      preserveVisibleRange: true,
    },
  )
  if (error)
    return (
      <>
        <RequestStatus error={error} />
        <button type="button" onClick={() => setRetry((n) => n + 1)}>
          {t('common.retry')}
        </button>
      </>
    )
  if (!page) return <RequestStatus />
  return (
    <>
      {page.items.map(renderRow)}
      {page.next && (
        <MoreConversations key={path} fresh={fresh} loading={loadingMore} more={more} />
      )}
    </>
  )
}
