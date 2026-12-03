import { useContext, useEffect, useId, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { Archive, ArchiveRestore, Pin, PinOff, Trash2 } from 'lucide-react'
import { conversationPlace, type ConversationDirectoryItem } from '@teloa/protocol'
import { EmployeeAvatar } from '../../EmployeeAvatar.tsx'
import { useBusinessRead, usePollAfterRead } from '../../business/read.tsx'
import { useI18n } from '../../i18n/provider.tsx'
import { useAnchoredPosition } from '../primitives/useAnchoredPosition.ts'
import { useDismissOnOutsidePointer } from '../primitives/useDismissOnOutsidePointer.ts'
import { WorkbenchPortal } from '../primitives/workbench-portal.ts'
import { ManagementMenuItems, type Management } from './ConversationManagement.tsx'
import { EntryFolderMenu } from './FolderControls.tsx'
import { draggableEntry, type FolderController } from './folder-state.ts'
import css from './ConversationHistoryRow.module.css'
import directory from '../../DirectoryPane.module.css'

const activityLabels: Readonly<Record<string, string>> = {
  idle: 'executionTeam.memberStatus.inactive',
  queued: 'taskExecution.state.queued',
  accepted: 'taskExecution.phase.accepted',
  running: 'status.running',
  waiting: 'status.waiting',
  'needs-review': 'attention.review',
  'waiting-approval': 'status.waiting',
}
function activityAge(value: string, now: number) {
  const minutes = Math.max(0, Math.floor((now - Date.parse(value)) / 60_000))
  const units = [
    ['year', 525600],
    ['month', 43200],
    ['week', 10080],
    ['day', 1440],
    ['hour', 60],
    ['minute', 1],
  ] as const
  for (const [unit, duration] of units) {
    if (minutes >= duration) return { unit, count: Math.floor(minutes / duration) }
  }
  return { unit: 'second' as const, count: 0 }
}

export function ConversationHistoryRow({
  row,
  title,
  active,
  open,
  org,
  manage,
  now,
  revision,
}: {
  row: ConversationDirectoryItem
  title: string
  active: boolean
  open: () => void
  org: FolderController
  manage: Management
  now: number
  revision: number
}) {
  const { t, number, relativeTime } = useI18n()
  const { unit, count } = activityAge(row.updatedAt, now)
  const fullAge = relativeTime(-count, unit, { numeric: count ? 'always' : 'auto' })
  const age = count ? number(count, { style: 'unit', unit, unitDisplay: 'narrow' }) : fullAge
  const [preview, setPreview] = useState<'hover' | 'manual' | null>(null)
  const [poll, refresh] = useState(0)
  const timer = useRef<number>(),
    anchor = useRef<HTMLDivElement>(null),
    panel = useRef<HTMLDivElement>(null)
  const id = useId()
  const portal = useContext(WorkbenchPortal) ?? document.body
  const pos = useAnchoredPosition({
    open: !!preview,
    anchorRef: anchor,
    panelRef: panel,
    side: 'right',
    gap: 10,
    margin: 10,
  })
  const context = useBusinessRead(
    preview && !row.archived ? '/conversations/' + row.id + '/context' : null,
    revision + poll,
    true,
    conversationPlace,
  )
  const place = context.data
  usePollAfterRead(
    context,
    revision + poll,
    !!preview && !row.archived,
    place?.activity === 'idle' ? 10000 : 2500,
    refresh,
  )
  const path = place?.environments.some((e) => e.id === place.environmentId && e.available)
    ? place.directory
    : null
  const cancelTimer = () => window.clearTimeout(timer.current)
  function dismiss() {
    cancelTimer()
    setPreview(null)
  }
  useDismissOnOutsidePointer(anchor, !!preview, dismiss, panel)
  useEffect(() => cancelTimer, [])
  useEffect(() => {
    if (!preview) return
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') dismiss()
    }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [preview])
  function leave() {
    cancelTimer()
    if (preview === 'hover') timer.current = window.setTimeout(dismiss, 100)
  }
  const target = { id: row.id, title, revision: row.managementRevision }
  const pinLabel = t(row.pinned ? 'collaboration.action.unpin' : 'collaboration.action.pin')
  const archiveLabel = t(
    row.archived ? 'conversationManagement.restore' : 'workDirectory.archive.title',
  )
  const secondaryLabel = row.archived ? t('conversationManagement.delete') : pinLabel
  return (
    <div
      ref={anchor}
      {...(!row.archived &&
        draggableEntry(org, { kind: 'conversation', id: row.id }, row.folderId))}
      data-session-id={row.id}
      data-active={active || undefined}
      data-pinned={row.pinned || undefined}
      className={css.row + ' ' + directory.row}
      onDragStartCapture={dismiss}
      onBlur={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget)) dismiss()
      }}
    >
      <button
        type="button"
        className={css.open}
        aria-current={active ? 'page' : undefined}
        aria-describedby={preview ? id : undefined}
        onPointerEnter={(event) => {
          if (event.pointerType === 'touch' || preview === 'manual') return
          cancelTimer()
          timer.current = window.setTimeout(() => setPreview('hover'), 350)
        }}
        onPointerLeave={leave}
        onFocus={(event) => {
          if (event.currentTarget.matches(':focus-visible')) {
            cancelTimer()
            setPreview('hover')
          }
        }}
        onBlur={dismiss}
        onClick={() => {
          dismiss()
          open()
        }}
      >
        {row.employee && (
          <EmployeeAvatar avatarKey={row.employee.avatarKey ?? undefined} size="sm" />
        )}
        <span className={css.body}>
          <span className={css.line}>
            {row.pinned && (
              <Pin className={css.mark} size={12} aria-label={t('collaboration.action.pin')} />
            )}
            <strong>{title}</strong>
            <time dateTime={row.updatedAt}>{age}</time>
          </span>
          {row.employee && (
            <small>
              {[row.employee.name, row.employee.projectTitle].filter(Boolean).join(' · ')}
            </small>
          )}
          {row.match && (
            <small>{t('workDirectory.contentMatch', { snippet: row.match.snippet })}</small>
          )}
        </span>
      </button>
      <div
        className={css.actions}
        onPointerEnter={() => {
          if (preview !== 'manual') dismiss()
        }}
      >
        <EntryFolderMenu
          org={org}
          entry={{ kind: 'conversation', id: row.id }}
          title={title}
          folderId={row.folderId}
          allowMove={!row.archived}
        >
          <ManagementMenuItems
            row={row}
            title={title}
            manage={manage}
            preview={() => {
              cancelTimer()
              setPreview('manual')
            }}
          />
        </EntryFolderMenu>
        <button
          type="button"
          className={css.quick}
          title={archiveLabel}
          aria-label={archiveLabel + ' · ' + title}
          disabled={manage.write.busy}
          onClick={() => void manage.apply(target, { kind: row.archived ? 'restore' : 'archive' })}
        >
          {row.archived ? <ArchiveRestore size={14} /> : <Archive size={14} />}
        </button>
        <button
          type="button"
          className={css.quick}
          title={secondaryLabel}
          aria-label={secondaryLabel + ' · ' + title}
          aria-pressed={row.archived ? undefined : row.pinned}
          disabled={manage.write.busy}
          onClick={() =>
            row.archived
              ? manage.begin(target, 'delete')
              : void manage.apply(target, { kind: row.pinned ? 'unpin' : 'pin' })
          }
        >
          {row.archived ? (
            <Trash2 size={14} />
          ) : row.pinned ? (
            <PinOff size={14} />
          ) : (
            <Pin size={14} />
          )}
        </button>
      </div>
      {preview &&
        createPortal(
          <div
            ref={panel}
            className={css.preview}
            role="tooltip"
            id={id}
            style={pos ?? { visibility: 'hidden' }}
            onPointerEnter={cancelTimer}
            onPointerLeave={leave}
          >
            <strong>{title}</strong>
            {path && (
              <span className={css.path} title={path}>
                <bdi dir="ltr">{path}</bdi>
              </span>
            )}
            <time dateTime={row.updatedAt}>{fullAge}</time>
            <span className={css.state} data-state={place?.activity}>
              {row.archived
                ? t('workDirectory.tab.archived')
                : context.error
                  ? t('workDirectory.status.unknown')
                  : !place
                    ? t('workingFile.loading')
                    : t(activityLabels[place.activity ?? ''] ?? 'status.unknown')}
            </span>
          </div>,
          portal,
        )}
    </div>
  )
}
