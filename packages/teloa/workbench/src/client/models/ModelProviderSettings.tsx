import { useState } from 'react'
import {
  modelProvider,
  type ModelProvider,
  type ModelBackoff,
  type ModelProfile,
  type DetailedModelCatalog,
} from '@teloa/protocol'
import { useI18n } from '../i18n/provider.tsx'
import { RequestStatus, useBusinessRead } from '../business/read.tsx'
import { teamRequest } from '../teams-client.ts'
import { Modal } from '../conversation/primitives/Modal.tsx'
import { ProviderEditor } from './ProviderEditor.tsx'
import { providerCopy, providerName } from './provider-copy.ts'
import s from './dsh/ModelsSection.module.css'
export type ProviderTeam = { id: string; name: string }
export function ModelProviderSettings({
  teams,
  onSaved,
}: {
  teams: ProviderTeam[]
  onSaved: () => void
}) {
  const { locale, t } = useI18n(),
    copy = providerCopy(locale)
  const [revision, bump] = useState(0),
    [edit, setEdit] = useState<string | null>(null),
    [adding, setAdding] = useState<ModelProvider | null>(null),
    [pending, setPending] = useState<ModelProfile | null>(null),
    [deleting, setDeleting] = useState(false),
    [error, setError] = useState(''),
    [notice, setNotice] = useState('')
  const state = useBusinessRead<{
    profiles: ModelProfile[]
    catalog: DetailedModelCatalog
    backoff: ModelBackoff
  }>('/api/settings/model-profiles', revision, true)
  if (!state.data) return <RequestStatus error={state.error} />
  const { profiles, catalog, backoff } = state.data
  const blankDeepseek = !profiles.some((p) => p.route.provider === 'dsh-default' && !p.teamId)
  const cards: (ModelProfile | null)[] = [...(blankDeepseek ? [null] : []), ...profiles]
  const close = () => {
    setEdit(null)
    setAdding(null)
  }
  const changed = (name?: string) => {
    close()
    bump((v) => v + 1)
    onSaved()
    setError('')
    setNotice(name ? copy('savedProvider').replace('{provider}', name) : '')
  }
  return (
    <section className={s.section} aria-label={t('modelProvider.title')}>
      <header className={s.sectionHeader}>
        <h2 className={s.title}>{copy('title')}</h2>
        <p className={s.intro}>{copy('intro')}</p>
      </header>
      {error && (
        <p role="alert" className={s.error}>
          {error}
        </p>
      )}
      {notice && (
        <p role="status" className={s.savedNotice}>
          {notice}
        </p>
      )}
      <ul className={s.rows}>
        {cards.map((profile) => {
          const id = profile?.id ?? 'deepseek',
            name = profile?.name ?? 'DeepSeek',
            open = edit === id,
            ready =
              profile?.auth.saved ||
              profile?.auth.mode === 'environment' ||
              profile?.auth.mode === 'none',
            team = teams.find((v) => v.id === profile?.teamId)
          return (
            <li className={s.rowCard + ' ' + (open ? s.rowCardOpen : '')} key={id}>
              <div className={s.rowHead}>
                <div className={s.rowIdentity}>
                  <span className={s.rowName}>{name}</span>
                  {profile?.route.provider === 'openai-compatible' && (
                    <span className={s.rowTag}>{copy('customTag')}</span>
                  )}
                  {team && <small>{team.name}</small>}
                  <span
                    className={
                      s.credentialDot +
                      ' ' +
                      (ready ? s.credentialDotConfigured : s.credentialDotMissing)
                    }
                    aria-label={ready ? copy('credentialConfigured') : copy('credentialMissing')}
                    role="img"
                  />
                </div>
                <div className={s.rowActions}>
                  <button
                    type="button"
                    className={s.secondaryButton}
                    aria-expanded={open}
                    aria-label={copy('editProvider').replace('{provider}', name)}
                    onClick={() => {
                      setAdding(null)
                      setEdit(open ? null : id)
                      setError('')
                      setNotice('')
                    }}
                  >
                    {copy('edit')}
                  </button>
                  {profile && (
                    <button
                      type="button"
                      className={s.dangerButton}
                      aria-label={copy('removeProvider').replace('{provider}', name)}
                      onClick={() => {
                        setPending(profile)
                        setError('')
                      }}
                    >
                      {copy('remove')}
                    </button>
                  )}
                </div>
              </div>
              {open && (
                <ProviderEditor
                  provider={profile?.route.provider ?? 'dsh-default'}
                  profile={profile}
                  teams={teams}
                  backoff={backoff}
                  catalog={catalog}
                  onCancel={close}
                  onSaved={changed}
                />
              )}
            </li>
          )
        })}
      </ul>
      {adding === null ? (
        <button
          className={s.addButton}
          type="button"
          onClick={() => {
            setAdding('openai')
            setEdit(null)
            setNotice('')
            setError('')
          }}
        >
          ＋ {copy('add')}
        </button>
      ) : (
        <div className={s.addCard}>
          <label className={s.field}>
            <span className={s.fieldLabel}>{copy('provider')}</span>
            <select
              aria-label={copy('provider')}
              className={s.input + ' ' + s.selectInput}
              value={adding}
              onChange={(e) => setAdding(e.target.value as ModelProvider)}
            >
              {modelProvider.options.map((id) => (
                <option key={id} value={id}>
                  {providerName(id, t('modelProvider.custom'))}
                </option>
              ))}
            </select>
          </label>
          <ProviderEditor
            key={adding}
            provider={adding}
            profile={null}
            teams={teams}
            backoff={backoff}
            catalog={catalog}
            onCancel={close}
            onSaved={changed}
          />
        </div>
      )}
      {pending && (
        <Modal
          open
          title={copy('deleteTitle').replace('{provider}', pending.name)}
          closeLabel={copy('cancel')}
          onClose={() => {
            if (!deleting) setPending(null)
          }}
          footer={
            <>
              <button type="button" disabled={deleting} onClick={() => setPending(null)}>
                {copy('cancel')}
              </button>
              <button
                type="button"
                disabled={deleting}
                onClick={async () => {
                  setDeleting(true)
                  try {
                    await teamRequest(
                      '/api/settings/model-profiles/' +
                        pending.id +
                        '?revision=' +
                        pending.revision,
                      'DELETE',
                    )
                    setPending(null)
                    changed()
                  } catch (err) {
                    setError(
                      (err as Error).message === 'model_provider_in_use'
                        ? t('modelProvider.inUse')
                        : copy('conflict'),
                    )
                    setPending(null)
                  } finally {
                    setDeleting(false)
                  }
                }}
              >
                {copy('remove')}
              </button>
            </>
          }
        >
          {copy('deleteConfirm').replace('{provider}', pending.name)}
        </Modal>
      )}
    </section>
  )
}
