import { useEffect, useRef, useState } from 'react'
import { memoryWriteReceipt, type MemoryWriteReceipt } from '@teloa/protocol'
import { useI18n } from '../i18n/provider.tsx'
import { teamRequest, TeamRequestError } from '../teams-client.ts'
import {
  preferenceChange,
  samePreferenceDraft,
  usePreferenceJournal,
  type PreferenceChange,
  type PreferenceDraft,
} from './preference-journal.ts'

const root = '/api/memories/private/self'

export function usePrivatePreferenceChanges(scope: string, refresh: () => void) {
  const { t } = useI18n()
  const storage = usePreferenceJournal(scope)
  const busyRef = useRef(false),
    mounted = useRef(false)
  const [busy, setBusy] = useState(false),
    [error, setError] = useState('')
  const [missing, setMissing] = useState<string | null>(null),
    [receipt, setReceipt] = useState<MemoryWriteReceipt | null>(null)
  useEffect(() => {
    mounted.current = true
    return () => {
      mounted.current = false
    }
  }, [])
  async function perform(command: PreferenceChange, action: 'check' | 'send') {
    if (busyRef.current) return false
    busyRef.current = true
    setBusy(true)
    setError('')
    setReceipt(null)
    const { entry, input } = command
    try {
      const raw =
        action === 'check'
          ? await teamRequest(root + '/requests/' + input.requestId)
          : await teamRequest(entry ? root + '/' + entry + '/changes' : root, 'POST', input)
      const row = memoryWriteReceipt.parse(raw)
      const withdrawn = 'action' in input && input.action === 'withdraw'
      if (
        (entry && row.id !== entry) ||
        row.withdrawn !== withdrawn ||
        row.version !==
          ('expectedVersion' in input ? input.expectedVersion + (withdrawn ? 0 : 1) : 1)
      )
        throw Error(t('error.invalidInput'))
      if (!mounted.current) return false
      const completed = storage.update((value) => {
        if (value.command?.input.requestId !== input.requestId) return null
        return {
          command: null,
          draft: value.draft?.target === (entry ?? 'new') ? null : value.draft,
        }
      })
      if (!completed) return false
      setReceipt(row)
      setMissing(null)
      refresh()
      return true
    } catch (cause) {
      if (!mounted.current) return false
      if (cause instanceof TeamRequestError && action === 'check' && cause.status === 404) {
        setMissing(input.requestId)
        return false
      }
      // A transport error can arrive after commit. Keep the exact command until a read resolves it.
      if (
        cause instanceof TeamRequestError &&
        action === 'send' &&
        [400, 403, 404, 409, 413, 422].includes(cause.status)
      ) {
        storage.update((value) =>
          value.command?.input.requestId === input.requestId ? { ...value, command: null } : null,
        )
        setMissing(null)
        if (cause.status === 409) refresh()
      }
      setError(cause instanceof Error ? cause.message : t('error.invalidInput'))
      return false
    } finally {
      busyRef.current = false
      if (mounted.current) setBusy(false)
    }
  }
  async function submit(
    entry: string | null,
    body: object,
    expected: PreferenceDraft | null = null,
  ) {
    if (storage.current?.command || busyRef.current) return false
    const command = preferenceChange.safeParse({
      entry,
      input: { ...body, requestId: crypto.randomUUID() },
    })
    if (!command.success) {
      setError(t('error.invalidInput'))
      return false
    }
    if (
      !storage.update((value) =>
        !value.command && samePreferenceDraft(value.draft, expected)
          ? { ...value, command: command.data }
          : null,
      )
    )
      return false
    setMissing(null)
    return perform(command.data, 'send')
  }
  const prior = storage.current?.command
  const feedback = (
    <>
      {(storage.error || error) && <p role="alert">{storage.error ? t(storage.error) : error}</p>}
      {storage.damaged && (
        <p role="alert">
          {t('error.invalidInput')}{' '}
          <button type="button" onClick={storage.discardDamaged}>
            {t('recovery.discard')}
          </button>
        </p>
      )}
      {prior && (
        <div role="status">
          <p>{t('roleMemory.edit.unknown')}</p>
          <button type="button" disabled={busy} onClick={() => void perform(prior, 'check')}>
            {t('project.context.check')}
          </button>
          {missing === prior.input.requestId && (
            <button type="button" disabled={busy} onClick={() => void perform(prior, 'send')}>
              {t('employeeProfile.retry')}
            </button>
          )}
        </div>
      )}
      {receipt && (
        <p role="status">
          {t('status.completed')} · v{receipt.version}
        </p>
      )}
    </>
  )
  return {
    submit,
    feedback,
    draft: storage.current?.draft ?? null,
    rememberDraft: storage.rememberDraft,
    busy,
    blocked: !storage.current || !!prior || busy,
    error: storage.error ? t(storage.error) : error,
  }
}
export type PrivatePreferenceChanges = ReturnType<typeof usePrivatePreferenceChanges>
