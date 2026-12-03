import { useEffect, useRef, useState } from 'react'
import {
  canonicalJson,
  changeTeamLifecycle,
  type ChangeTeamLifecycle,
  type TeamDetail,
  type TeamLifecycleReview,
} from '@teloa/protocol'
import { contentDigest } from '../content-digest.ts'
import { usePendingCommand } from '../use-pending-command.ts'
import { Button } from '../conversation/primitives/Button.tsx'
import { useI18n } from '../i18n/provider.tsx'
import { teamRequest, TeamRequestError } from '../teams-client.ts'
import { TeamWorkResume } from './TeamWorkResume.tsx'
import css from './BusinessWorkspace.module.css'

export function TeamLifecycleActions({
  team,
  scope,
  changed,
}: {
  team: TeamDetail
  scope: string
  changed: (archived: boolean) => void
}) {
  const { t } = useI18n()
  const key = 'teloa:team-lifecycle:' + scope + ':' + team.id
  const path = '/api/teams/' + team.id + '/lifecycle'
  const { pending, remember, storageError } = usePendingCommand(key, changeTeamLifecycle)
  const [review, setReview] = useState<ChangeTeamLifecycle | null>(null)
  const [checked, setChecked] = useState<TeamLifecycleReview>()
  const [error, setError] = useState(''),
    [busy, setBusy] = useState(false)
  const active = useRef<AbortController>()
  const latest = useRef({ team, changed })
  latest.current = { team, changed }
  useEffect(() => () => active.current?.abort(), [])
  async function handle(command: ChangeTeamLifecycle, mode: 'save' | 'check' | 'retry') {
    if (active.current) return
    if (
      mode === 'retry' &&
      (checked?.requestId !== command.requestId ||
        checked.receipt ||
        checked.current.lifecycleRevision !== command.expectedRevision)
    )
      return
    if (mode === 'save' && !remember(command)) return
    const cancel = new AbortController()
    active.current = cancel
    setBusy(true)
    setError('')
    setReview(null)
    setChecked(undefined)
    try {
      if (mode !== 'check') await teamRequest(path, 'POST', command, cancel.signal)
      const result = await teamRequest<TeamLifecycleReview>(
        path + '/requests/' + command.requestId,
        'GET',
        undefined,
        cancel.signal,
      )
      if (cancel.signal.aborted) return
      if (result.teamId !== team.id || result.requestId !== command.requestId)
        throw Error(t('error.conflict'))
      if (result.receipt) {
        const signature = contentDigest(
          new TextEncoder().encode(
            canonicalJson({ action: command.action, expectedRevision: command.expectedRevision }),
          ),
        )
        if (result.receipt.signature !== signature) throw Error(t('error.conflict'))
        remember(null)
      }
      setChecked(result)
      const view = latest.current
      if (result.receipt || result.current.lifecycleRevision !== view.team.lifecycleRevision) {
        const current =
          view.team.lifecycleRevision > result.current.lifecycleRevision
            ? view.team
            : result.current
        view.changed(!!current.archivedAt)
      }
    } catch (e) {
      if (cancel.signal.aborted) return
      setError(
        e instanceof TeamRequestError && e.status === 409
          ? t('error.conflict')
          : (e as Error).message,
      )
    } finally {
      if (!cancel.signal.aborted) {
        active.current = undefined
        setBusy(false)
      }
    }
  }
  const current =
    checked && (team.lifecycleRevision > checked.current.lifecycleRevision ? team : checked.current)
  const action = team.archivedAt ? 'restore' : 'archive'
  return (
    <section
      className={css.lifecycle}
      data-expanded={
        review || pending || checked || team.archivedAt || error || storageError ? true : undefined
      }
      aria-label={t('business.team.lifecycle')}
    >
      {team.archivedAt && <p role="status">{t('teamWork.archived.detail')}</p>}
      {checked?.receipt && (
        <p role="status">
          {t('business.team.originalResult', {
            action: t(
              checked.receipt.archivedAt ? 'business.team.archive' : 'business.team.restore',
            ),
            revision: checked.receipt.lifecycleRevision,
          })}
        </p>
      )}
      {current && (
        <p>
          {t('business.team.currentIntake', {
            state: t(current.archivedAt ? 'teamWork.archived' : 'business.team.takingWork'),
            revision: current.lifecycleRevision,
          })}
        </p>
      )}
      {pending ? (
        <div>
          {pending !== 'damaged' && (
            <Button
              size="sm"
              variant="ghost"
              disabled={busy}
              onClick={() => void handle(pending, 'check')}
            >
              {t('business.team.recover')}
            </Button>
          )}
          {pending !== 'damaged' &&
            checked?.requestId === pending.requestId &&
            !checked.receipt && (
              <>
                <p role="status">{t('program.noReceipt')}</p>
                {current?.lifecycleRevision === pending.expectedRevision && (
                  <Button size="sm" disabled={busy} onClick={() => void handle(pending, 'retry')}>
                    {t('business.team.retryRequest')}
                  </Button>
                )}
              </>
            )}
          {(pending === 'damaged' || error || (checked && !checked.receipt)) && (
            <Button
              size="sm"
              variant="ghost"
              disabled={busy}
              onClick={() => {
                if (remember(null)) {
                  setChecked(undefined)
                  setError('')
                }
              }}
            >
              {t('recovery.discard')}
            </Button>
          )}
        </div>
      ) : review ? (
        <div>
          {review.action === 'restore' && (
            <TeamWorkResume team={team.id} revision={review.expectedRevision} />
          )}
          <p>
            {team.name} ·{' '}
            {t(
              review.action === 'archive'
                ? 'business.team.archiveEffect'
                : 'business.team.restoreEffect',
            )}
          </p>
          <div className={css.reviewActions}>
            <Button
              size="sm"
              data-teloa-action={review.action === 'archive' ? 'danger' : 'primary'}
              disabled={busy}
              onClick={() => void handle(review, 'save')}
            >
              {t(
                review.action === 'archive'
                  ? 'business.team.confirmArchive'
                  : 'business.team.confirmRestore',
              )}
            </Button>
            <Button size="sm" data-teloa-action="secondary" onClick={() => setReview(null)}>
              {t('market.common.cancel')}
            </Button>
          </div>
        </div>
      ) : (
        <Button
          size="sm"
          data-teloa-action="secondary"
          onClick={() =>
            setReview({
              action,
              expectedRevision: team.lifecycleRevision,
              requestId: crypto.randomUUID(),
            })
          }
        >
          {t(action === 'archive' ? 'business.team.archive' : 'business.team.restore')}
        </Button>
      )}
      {(error || storageError || pending === 'damaged') && (
        <p role="alert">{error || t(storageError || 'recovery.nextStep')}</p>
      )}
    </section>
  )
}
