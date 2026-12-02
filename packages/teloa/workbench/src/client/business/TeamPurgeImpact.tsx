import { useEffect, useRef, useState } from 'react'
import {
  purgeTeamInput,
  teamPurgeReceipt,
  teamPurgeReview,
  type TeamPurgeInput,
  type TeamPurgePreview,
  type TeamPurgeReceipt,
} from '@teloa/protocol'
import { usePendingCommand } from '../use-pending-command.ts'
import { teamRequest, TeamRequestError } from '../teams-client.ts'
import { useI18n } from '../i18n/provider.tsx'
import { RequestStatus, useBusinessRead } from './read.tsx'
import css from './TeamConfigurationHistory.module.css'

const names = {
  preparations: 'teamConfiguration.purge.kind.loads',
  employees: 'navigation.v2.colleagues',
  plans: 'attention.source.plan',
  tasks: 'navigation.tasks',
  records: 'teamConfiguration.purge.kind.business-records',
  reportVersions: 'teamConfiguration.purge.reportVersions',
  employeeMemories: 'teamConfiguration.purge.kind.employee-memories',
  sharedResourceVersions: 'teamConfiguration.purge.sharedVersions',
  publishedCopies: 'teamConfiguration.purge.publishedRecords',
  openTasks: 'teamConfiguration.purge.pending.openTasks',
  pendingApprovals: 'teamConfiguration.purge.approvals',
  pendingExecutions: 'teamConfiguration.purge.pendingRuns',
} as const

type CountKey = keyof typeof names
const countOrder = Object.keys(names) as CountKey[]

export function TeamPurgeImpactPanel({
  team,
  revision,
  lifecycleRevision,
  scope,
  onRemoved,
}: {
  team: string
  revision: number
  lifecycleRevision?: number | undefined
  scope: string
  onRemoved: () => void
}) {
  const { t, number, dateTime } = useI18n()
  const path = '/api/teams/' + team
  const { pending, remember, storageError } = usePendingCommand(
    'teloa:team-purge:' + scope + ':' + team,
    purgeTeamInput,
  )
  const [confirming, confirm] = useState(false)
  const [receipt, setReceipt] = useState<TeamPurgeReceipt>()
  const [failure, setFailure] = useState('')
  const [notFound, setNotFound] = useState(false)
  const [busy, setBusy] = useState(false)
  const active = useRef<AbortController>()
  useEffect(() => () => active.current?.abort(), [])
  async function run(command: TeamPurgeInput, check: boolean) {
    if (active.current || (!check && !remember(command))) return
    const ctrl = new AbortController()
    active.current = ctrl
    setBusy(true)
    setFailure('')
    setNotFound(false)
    try {
      const result = check
        ? teamPurgeReview.parse(
            await teamRequest(
              path + '/purge/requests/' + command.requestId,
              'GET',
              undefined,
              ctrl.signal,
            ),
          )
        : {
            teamId: team,
            requestId: command.requestId,
            receipt: teamPurgeReceipt.parse(
              await teamRequest(path + '/purge', 'POST', command, ctrl.signal),
            ),
          }
      if (ctrl.signal.aborted) return
      if (result.teamId !== team || result.requestId !== command.requestId)
        throw Error('bad receipt')
      if (!result.receipt) {
        setNotFound(true)
        return
      }
      if (
        result.receipt.teamId !== team ||
        result.receipt.requestId !== command.requestId ||
        result.receipt.lifecycleRevision !== command.lifecycleRevision
      )
        throw Error('bad receipt')
      setReceipt(result.receipt)
      remember(null)
      onRemoved()
    } catch (cause) {
      if (ctrl.signal.aborted) return
      if (
        !check &&
        cause instanceof TeamRequestError &&
        [403, 404, 409, 422].includes(cause.status)
      ) {
        remember(null)
        setRequested(false)
        const label =
          cause.message === 'team_purge_still_referenced'
            ? 'teamConfiguration.purge.referenced'
            : 'error.conflict'
        setFailure(t(label))
      } else setFailure(t('recovery.nextStep'))
    } finally {
      if (active.current === ctrl) {
        active.current = undefined
        setBusy(false)
      }
    }
  }
  const [requested, setRequested] = useState(false),
    [attempt, refresh] = useState(0)
  const { data, error } = useBusinessRead<TeamPurgePreview>(
    requested && lifecycleRevision !== undefined ? path + '/purge-impact' : null,
    revision + attempt,
  )
  const current =
    data?.teamId === team && data.lifecycleRevision === lifecycleRevision ? data : undefined
  const counts = (group: Partial<Record<CountKey, number>>) => (
    <ul className={css.changes}>
      {countOrder.map((key) => {
        const value = group[key]
        if (!value) return null
        return (
          <li key={key} data-impact-count={key}>
            {t(names[key])} · {number(value)}
          </li>
        )
      })}
    </ul>
  )
  if (receipt) return <p role="status">{t('teamConfiguration.purge.finished')}</p>
  if (pending)
    return (
      <section aria-label={t('teamConfiguration.purge.title')}>
        {pending !== 'damaged' && (
          <button type="button" disabled={busy} onClick={() => void run(pending, true)}>
            {t('business.team.recover')}
          </button>
        )}
        {notFound && <p role="status">{t('program.noReceipt')}</p>}
        {(pending === 'damaged' || notFound) && (
          <button
            type="button"
            disabled={busy}
            onClick={() => {
              if (remember(null)) {
                confirm(false)
                setRequested(false)
                setFailure('')
              }
            }}
          >
            {t('recovery.discard')}
          </button>
        )}
        {(failure || storageError || pending === 'damaged') && (
          <p role="alert">{failure || t(storageError || 'recovery.nextStep')}</p>
        )}
      </section>
    )
  if (lifecycleRevision === undefined) return null
  return (
    <details
      className={css.panel}
      data-team-purge-preview={team}
      onToggle={(event) => {
        if (!event.currentTarget.open) {
          setRequested(false)
          confirm(false)
          setFailure('')
        }
      }}
    >
      <summary>{t('teamConfiguration.purge.title')}</summary>
      <p>{t('teamConfiguration.purge.platformNote')}</p>
      <button
        type="button"
        disabled={requested && !data && !error}
        onClick={() => {
          setRequested(true)
          confirm(false)
          setFailure('')
          refresh((n) => n + 1)
        }}
      >
        {t('teamConfiguration.purge.inspect')}
      </button>
      {requested && !current && (
        <RequestStatus error={error || (data ? t('error.conflict') : undefined)} />
      )}
      {failure && <p role="alert">{failure}</p>}
      {requested && current && (
        <>
          <p className={css.notice}>
            <strong>{current.title}</strong> ·{' '}
            <time dateTime={current.checkedAt}>
              {dateTime(current.checkedAt, { dateStyle: 'short', timeStyle: 'medium' })}
            </time>
          </p>
          <section aria-label={t('teamConfiguration.purge.affected')}>
            <h3>{t('teamConfiguration.purge.affected')}</h3>
            {counts(current.team)}
          </section>
          <section aria-label={t('teamConfiguration.purge.retained')}>
            <h3>{t('teamConfiguration.purge.retained')}</h3>
            {counts(current.independent)}
          </section>
          {Object.values(current.pending).some((count) => count > 0) && (
            <section aria-label={t('teamConfiguration.purge.pending')}>
              <h3>{t('teamConfiguration.purge.pending')}</h3>
              {counts(current.pending)}
            </section>
          )}
          <p className={css.notice}>{t('teamConfiguration.purge.platformScope')}</p>
          {!Object.values(current.pending).some((count) => count > 0) &&
            (confirming ? (
              <>
                <p>
                  {current.title} · {t('teamConfiguration.purge.confirmation')}
                </p>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() =>
                    void run(
                      {
                        requestId: crypto.randomUUID(),
                        lifecycleRevision: current.lifecycleRevision,
                        proof: current.proof,
                      },
                      false,
                    )
                  }
                >
                  {t('teamConfiguration.purge.confirmPermanent')}
                </button>{' '}
                <button type="button" disabled={busy} onClick={() => confirm(false)}>
                  {t('market.common.cancel')}
                </button>
              </>
            ) : (
              <button type="button" onClick={() => confirm(true)}>
                {t('teamConfiguration.purge.confirm')}
              </button>
            ))}
        </>
      )}
    </details>
  )
}
