import type { ReactNode } from 'react'
import { ChevronDown } from 'lucide-react'
import type { MemoryVersion } from '@teloa/protocol'
import { useI18n } from '../i18n/provider.tsx'
import projectCss from '../projects/ProjectContextPanel.module.css'
import css from '../TeamPage.module.css'

export function ProjectMemorySummary({
  children,
  onActivate,
}: {
  children: ReactNode
  onActivate: () => void
}) {
  return (
    <summary
      onClick={(event) => {
        // A permissions refresh may remove this row before the browser delivers its toggle event.
        event.preventDefault()
        onActivate()
      }}
    >
      {children}
      <ChevronDown size={14} aria-hidden />
    </summary>
  )
}

export function MemoryEntry({
  entry,
  children,
  expanded,
  toggle,
}: {
  entry: MemoryVersion
  children: ReactNode
  expanded: boolean
  toggle: (id: string) => void
}) {
  const { t } = useI18n()
  return entry.scope.kind === 'project' ? (
    <details className={projectCss.entry} open={expanded}>
      <ProjectMemorySummary onActivate={() => toggle(entry.id)}>
        <strong>{entry.title}</strong>
        <small>
          v{entry.version} · {t('project.context.active')}
        </small>
      </ProjectMemorySummary>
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
