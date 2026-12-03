import { DirectoryMoreButton } from '../../work/DirectoryMoreButton.tsx'
import { FolderDialogs, FolderSection } from './FolderControls.tsx'
import { useDialogueFolders } from './folder-state.ts'
import {
  useConversationManagement,
  ConversationManagementStatus,
} from './ConversationManagement.tsx'
import { useOpenEmployeeDialogue } from '../EmployeeChatButton.tsx'
import {
  Suspense,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
} from 'react'
import clsx from 'clsx'
import { Archive, Plus, RefreshCw, Search, X } from 'lucide-react'
import type {
  ConversationDirectoryItem,
  ConversationPresentation,
  DialogueEmployee,
} from '@teloa/protocol'
import { useI18n } from '../../i18n/provider.tsx'
import {
  useDirectoryPages,
  useDirectoryFirstPages,
  type DirectoryFirstPages,
  useDirectorySearch,
  type DirectoryOwner,
} from '../../work/directory-data.ts'
import { useWorkbenchHash } from '../../route-query.ts'
import { DirectoryFilterPopover } from '../../DirectoryFilterPopover.tsx'
import { useKeyboard, useKeyboardTarget } from '../../shortcuts/use-shortcuts.ts'
import { RequestStatus, useBusinessRead } from '../../business/read.tsx'
import { conversationHeaderCopy } from '../../conversation-header-copy.ts'
import { ConversationHistoryRow } from './ConversationHistoryRow.tsx'
import { DirectoryTypeButtons } from './DirectoryTypeButtons.tsx'
import { directoryVisit, useDirectoryType, type DirectoryType } from './type-navigation.ts'
import { loadWorkbenchPage } from '../../load-workbench-page.tsx'
import { GroupDirectoryRows } from './GroupDirectoryRows.tsx'
import { groupLink } from '../../groups/route.ts'
import css from './WorkDirectory.module.css'
import folder from './DialogueDirectory.module.css'
import directory from '../../DirectoryPane.module.css'

const CreateGroup = loadWorkbenchPage(async () => ({
  default: (await import('../../groups/GroupSettings.tsx')).GroupSettings,
}))

function directoryPath(kind: DirectoryType, query: string, archived: boolean) {
  return (
    '/api/work/conversations?' +
    new URLSearchParams({
      query,
      kind,
      limit: '50',
      ...(archived && { state: 'archived' }),
    })
  )
}
const employeeFirstPage = directoryPath('employee', '', false) + '&folder=unfiled'

export function ConversationDirectory({
  owner,
  groupId,
  entryOpened,
  actor,
  topicChanged,
  selected,
  open,
  create,
  revision,
  focus,
  onFocus,
  close,
}: {
  owner: DirectoryOwner
  groupId?: string | null
  entryOpened: () => void
  actor?: DialogueEmployee | undefined
  topicChanged?: (topic: string | undefined) => void
  selected?: string | undefined
  open: (id: string, message?: string) => void
  create: () => void
  revision: number
  focus: boolean
  onFocus: () => void
  close: () => void
}) {
  const session = owner.sessionId
  const { kind, choose } = useDirectoryType(
    session,
    groupId !== undefined ? 'group' : actor ? 'employee' : 'assistant',
  )
  const hash = useWorkbenchHash()
  const linkedQuery = hash.startsWith('#conversations?')
    ? new URLSearchParams(hash.split('?')[1]).get('query')
    : null
  const [queries, setQueries] = useState<Record<DirectoryType, string>>({
    assistant: linkedQuery ?? '',
    employee: '',
    group: '',
  })
  const query = queries[kind]
  const search = (value: string) => setQueries((previous) => ({ ...previous, [kind]: value }))
  useEffect(() => {
    if (linkedQuery !== null) setQueries((previous) => ({ ...previous, assistant: linkedQuery }))
  }, [hash, linkedQuery])
  const [creatingGroup, setCreatingGroup] = useState(false)
  const employeeChat = useOpenEmployeeDialogue(session)
  const { t, locale } = useI18n(),
    input = useRef<HTMLInputElement>(null)
  const assistantQuery = useDirectorySearch(queries.assistant)
  const employeeQuery = useDirectorySearch(queries.employee)
  const applied = kind === 'employee' ? employeeQuery : assistantQuery
  const [retry, setRetry] = useState(0),
    [archiveFilters, setArchiveFilters] = useState({ assistant: false, employee: false })
  const archived = kind !== 'group' && archiveFilters[kind]
  const showArchived = (value: boolean) => {
    if (kind !== 'group') setArchiveFilters((previous) => ({ ...previous, [kind]: value }))
  }
  // Reuse existing folder drafts and request receipts when entering either directory.
  const folderScope = kind === 'group' ? session + ':' + owner.workspace.id : session
  const org = useDialogueFolders(folderScope, revision + retry)
  const stateName = useId()
  const manage = useConversationManagement(
    session,
    () => setRetry((n) => n + 1),
    (id) => {
      showArchived(false)
      open(id)
    },
  )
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
    topicChanged?.(currentTitle)
    return () => topicChanged?.(undefined)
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
    if (current.archived) return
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
    return () => {
      pendingShortcut.current = { id: selected, action }
      applyShortcut()
    }
  }
  useKeyboardTarget(keyboard, 'session.rename', () => command('rename'))
  useKeyboardTarget(keyboard, 'session.archive', () => command('archive'))
  // The first visible message can arrive before the selected conversation's management revision.
  useEffect(applyShortcut, [selected, current, presentation.error])
  useLayoutEffect(() => {
    if (focus && (selected || groupId !== undefined) && input.current?.getClientRects().length) {
      input.current.focus()
      input.current.select()
      onFocus()
    }
  }, [focus, onFocus, selected, groupId])
  const [now, setNow] = useState(Date.now)
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 60_000)
    return () => window.clearInterval(timer)
  }, [])
  const path = directoryPath(kind, applied, archived)
  const directoryRevision = revision + retry + (org.state?.revision ?? 0)
  const firstPages = useDirectoryFirstPages<ConversationDirectoryItem>(
    session + ':' + owner.workspace.id,
    directoryRevision,
  )
  const hasFolders = !!org.state?.folders.length
  const flatResults = !!applied || archived
  const showFolders = hasFolders && !flatResults
  const unfiledPath = flatResults ? path : path + '&folder=unfiled'
  const { page, fresh, error, more, loadingMore } = useDirectoryPages<ConversationDirectoryItem>(
    kind === 'group' || query.trim() !== applied ? null : unfiledPath,
    directoryRevision,
    { preserveVisibleRange: true, firstPages: flatResults ? undefined : firstPages },
  )
  const ready = query.trim() === applied
  const defaultEmployeeList = !queries.employee.trim() && !archiveFilters.employee
  function prepareDirectory(type: DirectoryType) {
    if (type === 'employee' && kind !== type && defaultEmployeeList)
      void firstPages.read(employeeFirstPage).catch(() => {})
  }
  const primed = useRef(false)
  const foldersReady = !!org.state
  useEffect(() => {
    if (
      primed.current ||
      kind !== 'assistant' ||
      !ready ||
      flatResults ||
      !foldersReady ||
      !defaultEmployeeList ||
      !input.current?.getClientRects().length
    )
      return
    let current = true
    void firstPages.read(employeeFirstPage).then(
      () => {
        if (current) primed.current = true
      },
      () => {},
    )
    return () => {
      current = false
    }
  }, [kind, ready, flatResults, foldersReady, defaultEmployeeList, firstPages])
  function renderRow(row: ConversationDirectoryItem) {
    const title = titleFor(row, row.employee?.name)
    return (
      <ConversationHistoryRow
        key={row.id}
        row={row}
        title={title}
        active={row.id === selected}
        open={() => open(row.id, row.match?.messageId)}
        org={org}
        manage={manage}
        now={now}
        revision={revision + retry}
      />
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
            aria-label={t(
              kind === 'group' ? 'collaboration.search.aria' : 'workDirectory.search.aria',
            )}
            placeholder={t(
              kind === 'group' ? 'collaboration.search.aria' : 'workDirectory.search.placeholder',
            )}
            title={kind === 'group' ? t('collaboration.search.placeholder') : undefined}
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
          {kind === 'group' ? (
            <button type="button" onClick={() => setCreatingGroup(true)}>
              {t('collaboration.action.new')}
            </button>
          ) : kind === 'employee' && actor ? (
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
        <DirectoryFilterPopover
          label={t(
            kind === 'group'
              ? 'conversationDirectory.groupOptions'
              : 'conversationDirectory.filters',
          )}
        >
          {(closeFilter) => (
            <>
              {kind !== 'group' && (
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
              )}
              <div className={css.panelActions}>
                <button
                  type="button"
                  disabled={kind !== 'group' && (!ready || (!fresh && !error))}
                  onClick={() => setRetry((n) => n + 1)}
                >
                  <RefreshCw size={16} />
                  {t(
                    kind === 'group'
                      ? 'conversationDirectory.refreshGroups'
                      : 'workDirectory.refresh',
                  )}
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
        choose={choose}
        prepare={prepareDirectory}
      />
      {archived && (
        <div className={css.archiveScope}>
          <button
            type="button"
            onClick={() => showArchived(false)}
            aria-label={t('conversationManagement.showActive')}
            title={t('conversationManagement.showActive')}
          >
            <Archive size={13} aria-hidden />
            {t('workDirectory.tab.archived')}
            <X size={12} aria-hidden />
          </button>
        </div>
      )}
      <div className={css.directoryScroll}>
        {kind === 'group' ? (
          <GroupDirectoryRows
            org={org}
            query={query}
            revision={revision + retry + (org.state?.revision ?? 0)}
            selected={groupId}
            retry={() => setRetry((n) => n + 1)}
            onSelect={entryOpened}
          />
        ) : !ready || (!page && !error && !showFolders) ? (
          <p role="status">{t('workDirectory.syncing')}</p>
        ) : error ? (
          <>
            <RequestStatus error={error} />
            <button type="button" onClick={() => setRetry((n) => n + 1)}>
              {t('common.retry')}
            </button>
          </>
        ) : (
          (page || showFolders) && (
            <>
              {page && !page.items.length && (!hasFolders || flatResults) && (
                <p role="status">
                  {t(
                    query.trim()
                      ? 'workDirectory.empty.noMatch'
                      : archived
                        ? 'workDirectory.empty.archived'
                        : 'workDirectory.empty.conversationTitle',
                  )}
                </p>
              )}
              <div className={clsx(css.rows, directory.rows)}>
                {org.state?.folders.map((f) => {
                  const matches = flatResults
                    ? (page?.items.filter((row) => row.folderId === f.id) ?? [])
                    : []
                  if (archived && !matches.length) return null
                  return (
                    <FolderSection
                      key={f.id}
                      org={org}
                      folder={f}
                      count={flatResults ? matches.length : f[kind]}
                      query={applied}
                    >
                      {flatResults ? (
                        matches.map(renderRow)
                      ) : f[kind] > 0 ? (
                        <FiledConversations
                          path={path + '&folder=' + f.id}
                          revision={directoryRevision}
                          firstPages={firstPages}
                          renderRow={renderRow}
                        />
                      ) : (
                        <p className={folder.empty}>{t('workDirectory.empty.conversationTitle')}</p>
                      )}
                    </FolderSection>
                  )
                })}
                <FolderSection org={org} count={page?.items.length ?? 0} query={applied}>
                  {page ? (
                    page.items.filter((row) => !hasFolders || !row.folderId).map(renderRow)
                  ) : (
                    <p role="status">{t('workDirectory.syncing')}</p>
                  )}
                </FolderSection>
              </div>
              {page?.next && (
                <DirectoryMoreButton
                  label={t('plan.directory.more')}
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
      {creatingGroup && (
        <Suspense fallback={<RequestStatus />}>
          <CreateGroup
            group={null}
            initialMembers={false}
            scope={owner.workspace.id + ':' + session}
            revision={revision}
            close={() => setCreatingGroup(false)}
            saved={(id) => {
              setCreatingGroup(false)
              location.hash = groupLink(id)
              entryOpened()
            }}
          />
        </Suspense>
      )}
    </section>
  )
}

function FiledConversations({
  path,
  revision,
  firstPages,
  renderRow,
}: {
  path: string
  revision: number
  firstPages: DirectoryFirstPages<ConversationDirectoryItem>
  renderRow: (item: ConversationDirectoryItem) => ReactNode
}) {
  const { t } = useI18n(),
    [retry, setRetry] = useState(0)
  const { page, fresh, error, more, loadingMore } = useDirectoryPages<ConversationDirectoryItem>(
    path,
    revision + retry,
    {
      preserveVisibleRange: true,
      firstPages,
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
        <DirectoryMoreButton
          label={t('plan.directory.more')}
          key={path}
          fresh={fresh}
          loading={loadingMore}
          more={more}
        />
      )}
    </>
  )
}
