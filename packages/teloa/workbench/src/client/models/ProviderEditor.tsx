import { useId, useMemo, useRef, useState } from 'react'
import {
  modelProtocols,
  providerEdit,
  reasoningLevels,
  type ModelBackoff,
  type ProviderCatalogEntry,
  type DetailedModelCatalog,
  type ModelPrice,
  type ModelProfile,
  type ModelProvider,
  type ProviderEdit,
} from '@teloa/protocol'
import { useI18n } from '../i18n/provider.tsx'
import { teamRequest } from '../teams-client.ts'
import { ModelPriceFields } from '../ModelPriceFields.tsx'
import { ApiKeyInput } from './dsh/ApiKeyInput.tsx'
import { apiKeyFailure } from './dsh/apiKey.ts'
import { CustomSettings } from './dsh/ProviderSections.tsx'
import { Tooltip } from './dsh/primitives.tsx'
import { EditorFooter } from './dsh/EditorFooter.tsx'
import { DeepSeekModelsEditor, validateDeepSeekModels } from './dsh/DeepSeekModelsEditor.tsx'
import { ModelListEditor, type ModelDraft } from './dsh/ModelListEditor.tsx'
import { validateReasoningEfforts } from './dsh/ModelReasoningEfforts.tsx'
import {
  RetryPolicyEditor,
  retryPolicyDefaults,
  retryPolicyFailure,
} from './dsh/RetryPolicyEditor.tsx'
import { schemaOperations, retrySchema } from './dsh/schema-operations.ts'
import { protocolReasoningLevels } from './dsh/protocol-rules.ts'
import type { ModelsOperations } from './dsh/operations.ts'
import { providerCopy, providerName } from './provider-copy.ts'
import type { ProviderTeam } from './ModelProviderSettings.tsx'
import s from './dsh/ModelsSection.module.css'

const blankHeader = () => ({
  name: '',
  field: 'key_' + crypto.randomUUID().slice(0, 8),
  scheme: '',
  value: '',
})
const protocols = {
  'openai-completions': 'protocolOpenAiCompletions',
  'openai-responses': 'protocolOpenAiResponses',
  'anthropic-messages': 'protocolAnthropicMessages',
  'google-generative-ai': 'protocolGemini',
} as const
type Auth = ProviderEdit['auth']
export function ProviderEditor({
  provider,
  profile,
  teams,
  catalog,
  backoff: defaultModelBackoff,
  adding = false,
  active = true,
  onSaving,
  onCancel,
  onSaved,
}: {
  provider: ModelProvider
  profile: ModelProfile | null
  teams: ProviderTeam[]
  catalog: DetailedModelCatalog
  backoff: ModelBackoff
  adding?: boolean
  active?: boolean
  onSaving: (value: boolean) => void
  onCancel: () => void
  onSaved: (name: string) => void
}) {
  const { locale, t } = useI18n(),
    copy = providerCopy(locale),
    seed = profile?.route,
    custom = provider === 'openai-compatible',
    aws = provider === 'amazon-bedrock',
    deep = provider === 'dsh-default',
    unique = useId()
  const [id] = useState(() => profile?.id ?? crypto.randomUUID())
  const [name, setName] = useState(profile?.name ?? (custom ? '' : providerName(provider, ''))),
    [team, setTeam] = useState(profile?.teamId ?? ''),
    [url, setUrl] = useState(seed?.url ?? ''),
    [api, setApi] = useState(seed?.api ?? 'openai-completions'),
    [routeId, setRouteId] = useState(seed?.routeId ?? ''),
    [region, setRegion] = useState(seed?.region ?? 'us-east-1')
  const [source, setSource] = useState(profile?.auth.mode ?? 'platform'),
    [variable, setVariable] = useState(profile?.auth.variable ?? ''),
    [key, setKey] = useState(''),
    [cleared, setCleared] = useState(false),
    [editingGroup, setEditingGroup] = useState(false),
    [headerAuth, setHeaderAuth] = useState(!!seed?.headers)
  const [awsKey, setAwsKey] = useState(''),
    [awsSecret, setAwsSecret] = useState(''),
    [session, setSession] = useState('')
  const [headers, setHeaders] = useState(
    () =>
      seed?.headers?.map((h) => ({ ...h, scheme: h.scheme ?? '', value: '' })) ?? [blankHeader()],
  )
  const defaults = catalog[provider] ?? []
  function asDraft(rows: ProviderCatalogEntry[]): ModelDraft[] {
    return rows.map(({ input, ...r }) => ({
      ...r,
      ...(input && (deep ? { inputModalities: input } : { input })),
    }))
  }
  const [models, setModels] = useState(() =>
      asDraft(profile && !profile.inheritCatalog ? profile.models : deep ? defaults : []),
    ),
    [overridden, setOverridden] = useState(!!profile && !profile.inheritCatalog),
    [advanced, setAdvanced] = useState(!profile && custom),
    [attempt, setAttempt] = useState(0)
  const [retry, setRetry] = useState<Record<string, unknown> | undefined>(seed?.retryPolicy),
    [error, setError] = useState(''),
    [busy, setBusy] = useState(false),
    [probing, setProbing] = useState(false),
    [priceIndex, setPriceIndex] = useState(0)
  const displayGroups = source === 'platform' && (aws || headerAuth),
    saved = profile?.auth.saved === true,
    retained = saved && !cleared && !editingGroup && (aws || headerAuth === !!seed?.headers)
  const policyDefaults = retryPolicyDefaults(schemaOperations, retrySchema, {
    mode: 'normal',
    maxRetries: defaultModelBackoff.maxRetries,
    retryableCodes: ['RATE_LIMIT', 'SERVER'],
    backoff: {
      initialDelayMs: defaultModelBackoff.initialDelayMs,
      maxDelayMs: defaultModelBackoff.maxDelayMs,
      jitterRatio: 0,
    },
  })
  const retryError = retryPolicyFailure(schemaOperations, retrySchema, retry, policyDefaults, copy)
  const levels = protocolReasoningLevels(api, reasoningLevels)
  const route: ProviderEdit['route'] = {
    provider,
    ...(url.trim() && { url: url.trim() }),
    ...(aws && { region }),
    ...(custom && { api }),
    ...(custom && routeId && { routeId }),
    ...(headerAuth && {
      headers: headers.map((h) => ({
        name: h.name.trim(),
        field: h.field,
        ...(h.scheme && { scheme: h.scheme.trim() }),
      })),
    }),
  }
  function auth(): Auth {
    if (source === 'environment') return { action: 'environment', variable }
    if (source === 'none') return { action: 'none' }
    if (aws && (awsKey || awsSecret || session))
      return {
        action: 'replace',
        value: {
          kind: 'aws',
          accessKeyId: awsKey,
          secretAccessKey: awsSecret,
          ...(session && { sessionToken: session }),
        },
      }
    if (headerAuth && headers.some((h) => h.value))
      return {
        action: 'replace',
        value: {
          kind: 'headers',
          fields: Object.fromEntries(headers.map((h) => [h.field, h.value])),
        },
      }
    if (!aws && !headerAuth && key) return { action: 'replace', value: key.trim() }
    return profile?.auth.mode === 'platform' && !cleared && (aws || headerAuth === !!seed?.headers)
      ? { action: 'retain' }
      : { action: 'clear' }
  }
  const live = useRef({ route, auth })
  live.current = { route, auth }
  const operations = useMemo<ModelsOperations>(
    () => ({
      discoverModels: async (_namespace, probe) => {
        const asList = (items: typeof defaults) =>
          items.map(({ input, ...row }) => ({ ...row, inputModalities: input }))
        if (probe.provider && !probe.baseURL)
          return { kind: 'found', models: asList(catalog[provider] ?? []) }
        const { route: current, auth: read } = live.current,
          credential = read()
        try {
          const found = await teamRequest<typeof defaults>(
            '/api/settings/model-profiles/discover',
            'POST',
            {
              route: current,
              ...(profile && { profileId: profile.id }),
              ...(credential.action === 'replace' && { value: credential.value }),
              useSaved: credential.action === 'retain',
            },
          )
          return { kind: 'found', models: asList(found) }
        } catch {
          return { kind: 'refused', message: t('modelProvider.discoveryFailed') }
        }
      },
    }),
    [catalog, provider, profile, t],
  )
  function updateModels(next: ModelDraft[]) {
    setModels(next)
    setPriceIndex((i) => Math.max(0, Math.min(i, next.length - 1)))
    setOverridden(true)
  }
  function reset() {
    setPriceIndex(0)
    setModels(asDraft(deep ? defaults : []))
    setOverridden(false)
  }
  function updateHeader(index: number, values: Partial<ReturnType<typeof blankHeader>>) {
    setHeaders((rows) => rows.map((h, i) => (i === index ? { ...h, ...values } : h)))
  }
  async function save() {
    if (busy || probing) return
    setAttempt((v) => v + 1)
    setError('')
    const keyError = !headerAuth && !aws && source === 'platform' ? apiKeyFailure(key) : undefined
    const modelError =
      validateDeepSeekModels(models) ??
      (!deep
        ? validateReasoningEfforts(models, levels.levelsOnly ? levels.levels : undefined)
        : undefined)
    if (keyError || modelError || retryError) {
      if (modelError || retryError) setAdvanced(true)
      setError(keyError ? copy(keyError) : modelError ? copy(modelError.key) : retryError!.message)
      return
    }
    const declared = models.length ? models : !custom && !overridden ? asDraft(defaults) : []
    const entries = declared.map((row) => {
      const { inputModalities, ...fields } = row
      const accountId = fields.accountId ?? profile?.models.find((m) => m.id === row.id)?.accountId
      return {
        ...fields,
        ...(inputModalities ? { input: inputModalities } : {}),
        ...(accountId ? { accountId } : {}),
      }
    })
    const secret = auth()
    if (custom && !routeId && !profile) {
      setAdvanced(true)
      setError(copy('customRouteInvalid'))
      return
    }
    if (!entries.length) {
      setAdvanced(true)
      setError(copy('modelsEmpty'))
      return
    }
    const parsed = providerEdit.safeParse({
      expectedRevision: profile?.revision ?? 0,
      inheritCatalog: !custom && !overridden,
      teamId: team || null,
      name: name.trim() || routeId,
      models: entries,
      auth: secret,
      route: { ...route, ...(retry && { retryPolicy: retry }) },
    })
    if (!parsed.success) {
      setAdvanced(true)
      setError(t('modelProvider.invalid'))
      return
    }
    setBusy(true)
    onSaving(true)
    try {
      await teamRequest('/api/settings/model-profiles/' + id, 'PUT', parsed.data)
      onSaved(parsed.data.name)
    } catch (err) {
      const message = (err as Error).message
      setError(
        message === 'model_provider_changed'
          ? copy('conflict')
          : message === 'model_provider_in_use'
            ? t('modelProvider.inUse')
            : t('modelProvider.invalid'),
      )
    } finally {
      onSaving(false)
      setBusy(false)
    }
  }
  const secretField = (label: string, value: string, change: (v: string) => void) => (
    <label className={s.field}>
      <span className={s.fieldLabel}>{label}</span>
      <input
        className={s.input}
        type="password"
        autoComplete="new-password"
        value={value}
        onChange={(e) => change(e.target.value)}
      />
    </label>
  )
  const publicField = (
    label: string,
    value: string,
    change: (v: string) => void,
    placeholder = '',
    disabled = false,
  ) => (
    <label className={s.field}>
      <span className={s.fieldLabel}>{label}</span>
      <input
        className={s.input}
        value={value}
        placeholder={placeholder}
        disabled={disabled}
        onChange={(e) => change(e.target.value)}
      />
    </label>
  )
  const authModeField = (
    <label className={s.field}>
      <span className={s.fieldLabel}>{t('modelProvider.auth')}</span>
      <select
        className={s.input + ' ' + s.selectInput}
        aria-label={t('modelProvider.auth')}
        value={headerAuth ? 'headers' : 'key'}
        onChange={(e) => {
          setHeaderAuth(e.target.value === 'headers')
          setEditingGroup(false)
          setSource('platform')
          setKey('')
          setCleared(false)
        }}
      >
        <option value="key">{copy('keyInput')}</option>
        <option value="headers">{t('modelProvider.headers')}</option>
      </select>
    </label>
  )
  return (
    <fieldset className={s.editor} aria-busy={busy} disabled={busy}>
      {!adding && (
        <div className={s.editorHeader}>
          <span className={s.editorTitle}>{profile?.name ?? 'DeepSeek'}</span>
          <span className={s.editorRoute}>
            {custom ? routeId : deep ? 'deepseek-official' : provider}
          </span>
        </div>
      )}
      {custom && adding && authModeField}
      {source !== 'platform' && (
        <div className={s.field}>
          <span className={s.fieldLabel}>{t('credentialStore.form.source')}</span>
          <span>
            {source === 'environment'
              ? variable || t('credentialStore.form.environment')
              : t('market.catalog.none')}
          </span>
        </div>
      )}
      {source === 'platform' && !displayGroups && (
        <div className={s.field}>
          <div className={s.fieldLabel}>
            <label htmlFor={unique + '-key'}>{copy('keyInput')}</label>
            <Tooltip label={t('modelProvider.secretHelp')} side="top" portal openOnClick>
              <button type="button" className={s.helpButton} aria-label={copy('authHelp')}>
                ?
              </button>
            </Tooltip>
          </div>
          <ApiKeyInput
            id={unique + '-key'}
            value={key}
            aria-label={copy('keyInput')}
            placeholder={copy('keyPlaceholder')}
            t={copy}
            onChange={(e) => setKey(e.target.value)}
            {...(retained
              ? {
                  saved: {
                    masked: undefined,
                    clear: () => {
                      setKey('')
                      setCleared(true)
                    },
                  },
                }
              : {})}
          />
        </div>
      )}
      {displayGroups && (
        <div className={s.field}>
          {retained ? (
            <div className={s.keyDisplay}>
              <span className={s.keyDisplayValue}>
                {aws ? 'AWS AK/SK' : headers.map((h) => h.name).join(', ')} · ••••••••
              </span>
              <button
                type="button"
                className={s.secondaryButton}
                onClick={() => setEditingGroup(true)}
              >
                {copy('keyReplace')}
              </button>
              <button
                type="button"
                className={s.dangerButton}
                onClick={() => {
                  setCleared(true)
                  setEditingGroup(true)
                }}
              >
                {copy('keyClear')}
              </button>
            </div>
          ) : aws ? (
            <>
              {secretField('Access Key ID', awsKey, setAwsKey)}
              {secretField('Secret Access Key', awsSecret, setAwsSecret)}
              {secretField(t('modelProvider.sts'), session, setSession)}
            </>
          ) : (
            <>
              {headers.map((h, i) => (
                <div className={s.headerFields} key={h.field}>
                  {publicField(
                    t('modelProvider.header'),
                    h.name,
                    (v) => updateHeader(i, { name: v }),
                    'X-API-Key',
                  )}
                  {secretField(t('credentialStore.form.value'), h.value, (v) =>
                    updateHeader(i, { value: v }),
                  )}
                  {publicField(
                    t('modelProvider.scheme'),
                    h.scheme,
                    (v) => updateHeader(i, { scheme: v }),
                    'Bearer',
                  )}
                  {headers.length > 1 && (
                    <button
                      type="button"
                      className={s.dangerButton}
                      onClick={() => setHeaders((rows) => rows.filter((_v, index) => index !== i))}
                    >
                      {copy('remove')}
                    </button>
                  )}
                </div>
              ))}
              <button
                className={s.secondaryButton}
                type="button"
                onClick={() => setHeaders((rows) => [...rows, blankHeader()])}
              >
                {t('modelProvider.add')}
              </button>
            </>
          )}
        </div>
      )}
      {retained && !key && source === 'platform' && (
        <span className={s.savedNotice}>
          {displayGroups ? t('modelProvider.savedCredentials') : copy('keySaved')}
        </span>
      )}
      {cleared && <span className={s.notice}>{t('modelProvider.clearPending')}</span>}
      <CustomSettings title={copy('customized')} open={advanced} onToggle={setAdvanced}>
        {(!profile || custom) && (
          <>
            {publicField(copy('customDisplayName'), name, setName)}
            {custom &&
              !seed?.routeId &&
              publicField(copy('customRoute'), routeId, setRouteId, 'my-gateway')}
          </>
        )}
        {aws && publicField(t('modelProvider.region'), region, setRegion, 'us-west-2')}

        {publicField(
          copy('baseUrl'),
          url,
          setUrl,
          aws
            ? copy('baseUrlConfigured')
            : deep
              ? 'https://api.deepseek.com/anthropic'
              : custom
                ? 'https://example.com/v1'
                : copy('baseUrlDefault'),
          aws,
        )}
        {deep && <p className={s.advancedHint}>{copy('deepSeekEndpointHint')}</p>}
        {custom && (
          <label className={s.field}>
            <span className={s.fieldLabel}>{copy('customApi')}</span>
            <select
              className={s.input + ' ' + s.selectInput}
              aria-label={copy('customApi')}
              value={api}
              onChange={(e) => setApi(e.target.value as typeof api)}
            >
              {modelProtocols.map((v) => (
                <option key={v} value={v}>
                  {copy(protocols[v])}
                </option>
              ))}
            </select>
          </label>
        )}
        <RetryPolicyEditor
          policy={retry}
          defaults={policyDefaults}
          failure={attempt ? retryError : undefined}
          failureId={unique + '-retry'}
          t={copy}
          disabled={busy}
          onChange={setRetry}
        />
        {deep ? (
          <DeepSeekModelsEditor
            models={models}
            attempt={attempt}
            overridden={overridden}
            defaultContextWindow={1048576}
            defaultMaxTokens={256000}
            disabled={busy}
            t={copy}
            onChange={updateModels}
            onReset={reset}
          />
        ) : (
          <ModelListEditor
            active={active && advanced}
            models={models}
            attempt={attempt}
            {...(!custom || overridden ? { overridden } : {})}
            catalogProvider={custom ? undefined : provider}
            reasoningLevels={levels.levels}
            reasoningLevelsOnly={levels.levelsOnly}
            defaultInput={['text']}
            probe={{
              settingsNs: 'llm-pi-ai',
              ...(!custom && { provider }),
              ...(url && { baseURL: url }),
              api,
            }}
            operations={operations}
            disabled={busy}
            t={copy}
            onBusyChange={setProbing}
            onChange={updateModels}
            {...(!custom && defaults.length > 0 && { onReset: reset })}
          />
        )}
        <div className={s.fieldPair}>
          {custom && !adding && authModeField}
          <label className={s.field}>
            <span className={s.fieldLabel}>{t('credentialStore.form.scope')}</span>
            <select
              className={s.input + ' ' + s.selectInput}
              aria-label={t('credentialStore.form.scope')}
              value={team}
              disabled={!!profile}
              onChange={(e) => setTeam(e.target.value)}
            >
              <option value="">{t('credentialUsage.shared')}</option>
              {teams.map((v) => (
                <option key={v.id} value={v.id}>
                  {v.name}
                </option>
              ))}
            </select>
          </label>
          {!aws && !headerAuth && (
            <label className={s.field}>
              <span className={s.fieldLabel}>{t('credentialStore.form.source')}</span>
              <select
                className={s.input + ' ' + s.selectInput}
                aria-label={t('credentialStore.form.source')}
                value={source}
                onChange={(e) => setSource(e.target.value as typeof source)}
              >
                <option value="platform">{copy('keyInput')}</option>
                <option value="environment">{t('credentialStore.form.environment')}</option>
                {(custom || source === 'none') && (
                  <option value="none">{t('market.catalog.none')}</option>
                )}
              </select>
            </label>
          )}
          {source === 'environment' &&
            publicField(t('credentialStore.form.variable'), variable, setVariable)}
        </div>
        {models.length > 0 && (
          <details>
            <summary>{t('quota.tariff')}</summary>
            {models.length > 1 && (
              <select
                className={s.input + ' ' + s.selectInput}
                aria-label={copy('model')}
                value={priceIndex}
                onChange={(e) => setPriceIndex(Number(e.target.value))}
              >
                {models.map((r, i) => (
                  <option key={i} value={i}>
                    {String(r.name ?? r.id ?? i + 1)}
                  </option>
                ))}
              </select>
            )}
            <ModelPriceFields
              price={(models[priceIndex]?.price as ModelPrice | undefined) ?? null}
              change={(price) =>
                updateModels(
                  models.map((r, i) => {
                    if (i !== priceIndex) return r
                    const next = { ...r }
                    if (price) next.price = price
                    else delete next.price
                    return next
                  }),
                )
              }
            />
          </details>
        )}
      </CustomSettings>
      <EditorFooter
        t={copy}
        busy={busy}
        submitDisabled={probing}
        submitLabelKey="apply"
        submitBusyLabelKey="applying"
        onCancel={onCancel}
        onSubmit={() => void save()}
      >
        {error && (
          <p className={s.error} role="alert">
            {error}
          </p>
        )}
      </EditorFooter>
    </fieldset>
  )
}
