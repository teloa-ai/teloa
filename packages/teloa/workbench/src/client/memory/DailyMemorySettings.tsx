import { useState } from 'react'
import {
  dailyMemoryChoices,
  dailyMemorySettings,
  type DailyMemoryConversation,
  type DailyMemorySettings as Settings,
} from '@teloa/protocol'
import { teamRequest, TeamRequestError } from '../teams-client.ts'
import { RequestStatus, useBusinessRead } from '../business/read.tsx'
import { useI18n } from '../i18n/provider.tsx'
import css from '../AutoDreamSettingsPage.module.css'

const path = '/api/memory-extractions/daily'
const receiptSchema = dailyMemorySettings.pick({ revision: true })
type Draft = Settings & { requestId: string }

export function DailyMemorySettings({
  revision,
  refresh,
}: {
  revision: number
  refresh: () => void
}) {
  const { t } = useI18n()
  const saved = useBusinessRead(path, revision, true, dailyMemorySettings)
  const [confirmed, setConfirmed] = useState<Settings>()
  const [draft, setDraft] = useState<Draft>()
  const [busy, setBusy] = useState(false)
  const [open, setOpen] = useState(false)
  const [query, setQuery] = useState('')
  const [pages, setPages] = useState<(string | null)[]>([null])
  const [feedback, setFeedback] = useState<'saved' | 'changed' | 'failed'>()
  const params = new URLSearchParams({ q: query })
  const after = pages.at(-1)
  if (after) params.set('after', after)
  const candidates = useBusinessRead(
    open ? path + '/conversations?' + params : null,
    revision,
    true,
    dailyMemoryChoices,
  )
  const current =
    saved.data && confirmed && confirmed.revision > saved.data.revision ? confirmed : saved.data
  const value = draft ?? current
  if (!value) return <RequestStatus error={saved.error} />
  const chosen = new Map(value.conversations.map((v) => [v.id, v]))
  const shown = new Map(chosen)
  for (const row of candidates.data?.items ?? []) shown.set(row.id, row)
  const dirty = draft !== undefined
  const conflict = !!draft && current !== undefined && draft.revision !== current.revision
  function edit(
    patch: Partial<Pick<Settings, 'conversations' | 'enabled' | 'localTime' | 'timezone'>>,
  ) {
    if (!value || busy) return
    setFeedback(undefined)
    setDraft({ ...value, ...patch, requestId: crypto.randomUUID() })
  }
  function toggle(row: DailyMemoryConversation) {
    const next = new Map(chosen)
    if (!next.delete(row.id)) next.set(row.id, row)
    edit({ conversations: [...next.values()] })
  }
  async function save() {
    if (!draft || busy || (conflict && feedback !== 'failed')) return
    const { requestId, ...selection } = draft
    function accept(receipt: unknown) {
      const { revision } = receiptSchema.parse(receipt)
      const changedFromBase =
        current?.revision === selection.revision &&
        (current.enabled !== selection.enabled ||
          current.localTime !== selection.localTime ||
          current.timezone !== selection.timezone ||
          current.conversations.length !== chosen.size ||
          current.conversations.some((row) => !chosen.has(row.id)))
      // The platform keeps the same revision when the owner saves unchanged settings.
      if (
        revision !== selection.revision + 1 &&
        (revision !== selection.revision || changedFromBase)
      )
        throw new Error('invalid_daily_memory_receipt')
      setConfirmed({ ...selection, revision })
      setDraft(undefined)
      setFeedback('saved')
    }
    setBusy(true)
    try {
      accept(
        await teamRequest(path, 'PUT', {
          requestId,
          expectedRevision: selection.revision,
          enabled: selection.enabled,
          localTime: selection.localTime,
          timezone: selection.timezone,
          conversationIds: selection.conversations.map((r) => r.id),
        }),
      )
    } catch (error) {
      if (error instanceof TeamRequestError && [404, 409].includes(error.status))
        setFeedback('changed')
      else {
        try {
          accept(await teamRequest(path + '/changes/' + requestId))
        } catch {
          setFeedback('failed')
        }
      }
    } finally {
      setBusy(false)
      refresh()
    }
  }
  return (
    <section className={css.card} aria-label={t('autoDream.dailyConsent')}>
      <div className={css.consentToggle}>
        <div className={css.rowText}>
          <strong>{t('autoDream.dailyConsent')}</strong>
          <p>{t('autoDream.dailyConsentHint')}</p>
        </div>
        <input
          type="checkbox"
          aria-label={t('autoDream.dailyConsent')}
          checked={value.enabled}
          disabled={busy}
          onChange={(event) => edit({ enabled: event.target.checked })}
        />
      </div>
      <div className={css.row}>
        <div className={css.rowText}>
          <strong>{t('dailyLog.triggerTitle')}</strong>
        </div>
        <div className={css.rowControl}>
          <input
            type="time"
            aria-label={t('dailyLog.triggerTitle')}
            value={value.localTime}
            disabled={busy}
            onChange={(e) => edit({ localTime: e.target.value })}
          />
          <select
            aria-label={t('continuous.form.timezone')}
            value={value.timezone}
            disabled={busy}
            onChange={(e) => edit({ timezone: e.target.value })}
          >
            {[...new Set(['UTC', value.timezone, ...Intl.supportedValuesOf('timeZone')])].map(
              (zone) => (
                <option key={zone}>{zone}</option>
              ),
            )}
          </select>
        </div>
      </div>
      <details
        className={css.consentChoices}
        open={open}
        onToggle={(e) => setOpen(e.currentTarget.open)}
      >
        <summary>{t('autoDream.dailyChoices', { count: chosen.size })}</summary>
        {open && (
          <>
            <input
              type="search"
              value={query}
              placeholder={t('autoDream.findChat')}
              aria-label={t('autoDream.findChat')}
              onChange={(e) => {
                setQuery(e.target.value)
                setPages([null])
              }}
              maxLength={240}
            />
            {Array.from(shown.values(), (row) => (
              <label key={row.id}>
                <input
                  type="checkbox"
                  checked={chosen.has(row.id)}
                  disabled={busy}
                  onChange={() => toggle(row)}
                />
                <span>
                  {row.title ||
                    (row.primary ? t('navigation.twin') : t('navigation.newConversation'))}
                  {row.archived && ' · ' + t('status.archived')}
                </span>
              </label>
            ))}
            {!candidates.data && <RequestStatus error={candidates.error} />}
            <div className={css.rowControl}>
              {pages.length > 1 && (
                <button onClick={() => setPages((p) => p.slice(0, -1))}>{t('library.back')}</button>
              )}
              {candidates.data?.next && (
                <button onClick={() => setPages((p) => [...p, candidates.data!.next])}>
                  {t('plan.directory.more')}
                </button>
              )}
            </div>
          </>
        )}
      </details>
      <div className={css.row}>
        <div className={css.rowText}>
          {(conflict || feedback === 'changed') && (
            <p role="alert">{t('autoDream.selectionChanged')}</p>
          )}
          {feedback === 'failed' && <p role="alert">{t('autoDream.selectionUnconfirmed')}</p>}
          {feedback === 'saved' && <p role="status">{t('profile.saved')}</p>}
        </div>
        <div className={css.rowControl}>
          {(conflict || feedback === 'changed') && (
            <button
              disabled={busy}
              onClick={() => {
                setDraft(undefined)
                setFeedback(undefined)
                refresh()
              }}
            >
              {t('autoDream.recent.refresh')}
            </button>
          )}
          <button
            type="button"
            disabled={!dirty || busy || (conflict && feedback !== 'failed') || !value.localTime}
            onClick={() => void save()}
          >
            {t('profile.save')}
          </button>
        </div>
      </div>
    </section>
  )
}
