import { useRef, useState } from 'react'
import type { PlanArchiveReceipt, PlanDirectoryRow, TeamReadiness } from '@teloa/protocol'
import { useI18n } from '../i18n/provider.tsx'
import { teamRequest } from '../teams-client.ts'
import { useBusinessRead, RequestStatus } from '../business/read.tsx'
import { useMousePress } from '../use-mouse-press.ts'
import { useWorkbenchWrite } from '../use-workbench-write.ts'
import { PlanQuotaSettings } from './WorkBudgetPanel.tsx'
import { PlanHandoff } from './PlanHandoff.tsx'
import { PlanCatchupPanel } from './PlanCatchupPanel.tsx'
import { PlanScheduleHistory } from './PlanScheduleHistory.tsx'
import { PlanScheduleSummary } from './PlanScheduleSummary.tsx'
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
  const [editedZone, setZone] = useState<string | null>(null)
  const mouse = useMousePress()
  const pressed = useRef<{ enabled: boolean; pointer: boolean }>()
  const zone = editedZone ?? plan.timezone ?? Intl.DateTimeFormat().resolvedOptions().timeZone
  const ready = useBusinessRead<TeamReadiness>(
      '/api/teams/' + plan.teamId + '/readiness',
      revision,
      true,
    ),
    resource = ready.data?.resources.find((r) => r.id === plan.id)
  const active = plan.state === 'active'
  const archived = Boolean(plan.archivedAt)
  const archiveWrite = useWorkbenchWrite(session, 'plan-archive')
  async function changeArchive() {
    await archiveWrite.send<PlanArchiveReceipt>(
      '/api/teams/' + plan.teamId + '/plans/' + plan.id + '/archive',
      {
        action: archived ? 'restore' : 'archive',
        expectedArchiveRevision: plan.archiveRevision,
        expectedVersionId: plan.versionId,
        expectedAssigneeRevision: plan.assigneeRevision ?? 0,
        expectedTimezone: plan.timezone,
      },
    )
    refresh()
  }
  async function save(enabled: boolean) {
    setBusy(true)
    setError('')
    try {
      await teamRequest('/api/teams/' + plan.teamId + '/resources/' + plan.id + '/enabled', 'PUT', {
        enabled,
        expectedAssigneeRevision: plan.assigneeRevision,
        ...(plan.trigger === 'schedule' ? { timezone: zone } : {}),
      })
      setZone(null)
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
            {archived && <> · {t('status.archived')}</>}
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
            <dt>{t('market.industry.resource.work-template')}</dt>
            <dd>
              {plan.templateTitle} · {plan.templateVersionId}
            </dd>
          </>
        )}
        <dt>{t('status.enabled')}</dt>
        <dd>{plan.enabledAt ? dateTime(plan.enabledAt) : '—'}</dd>
        <dt>{t('status.paused')}</dt>
        <dd>{plan.pausedAt ? dateTime(plan.pausedAt) : '—'}</dd>
      </dl>
      {plan.trigger === 'schedule' && !archived && (
        <form
          onSubmit={(e) => {
            e.preventDefault()
            void save(active)
          }}
        >
          <label>
            {t('continuous.form.timezone')}
            <input
              value={zone}
              required
              maxLength={100}
              onChange={(e) => setZone(e.target.value)}
            />
          </label>
          <button type="submit" disabled={busy || !editedZone || editedZone === plan.timezone}>
            {t('continuous.form.save')}
          </button>
        </form>
      )}
      {ready.error ? (
        <RequestStatus error={ready.error} />
      ) : resource?.missing.length ? (
        <p>
          {t('market.industry.directory.needsSetup')} · {resource.missing.join(' · ')}
        </p>
      ) : null}
      <div className={css.buttons}>
        {!archived && (
          <button
            type="button"
            disabled={
              busy || archiveWrite.busy || (!active && (!resource || resource.missing.length > 0))
            }
            {...mouse}
            onPointerDown={(event) => {
              mouse.onPointerDown(event)
              if (event.isPrimary && event.button === 0)
                pressed.current = { enabled: !active, pointer: true }
            }}
            onPointerCancel={() => {
              pressed.current = undefined
            }}
            onKeyDown={(event) => {
              if (!event.repeat && (event.key === ' ' || event.key === 'Enter'))
                pressed.current = { enabled: !active, pointer: false }
            }}
            onBlur={() => {
              if (pressed.current?.pointer === false) pressed.current = undefined
            }}
            onClick={(event) => {
              const action = pressed.current
              pressed.current = undefined
              // Refresh can turn the same button into the opposite action during a press.
              if (action?.pointer === event.detail > 0 && action.enabled !== !active) return
              void save(!active)
            }}
          >
            {t(active ? 'continuous.detail.pause' : 'continuous.detail.resume')}
          </button>
        )}
        {!active && (
          <button
            type="button"
            disabled={busy || archiveWrite.busy}
            onClick={() => void changeArchive()}
          >
            {t(archived ? 'workDirectory.archive.undo' : 'continuous.detail.archive')}
          </button>
        )}
        <a href={directoryLink('tasks', { team: plan.teamId, plan: plan.id })}>
          {t('navigation.tasks')} · {plan.taskCount}
        </a>
      </div>
      {error && <p role="alert">{error}</p>}
      {archiveWrite.error && (
        <p role="alert">
          {archiveWrite.error === 'plan_archive_changed' ? t('error.conflict') : archiveWrite.error}
        </p>
      )}
      {plan.employeeId && (
        <PlanHandoff
          key={plan.id}
          plan={plan}
          revision={revision}
          session={session}
          refresh={refresh}
        />
      )}
      <details>
        <summary>{t('quota.plan')}</summary>
        <PlanQuotaSettings team={plan.teamId} plan={plan.id} revision={revision} />
      </details>
      {plan.trigger === 'schedule' ? (
        <>
          <PlanScheduleSummary plan={plan} revision={revision} />
          <PlanScheduleHistory key={plan.id} plan={plan} revision={revision} />
        </>
      ) : (
        <PlanCatchupPanel
          key={session + ':' + plan.id}
          plan={plan}
          revision={revision}
          refresh={refresh}
          session={session}
        />
      )}
    </>
  )
}
