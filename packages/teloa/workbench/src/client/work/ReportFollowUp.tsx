import { useState } from 'react'
import type { WorkFollowUp } from '@teloa/protocol'
import { useI18n } from '../i18n/provider.tsx'
import { teamRequest, TeamRequestError } from '../teams-client.ts'
import { directoryLink } from './directory-route.ts'
import css from './TaskPage.module.css'

export function ReportFollowUp({
  team,
  task,
  follow,
  open,
  through = null,
  onSaved,
}: {
  team: string
  task: string
  follow: WorkFollowUp
  open: boolean
  through?: string | null
  onSaved: () => void
}) {
  const { t } = useI18n()
  const [selected, setSelected] = useState<string[]>([]),
    [reason, setReason] = useState(''),
    [busy, setBusy] = useState(false),
    [error, setError] = useState('')
  const [pending, setPending] = useState<{ requestId: string; gaps: string[]; reason: string }>()
  if (!follow.taskId || !follow.gaps.length) return null
  const isChild = task === follow.taskId,
    gaps = follow.gaps.filter((g) => g.status === 'open')
  async function end() {
    if (busy) return
    const input = pending ?? {
      requestId: crypto.randomUUID(),
      gaps: selected,
      reason: reason.trim(),
    }
    setPending(input)
    setBusy(true)
    setError('')
    try {
      await teamRequest(
        '/api/teams/' + team + '/assignments/' + task + '/delivery/follow-up/end',
        'POST',
        input,
      )
      setSelected([])
      setReason('')
      setPending(undefined)
      onSaved()
    } catch (e) {
      setError((e as Error).message)
      if (e instanceof TeamRequestError && e.status >= 400 && e.status < 500) setPending(undefined)
    } finally {
      setBusy(false)
    }
  }
  return (
    <section className={css.block} aria-label={t('delivery.followUp')}>
      <h4>
        {t('delivery.followUp')} · {t('delivery.round', { round: follow.round })}
      </h4>
      {!isChild && (
        <a href={directoryLink('tasks', { team, item: follow.taskId, through })}>
          {t('delivery.followUp')}
        </a>
      )}
      <ul>
        {follow.gaps.map((g) => (
          <li key={g.id} data-follow-up-gap={g.id} data-gap-status={g.status}>
            <strong>{g.title}</strong> · {t('delivery.gap.' + g.status)} ·{' '}
            <a
              href={directoryLink('tasks', {
                team,
                through,
                item: follow.parentTaskId,
                report: String(g.originVersion),
              })}
            >
              {t('delivery.originReport')} v{g.originVersion}
            </a>
            {g.acceptedVersion && (
              <>
                {' '}
                ·{' '}
                <a
                  href={directoryLink('tasks', {
                    team,
                    through,
                    item: follow.taskId,
                    report: String(g.acceptedVersion),
                  })}
                >
                  {t('delivery.accepted')} v{g.acceptedVersion}
                </a>
              </>
            )}
            {g.reason && (
              <p>
                {g.actor?.kind === 'owner'
                  ? t('business.task.self')
                  : (g.actor?.id ?? t('delivery.automatic'))}{' '}
                · {g.reason}
              </p>
            )}
            {g.evidence.map((ref) => (
              <p key={ref.id}>
                <a download href={'/api/teams/' + team + '/evidence/' + ref.id + '/content'}>
                  {t('delivery.evidence')} · {ref.id}
                </a>{' '}
                · {ref.digest}
              </p>
            ))}
          </li>
        ))}
      </ul>
      {isChild && open && gaps.length > 0 && (
        <form
          data-end-follow-up
          className={css.form}
          onSubmit={(e) => {
            e.preventDefault()
            void end()
          }}
        >
          <fieldset disabled={busy || !!pending}>
            <legend>{t('delivery.endUnavailable')}</legend>
            {gaps.map((g) => (
              <label key={g.id}>
                <input
                  type="checkbox"
                  checked={selected.includes(g.id)}
                  onChange={(e) =>
                    setSelected(
                      e.target.checked ? [...selected, g.id] : selected.filter((v) => v !== g.id),
                    )
                  }
                />
                {g.title}
              </label>
            ))}
            <label>
              {t('taskCompletion.note')}
              <textarea
                required
                maxLength={4000}
                value={reason}
                onChange={(e) => setReason(e.target.value)}
              />
            </label>
          </fieldset>
          {error && <p role="alert">{error}</p>}
          <button disabled={busy || (!pending && (!reason.trim() || !selected.length))}>
            {pending ? t('delivery.retry') : t('delivery.endSelected')}
          </button>
        </form>
      )}
    </section>
  )
}
