import { useState } from 'react'
import {
  accountDescriptor,
  modelProvider,
  modelProtocols,
  type ModelProvider,
  type ModelProviderCatalog,
  type ModelPrice,
  type CredentialSummary,
  type MaterialKind,
} from '@teloa/protocol'
import { useI18n } from '../i18n/provider.tsx'
import { useBusinessRead } from '../business/read.tsx'
import { ModelPriceFields } from '../ModelPriceFields.tsx'
import { teamRequest } from '../teams-client.ts'
import css from '../AutoDreamSettingsPage.module.css'

const names = {
  'dsh-default': 'DeepSeek',
  openai: 'OpenAI',
  anthropic: 'Anthropic',
  minimax: 'MiniMax',
  'minimax-cn': 'MiniMax (CN)',
  moonshotai: 'Moonshot AI',
  'amazon-bedrock': 'Amazon Bedrock',
} as const
const row = css.row + ' ' + css.rowControl
const blankHeader = () => ({ name: '', field: '', scheme: '' })
export const newModelDraft = () => ({
  provider: 'dsh-default' as ModelProvider,
  name: '',
  team: '',
  model: '',
  url: '',
  region: '',
  api: 'openai-completions' as (typeof modelProtocols)[number],
  headerAuth: false,
  source: 'platform',
  credentialId: '',
  variable: '',
  headers: [blankHeader()],
  price: null as ModelPrice | null,
})
type Draft = ReturnType<typeof newModelDraft>
export function ModelProviderSettings({
  draft,
  change,
  teams,
  credentials,
  configure,
  loadError,
}: {
  draft: Draft
  change: (draft: Draft) => void
  teams: { id: string; name: string }[]
  credentials: CredentialSummary[]
  configure: (kind: MaterialKind) => void
  loadError: string
}) {
  const { t } = useI18n()
  const catalog = useBusinessRead<ModelProviderCatalog>('/api/settings/model-providers')
  const [busy, setBusy] = useState(false),
    [error, setError] = useState(''),
    [saved, setSaved] = useState<'team' | 'workspace' | null>(null)
  const custom = draft.provider === 'openai-compatible',
    aws = draft.provider === 'amazon-bedrock'
  const kind = aws ? 'aws' : custom && draft.headerAuth ? 'headers' : 'key'
  const credentialsForTeam = credentials.filter(
    (c) =>
      !c.revokedAt && (!c.teamId || c.teamId === draft.team) && (c.materialKind ?? 'key') === kind,
  )
  const current = credentialsForTeam.find((c) => c.id === draft.credentialId)
  function update(values: Partial<Draft>) {
    setError('')
    setSaved(null)
    change({ ...draft, ...values })
  }
  function updateHeader(index: number, values: Partial<ReturnType<typeof blankHeader>>) {
    update({
      headers: draft.headers.map((header, i) => (i === index ? { ...header, ...values } : header)),
    })
  }
  return (
    <section className={css.page}>
      <h2>{t('modelProvider.title')}</h2>
      {(error || loadError || catalog.error) && (
        <p role="alert">{error || loadError || catalog.error}</p>
      )}
      {saved && (
        <p role="status">
          {t('market.skillSecrets.saved')}{' '}
          {saved === 'workspace' && (
            <a href="#settings?section=models">{t('workspaceModel.primary')}</a>
          )}
        </p>
      )}
      <form
        className={css.card}
        onSubmit={async (e) => {
          e.preventDefault()
          if (busy) return
          const secret =
            draft.source === 'platform'
              ? { mode: 'platform', credentialId: draft.credentialId }
              : draft.source === 'environment'
                ? { mode: 'environment', variable: draft.variable }
                : { mode: 'none' }
          const parsed = accountDescriptor.safeParse({
            kind: 'model',
            name: draft.name,
            teamId: draft.team || null,
            settings: {
              provider: draft.provider,
              model: draft.model,
              secret,
              ...(draft.price && { price: draft.price }),
              ...(aws && { region: draft.region }),
              ...(custom && { url: draft.url, api: draft.api }),
              ...(kind === 'headers' && {
                headers: draft.headers.map(({ name, field, scheme }) => ({
                  name,
                  field,
                  ...(scheme && { scheme }),
                })),
              }),
            },
          })
          if (!parsed.success || (draft.source === 'platform' && !current)) {
            setError(t('modelProvider.invalid'))
            return
          }
          setBusy(true)
          setError('')
          try {
            await teamRequest('/api/accounts', 'POST', parsed.data)
            setSaved(draft.team ? 'team' : 'workspace')
            change(newModelDraft())
          } catch (err) {
            setError((err as Error).message)
          } finally {
            setBusy(false)
          }
        }}
      >
        <label className={row}>
          {t('modelProvider.provider')}{' '}
          <select
            aria-label={t('modelProvider.provider')}
            value={draft.provider}
            onChange={(e) =>
              update({
                ...newModelDraft(),
                name: draft.name,
                team: draft.team,
                price: draft.price,
                provider: e.target.value as ModelProvider,
              })
            }
          >
            {modelProvider.options.map((id) => (
              <option key={id} value={id}>
                {id === 'openai-compatible' ? t('modelProvider.custom') : names[id]}
              </option>
            ))}
          </select>
        </label>
        <label className={row}>
          {t('credentialStore.form.scope')}{' '}
          <select
            aria-label={t('credentialStore.form.scope')}
            value={draft.team}
            onChange={(e) =>
              update({ team: e.target.value, credentialId: '', headers: [blankHeader()] })
            }
          >
            <option value="">{t('credentialUsage.shared')}</option>
            {teams.map((team) => (
              <option key={team.id} value={team.id}>
                {team.name}
              </option>
            ))}
          </select>
        </label>
        <label className={row}>
          {t('credentialStore.form.name')}{' '}
          <input
            required
            maxLength={240}
            value={draft.name}
            onChange={(e) => update({ name: e.target.value })}
          />
        </label>
        {aws && (
          <label className={row}>
            {t('modelProvider.region')}{' '}
            <input
              required
              placeholder="us-west-2"
              value={draft.region}
              onChange={(e) => update({ region: e.target.value })}
            />
          </label>
        )}
        {custom && (
          <>
            <label className={row}>
              {t('modelProvider.protocol')}{' '}
              <select
                aria-label={t('modelProvider.protocol')}
                value={draft.api}
                onChange={(e) => update({ api: e.target.value as Draft['api'] })}
              >
                {modelProtocols.map((api) => (
                  <option key={api}>{api}</option>
                ))}
              </select>
            </label>
            <label className={row}>
              {t('credentialStore.form.url')}{' '}
              <input
                type="url"
                required
                value={draft.url}
                onChange={(e) => update({ url: e.target.value })}
              />
            </label>
            <label className={row}>
              {t('modelProvider.auth')}{' '}
              <select
                aria-label={t('modelProvider.auth')}
                value={draft.headerAuth ? 'headers' : 'key'}
                onChange={(e) =>
                  update({
                    headerAuth: e.target.value === 'headers',
                    source: 'platform',
                    credentialId: '',
                    headers: [blankHeader()],
                  })
                }
              >
                <option value="key">API Key</option>
                <option value="headers">{t('modelProvider.headers')}</option>
              </select>
            </label>
          </>
        )}
        {kind === 'key' && (
          <label className={row}>
            {t('credentialStore.form.source')}{' '}
            <select
              aria-label={t('credentialStore.form.source')}
              value={draft.source}
              onChange={(e) => update({ source: e.target.value, credentialId: '', variable: '' })}
            >
              <option value="platform">{t('credentialStore.form.vault')}</option>
              <option value="environment">{t('credentialStore.form.environment')}</option>
              {custom && <option value="none">{t('market.catalog.none')}</option>}
            </select>
          </label>
        )}
        {draft.source === 'environment' ? (
          <label className={row}>
            {t('credentialStore.form.variable')}{' '}
            <input
              required
              value={draft.variable}
              onChange={(e) => update({ variable: e.target.value })}
            />
          </label>
        ) : (
          draft.source === 'platform' && (
            <div className={row}>
              <label>
                {t('credentialStore.form.select')}{' '}
                <select
                  required
                  aria-label={t('credentialStore.form.select')}
                  value={current?.id ?? ''}
                  onChange={(e) =>
                    update({ credentialId: e.target.value, headers: [blankHeader()] })
                  }
                >
                  <option value="" />
                  {credentialsForTeam.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name}
                    </option>
                  ))}
                </select>
              </label>
              <button type="button" onClick={() => configure(kind)}>
                {t('modelProvider.vault')}
              </button>
            </div>
          )
        )}
        {kind === 'headers' && current && (
          <>
            {draft.headers.map((header, i) => (
              <div className={row} key={i}>
                <label>
                  {t('modelProvider.header')}{' '}
                  <input
                    required
                    value={header.name}
                    placeholder="X-API-Key"
                    onChange={(e) => updateHeader(i, { name: e.target.value })}
                  />
                </label>
                <label>
                  {t('modelProvider.field')}{' '}
                  <select
                    aria-label={t('modelProvider.field')}
                    value={header.field}
                    required
                    onChange={(e) => updateHeader(i, { field: e.target.value })}
                  >
                    <option value="" />
                    {current.fields.map((field) => (
                      <option key={field}>{field}</option>
                    ))}
                  </select>
                </label>
                <label>
                  {t('modelProvider.scheme')}{' '}
                  <input
                    value={header.scheme}
                    onChange={(e) => updateHeader(i, { scheme: e.target.value })}
                  />
                </label>
                {draft.headers.length > 1 && (
                  <button
                    type="button"
                    onClick={() => update({ headers: draft.headers.filter((_, j) => j !== i) })}
                  >
                    {t('modelProvider.remove')}
                  </button>
                )}
              </div>
            ))}
            {draft.headers.length < 16 && (
              <div className={row}>
                <button
                  type="button"
                  onClick={() => update({ headers: [...draft.headers, blankHeader()] })}
                >
                  {t('modelProvider.add')}
                </button>
              </div>
            )}
          </>
        )}
        <label className={row}>
          {t('credentialStore.form.modelId')}{' '}
          <input
            list="teloa-provider-models"
            required
            maxLength={240}
            value={draft.model}
            onChange={(e) => update({ model: e.target.value })}
          />
        </label>
        <datalist id="teloa-provider-models">
          {catalog.data?.[draft.provider]?.map((id) => (
            <option key={id} value={id} />
          ))}
        </datalist>
        <ModelPriceFields price={draft.price} change={(price) => update({ price })} />
        <div className={row}>
          <button type="submit" disabled={busy}>
            {t('localModels.save')}
          </button>
        </div>
      </form>
    </section>
  )
}
