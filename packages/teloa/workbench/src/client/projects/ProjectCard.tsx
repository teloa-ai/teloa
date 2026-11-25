import clsx from 'clsx'
import { CalendarDays } from 'lucide-react'
import type { ProjectDirectory } from '@teloa/protocol'
import { useI18n } from '../i18n/provider.tsx'
import css from './ProjectWorkspace.module.css'

export function ProjectCard({
  project,
  open,
}: {
  project: ProjectDirectory['items'][number]
  open: () => void
}) {
  const { t, dateTime } = useI18n()
  const goal = project.goal
    .split(/\r?\n/)
    .map((line) => line.replace(/^#{1,6}\s+/, '').trim())
    .filter(Boolean)
  if (goal[0] === project.title.trim()) goal.shift()
  const { completed, total, attention } = project.progress
  return (
    <button type="button" className={css.projectCard} data-project-card={project.id} onClick={open}>
      <span className={css.cardTitle}>
        <strong>{project.title}</strong>
        <small className={clsx(css.statePill, css['state_' + project.state])}>
          {t('project.state.' + project.state)}
        </small>
      </span>
      {project.teams.length > 0 && (
        <span className={css.cardScope}>{project.teams.map((team) => team.name).join(' · ')}</span>
      )}
      {goal.length > 0 && <span className={css.cardGoal}>{goal.join('\n')}</span>}
      <span className={css.cardProgress}>
        <span>{t('project.progressCount', { done: completed, total })}</span>
        {total > 0 && <progress max={total} value={completed} aria-label={t('project.progress')} />}
        <span>
          {t('task.table.attention')} {attention}
        </span>
      </span>
      <span className={css.cardFoot}>
        {project.dueDate ? (
          <span className={css.due}>
            <CalendarDays size={13} />
            {project.dueDate}
          </span>
        ) : (
          <span />
        )}
        <time dateTime={project.updatedAt}>
          {dateTime(project.updatedAt, { month: 'numeric', day: 'numeric' })}
        </time>
      </span>
    </button>
  )
}
