import { useState } from 'react'
import type { ModelPreferences, WorkspaceModels as ModelState } from '@teloa/protocol'
import { useI18n } from '../i18n/provider.tsx'
import { RequestStatus, useBusinessRead } from '../business/read.tsx'
import { teamRequest } from '../teams-client.ts'
import { useWorkChanges, type DirectoryOwner } from '../work/directory-data.ts'
import { Checkbox } from './dsh/Checkbox.tsx'
import controls from './dsh/ModelsSection.module.css'
import css from './ModelSettings.module.css'

export function WorkspaceModels({
  owner,
  onSessionRefresh,
  modelRevision = 0,
}: {
  modelRevision?: number
  owner: DirectoryOwner
  onSessionRefresh: () => void
}) {
  const { t } = useI18n(),
    { revision, refresh } = useWorkChanges(owner, null, onSessionRefresh),
    path = '/api/settings/models'
  const state = useBusinessRead<ModelState>(path, revision + modelRevision, true)
  const [edit, setEdit] = useState<{ base: number; draft: ModelPreferences }>(),
    [error, setError] = useState(''),
    [busy, setBusy] = useState(false)
  if (!state.data) return <RequestStatus error={state.error} />
  const { preferences, choices, revision: current } = state.data,
    draft = edit?.draft ?? preferences,
    base = edit?.base ?? current
  function update(p: Partial<ModelPreferences>) {
    setEdit({ base, draft: { ...draft, ...p } })
    setError('')
  }
  const options = choices.map((m) => (
    <option value={m.id} key={m.id} disabled={!m.active}>
      {m.name} · {m.model}
      {m.authentication === 'environment' ? ' · ' + t('workspaceModel.nodeOnly') : ''}
    </option>
  ))
  return (
    <section className={css.section} aria-label={t('modelProvider.defaults')}>
      <h2>{t('modelProvider.defaults')}</h2>
      <form
        className={css.form}
        onSubmit={async (e) => {
          e.preventDefault()
          if (busy || current !== base) return
          setBusy(true)
          setError('')
          try {
            await teamRequest(path, 'PUT', { expectedRevision: base, preferences: draft })
            setEdit(undefined)
            refresh()
          } catch (e) {
            setError((e as Error).message)
            refresh()
          } finally {
            setBusy(false)
          }
        }}
      >
        <div className={css.modelPair}>
          <label>
            {t('workspaceModel.primary')}
            <select
              disabled={busy}
              aria-label={t('workspaceModel.primary')}
              value={draft.primaryId ?? ''}
              onChange={(e) => update({ primaryId: e.target.value || null })}
            >
              <option value="">{t('workspaceModel.noDefault')}</option>
              {options}
            </select>
          </label>
          <label>
            {t('workspaceModel.auxiliary')}
            <select
              disabled={busy}
              aria-label={t('workspaceModel.auxiliary')}
              value={draft.auxiliaryId ?? ''}
              onChange={(e) => update({ auxiliaryId: e.target.value || null })}
            >
              <option value="">{t('workspaceModel.inherit')}</option>
              {options}
            </select>
          </label>
        </div>
        <div className={css.suggestion}>
          <Checkbox
            label={t('composerSuggestion.title')}
            checked={draft.suggestions}
            disabled={busy}
            onChange={(suggestions) => update({ suggestions })}
          />
          <p>{t('composerSuggestion.detail')}</p>
        </div>
        <fieldset className={css.retry} disabled={busy}>
          <legend>{t('workspaceModel.backoff')}</legend>
          <div>
            {(['maxRetries', 'initialDelayMs', 'maxDelayMs'] as const).map((field, i) => {
              const scale = i === 0 ? 1 : 1000,
                label = t(
                  i === 0
                    ? 'workspaceModel.retries'
                    : i === 1
                      ? 'workspaceModel.delay'
                      : 'workspaceModel.maximum',
                )
              return (
                <label key={field}>
                  {label}
                  <input
                    className={controls.input}
                    aria-label={label}
                    type="number"
                    min={i === 0 ? 0 : i === 1 ? 0.1 : draft.backoff.initialDelayMs / 1000}
                    max={i === 0 ? 10 : i === 1 ? 300 : 600}
                    step={i === 0 ? 1 : 0.1}
                    value={draft.backoff[field] / scale}
                    onChange={(e) =>
                      update({
                        backoff: {
                          ...draft.backoff,
                          [field]: Math.round(e.target.valueAsNumber * scale) || 0,
                        },
                      })
                    }
                  />
                </label>
              )
            })}
          </div>
        </fieldset>
        <footer className={css.footer}>
          {base !== current && (
            <button
              data-teloa-action="secondary"
              type="button"
              onClick={() => {
                setEdit(undefined)
                setError('')
              }}
            >
              {t('roleMemory.edit.current')}
            </button>
          )}
          {error && <p role="alert">{error}</p>}
          <button
            data-teloa-action="primary"
            type="submit"
            disabled={!edit || busy || base !== current}
          >
            {t('roleMemory.edit.save')}
          </button>
        </footer>
      </form>
    </section>
  )
}
