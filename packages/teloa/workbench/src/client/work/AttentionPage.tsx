import { useCallback, useEffect, useState } from 'react'
import clsx from 'clsx'
import {
  ArrowUpRight,
  CheckCheck,
  CheckSquare,
  Clock3,
  Folder,
  MessageSquare,
  Waypoints,
} from 'lucide-react'
import type { AttentionEntry, BackgroundRecord, DeploymentSession } from '@teloa/protocol'
import { ContextDrawer } from '../ContextDrawer.tsx'
import { StatusPill } from '../StatusPill.tsx'
import { directoryChoiceCopy } from '../directory-choice-copy.ts'
import { observeWorkbench } from '../feeds/shared-events.ts'
import { useI18n } from '../i18n/provider.tsx'
import { projectLink } from '../projects/route.ts'
import { useRouteQuery } from '../route-query.ts'
import { BusinessChangeSetPreview } from '../business/BusinessChangeSetPreview.tsx'
import { businessLink } from '../business/route.ts'
import { RequestStatus, useBusinessRead } from '../business/read.tsx'
import { WorkApproval } from '../conversation/approval/WorkApproval.tsx'
import { DelegatedApproval } from '../conversation/approval/DelegatedApproval.tsx'
import { teamRequest } from '../teams-client.ts'
import { TaskCompletion } from './TaskCompletion.tsx'
import { directoryLink } from './directory-route.ts'
import { HandoffDecision } from './handoffs/HandoffDecision.tsx'
import { WorkBudgetPanel } from './WorkBudgetPanel.tsx'
import directory from '../DirectoryPane.module.css'
import css from './TaskPage.module.css'
import card from './AttentionDecisionCard.module.css'

type Owner = Extract<DeploymentSession, { status: 'signed-in' }>
function objectLink(item: AttentionEntry) {
  if (item.sourceKind === 'record-change' && item.teamId)
    return businessLink(new URLSearchParams(), {
      team: item.teamId,
      section: 'data',
      change: item.sourceId,
    })
  if (item.sourceKind === 'task-assignee' && item.teamId && item.taskId)
    return directoryLink('tasks', { team: item.teamId, item: item.taskId })
  if (item.sourceKind === 'project-leader') return projectLink(item.sourceId)
  if (item.handoffId && item.teamId && item.taskId)
    return directoryLink('tasks', { team: item.teamId, item: item.taskId, handoff: item.handoffId })
  if (item.teamId && item.recordId)
    return businessLink(new URLSearchParams(), {
      team: item.teamId,
      section: 'data',
      record: item.recordId,
      version: item.recordVersionId,
      fact: item.factId,
      task: item.taskId,
    })
  if (item.conversationId) return '#conversation=' + item.conversationId
  if (item.teamId && item.taskId)
    return directoryLink('tasks', {
      team: item.teamId,
      item: item.taskId,
      report: item.reportVersion?.toString(),
    })
}

function ApprovalDetail({
  id,
  revision,
  refresh,
}: {
  id: string
  revision: number
  refresh: () => void
}) {
  const { locale } = useI18n(),
    zh = locale.startsWith('zh')
  const { data, error } = useBusinessRead<BackgroundRecord>('/api/approvals/' + id, revision, true)
  const [failure, setFailure] = useState('')
  if (!data) return <RequestStatus error={error} />
  async function decide(record: BackgroundRecord, decision: 'approved' | 'rejected') {
    setFailure('')
    try {
      await teamRequest('/api/approvals/' + id + '/decisions', 'POST', {
        decision,
        digest: record.digest,
      })
    } catch (e) {
      setFailure((e as Error).message)
      throw e
    } finally {
      refresh()
    }
  }
  const outcomes: Record<string, string> = zh
    ? { approved: '已批准', rejected: '已拒绝', expired: '已过期', revoked: '已撤回' }
    : { approved: 'Approved', rejected: 'Rejected', expired: 'Expired', revoked: 'Revoked' }
  return (
    <>
      {failure && <p role="alert">{failure}</p>}
      {data.approval === 'pending' ? (
        <WorkApproval record={data} decide={decide} revision={revision} />
      ) : (
        <p role="status">
          {outcomes[data.approval] ?? data.approval}
          {data.receipt ? ' · ' + data.receipt : ''}
        </p>
      )}
      {data.approval !== 'pending' && data.source?.requestedBy.kind === 'employee' && (
        <DelegatedApproval record={data} revision={revision} />
      )}
    </>
  )
}

/** The workbench's original attention list, filters and detail drawer share the signed-in event stream. */
export default function AttentionPage({
  owner,
  onSessionRefresh,
}: {
  owner: Owner
  onSessionRefresh: () => void
}) {
  const { t, locale, dateTime } = useI18n()
  const [revision, setRevision] = useState(0),
    [filter, setFilter] = useState('all')
  const [selected, setSelected] = useState<AttentionEntry | null>(null)
  const route = useRouteQuery('attention'),
    change = route.get('change'),
    changeTeam = route.get('team')
  function openItem(item: AttentionEntry) {
    if (item.sourceKind === 'record-change' && item.teamId) {
      setSelected(null)
      location.hash =
        '#attention?' + new URLSearchParams({ team: item.teamId, change: item.sourceId })
    } else setSelected(item)
  }
  const refresh = useCallback(() => setRevision((v) => v + 1), [])
  const { data, error } = useBusinessRead<{ pending: number; items: AttentionEntry[] }>(
    '/workbench/attention',
    revision,
    true,
  )
  useEffect(() => {
    const feed = observeWorkbench(owner, {
      snapshot: refresh,
      refresh,
      clear: onSessionRefresh,
      notice: (n) => {
        if (
          n.type === 'reset' ||
          (n.type === 'change' &&
            (n.change.kind === 'attentionChanged' || n.change.kind === 'workChanged'))
        )
          refresh()
      },
    })
    feed.watch([])
    return () => feed.close()
  }, [owner, refresh, onSessionRefresh])
  useEffect(() => {
    if (
      data &&
      (selected?.sourceKind === 'employee-handoff' || selected?.sourceKind === 'task-assignee') &&
      !data.items.some((item) => item.id === selected.id)
    )
      setSelected(null)
  }, [data, selected])
  const items = data?.items ?? [],
    categories = [...new Set(items.map((i) => i.category))]
  const active = categories.includes(filter) ? filter : 'all'
  const label = (kind: string) =>
    kind === 'record-change'
      ? t('business.changes.title')
      : kind === 'record-change-expired'
        ? t('business.changes.expired')
        : kind === 'task-assignee'
          ? t('task.detail.handoffPending')
          : kind === 'employee-handoff'
            ? t('handoffDecision.title')
            : kind === 'handoff-source'
              ? t('workHandoff.sourceChanges')
              : kind === 'handoff-material'
                ? t('workHandoff.request')
                : kind === 'project-leader'
                  ? t('project.staffing.chooseLeader')
                  : kind === 'approval'
                    ? t('attention.approval')
                    : kind === 'review'
                      ? t('attention.review')
                      : kind === 'quota'
                        ? locale.startsWith('zh')
                          ? '额度'
                          : 'Budget'
                        : kind
  const stamp = (item: AttentionEntry) =>
    item.createdAt
      ? dateTime(item.createdAt, {
          month: '2-digit',
          day: '2-digit',
          hour: '2-digit',
          minute: '2-digit',
        })
      : '—'
  const source = (item: AttentionEntry) =>
    item.sourceKind === 'project-leader'
      ? t('navigation.projects')
      : (item.teamName ?? t('attention.source.task'))
  const link = selected && objectLink(selected)
  return (
    <section
      data-task-directory-mode="attention"
      className={clsx(css.page, css.alignedPage, css.overviewPage)}
      aria-label={t('navigation.v2.attention')}
    >
      <header className={clsx(css.pageHeader, css.attentionHeader)}>
        <div>
          <h1>{t('navigation.v2.attention')}</h1>
        </div>
        {data && (
          <span className={css.attentionCount}>
            {t('attention.v2.count', { count: String(data.pending) })}
          </span>
        )}
      </header>
      {!data && <RequestStatus error={error} />}
      <div className={clsx(css.layout, css.overviewLayout, css.attentionLayout)}>
        <aside
          data-teloa-pane="directory"
          tabIndex={-1}
          className={clsx(css.directory, directory.pane)}
          aria-label={t('task.directory.attention')}
        >
          {items.length > 0 && (
            <nav
              className={clsx(css.tabs, css.attentionTabs)}
              aria-label={t('attention.v2.filter')}
            >
              {['all', ...categories].map((k) => (
                <button
                  key={k}
                  type="button"
                  aria-current={active === k ? 'page' : undefined}
                  onClick={() => setFilter(k)}
                >
                  {k === 'all' ? t('common.all') : label(k)}{' '}
                  <span>
                    {k === 'all' ? items.length : items.filter((v) => v.category === k).length}
                  </span>
                </button>
              ))}
            </nav>
          )}
          <div className={clsx(css.rows, directory.rows, css.attentionList)}>
            {items.length > 0 && (
              <div className={css.attentionColumns} aria-hidden="true">
                <span>{directoryChoiceCopy(locale, 'attentionItem')}</span>
                <span>{directoryChoiceCopy(locale, 'attentionSource')}</span>
                <span>{directoryChoiceCopy(locale, 'attentionUpdated')}</span>
                <span />
              </div>
            )}
            {items
              .filter((i) => active === 'all' || i.category === active)
              .map((item) => {
                const isSelected =
                    selected?.id === item.id ||
                    (item.sourceKind === 'record-change' && item.sourceId === change),
                  href = objectLink(item)
                return (
                  <div
                    key={item.id}
                    data-attention-id={item.id}
                    className={clsx(css.attentionRowWrap, isSelected && css.attentionRowOpen)}
                  >
                    <div className={css.attentionRowLine}>
                      <button
                        type="button"
                        className={clsx(css.row, directory.row, css.attentionRow)}
                        aria-expanded={isSelected}
                        aria-controls={isSelected ? 'attention-card-' + item.id : undefined}
                        onClick={() => openItem(item)}
                      >
                        <span className={css.attentionItemCell}>
                          <span className={css.attentionIcon}>
                            {item.category === 'approval' ? (
                              <CheckCheck size={16} />
                            ) : (
                              <MessageSquare size={16} />
                            )}
                          </span>
                          <span className={css.rowTitle}>
                            <strong title={item.title}>{item.title}</strong>
                            <StatusPill tone={item.category === 'review' ? 'info' : 'warn'}>
                              {label(item.category)}
                            </StatusPill>
                          </span>
                        </span>
                        <span className={css.attentionSourceCell}>{source(item)}</span>
                        <span className={css.attentionTimeCell}>{stamp(item)}</span>
                      </button>
                      {href && (
                        <a
                          href={href}
                          data-teloa-attention-arrow
                          className={css.attentionJump}
                          aria-label={t('attention.openObject', { title: item.title })}
                        >
                          <ArrowUpRight size={16} />
                        </a>
                      )}
                    </div>
                  </div>
                )
              })}
            {data && items.length === 0 && (
              <div className={css.empty}>
                <CheckSquare size={27} />
                <h2>{t('attention.empty.none')}</h2>
                <p>{t('attention.empty.description')}</p>
              </div>
            )}
          </div>
        </aside>
      </div>
      {change && changeTeam && (
        <BusinessChangeSetPreview
          key={owner.sessionId + changeTeam + change}
          team={changeTeam}
          session={owner.sessionId}
          id={change}
          revision={revision}
          edition={route.get('changeVersion')}
          editionLink={(n) =>
            '#attention?' +
            new URLSearchParams({ team: changeTeam, change, changeVersion: String(n) })
          }
          close={() => {
            location.hash = '#attention'
          }}
        />
      )}
      {!change && selected && (
        <ContextDrawer title={selected.title} close={() => setSelected(null)}>
          <div className={css.attentionDrawerBody}>
            <div id={'attention-card-' + selected.id} className={card.card}>
              <dl className={card.rows}>
                <div>
                  <dt>{t('attention.row.source')}</dt>
                  <dd>
                    <span className={card.badges}>
                      <span className={card.metadata}>
                        <Waypoints size={13} />
                        {label(selected.category)}
                      </span>
                      <span className={card.metadata}>
                        <Folder size={13} />
                        {source(selected)}
                      </span>
                      <span className={card.metadata}>
                        <Clock3 size={13} />
                        {stamp(selected)}
                      </span>
                    </span>
                  </dd>
                </div>
              </dl>
              {selected.sourceKind === 'employee-handoff' && (
                <HandoffDecision
                  key={selected.sourceId}
                  id={selected.sourceId}
                  revision={revision}
                  refresh={refresh}
                />
              )}
              {selected.sourceKind === 'tool-approval' && (
                <ApprovalDetail id={selected.sourceId} revision={revision} refresh={refresh} />
              )}
              {selected.sourceKind === 'work-quota' && selected.teamId && selected.taskId && (
                <WorkBudgetPanel
                  key={selected.sourceId}
                  team={selected.teamId}
                  taskId={selected.taskId}
                  turnId={selected.sourceId}
                />
              )}
              {selected.sourceKind === 'work-report' &&
                selected.teamId &&
                selected.taskId &&
                selected.factId &&
                selected.recordVersionId && (
                  <TaskCompletion
                    key={owner.sessionId + ':' + selected.taskId}
                    session={owner.sessionId}
                    team={selected.teamId}
                    taskId={selected.taskId}
                    basis={{ factId: selected.factId, recordVersionId: selected.recordVersionId }}
                  />
                )}
              {link && (
                <div className={card.actions}>
                  <a href={link}>{t('attention.action.go')}</a>
                </div>
              )}
            </div>
          </div>
        </ContextDrawer>
      )}
    </section>
  )
}
