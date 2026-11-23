import { useRef, useState } from 'react'
import {
  changeTeamLifecycle,
  type ChangeTeamLifecycle,
  type TeamDetail,
  type TeamLifecycle,
} from '@teloa/protocol'
import { Button } from '../conversation/primitives/Button.tsx'
import { useI18n } from '../i18n/provider.tsx'
import { teamRequest, TeamRequestError } from '../teams-client.ts'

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
  const [pending, setPending] = useState<ChangeTeamLifecycle | null>(() => {
    try {
      const raw = sessionStorage.getItem(key)
      if (!raw) return null
      const command = changeTeamLifecycle.safeParse(JSON.parse(raw))
      return command.success ? command.data : null
    } catch {
      return null
    }
  })
  const [review, setReview] = useState<ChangeTeamLifecycle | null>(null)
  const [error, setError] = useState(''),
    [busy, setBusy] = useState(false)
  const sending = useRef(false)
  function remember(value: ChangeTeamLifecycle | null) {
    setPending(value)
    try {
      if (value) sessionStorage.setItem(key, JSON.stringify(value))
      else sessionStorage.removeItem(key)
    } catch {
      /* The open page retains its request. */
    }
  }
  async function send(command: ChangeTeamLifecycle) {
    if (sending.current) return
    sending.current = true
    setBusy(true)
    setError('')
    remember(command)
    setReview(null)
    try {
      const receipt = await teamRequest<TeamLifecycle>(
        '/api/teams/' + team.id + '/lifecycle',
        'POST',
        command,
      )
      remember(null)
      changed(!!receipt.archivedAt)
    } catch (e) {
      if (e instanceof TeamRequestError && e.status < 500) {
        remember(null)
      }
      setError((e as Error).message)
    } finally {
      sending.current = false
      setBusy(false)
    }
  }
  const action = team.archivedAt ? 'restore' : 'archive'
  return (
    <section aria-label={t('business.team.lifecycle')}>
      {team.archivedAt && <p role="status">{t('teamWork.archived.detail')}</p>}
      {pending ? (
        <Button size="sm" variant="ghost" disabled={busy} onClick={() => void send(pending)}>
          {t('business.team.recover')}
        </Button>
      ) : review ? (
        <div>
          <p>
            {team.name} ·{' '}
            {t(
              review.action === 'archive'
                ? 'business.team.archiveEffect'
                : 'business.team.restoreEffect',
            )}
          </p>
          <Button size="sm" onClick={() => void send(review)}>
            {t(
              review.action === 'archive'
                ? 'business.team.confirmArchive'
                : 'business.team.confirmRestore',
            )}
          </Button>{' '}
          <Button size="sm" variant="ghost" onClick={() => setReview(null)}>
            {t('market.common.cancel')}
          </Button>
        </div>
      ) : (
        <Button
          size="sm"
          variant="ghost"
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
      {error && <p role="alert">{error}</p>}
    </section>
  )
}
