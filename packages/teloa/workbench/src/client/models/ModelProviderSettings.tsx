import { useId, useState, type ComponentProps } from 'react'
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
import { SegmentedControl } from '../conversation/primitives/SegmentedControl.tsx'
import { Modal } from '../conversation/primitives/Modal.tsx'
import { ProviderEditor } from './ProviderEditor.tsx'
import { providerCopy, providerName } from './provider-copy.ts'
import s from './dsh/ModelsSection.module.css'
export type ProviderTeam = { id: string; name: string }
function AddProviderCard({
  saving,
  ...editor
}: Omit<ComponentProps<typeof ProviderEditor>, 'provider' | 'profile' | 'adding' | 'active'> & {
  saving: boolean
}) {
  const { locale, t } = useI18n()
  const copy = providerCopy(locale)
  const id = useId()
  const [mode, setMode] = useState<'catalog' | 'custom'>('catalog')
  const [provider, setProvider] = useState<ModelProvider>('openai')
  const [visitedCustom, setVisitedCustom] = useState(false)
  return (
    <div className={s.addCard}>
      <div className={s.addModes}>
        <SegmentedControl
          id={id}
          label={copy('addMode')}
          value={mode}
          disabled={saving}
          options={[
            { value: 'catalog', label: copy('addCatalog') },
            { value: 'custom', label: copy('addCustom') },
          ]}
          onChange={(next) => {
            setMode(next)
            if (next === 'custom') setVisitedCustom(true)
          }}
        />
        <p className={s.advancedHint}>
          {copy(mode === 'catalog' ? 'addCatalogHint' : 'addCustomHint')}
        </p>
      </div>
      <div
        role="tabpanel"
        id={id + '-catalog-panel'}
        aria-labelledby={id + '-catalog'}
        hidden={mode !== 'catalog'}
        className={s.addPanel}
      >
        <label className={s.field}>
          <span className={s.fieldLabel}>{copy('provider')}</span>
          <select
            className={s.input}
            aria-label={copy('provider')}
            value={provider}
            disabled={saving}
            onChange={(event) => setProvider(modelProvider.parse(event.target.value))}
          >
            {modelProvider.options
              .filter((item) => item !== 'openai-compatible')
              .map((item) => (
                <option key={item} value={item}>
                  {providerName(item, t('modelProvider.custom'))}
                </option>
              ))}
          </select>
        </label>
        <ProviderEditor
          key={provider}
          provider={provider}
          profile={null}
          active={mode === 'catalog'}
          adding
          {...editor}
        />
      </div>
      <div
        role="tabpanel"
        id={id + '-custom-panel'}
        aria-labelledby={id + '-custom'}
        hidden={mode !== 'custom'}
        className={s.addPanel}
      >
        {visitedCustom && (
          <ProviderEditor
            provider="openai-compatible"
            profile={null}
            active={mode === 'custom'}
            adding
            {...editor}
          />
        )}
      </div>
    </div>
  )
}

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
    [adding, setAdding] = useState(false),
    [saving, setSaving] = useState(false),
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
  const updating = saving || state.revision !== revision
  const blankDeepseek = !profiles.some((p) => p.route.provider === 'dsh-default' && !p.teamId)
  const cards: (ModelProfile | null)[] = [...(blankDeepseek ? [null] : []), ...profiles]
  const close = () => {
    setEdit(null)
    setAdding(false)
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
          const auth = profile?.auth
          const authLabel =
            auth?.mode === 'environment'
              ? [t('credentialStore.form.environment'), auth.variable].filter(Boolean).join(' · ')
              : auth?.mode === 'none'
                ? t('market.catalog.none')
                : ready
                  ? t('modelProvider.savedCredentials')
                  : copy('credentialMissing')
          return (
            <li className={s.rowCard} key={id}>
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
                    aria-label={authLabel}
                    title={authLabel}
                    role="img"
                  />
                </div>
                <div className={s.rowActions}>
                  <button
                    type="button"
                    disabled={updating}
                    className={s.secondaryButton}
                    aria-expanded={open}
                    aria-label={copy('editProvider').replace('{provider}', name)}
                    onClick={() => {
                      setAdding(false)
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
                      disabled={updating}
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
                  onSaving={setSaving}
                  onSaved={changed}
                />
              )}
            </li>
          )
        })}
      </ul>
      {!adding ? (
        <button
          className={s.addButton}
          disabled={updating}
          type="button"
          onClick={() => {
            setAdding(true)
            setEdit(null)
            setNotice('')
            setError('')
          }}
        >
          ＋ {copy('add')}
        </button>
      ) : (
        <AddProviderCard
          saving={saving}
          teams={teams}
          backoff={backoff}
          catalog={catalog}
          onSaving={setSaving}
          onCancel={close}
          onSaved={changed}
        />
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
