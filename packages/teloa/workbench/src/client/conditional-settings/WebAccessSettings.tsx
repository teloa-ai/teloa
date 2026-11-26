import { useEffect, useRef, useState, useSyncExternalStore } from 'react'
import { useI18n } from '../i18n/provider.tsx'
import type { MessageKey } from '../i18n/messages.ts'
import type { WebAccessDraft, createWebAccessDraftStore } from './web-access-drafts.ts'
import css from './WebAccessSettings.module.css'

export type WebAccessSettingsValue = { version: number; enabled: boolean; blocked: string[] }
type WebAccessChange = Omit<WebAccessSettingsValue, 'version'> & {
  requestId: string
  expectedVersion: number
}

/** 展示契约。发行工作台只挂载未启用状态。 */
export interface WebAccessSettingsPort {
  get(): Promise<WebAccessSettingsValue>
  change(value: WebAccessChange): Promise<WebAccessSettingsValue>
  pending(): boolean
  recover(): Promise<WebAccessSettingsValue>
  hasRecoveryError(): boolean
  discard(): void
}
type Props = {
  api: WebAccessSettingsPort
  drafts: ReturnType<typeof createWebAccessDraftStore>
  embedded?: boolean
}

function isBlockedHost(host: string) {
  return (
    host.length <= 253 &&
    !/^\d{1,3}(\.\d{1,3}){3}$/.test(host) &&
    host.split('.').every((label) => /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(label))
  )
}

function saved(value: WebAccessSettingsValue): WebAccessDraft {
  return {
    expectedVersion: value.version,
    enabled: value.enabled,
    blocked: [...value.blocked],
    input: '',
    dirty: false,
  }
}

export function WebAccessSettings({ api, drafts, embedded = false }: Props) {
  const { t } = useI18n()
  const draft = useSyncExternalStore(drafts.subscribe, drafts.getSnapshot)
  const [revision, refresh] = useState(0),
    [ready, setReady] = useState(false),
    [busy, setBusy] = useState(false)
  const [error, setError] = useState<MessageKey>(),
    [discarded, setDiscarded] = useState(false)
  const submitting = useRef(false)
  const pending = api.pending(),
    failure = api.hasRecoveryError(),
    locked = busy || pending || failure
  const reload = () => refresh((current) => current + 1)
  useEffect(() => {
    let active = true
    setReady(false)
    api.get().then(
      (value) => {
        if (!active) return
        if (!drafts.getSnapshot()?.dirty) drafts.write(saved(value))
        setReady(true)
        setError(undefined)
      },
      () => {
        if (active) setError('error.sourceUnavailable')
      },
    )
    return () => {
      active = false
    }
  }, [api, drafts, revision])
  const write = (next: WebAccessDraft) => drafts.write({ ...next, dirty: true })
  const addHost = () => {
    if (!ready || locked || !draft) return
    const host = draft.input.trim()
    if (!isBlockedHost(host)) {
      setError('webAccess.settings.blockInvalid')
      return
    }
    setError(undefined)
    write({
      ...draft,
      blocked: draft.blocked.includes(host) ? draft.blocked : [...draft.blocked, host],
      input: '',
    })
  }
  const removeHost = (host: string) => {
    if (ready && draft && !locked)
      write({ ...draft, blocked: draft.blocked.filter((item) => item !== host) })
  }
  const submit = async (recover: boolean) => {
    if (submitting.current || !draft || !ready || failure || recover !== pending) return
    submitting.current = true
    setBusy(true)
    setError(undefined)
    try {
      const result = recover
        ? await api.recover()
        : await api.change({
            requestId: crypto.randomUUID(),
            expectedVersion: draft.expectedVersion,
            enabled: draft.enabled,
            blocked: [...draft.blocked],
          })
      drafts.write(saved(result))
    } catch (cause) {
      const conflict =
        !!cause && typeof cause === 'object' && 'code' in cause && cause.code === 'version_conflict'
      setError(conflict ? 'error.versionConflict' : 'error.unknown')
      if (conflict) {
        try {
          const latest = await api.get()
          const edited = drafts.getSnapshot()
          if (edited) drafts.write({ ...edited, expectedVersion: latest.version })
        } catch {
          /* 下次保存继续使用上次确认的版本。 */
        }
      }
    } finally {
      submitting.current = false
      setBusy(false)
    }
  }
  return (
    <section className={css.page} aria-label={t('webAccess.settings.title')}>
      {!embedded && <h2>{t('webAccess.settings.title')}</h2>}
      <p className={css.hint}>{t('webAccess.settings.scope')}</p>
      {error && <p role="alert">{t(error)}</p>}
      {!ready && error && (
        <button type="button" disabled={busy} onClick={reload}>
          {t('business.records.retry')}
        </button>
      )}
      {failure && (
        <p role="alert">
          {t('error.storageUnavailable')} {t('recovery.nextStep')}
        </p>
      )}
      {pending && !failure && (
        <button type="button" disabled={!ready || busy} onClick={() => void submit(true)}>
          {t('business.records.retry')}
        </button>
      )}
      {failure && (
        <button
          type="button"
          onClick={() => {
            api.discard()
            setDiscarded(true)
            reload()
          }}
        >
          {t('recovery.discard')}
        </button>
      )}
      {discarded && <p role="status">{t('recovery.discarded')}</p>}
      <label className={css.toggle}>
        <input
          type="checkbox"
          checked={draft?.enabled ?? false}
          disabled={!ready || !draft || locked}
          onChange={(event) => draft && write({ ...draft, enabled: event.target.checked })}
        />
        {t('webAccess.settings.enabled')}
      </label>
      <p className={css.hint}>{t('webAccess.settings.enabledHint')}</p>
      <h3>{t('webAccess.settings.blockTitle')}</h3>
      <p className={css.hint}>{t('webAccess.settings.blockHint')}</p>
      {draft && draft.blocked.length > 0 ? (
        <ul className={css.blockList}>
          {draft.blocked.map((host) => (
            <li key={host}>
              <code>{host}</code>
              <button type="button" disabled={!ready || locked} onClick={() => removeHost(host)}>
                {t('webAccess.settings.blockRemove')}
              </button>
            </li>
          ))}
        </ul>
      ) : (
        <p className={css.hint}>{t('webAccess.settings.blockEmpty')}</p>
      )}
      <form
        className={css.add}
        onSubmit={(event) => {
          event.preventDefault()
          addHost()
        }}
      >
        <input
          aria-label={t('webAccess.settings.blockTitle')}
          placeholder="example.com"
          value={draft?.input ?? ''}
          disabled={!ready || !draft || locked}
          onChange={(event) => draft && write({ ...draft, input: event.target.value })}
        />
        <button type="submit" disabled={!ready || !draft || locked || !draft.input.trim()}>
          {t('webAccess.settings.blockAdd')}
        </button>
      </form>
      <p className={css.hint}>{t('webAccess.settings.disclosure')}</p>
      <div className={css.actions}>
        <button
          type="button"
          disabled={!draft || !ready || locked}
          onClick={() => void submit(false)}
        >
          {t('roleGrant.save')}
        </button>
      </div>
    </section>
  )
}
