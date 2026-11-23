import { useState } from 'react'
import type { PlanDirectoryRow, TeamReadiness } from '@teloa/protocol'
import { useI18n } from '../i18n/provider.tsx'
import { teamRequest } from '../teams-client.ts'
import { useBusinessRead, RequestStatus } from '../business/read.tsx'
import { PlanQuotaSettings } from './WorkBudgetPanel.tsx'
import { PlanCatchupPanel } from './PlanCatchupPanel.tsx'
import { directoryLink } from './directory-route.ts'
import css from './TaskPage.module.css'
export function PlanDetail({
  plan,
  revision,
  refresh,
  session,
}: {
  plan: PlanDirectoryRow
  revision: number
  refresh: () => void
  session: string
}) {
  const { t, dateTime } = useI18n(),
    [busy, setBusy] = useState(false),
    [error, setError] = useState('')
  const ready = useBusinessRead<TeamReadiness>(
      '/api/teams/' + plan.teamId + '/readiness',
      revision,
      true,
    ),
    resource = ready.data?.resources.find((r) => r.id === plan.id)
  const active = plan.state === 'active'
  async function toggle() {
    setBusy(true)
    setError('')
    try {
      await teamRequest('/api/teams/' + plan.teamId + '/resources/' + plan.id + '/enabled', 'PUT', {
        enabled: !active,
      })
    } catch (e) {
      setError((e as Error).message)
    } finally {
      setBusy(false)
      refresh()
    }
  }
  return (
    <>
      <header className={css.pageHeader}>
        <div>
          <h2>{plan.title}</h2>
          <p>
            {plan.teamName} · v{plan.version}
          </p>
        </div>
      </header>
      <p>{plan.description}</p>
      <dl>
        <dt>{t('task.table.owner')}</dt>
        <dd>{plan.employeeName ?? '—'}</dd>
        <dt>{t('planWork.trigger')}</dt>
        <dd>{plan.schedule ?? t('planWork.businessObject')}</dd>
        {plan.templateTitle && (
          <>
            <dt>{t('market.industry.resource.task-template')}</dt>
            <dd>
              {plan.templateTitle} · {plan.templateVersionId}
            </dd>
          </>
        )}
        {plan.enabledAt && (
          <>
            <dt>{t('status.enabled')}</dt>
            <dd>{dateTime(plan.enabledAt)}</dd>
          </>
        )}
        {plan.pausedAt && (
          <>
            <dt>{t('status.paused')}</dt>
            <dd>{dateTime(plan.pausedAt)}</dd>
          </>
        )}
      </dl>
      {ready.error ? (
        <RequestStatus error={ready.error} />
      ) : resource?.missing.length ? (
        <p>
          {t('market.industry.directory.needsSetup')} · {resource.missing.join(' · ')}
        </p>
      ) : null}
      <div className={css.buttons}>
        <button
          type="button"
          disabled={busy || (!active && (!resource || resource.missing.length > 0))}
          onClick={() => void toggle()}
        >
          {t(active ? 'continuous.detail.pause' : 'continuous.detail.resume')}
        </button>
        <a href={directoryLink('tasks', { team: plan.teamId, plan: plan.id })}>
          {t('navigation.tasks')} · {plan.taskCount}
        </a>
      </div>
      {error && <p role="alert">{error}</p>}
      <details>
        <summary>{t('quota.plan')}</summary>
        <PlanQuotaSettings team={plan.teamId} plan={plan.id} />
      </details>
      <PlanCatchupPanel plan={plan} revision={revision} refresh={refresh} session={session} />
    </>
  )
}
