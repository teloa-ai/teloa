import { useState } from 'react'
import type { ModelPreferences, WorkspaceModels as ModelState } from '@teloa/protocol'
import { useI18n } from '../i18n/provider.tsx'
import { RequestStatus, useBusinessRead } from '../business/read.tsx'
import { teamRequest } from '../teams-client.ts'
import { useWorkChanges, type DirectoryOwner } from '../work/directory-data.ts'
import css from '../work/TaskPage.module.css'

export function WorkspaceModels({
  owner,
  onSessionRefresh,
}: {
  owner: DirectoryOwner
  onSessionRefresh: () => void
}) {
  const { t } = useI18n(),
    { revision, refresh } = useWorkChanges(owner, null, onSessionRefresh),
    path = '/api/settings/models'
  const state = useBusinessRead<ModelState>(path, revision, true)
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
    <section>
      <h2>{t('workspaceModel.title')}</h2>
      {!choices.some((choice) => choice.active) && (
        <p>
          <a href="#settings?section=accounts">{t('firstWork.addModel')}</a>
        </p>
      )}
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
        <label>
          {t('workspaceModel.primary')}
          <select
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
            aria-label={t('workspaceModel.auxiliary')}
            value={draft.auxiliaryId ?? ''}
            onChange={(e) => update({ auxiliaryId: e.target.value || null })}
          >
            <option value="">{t('workspaceModel.inherit')}</option>
            {options}
          </select>
        </label>
        <label>
          <input
            type="checkbox"
            checked={draft.suggestions}
            onChange={(e) => update({ suggestions: e.target.checked })}
          />
          {t('composerSuggestion.title')}
        </label>
        <p>{t('composerSuggestion.detail')}</p>
        <fieldset>
          <legend>{t('workspaceModel.backoff')}</legend>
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
        </fieldset>
        {base !== current && (
          <button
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
        <button type="submit" disabled={!edit || busy || base !== current}>
          {t('roleMemory.edit.save')}
        </button>
      </form>
    </section>
  )
}
