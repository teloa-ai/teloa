import { useRef, useState } from 'react'
import type {
  ScriptApplicationAccount as AccountTarget,
  ScriptApplicationAccounts,
} from '@teloa/protocol'
import { RequestStatus, useBusinessRead } from '../business/read.tsx'
import { useI18n } from '../i18n/provider.tsx'
import { teamRequest } from '../teams-client.ts'

export function ScriptApplicationAccount({
  path,
  target,
  revision,
}: {
  path: string
  target: AccountTarget
  revision: number
}) {
  const { t } = useI18n()
  const [open, setOpen] = useState(false)
  const [attempt, refresh] = useState(0)
  const [draft, select] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const lock = useRef(false)
  const query = new URLSearchParams(target)
  const read = useBusinessRead<ScriptApplicationAccounts>(
    open ? path + '?' + query : null,
    revision + attempt,
  )
  const view = read.data
  const canSelect =
    view &&
    (view.state === 'choose' || view.state === 'selected' || view.state === 'stale') &&
    view.options.length > 0
  const selected = view?.options.some(({ grantId }) => grantId === draft) ? draft : ''
  async function save() {
    if (!view || !selected || lock.current) return
    lock.current = true
    setBusy(true)
    setError('')
    try {
      await teamRequest<ScriptApplicationAccounts>(path, 'PUT', {
        ...target,
        previousRevision: view.revision,
        grantId: selected,
      })
      select('')
    } catch (cause) {
      setError((cause as Error).message)
    } finally {
      lock.current = false
      setBusy(false)
      refresh((value) => value + 1)
    }
  }
  return (
    <details onToggle={(event) => setOpen(event.currentTarget.open)}>
      <summary>
        {t('program.scriptAccount')} · <code>{target.script}</code>
      </summary>
      {open &&
        (view ? (
          <>
            <p role="status">
              {t('program.scriptAccount.' + view.state, {
                account: view.options.find(({ grantId }) => grantId === view.grantId)?.name ?? '',
              })}
            </p>
            {canSelect && (
              <div>
                <label>
                  {t('program.scriptAccount')}{' '}
                  <select
                    value={selected}
                    onChange={(event) => select(event.target.value)}
                    disabled={busy}
                  >
                    <option value="" />
                    {view.options.map(({ grantId, name }) => (
                      <option key={grantId} value={grantId}>
                        {name}
                      </option>
                    ))}
                  </select>
                </label>{' '}
                <button type="button" onClick={() => void save()} disabled={busy || !selected}>
                  {t('roleGrant.save')}
                </button>
              </div>
            )}
          </>
        ) : (
          <RequestStatus error={read.error} retry={() => refresh((value) => value + 1)} />
        ))}
      {error && <p role="alert">{error}</p>}
    </details>
  )
}
