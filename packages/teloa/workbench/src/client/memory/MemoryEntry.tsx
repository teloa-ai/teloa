import type { ReactNode } from 'react'
import { ChevronDown } from 'lucide-react'
import type { MemoryVersion } from '@teloa/protocol'
import { useI18n } from '../i18n/provider.tsx'
import projectCss from '../projects/ProjectContextPanel.module.css'
import css from '../TeamPage.module.css'

export function MemoryEntry({
  entry,
  children,
  expanded,
  toggle,
}: {
  entry: MemoryVersion
  children: ReactNode
  expanded: boolean
  toggle: (id: string, open: boolean) => void
}) {
  const { t } = useI18n()
  return entry.scope.kind === 'project' ? (
    <details
      className={projectCss.entry}
      open={expanded}
      onToggle={(event) => {
        if (event.currentTarget.isConnected) toggle(entry.id, event.currentTarget.open)
      }}
    >
      <summary>
        <strong>{entry.title}</strong>
        <small>
          v{entry.version} · {t('project.context.active')}
        </small>
        <ChevronDown size={14} aria-hidden />
      </summary>
      <p className={projectCss.body}>{entry.body}</p>
      <div className={projectCss.actions}>{children}</div>
    </details>
  ) : (
    <article className={css.memory}>
      <header>
        <strong>{entry.title}</strong>
        <span>v{entry.version}</span>
      </header>
      <p>{entry.body}</p>
      {children}
    </article>
  )
}
