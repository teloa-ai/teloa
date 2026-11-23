import { useState } from 'react'
import { Files, FileText, X } from 'lucide-react'
import type { ConversationPlace, DirectoryEntry } from '@teloa/protocol'
import { useI18n } from '../i18n/provider.tsx'
import { FilesBody } from './FilesBody.tsx'
import { WorkingFilePreview, type FileTab } from './WorkingFilePreview.tsx'
import css from './FilePanels.module.css'

export default function FilePanels({
  place,
  close,
}: {
  place: ConversationPlace
  close: () => void
}) {
  const { t } = useI18n(),
    [tabs, setTabs] = useState<FileTab[]>([]),
    [active, setActive] = useState<FileTab | null>(null)
  const chosen = place.environments.find((e) => e.id === place.environmentId)
  const origin = active ? place.environments.find((e) => e.id === active.environment) : chosen
  function open(entry: DirectoryEntry) {
    if (!chosen) return
    const existing = tabs.find((tab) => tab.environment === chosen.id && tab.path === entry.path)
    if (existing) {
      setActive(existing)
      return
    }
    const tab = {
      environment: chosen.id,
      name: chosen.profile?.name ?? chosen.id,
      path: entry.path,
      title: entry.name,
    }
    setTabs((before) => [...before, tab])
    setActive(tab)
  }
  return (
    <aside className={css.panel} aria-label={t('workingFile.panel')} data-environment-files>
      <div className={css.strip}>
        <div
          className={css.tabs}
          role="tablist"
          aria-label={t('workingFile.panel')}
          onKeyDown={(event) => {
            if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return
            const buttons = Array.from(
              event.currentTarget.querySelectorAll<HTMLButtonElement>('[role=tab]'),
            )
            const current = buttons.indexOf(event.target as HTMLButtonElement)
            if (current < 0) return
            event.preventDefault()
            const next =
              event.key === 'Home'
                ? 0
                : event.key === 'End'
                  ? buttons.length - 1
                  : (current + (event.key === 'ArrowRight' ? 1 : -1) + buttons.length) %
                    buttons.length
            buttons[next]?.focus()
            buttons[next]?.click()
          }}
        >
          <button
            type="button"
            role="tab"
            tabIndex={active ? -1 : 0}
            aria-selected={!active}
            onClick={() => setActive(null)}
          >
            <Files size={15} />
            {t('workingFile.tree')}
          </button>
          {tabs.map((tab) => (
            <span key={tab.environment + ':' + tab.path} className={css.tab}>
              <button
                type="button"
                role="tab"
                tabIndex={active === tab ? 0 : -1}
                aria-selected={active === tab}
                title={tab.name + ' · ' + tab.path}
                onClick={() => setActive(tab)}
              >
                <FileText size={14} />
                {tab.title}
              </button>
              <button
                type="button"
                aria-label={t('workingFile.closeTab', { name: tab.title })}
                onClick={() => {
                  setTabs((all) => all.filter((f) => f !== tab))
                  if (active === tab) setActive(null)
                }}
              >
                <X size={12} />
              </button>
            </span>
          ))}
        </div>
        <button type="button" aria-label={t('workingFile.close')} onClick={close}>
          <X size={16} />
        </button>
      </div>
      <div role="tabpanel" className={css.body}>
        {chosen?.available && chosen.online && place.directory && (
          <div hidden={!!active} className={css.tree}>
            <FilesBody
              key={chosen.id + ':' + place.directory}
              environment={chosen.id}
              directory={place.directory}
              onOpen={open}
            />
          </div>
        )}
        {!origin || !origin.available ? (
          <p role="status">{t(active || origin ? 'place.revoked' : 'place.noTarget')}</p>
        ) : !origin.online ? (
          <p role="status">{t('place.offline')}</p>
        ) : active ? (
          <WorkingFilePreview key={active.environment + ':' + active.path} file={active} />
        ) : !place.directory ? (
          <p role="status">{t('place.profilePending')}</p>
        ) : null}
      </div>
    </aside>
  )
}
