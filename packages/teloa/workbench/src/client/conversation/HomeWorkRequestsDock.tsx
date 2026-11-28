import { useMemo, useState } from 'react'
import { RefreshCw } from 'lucide-react'
import type { DialogueTaskCard } from '@teloa/protocol'
import { useI18n } from '../i18n/provider.tsx'
import { useMousePress } from '../use-mouse-press.ts'
import { ToolbarIconButton } from '../skills/ToolbarIconButton.tsx'
import { directoryLink } from '../work/directory-route.ts'
import { taskOwnerLabel, taskStateLabel } from '../work/TaskList.tsx'
import { TaskControls } from '../work/TaskControls.tsx'
import { AssignmentReportResult } from './AssignmentReportResult.tsx'
import dock from './inspection/ComposerDock.module.css'
import css from './HomeWorkRequestsDock.module.css'

export function HomeWorkRequestsDock({
  session,
  byMessage,
  failed,
  refresh,
}: {
  session: string
  byMessage: Map<string, DialogueTaskCard[]>
  failed: boolean
  refresh: () => void
}) {
  const { t, number } = useI18n()
  const press = useMousePress()
  const [expanded, setExpanded] = useState(false)
  const [showAll, setShowAll] = useState(false)
  const tasks = useMemo(() => {
    const distinct = new Map<string, DialogueTaskCard>()
    for (const cards of byMessage.values()) {
      for (const card of cards) distinct.set(card.id, card)
    }
    return [...distinct.values()].sort(
      (a, b) => b.createdAt.localeCompare(a.createdAt) || b.id.localeCompare(a.id),
    )
  }, [byMessage])
  if (!tasks.length && !failed) return null

  return (
    <section className={`${dock.strip} ${css.dock}`} aria-label={t('conversationStatus.workDock')}>
      {tasks.length > 0 && (
        <header className={css.dockHeader}>
          <p>{t('conversationStatus.workCount', { count: number(tasks.length) })}</p>
          <button
            type="button"
            {...press}
            aria-expanded={expanded}
            onClick={() => setExpanded(!expanded)}
          >
            {t(expanded ? 'task.timeline.collapse' : 'task.timeline.expand')}
          </button>
        </header>
      )}
      {expanded &&
        (showAll ? tasks : tasks.slice(0, 2)).map((card) => {
          const state = taskStateLabel(card.state, t)
          return (
            <div className={css.item} key={card.id} data-dock-task={card.id}>
              <header>
                <div className={css.heading}>
                  <button
                    type="button"
                    className={css.taskLink}
                    data-task-id={card.id}
                    aria-label={card.title + ' · ' + state}
                    onClick={() => {
                      location.hash = directoryLink('tasks', { team: card.teamId, item: card.id })
                    }}
                  >
                    {card.title}
                  </button>
                  <span>{card.teamName}</span>
                </div>
                <ToolbarIconButton
                  className={css.refresh}
                  onClick={refresh}
                  label={t('taskExecution.refresh')}
                  icon={RefreshCw}
                />
              </header>
              <div className={css.member}>
                <strong>{taskOwnerLabel(card, t)}</strong>
                <span className={css.status} data-state={card.state}>
                  {state}
                </span>
              </div>
              {card.latestReport && (
                <AssignmentReportResult card={card} edition={card.latestReport} />
              )}
              {card.assignmentAction && (
                <footer className={css.controls}>
                  {card.assignmentAction.kind === 'reconcile' && (
                    <a
                      href={directoryLink('tasks', {
                        team: card.teamId,
                        item: card.id,
                        section: 'executions',
                        execution: card.assignmentAction.executionId,
                      })}
                    >
                      {t('conversationStatus.checkIssuedWork')}
                    </a>
                  )}
                  <TaskControls
                    task={card}
                    session={session}
                    refresh={refresh}
                    sourceAction={card.assignmentAction.kind}
                  />
                </footer>
              )}
            </div>
          )
        })}
      {expanded && tasks.length > 2 && (
        <button
          type="button"
          className={css.dockMore}
          aria-expanded={showAll}
          onClick={() => setShowAll(!showAll)}
        >
          {showAll
            ? t('task.timeline.collapse')
            : t('conversationStatus.moreWork', { count: number(tasks.length - 2) })}
        </button>
      )}
      {failed && (
        <p role="alert">
          {t('conversationStatus.workReadError')}{' '}
          <button type="button" onClick={refresh}>
            {t('common.retry')}
          </button>
        </p>
      )}
    </section>
  )
}
