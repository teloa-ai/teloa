import { useState } from 'react'
import { Pin, PinOff, X, ChevronDown, ChevronUp } from 'lucide-react'
import clsx from 'clsx'
import { presentedResource, type TeamDetail } from '@teloa/protocol'
import { useI18n } from '../i18n/provider.tsx'
import { useBusinessRead } from '../business/read.tsx'
import { useWorkChanges, type DirectoryOwner } from '../work/directory-data.ts'
import { useWorkbenchHash } from '../route-query.ts'
import { pinnedLink, pinKey, useTeamPins, type PinnedTeamPage } from './pinned.ts'
import css from '../WorkbenchFrame.module.css'

function useEdit(owner: DirectoryOwner) {
  const pins = useTeamPins(owner),
    [error, setError] = useState<'full' | 'unavailable' | null>(null),
    [busy, setBusy] = useState(false)
  async function save(target: PinnedTeamPage, want: boolean) {
    if (busy) return
    setBusy(true)
    setError(null)
    try {
      if ((await pins.set(target, want)) === 'full') setError('full')
    } catch {
      setError('unavailable')
    } finally {
      setBusy(false)
    }
  }
  return { ...pins, busy, error, save }
}
export function TeamPinButton({
  owner,
  target,
}: {
  owner: DirectoryOwner
  target: PinnedTeamPage
}) {
  const { t } = useI18n(),
    edit = useEdit(owner),
    active = edit.items.some((row) => pinKey(row) === pinKey(target)),
    label = t(active ? 'navigation.shortcut.unpin' : 'navigation.shortcut.pin'),
    Icon = active ? PinOff : Pin
  return (
    <>
      <button
        type="button"
        aria-pressed={active}
        disabled={edit.busy}
        onClick={() => void edit.save(target, !active)}
      >
        <Icon size={14} aria-hidden />
        {label}
      </button>
      {edit.error && (
        <span role="alert">
          {t(edit.error === 'full' ? 'teamDirectory.pinFull' : 'teamDirectory.pinFailed')}
        </span>
      )}
    </>
  )
}
function PinnedRow({
  target,
  revision,
  remove,
  closeMenu,
  busy,
}: {
  target: PinnedTeamPage
  revision: number
  remove: () => void
  closeMenu: () => void
  busy: boolean
}) {
  const { t } = useI18n(),
    hash = useWorkbenchHash(),
    detail = useBusinessRead<TeamDetail>(
      '/api/teams/' + encodeURIComponent(target.team),
      revision,
      true,
    )
  const board =
    target.board &&
    detail.data?.resources.find(
      (row) => row.id === target.board && row.resource.kind === 'dashboard',
    )
  const allowed = !!detail.data && (!target.board || !!board),
    section = board
      ? presentedResource(board.resource, board.settings).title
      : target.section === 'overview'
        ? ''
        : t(
            target.section === 'employees'
              ? 'navigation.team'
              : target.section === 'data'
                ? 'business.section.data'
                : 'business.section.dashboards',
          )
  const title = allowed
    ? section
      ? detail.data!.name + ' · ' + section
      : detail.data!.name
    : t(
        detail.error || detail.data
          ? 'teamDirectory.pinUnavailable'
          : 'business.home.directory.loading',
      )
  const link = pinnedLink(target)
  return (
    <div className={clsx(css.shortcutRow, hash === link && css.active)}>
      <button
        type="button"
        className={css.shortcutOpen}
        title={title}
        disabled={!allowed}
        onClick={() => {
          location.hash = link
          closeMenu()
        }}
      >
        <Pin size={13} aria-hidden />
        <span>{title}</span>
      </button>
      <button
        type="button"
        className={css.shortcutRemove}
        disabled={busy}
        onClick={remove}
        aria-label={t('navigation.shortcut.unpin') + ' · ' + title}
      >
        <X size={13} aria-hidden />
      </button>
    </div>
  )
}
export default function PinnedTeamPages({
  owner,
  closeMenu,
  onSessionRefresh,
}: {
  owner: DirectoryOwner
  closeMenu: () => void
  onSessionRefresh: () => void
}) {
  const { t } = useI18n(),
    edit = useEdit(owner),
    [expanded, setExpanded] = useState(false)
  const { revision } = useWorkChanges(owner, null, onSessionRefresh)
  if (!edit.items.length) return null
  return (
    <section className={css.shortcutNav} aria-label={t('navigation.shortcuts')}>
      <div className={css.navLabel}>{t('navigation.shortcuts')}</div>
      {(expanded ? edit.items : edit.items.slice(0, 3)).map((target) => (
        <PinnedRow
          key={pinKey(target)}
          target={target}
          revision={revision}
          busy={edit.busy}
          closeMenu={closeMenu}
          remove={() => void edit.save(target, false)}
        />
      ))}
      {edit.items.length > 3 && (
        <button
          type="button"
          className={css.shortcutMore}
          aria-expanded={expanded}
          onClick={() => setExpanded(!expanded)}
        >
          {expanded ? <ChevronUp size={13} aria-hidden /> : <ChevronDown size={13} aria-hidden />}
          {t(expanded ? 'teamDirectory.collapse' : 'navigation.shortcuts.more', {
            count: edit.items.length - 3,
          })}
        </button>
      )}
      {edit.error && <span role="alert">{t('teamDirectory.pinFailed')}</span>}
    </section>
  )
}
