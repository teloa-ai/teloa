import { useState } from 'react'
import { ContextDrawer } from '../ContextDrawer.tsx'
import { useI18n } from '../i18n/provider.tsx'
import { MemoryPanel } from '../memory/MemoryPanel.tsx'
import { usePrivatePreferenceChanges } from '../memory/PrivatePreferenceChanges.tsx'
import { useSurfacePress } from '../use-surface-press.ts'
import type { DirectoryOwner } from '../work/directory-data.ts'
import css from './ProjectPersonalPreferences.module.css'

/** The project opens the owner's preferences on request. This drawer belongs to the owner across projects. */
export function ProjectPersonalPreferences({
  owner,
  onSessionRefresh,
}: {
  owner: DirectoryOwner
  onSessionRefresh: () => void
}) {
  const { t } = useI18n()
  const [open, setOpen] = useState(false)
  const press = useSurfacePress<HTMLButtonElement>(owner.sessionId + ':' + owner.workspace.id)
  const show = () => setOpen(true)
  return (
    <>
      <button
        type="button"
        {...press.surface}
        onPointerDown={(event) => press.begin(event, show)}
        onClick={show}
      >
        {t('project.preferences.manage')}
      </button>
      {open && (
        <ContextDrawer title={t('memory.private')} close={() => setOpen(false)}>
          <div className={css.panel}>
            <p className={css.hint}>{t('ownerProfile.private')}</p>
            <PersonalPreferences owner={owner} onSessionRefresh={onSessionRefresh} />
          </div>
        </ContextDrawer>
      )}
    </>
  )
}

function PersonalPreferences({
  owner,
  onSessionRefresh,
}: {
  owner: DirectoryOwner
  onSessionRefresh: () => void
}) {
  const [revision, refresh] = useState(0)
  const changes = usePrivatePreferenceChanges(owner.sessionId + ':' + owner.workspace.id, () =>
    refresh((n) => n + 1),
  )
  return (
    <MemoryPanel
      owner={owner}
      onSessionRefresh={onSessionRefresh}
      scope={{ kind: 'private' }}
      inPreferencesDrawer
      privateChanges={changes}
      privateRevision={revision}
    />
  )
}
