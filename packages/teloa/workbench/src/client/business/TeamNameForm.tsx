import { useEffect, useRef, useState } from 'react'
import { X } from 'lucide-react'
import { renameTeam, type RenameTeam, type TeamName, type TeamNameReview } from '@teloa/protocol'
import { ContextDrawer } from '../ContextDrawer.tsx'
import { useDialogDismiss } from '../use-dialog-dismiss.ts'
import { openDialog } from '../dialog-focus.ts'
import { useLightDraft } from '../light-dialog-drafts.ts'
import { usePendingCommand } from '../use-pending-command.ts'
import { useI18n } from '../i18n/provider.tsx'
import { teamRequest } from '../teams-client.ts'
import { RequestStatus, useBusinessRead } from './read.tsx'
import css from './TeamNameForm.module.css'

type Props = { team: string; scope: string; revision: number; close: () => void }

export default function TeamNameDialog(props: Props) {
  const { t } = useI18n()
  const [attempt, refresh] = useState(0)
  const path = '/api/teams/' + props.team + '/name'
  const { data, error } = useBusinessRead<TeamNameReview>(path, props.revision + attempt, true)
  if (!data)
    return (
      <ContextDrawer title={t('teamConfiguration.name.rename')} close={props.close}>
        <RequestStatus error={error} />
        {error && (
          <button type="button" onClick={() => refresh((n) => n + 1)}>
            {t('common.retry')}
          </button>
        )}
      </ContextDrawer>
    )
  return (
    <TeamNameForm
      path={path}
      team={props.team}
      scope={props.scope}
      current={data.current}
      close={props.close}
    />
  )
}

function TeamNameForm({
  path,
  team,
  scope,
  current,
  close,
}: Omit<Props, 'revision'> & { path: string; current: TeamName }) {
  const { t } = useI18n()
  const dialog = useRef<HTMLDialogElement>(null),
    input = useRef<HTMLInputElement>(null)
  const key = 'teloa:team-name:' + scope + ':' + team
  const [draft, edit, clear] = useLightDraft<Omit<RenameTeam, 'requestId'> | null>(key, () => null)
  const { pending, remember, storageError } = usePendingCommand(key, renameTeam)
  const command = pending && pending !== 'damaged' ? pending : null
  const [checked, setChecked] = useState<TeamNameReview>(),
    [busy, setBusy] = useState(false),
    [failed, setFailed] = useState(false)
  const flight = useRef<AbortController>()
  const dismiss = useDialogDismiss(close, !busy)
  useEffect(() => openDialog(dialog.current, input.current), [])
  useEffect(() => () => flight.current?.abort(), [])
  const latest = checked && checked.current.revision > current.revision ? checked.current : current
  const value = command ?? draft ?? { name: latest.name, expectedRevision: latest.revision }
  const stale = value.expectedRevision !== latest.revision
  const original = command && checked?.requestId === command.requestId ? checked : null
  const mismatched =
    command &&
    original?.receipt &&
    (original.receipt.revision !== command.expectedRevision + 1 ||
      original.receipt.name !== command.name)

  async function run(request: RenameTeam, action: 'save' | 'check' | 'retry') {
    if (flight.current || (action === 'retry' && (!original || original.receipt || stale))) return
    if (action === 'save' && !remember(request)) return
    const cancel = new AbortController()
    flight.current = cancel
    setBusy(true)
    setFailed(false)
    setChecked(undefined)
    try {
      if (action !== 'check') await teamRequest(path, 'PUT', request, cancel.signal)
      const result = await teamRequest<TeamNameReview>(
        path + '?requestId=' + request.requestId,
        'GET',
        undefined,
        cancel.signal,
      )
      if (cancel.signal.aborted) return
      if (result.teamId !== team || result.requestId !== request.requestId)
        throw Error('unexpected_team_name_receipt')
      setChecked(result)
      if (
        result.receipt?.name === request.name &&
        result.receipt.revision === request.expectedRevision + 1 &&
        remember(null)
      ) {
        edit(null)
        clear()
      }
    } catch {
      if (!cancel.signal.aborted) setFailed(true)
    } finally {
      if (!cancel.signal.aborted) {
        flight.current = undefined
        setBusy(false)
      }
    }
  }
  function discard() {
    if (!remember(null)) return
    if (command) edit({ name: command.name, expectedRevision: command.expectedRevision })
    setFailed(false)
  }
  return (
    <dialog
      ref={dialog}
      className={css.dialog}
      aria-label={t('teamConfiguration.name.rename')}
      {...dismiss}
    >
      <form
        onSubmit={(event) => {
          event.preventDefault()
          if (!pending && !stale && value.name.trim() && value.name.trim() !== latest.name)
            void run(
              {
                requestId: crypto.randomUUID(),
                expectedRevision: value.expectedRevision,
                name: value.name.trim(),
              },
              'save',
            )
        }}
      >
        <header>
          <h2>{t('teamConfiguration.name.rename')}</h2>
          <button
            type="button"
            aria-label={t('market.common.close')}
            disabled={busy}
            onClick={close}
          >
            <X size={16} />
          </button>
        </header>
        <label>
          {t('teamConfiguration.name.label')}
          <input
            ref={input}
            required
            maxLength={240}
            value={value.name}
            disabled={!!pending || busy}
            onChange={(event) => {
              edit({ name: event.target.value, expectedRevision: value.expectedRevision })
              setFailed(false)
            }}
          />
        </label>
        {(checked || stale) && (
          <p>
            {t('teamConfiguration.current')} · v{latest.revision} · {latest.name}
          </p>
        )}
        {checked?.receipt && !mismatched && (
          <p role="status">
            {t('teamConfiguration.name.receipt')} · v{checked.receipt.revision} ·{' '}
            {checked.receipt.name}
          </p>
        )}
        {(storageError || failed || pending === 'damaged' || mismatched) && (
          <p role="alert">
            {t(storageError || (mismatched ? 'error.conflict' : 'recovery.nextStep'))}
          </p>
        )}
        {original && !original.receipt && <p role="status">{t('program.noReceipt')}</p>}
        {stale && !pending && (
          <p role="alert">
            {t('error.conflict')}{' '}
            <button
              type="button"
              onClick={() => edit({ name: value.name, expectedRevision: latest.revision })}
            >
              {t('teamConfiguration.name.useCurrent')}
            </button>
          </p>
        )}
        <footer>
          <button type="button" disabled={busy} onClick={close}>
            {t('business.form.cancel')}
          </button>
          {command && (
            <button type="button" disabled={busy} onClick={() => void run(command, 'check')}>
              {t('business.team.recover')}
            </button>
          )}
          {original && !original.receipt && !stale && command && (
            <button type="button" disabled={busy} onClick={() => void run(command, 'retry')}>
              {t('business.team.retryRequest')}
            </button>
          )}
          {pending && (original || failed || pending === 'damaged') && (
            <button type="button" disabled={busy} onClick={discard}>
              {t('recovery.discard')}
            </button>
          )}
          {!pending && (
            <button
              type="submit"
              disabled={busy || stale || !value.name.trim() || value.name.trim() === latest.name}
            >
              {t('teamConfiguration.name.save')}
            </button>
          )}
        </footer>
      </form>
    </dialog>
  )
}
