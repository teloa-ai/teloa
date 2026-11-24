import { useState } from 'react'
import { changeEntryGrant, type EntryGrant, type ChangeEntryGrant } from '@teloa/protocol'
import { TeamRequestError, teamRequest } from '../teams-client.ts'
import { usePendingCommand } from '../use-pending-command.ts'
import { useI18n } from '../i18n/provider.tsx'
import { RequestStatus, useBusinessRead } from './read.tsx'

export function EmployeeEntryGrant({
  session,
  team,
  employee,
  type,
  title,
}: {
  session: string
  team: string
  employee: string
  type: string
  title: string
}) {
  const { t } = useI18n()
  const path = '/api/teams/' + team + '/employees/' + employee + '/record-entry-grants'
  const [revision, refresh] = useState(0),
    [busy, setBusy] = useState(false),
    [error, setError] = useState('')
  const read = useBusinessRead<{ grants: EntryGrant[] }>(path, revision)
  const { pending, remember, storageError } = usePendingCommand(
    'teloa:pending-record-entry-grant:' + session + ':' + team + '/' + employee + '/' + type,
    changeEntryGrant,
  )
  const [saved, setSaved] = useState<EntryGrant>()
  const remote = read.data?.grants.find((g) => g.recordTypeId === type)
  const current = saved && (!remote || saved.revision > remote.revision) ? saved : remote
  const intended = pending && pending !== 'damaged' ? pending.enabled : (current?.enabled ?? false)
  async function apply(command: ChangeEntryGrant) {
    if (busy || !remember(command)) return
    setBusy(true)
    setError('')
    try {
      setSaved(await teamRequest<EntryGrant>(path + '/' + type, 'PUT', command))
      if (remember(null)) refresh((r) => r + 1)
    } catch (e) {
      if (
        e instanceof TeamRequestError &&
        e.status >= 400 &&
        e.status < 500 &&
        ![408, 429].includes(e.status)
      ) {
        remember(null)
        refresh((r) => r + 1)
      }
      setError((e as Error).message)
    } finally {
      setBusy(false)
    }
  }
  return (
    <section
      aria-label={title + ' · ' + t('business.manual.allowCreate')}
      data-record-entry-grant={type}
    >
      {read.data ? (
        <label>
          <input
            type="checkbox"
            checked={intended}
            disabled={busy || !!pending}
            onChange={(e) =>
              void apply({
                requestId: crypto.randomUUID(),
                expectedRevision: current?.revision ?? 0,
                enabled: e.target.checked,
              })
            }
          />
          {t('business.manual.allowCreate')} · {title}
        </label>
      ) : (
        <RequestStatus error={read.error} />
      )}
      {pending && pending !== 'damaged' && (
        <p role="status">{t(busy ? 'business.records.saving' : 'business.records.unknown')}</p>
      )}
      {pending === 'damaged' ? (
        <button type="button" onClick={() => remember(null)}>
          {t('recovery.discard')}
        </button>
      ) : (
        pending && (
          <button type="button" disabled={busy} onClick={() => void apply(pending)}>
            {t('business.records.retrySave')}
          </button>
        )
      )}
      {(error || storageError) && <p role="alert">{error || t(storageError)}</p>}
    </section>
  )
}
