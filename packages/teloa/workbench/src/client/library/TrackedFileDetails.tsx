import { environmentLabel } from '../environments/environment-label.ts'
import { useState } from 'react'
import type { TrackedMaterialState } from '@teloa/protocol'
import { useI18n } from '../i18n/provider.tsx'
import { teamRequest } from '../teams-client.ts'
export function TrackedFileDetails({
  documentId,
  source,
  refresh,
  copy,
  edit,
  latest,
}: {
  documentId: string
  source: TrackedMaterialState
  refresh: () => void
  copy: () => void
  edit: () => void
  latest: boolean
}) {
  const { t } = useI18n(),
    [location, setLocation] = useState(false),
    [busy, setBusy] = useState(false),
    [error, setError] = useState(''),
    [confirm, setConfirm] = useState(false)
  const status = {
    current: 'tracked.current',
    offline: 'place.offline',
    unavailable: 'library.sourceUnavailable',
    changed: 'library.sourceVersionChanged',
    stopped: 'tracked.stopped',
  } as const
  async function action(name: 'stop' | 'refresh') {
    setBusy(true)
    setError('')
    try {
      await teamRequest(
        '/api/materials/' + documentId + '/file-source/' + name,
        'POST',
        name === 'stop' ? { expectedVersion: source.head } : {},
      )
      setConfirm(false)
      refresh()
      if (name === 'stop') edit()
    } catch (e) {
      setError(
        (e as Error).message === 'material_version_changed'
          ? t('library.sourceVersionChanged')
          : t('library.sourceUnavailable'),
      )
    } finally {
      setBusy(false)
    }
  }
  return (
    <section data-tracked-source>
      <p role="status">
        {t(status[source.status])} · {environmentLabel(t, { name: source.environmentName })}
      </p>
      {source.active && (
        <>
          <button onClick={() => void action('refresh')} disabled={busy}>
            {t('tracked.refresh')}
          </button>
          <button aria-expanded={location} onClick={() => setLocation((v) => !v)}>
            {t('tracked.source')}
          </button>
          {location && (
            <div>
              <p>{t('tracked.help')}</p>
              <input
                readOnly
                aria-label={t('tracked.path')}
                value={source.path}
                onFocus={(e) => e.target.select()}
              />
            </div>
          )}
          {latest && (
            <button disabled={busy} onClick={() => setConfirm(true)}>
              {t('tracked.stop')}
            </button>
          )}
          {confirm && (
            <fieldset>
              <legend>{t('tracked.stop')}</legend>
              <button onClick={() => void action('stop')} disabled={busy}>
                {t('material.save')}
              </button>
              <button onClick={() => setConfirm(false)} disabled={busy}>
                {t('market.common.cancel')}
              </button>
            </fieldset>
          )}
        </>
      )}
      <button disabled={busy} onClick={copy}>
        {t('tracked.copy')}
      </button>
      {error && <p role="alert">{error}</p>}
    </section>
  )
}
