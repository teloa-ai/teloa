import {
  ArrowRight,
  CalendarClock,
  CheckSquare,
  ChevronRight,
  FileText,
  MessageSquare,
} from 'lucide-react'
import type { WorkHomeSummary } from '@teloa/protocol'
import { useSurfacePress } from '../use-surface-press.ts'
import { HomeBriefings } from '../models/Briefings.tsx'
import { useBusinessRead } from '../business/read.tsx'
import { useI18n } from '../i18n/provider.tsx'
import { directoryLink } from './directory-route.ts'
import type { DirectoryOwner } from './directory-data.ts'
import { useWorkChanges } from './directory-data.ts'
import { taskOwnerLabel, taskStateLabel } from './TaskList.tsx'
import { attentionStatusText, planStatusText } from './work-home-status.ts'
import css from './WorkHome.module.css'
import type { TeloaTranslate } from '../i18n/index.ts'

function conversationStatus(state: string, t: TeloaTranslate) {
  switch (state) {
    case 'running':
      return t('workDirectory.status.running')
    case 'queued':
    case 'accepted':
    case 'waiting':
    case 'waiting-approval':
      return t('workDirectory.status.pending')
    case 'needs-review':
      return t('status.blocked')
    case 'failed':
      return t('status.failed')
    case 'cancelled':
      return t('status.cancelled')
    case 'idle':
    case 'completed':
      return t('workDirectory.status.idle')
    default:
      return t('workDirectory.status.unknown')
  }
}

type Props = {
  owner: DirectoryOwner
  attentionCount: number | undefined
  current: string | undefined
  openConversation: (id: string) => void
  onSessionRefresh: () => void
}

export function WorkHome({
  owner,
  attentionCount,
  current,
  openConversation,
  onSessionRefresh,
}: Props) {
  const { t, dateTime } = useI18n()
  const { revision, refresh } = useWorkChanges(owner, current ?? null, onSessionRefresh, true)
  const press = useSurfacePress(owner.sessionId)
  const { data, error } = useBusinessRead<WorkHomeSummary>('/api/work/home', revision, true)
  return (
    <section
      {...press.surface}
      className={css.page}
      data-teloa-home-briefing
      aria-label={t('navigation.home')}
    >
      <div className={css.content}>
        <section className={css.attentionStrip} aria-label={t('home.overview.attention')}>
          <div className={css.attentionSummary}>
            <strong>
              {attentionCount === 0
                ? t('attention.empty.none')
                : attentionStatusText(
                    { count: attentionCount ?? 0, known: attentionCount !== undefined },
                    t,
                  )}
            </strong>
            {data && data.employeeTasks > 0 && (
              <span className={css.attentionMeta}>
                {t('home.overview.colleaguesActiveDescription', {
                  count: data.employeeTasks,
                  people: data.employees,
                })}
              </span>
            )}
          </div>
          <button
            type="button"
            className={css.secondaryButton}
            onClick={() => {
              location.hash = 'attention'
            }}
          >
            {t(attentionCount ? 'home.handleTogether' : 'home.viewAttention')}
            <ArrowRight size={14} aria-hidden="true" />
          </button>
        </section>
        <section className={css.recent} aria-label={t('home.continue')}>
          <header className={css.sectionHeading}>
            <h2>{t('home.continue')}</h2>
            <button
              type="button"
              className={css.quietLink}
              onClick={() => {
                location.hash = directoryLink('tasks')
              }}
            >
              {data ? t('task.action.viewAll', { count: data.taskCount }) : t('navigation.tasks')}
              <ChevronRight size={14} aria-hidden="true" />
            </button>
          </header>
          {error ? (
            <div role="alert" className={css.error}>
              <p>{t('home.recent.unavailableDescription')}</p>
              <button type="button" className={css.textButton} onClick={refresh}>
                {t('common.retry')}
              </button>
            </div>
          ) : !data ? (
            <p role="status" className={css.empty}>
              {t('navigation.reading')}
            </p>
          ) : !data.recent.length ? (
            <div className={css.empty}>
              <MessageSquare size={25} aria-hidden="true" />
              <h3>{t('home.emptyStart')}</h3>
              <p>{t('home.emptyDescription')}</p>
            </div>
          ) : (
            <ul className={css.rows}>
              {data.recent.map((row) => {
                const Icon = row.kind === 'task' ? CheckSquare : FileText
                const selected = row.kind === 'conversation' && row.id === current
                const context =
                  row.kind === 'task'
                    ? row.teamName + ' · ' + taskOwnerLabel(row, t)
                    : t('home.recent.genericContext')
                const label =
                  row.kind === 'task'
                    ? taskStateLabel(row.state, t)
                    : conversationStatus(row.state, t)
                return (
                  <li key={row.kind + row.id}>
                    <button
                      type="button"
                      className={css.row}
                      aria-label={t('home.recent.open', { title: row.title })}
                      aria-current={selected || undefined}
                      onClick={() => {
                        if (row.kind === 'task')
                          location.hash = directoryLink('tasks', { item: row.id, team: row.teamId })
                        else openConversation(row.id)
                      }}
                    >
                      <Icon size={16} aria-hidden="true" />
                      <div className={css.rowTitle}>
                        <strong title={row.title}>{row.title}</strong>
                        <span>
                          {context}
                          {selected && ' · ' + t('home.recent.current')}
                        </span>
                      </div>
                      <span className={css.status}>{label}</span>
                      <time dateTime={row.updatedAt}>
                        {dateTime(new Date(row.updatedAt), {
                          month: '2-digit',
                          day: '2-digit',
                          hour: '2-digit',
                          minute: '2-digit',
                        })}
                      </time>
                      <ChevronRight size={14} aria-hidden="true" />
                    </button>
                  </li>
                )
              })}
            </ul>
          )}
        </section>
        <HomeBriefings begin={press.begin} owner={owner} revision={revision} refresh={refresh} />
        <section className={css.backgroundNote} aria-label={t('continuous.v2.title')}>
          <CalendarClock size={16} aria-hidden="true" />
          <p>
            {planStatusText(
              {
                savedPlans: data?.planCount ?? 0,
                examplePlans: 0,
                exampleRuns: 0,
                directory: error ? 'failed' : data ? 'ready' : 'loading',
              },
              t,
            )}
          </p>
          <button
            type="button"
            className={css.inlineLink}
            onClick={() => {
              location.hash = directoryLink('plans')
            }}
          >
            {t('work.overview.managePlans')}
            <ArrowRight size={14} aria-hidden="true" />
          </button>
        </section>
      </div>
    </section>
  )
}
