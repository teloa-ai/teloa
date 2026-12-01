import { useEffect, useId, useLayoutEffect, useRef, useState } from 'react'
import {
  ArrowUpRight,
  ArrowUp,
  ArrowDown,
  CornerDownLeft,
  Search,
  X,
  MessageCircle,
  Users,
  CheckSquare,
  Bot,
  Folder,
  FileText,
  Sparkles,
  Store,
  Clock,
  Loader2,
} from 'lucide-react'
import {
  workspaceSearchTabs as kinds,
  type WorkspaceSearchKind,
  type WorkspaceSearchPage,
  type WorkspaceSearchTab,
} from '@teloa/protocol'
import { openDialog } from '../dialog-focus.ts'
import { useDialogDismiss } from '../use-dialog-dismiss.ts'
import { useMousePress } from '../use-mouse-press.ts'
import { useI18n } from '../i18n/provider.tsx'
import type { MessageKey } from '../i18n/messages.ts'
import { EmployeeAvatar } from '../EmployeeAvatar.tsx'
import { useBusinessRead } from '../business/read.tsx'
import { useWorkChanges, type DirectoryOwner } from '../work/directory-data.ts'
import { readPosition, savePosition, resultLink } from './navigation.ts'
import css from './WorkspaceSearch.module.css'

type Hit = WorkspaceSearchPage['items'][number]
const labels = {
  conversation: 'workDirectory.conversation',
  task: 'attention.source.task',
  group: 'shell.messageType.group',
  role: 'navigation.team',
  business: 'navigation.spaces',
  knowledge: 'navigation.resources',
  capability: 'capabilityCenter.myResources',
  market: 'capabilityCenter.myResources',
  plan: 'navigation.plans',
} as const satisfies Record<WorkspaceSearchKind, MessageKey>
const details: Partial<Record<WorkspaceSearchKind, MessageKey>> = {
  group: 'workspaceSearch.detail.group',
  business: 'workspaceSearch.detail.business',
  knowledge: 'workspaceSearch.detail.knowledge',
  market: 'workspaceSearch.detail.market',
}
const states: Record<string, MessageKey | undefined> = {
  active: 'status.enabled',
  paused: 'status.paused',
  retired: 'status.archived',
  completed: 'status.completed',
  running: 'status.running',
  waiting: 'status.waiting',
  cancelled: 'status.cancelled',
  ready: 'status.ready',
  blocked: 'status.blocked',
}
const resultIcons = {
  conversation: MessageCircle,
  group: Users,
  task: CheckSquare,
  plan: Clock,
  role: Bot,
  business: Folder,
  knowledge: FileText,
  capability: Sparkles,
  market: Store,
}
export default function WorkspaceSearch({
  owner,
  entryId,
  close,
  visit,
  onSessionRefresh,
}: {
  owner: DirectoryOwner
  entryId: string
  close: () => void
  visit: (target: string) => void
  onSessionRefresh: () => void
}) {
  const { t, locale } = useI18n()
  const scope = owner.sessionId + ':' + owner.workspace.id
  const [initial] = useState(() => readPosition(scope, entryId, locale))
  const [query, setQuery] = useState(initial.query),
    [applied, setApplied] = useState(initial.query.trim())
  const [selectedKind, setSelectedKind] = useState(initial.category),
    [selectedKey, setSelectedKey] = useState(initial.selected),
    [pages, setPages] = useState(initial.pages)
  const dialog = useRef<HTMLDialogElement>(null),
    input = useRef<HTMLInputElement>(null),
    scroller = useRef<HTMLDivElement>(null)
  const rememberedTop = useRef(initial.top),
    restoreScroll = useRef(true)
  const resultList = useId(),
    optionPrefix = useId(),
    options = useRef(new Map<string, HTMLButtonElement>())
  const { revision, refresh } = useWorkChanges(owner, null, onSessionRefresh, true)
  const trimmedQuery = query.trim(),
    cursor = pages.at(-1)
  const path =
    '/api/work/search?' +
    new URLSearchParams({
      q: applied,
      category: selectedKind,
      locale,
      ...(cursor ? { cursor } : {}),
    })
  const response = useBusinessRead<WorkspaceSearchPage>(
    trimmedQuery === applied ? path : null,
    revision,
    true,
  )
  const page = response.data,
    visibleResults = page?.items ?? [],
    loading = !page && !response.error
  const unavailable =
    page?.unavailable.length && (selectedKind === 'all' || selectedKind === 'resource')
  const messageSearch =
    trimmedQuery !== '' && (selectedKind === 'all' || selectedKind === 'conversation')
  const keys = [...visibleResults.map((row) => row.key), ...(messageSearch ? ['messages'] : [])]
  const activeKey = keys.includes(selectedKey) ? selectedKey : keys[0],
    activeIndex = activeKey ? keys.indexOf(activeKey) : -1
  const optionId = (key: string) => optionPrefix + '-' + keys.indexOf(key)
  function remember(selected = selectedKey) {
    savePosition(scope, entryId, {
      locale,
      query,
      category: selectedKind,
      pages,
      selected,
      top:
        !restoreScroll.current && scroller.current
          ? scroller.current.scrollTop
          : rememberedTop.current,
    })
  }
  function dismiss() {
    remember()
    close()
  }
  const dismissEvents = useDialogDismiss(dismiss)
  const optionPress = useMousePress()
  useLayoutEffect(() => openDialog(dialog.current, input.current), [])
  useLayoutEffect(() => {
    if (page && restoreScroll.current && scroller.current) {
      scroller.current.scrollTop = rememberedTop.current
      restoreScroll.current = false
    }
  }, [page])
  useEffect(() => {
    const time = setTimeout(() => setApplied(trimmedQuery), 140)
    return () => clearTimeout(time)
  }, [trimmedQuery])
  useEffect(() => {
    const persist = () => remember()
    window.addEventListener('pagehide', persist)
    window.addEventListener('popstate', persist)
    return () => {
      window.removeEventListener('pagehide', persist)
      window.removeEventListener('popstate', persist)
    }
  }, [scope, entryId, query, selectedKind, pages, selectedKey])
  function resetPosition() {
    rememberedTop.current = 0
    restoreScroll.current = true
    setSelectedKey('')
  }
  function selectKind(kind: WorkspaceSearchTab) {
    setSelectedKind(kind)
    setPages([])
    resetPosition()
  }
  function changePage(next: string[]) {
    setPages(next)
    resetPosition()
    input.current?.focus()
  }
  function kindCount(kind: WorkspaceSearchTab) {
    if (!page) return 0
    if (kind === 'all') return Object.values(page.counts).reduce((a, b) => a + b, 0)
    if (kind === 'resource') return page.counts.capability + page.counts.market
    return page.counts[kind]
  }
  function choose(row: Hit) {
    remember(row.key)
    visit(resultLink(row))
  }
  function chooseMessages() {
    remember('messages')
    visit('#conversations?' + new URLSearchParams({ query: trimmedQuery }))
  }
  function navigate(event: React.KeyboardEvent) {
    if (event.nativeEvent.isComposing) return
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault()
      if (keys.length) {
        const key =
          keys[(activeIndex + (event.key === 'ArrowDown' ? 1 : -1) + keys.length) % keys.length]!
        setSelectedKey(key)
        options.current.get(key)?.scrollIntoView({ block: 'nearest' })
      }
      input.current?.focus()
    } else if (event.key === 'Enter' && activeKey) {
      event.preventDefault()
      if (activeKey === 'messages') chooseMessages()
      else {
        const row = visibleResults.find((row) => row.key === activeKey)
        if (row) choose(row)
      }
    }
  }
  const trapTab = (event: React.KeyboardEvent<HTMLDialogElement>) => {
    if (event.key !== 'Tab') return
    const node = dialog.current
    if (!node) return
    const focusable = Array.from(
      node.querySelectorAll<HTMLElement>(
        'button:not(:disabled):not([tabindex="-1"]),input:not(:disabled):not([tabindex="-1"]),select:not(:disabled),textarea:not(:disabled),a[href]:not([tabindex="-1"]),[tabindex]:not([tabindex="-1"])',
      ),
    ).filter(
      (element) =>
        element.isConnected &&
        element.getClientRects().length > 0 &&
        !element.matches(':disabled,[aria-disabled="true"]'),
    )
    if (!focusable.length) {
      event.preventDefault()
      input.current?.focus()
      return
    }
    const index = focusable.indexOf(document.activeElement as HTMLElement)
    if (index === -1) {
      event.preventDefault()
      ;(event.shiftKey ? focusable[focusable.length - 1] : focusable[0])?.focus()
      return
    }
    if (!event.shiftKey && index === focusable.length - 1) {
      event.preventDefault()
      focusable[0]?.focus()
    } else if (event.shiftKey && index === 0) {
      event.preventDefault()
      focusable[focusable.length - 1]?.focus()
    }
  }
  return (
    <dialog
      ref={dialog}
      className={css.dialog}
      aria-label={t('workspaceSearch.title')}
      {...dismissEvents}
      onKeyDown={trapTab}
    >
      <header className={css.header}>
        <label data-teloa-field-shell className={css.search}>
          <Search size={16} aria-hidden="true" />
          <input
            ref={input}
            role="combobox"
            aria-autocomplete="list"
            aria-expanded="true"
            aria-controls={resultList}
            aria-activedescendant={activeKey ? optionId(activeKey) : undefined}
            aria-label={t('workspaceSearch.inputAria')}
            maxLength={240}
            value={query}
            onKeyDown={navigate}
            onChange={(event) => {
              setQuery(event.target.value)
              setPages([])
              resetPosition()
            }}
            placeholder={t('workspaceSearch.placeholder')}
          />
        </label>
        <button
          className={css.close}
          type="button"
          aria-label={t('workspaceSearch.closeAria')}
          onClick={dismiss}
        >
          <X size={20} />
        </button>
      </header>
      <div className={css.types} role="tablist" aria-label={t('workspaceSearch.title')}>
        {kinds.map((kind) => (
          <button
            key={kind}
            type="button"
            role="tab"
            aria-selected={selectedKind === kind}
            aria-controls={resultList}
            tabIndex={selectedKind === kind ? 0 : -1}
            onClick={() => selectKind(kind)}
            onKeyDown={(event) => {
              if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return
              event.preventDefault()
              const index =
                event.key === 'Home'
                  ? 0
                  : event.key === 'End'
                    ? kinds.length - 1
                    : (kinds.indexOf(kind) + (event.key === 'ArrowRight' ? 1 : -1) + kinds.length) %
                      kinds.length
              const next = kinds[index]!
              selectKind(next)
              ;(
                event.currentTarget.parentElement?.children[index] as HTMLElement | undefined
              )?.focus()
            }}
          >
            {kind === 'all'
              ? t('common.all')
              : kind === 'resource'
                ? t('capabilityCenter.myResources')
                : kind === 'conversation'
                  ? t('workspaceSearch.chats')
                  : kind === 'group'
                    ? t('conversationDirectory.groups')
                    : t(labels[kind])}
            {kindCount(kind) > 0 && (
              <span className={css.count} aria-hidden="true">
                {kindCount(kind)}
              </span>
            )}
          </button>
        ))}
      </div>
      <div className={css.body}>
        {loading && (
          <div className={css.progress} role="status">
            <Loader2 className={css.spin} size={13} aria-hidden />
            {t('workspaceSearch.loading')}
          </div>
        )}
        {(unavailable || response.error) && (
          <div className={css.progress} role={response.error ? 'alert' : 'status'}>
            <span>
              {t(
                response.error ? 'workspaceSearch.failed' : 'workspaceSearch.resourcesUnavailable',
              )}
            </span>
            <button type="button" onClick={refresh}>
              {t('common.retry')}
            </button>
          </div>
        )}
        <div
          className={css.results}
          ref={scroller}
          onScroll={(event) => {
            if (!restoreScroll.current) rememberedTop.current = event.currentTarget.scrollTop
          }}
          id={resultList}
          role="listbox"
          aria-label={t('workspaceSearch.title')}
          aria-busy={loading}
          onKeyDown={navigate}
        >
          {visibleResults.length === 0 && page && !unavailable && (
            <div className={css.empty}>
              <h3>{t('workspaceSearch.emptyTitle')}</h3>
              <p>{t('workspaceSearch.emptyDescription')}</p>
            </div>
          )}
          {visibleResults.map((row) => {
            const Icon = resultIcons[row.kind],
              detail = details[row.kind] ?? states[row.variant]
            return (
              <button
                type="button"
                role="option"
                id={optionId(row.key)}
                key={row.key}
                ref={(node) => {
                  if (node) options.current.set(row.key, node)
                  else options.current.delete(row.key)
                }}
                aria-selected={activeKey === row.key}
                tabIndex={-1}
                {...optionPress}
                onMouseMove={() => setSelectedKey(row.key)}
                onClick={() => void choose(row)}
              >
                {row.kind === 'role' ? (
                  <span className={css.avatarTile}>
                    <EmployeeAvatar size="sm" />
                  </span>
                ) : (
                  <span className={css.tile}>
                    <Icon size={16} aria-hidden />
                  </span>
                )}
                <div>
                  <strong>
                    {row.title ||
                      (row.kind === 'conversation'
                        ? row.variant === 'primary'
                          ? 'Teloa'
                          : t('navigation.newConversation')
                        : row.id)}
                  </strong>
                  <span className={css.meta}>
                    {t(labels[row.kind])}
                    {row.description && <> · {row.description}</>}
                    {detail && <> · {t(detail)}</>}
                  </span>
                </div>
                <ArrowUpRight size={14} aria-hidden="true" />
              </button>
            )
          })}
          {messageSearch && (
            <button
              {...optionPress}
              type="button"
              role="option"
              id={optionId('messages')}
              ref={(node) => {
                if (node) options.current.set('messages', node)
                else options.current.delete('messages')
              }}
              aria-selected={activeKey === 'messages'}
              tabIndex={-1}
              onMouseMove={() => setSelectedKey('messages')}
              onClick={chooseMessages}
            >
              <span className={css.tile}>
                <Search size={16} aria-hidden="true" />
              </span>
              <div>
                <strong>{t('workspaceSearch.searchMessagesTitle', { query: trimmedQuery })}</strong>
                <span className={css.meta}>{t('workspaceSearch.detail.messages')}</span>
              </div>
              <ArrowUpRight size={14} aria-hidden="true" />
            </button>
          )}
        </div>
        {(pages.length > 0 || page?.next) && (
          <nav className={css.paging} aria-label={t('workspaceSearch.title')}>
            <button
              type="button"
              disabled={!pages.length}
              onClick={() => changePage(pages.slice(0, -1))}
            >
              {t('workspaceSearch.previous')}
            </button>
            <span aria-live="polite">{pages.length + 1}</span>
            <button
              type="button"
              disabled={!page?.next}
              onClick={() => {
                if (page?.next) changePage([...pages, page.next])
              }}
            >
              {t('workspaceSearch.next')}
            </button>
          </nav>
        )}
      </div>
      <footer className={css.shortcuts}>
        <span>
          <kbd>Esc</kbd>
          {t('workspaceSearch.close')}
        </span>
        <span>
          <kbd aria-hidden="true">
            <ArrowUp size={11} />
            <ArrowDown size={11} />
          </kbd>
          {t('workspaceSearch.select')}
        </span>
        <span>
          <kbd aria-hidden="true">
            <CornerDownLeft size={11} />
          </kbd>
          {t('workspaceSearch.open')}
        </span>
      </footer>
    </dialog>
  )
}
