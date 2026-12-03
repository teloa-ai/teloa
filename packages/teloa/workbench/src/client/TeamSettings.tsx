import { platformRetrievalApi } from './models/retrieval/platform-api.ts'
import { lazy, Suspense, useEffect, useMemo, useState, type FormEvent } from 'react'
import { HardDrive } from 'lucide-react'
import {
  type AccountDescriptor,
  type CredentialSummary,
  type MaterialKind,
  type TeamDetail,
} from '@teloa/protocol'
import { BriefingSettings } from './models/Briefings.tsx'
import { WorkspaceModels } from './models/WorkspaceModels.tsx'
import { presetCopy } from './models/presets/private-presets.ts'
import { PersonalProfileSettings } from './profile/PersonalProfileSettings.tsx'
import { DisplaySettings } from './display/DisplaySettings.tsx'
import { useKeyboard } from './shortcuts/use-shortcuts.ts'
import { KeyboardSettings } from './shortcuts/ShortcutControls.tsx'
import type { useWorkbenchDisplay } from './display/workbench-display.ts'
import { ConnectionSettingsStatus } from './conditional-settings/ConnectionSettingsStatus.tsx'
import { RuntimeConnectionSettings } from './conditional-settings/RuntimeConnectionSettings.tsx'
import {
  isSettingsRoute,
  settingsSection,
  optionalConnectionSections,
  isOptionalConnectionSection,
} from './settings-route.ts'
import { directoryChoiceCopy } from './directory-choice-copy.ts'
import shellCss from './SettingsShell.module.css'
import type { useOwnerProfile } from './profile/use-owner-profile.ts'
import { DeviceLocations } from './environments/DeviceLocations.tsx'
import { MemoryPanel } from './memory/MemoryPanel.tsx'
import { ApprovalDelegationSettings } from './conversation/approval/DelegatedApproval.tsx'
import type { DirectoryOwner } from './work/directory-data.ts'
import { CredentialConnections } from './credentials/CredentialConnections.tsx'
import { SegmentedControl } from './conversation/primitives/SegmentedControl.tsx'
import { ModelProviderSettings } from './models/ModelProviderSettings.tsx'
import { CredentialMaterialFields, readMaterial } from './credentials/CredentialMaterialFields.tsx'
import { SettingsLayout } from './SettingsLayout.tsx'
const ComponentsPage = lazy(() =>
  import('./components/ComponentsPage.tsx').then((m) => ({ default: m.ComponentsPage })),
)
const ApplicationOAuthSettings = lazy(() => import('./applications/ApplicationOAuthSettings.tsx'))
import {
  EmployeeIntegrationSettings,
  employeeIntegrationSettingsTitle,
} from './integrations/EmployeeIntegrationSettings.tsx'
import { employeeIntegrationApi } from './integrations/employee-integration-api.ts'
import { useI18n } from './i18n/provider.tsx'
import { teamApi, teamRequest } from './teams-client.ts'
import css from './AutoDreamSettingsPage.module.css'
const PrivatePresetSettingsPage = lazy(
  () => import('./models/presets/PrivatePresetSettingsPage.tsx'),
)
const AutoDreamSettingsPage = lazy(() => import('./memory/AutoDreamSettingsPage.tsx'))
const NodeLocalModels = lazy(() =>
  import('./models/NodeLocalModels.tsx').then((m) => ({ default: m.NodeLocalModels })),
)
const LocalRetrievalSettings = lazy(() =>
  import('./models/retrieval/LocalRetrievalSettings.tsx').then((m) => ({
    default: m.LocalRetrievalSettings,
  })),
)
const AboutSettings = lazy(() =>
  import('./about/AboutSettings.tsx').then((m) => ({ default: m.AboutSettings })),
)
const MarketCategorySettings = lazy(() =>
  import('./market-categories/MarketCategorySettings.tsx').then((m) => ({
    default: m.MarketCategorySettings,
  })),
)
type AccountKind = Exclude<AccountDescriptor['kind'], 'model'>

export default function TeamSettings({
  close,
  owner,
  profile,
  display,
  theme,
  onSessionRefresh,
  createPrivateDraft,
  creatingPrivateDraft,
}: {
  close: () => void
  owner: DirectoryOwner
  profile: ReturnType<typeof useOwnerProfile>
  display: ReturnType<typeof useWorkbenchDisplay>
  theme: 'light' | 'dark'
  onSessionRefresh: () => void
  createPrivateDraft: () => void
  creatingPrivateDraft: boolean
}) {
  const { t, locale } = useI18n()
  const keyboard = useKeyboard()
  const materialLabels = {
    key: t('modelProvider.singleSecret'),
    aws: 'AWS AK/SK',
    headers: t('modelProvider.headers'),
  }
  const [tab, setTab] = useState(() => settingsSection(location.hash)),
    [teams, setTeams] = useState<Pick<TeamDetail, 'id' | 'name' | 'isGeneral'>[]>([])
  const callerApi = useMemo(() => employeeIntegrationApi(owner.workspace.id), [owner.workspace.id])
  const [team, setTeam] = useState(''),
    [list, setList] = useState<CredentialSummary[]>([]),
    [name, setName] = useState('')
  const [material, setMaterial] = useState<MaterialKind>('key')
  const [modelRevision, setModelRevision] = useState(0)
  const [error, setError] = useState(''),
    [busy, setBusy] = useState(false),
    [edit, setEdit] = useState<CredentialSummary | null>(null),
    [refresh, setRefresh] = useState(0)
  function go(section: string) {
    location.hash = 'settings?section=' + encodeURIComponent(section)
    setTab(section)
  }
  useEffect(() => {
    const follow = () => {
      if (isSettingsRoute(location.hash)) setTab(settingsSection(location.hash))
    }
    window.addEventListener('hashchange', follow)
    return () => window.removeEventListener('hashchange', follow)
  }, [])
  const [accountKind, setAccountKind] = useState<AccountKind>('account'),
    [principal, setPrincipal] = useState(''),
    [url, setUrl] = useState('')
  const [mode, setMode] = useState('none'),
    [ref, setRef] = useState(''),
    [variable, setVariable] = useState(''),
    [notice, setNotice] = useState('')
  useEffect(() => {
    setError('')
    setName('')
    setEdit(null)
    setMaterial('key')
    setNotice('')
  }, [tab])
  useEffect(() => {
    if (!['credentials', 'accounts', 'models'].includes(tab)) return
    const controller = new AbortController()
    void Promise.all([
      teamApi.list(controller.signal),
      tab === 'models'
        ? Promise.resolve({ credentials: [] as CredentialSummary[] })
        : teamRequest<{ credentials: CredentialSummary[] }>(
            '/api/credentials',
            'GET',
            undefined,
            controller.signal,
          ),
    ])
      .then(([rows, meta]) => {
        if (!controller.signal.aborted) {
          setTeams(rows.teams.filter((row) => !row.isExample))
          setList(meta.credentials)
        }
      })
      .catch((e) => {
        if (!controller.signal.aborted) setError(e.message)
      })
    return () => controller.abort()
  }, [refresh, tab])
  const run = async (action: () => Promise<unknown>) => {
    setBusy(true)
    setError('')
    setNotice('')
    try {
      await action()
      setRefresh((n) => n + 1)
      setEdit(null)
      setMaterial('key')
      setName('')
      setNotice(t('market.skillSecrets.saved'))
    } catch (e) {
      setError((e as Error).message)
    } finally {
      setBusy(false)
    }
  }
  const save = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    if (!name.trim() && !edit) return
    if (tab === 'credentials') {
      const value = readMaterial(material, new FormData(event.currentTarget))
      if (value === undefined) {
        setError(t('modelProvider.invalid'))
        return
      }
      void run(async () => {
        if (edit) {
          await teamRequest('/api/credentials/' + edit.id + '/change', 'POST', {
            action: 'rotate',
            version: edit.version,
            value,
          })
        } else {
          await teamRequest('/api/credentials', 'POST', { name, teamId: team || null, value })
        }
      })
    } else {
      const auth =
        mode === 'none'
          ? { mode }
          : mode === 'platform'
            ? { mode, credentialId: ref }
            : { mode, variable }
      const settings =
        accountKind === 'connection'
          ? { url, secret: auth }
          : {
              principal,
              secret: auth,
              ...(accountKind === 'collector' ? { readOnly: true } : {}),
            }
      void run(() =>
        teamRequest('/api/accounts', 'POST', {
          kind: accountKind,
          name,
          teamId: team || null,
          settings,
        }),
      )
    }
  }
  return (
    <SettingsLayout
      label={t('shell.settings')}
      heading={t('shell.settings')}
      actions={
        <div className={shellCss.documentAction}>
          <button type="button" onClick={close}>
            {t('credentialStore.form.closeSettings')}
          </button>
        </div>
      }
      selectedId={tab === 'credentials' ? 'accounts' : tab}
      entries={[
        {
          id: 'general',
          label: t('settings.general'),
          group: directoryChoiceCopy(locale, 'preferences'),
        },
        { id: 'teloa-market-categories', label: t('market.category.aria') },
        { id: 'profile', label: t('profile.title') },
        {
          id: 'models',
          label: t('workspaceModel.title'),
          group: directoryChoiceCopy(locale, 'models'),
        },
        { id: 'teloa-local-models', label: t('localModels.title') },
        { id: 'agent-presets', label: presetCopy(locale)('nav') },
        {
          id: 'teloa-voice-service',
          label: t(optionalConnectionSections['teloa-voice-service'].title),
        },
        {
          id: 'locations',
          label: t('workspaceSettings.title'),
          group: directoryChoiceCopy(locale, 'connections'),
        },
        { id: 'teloa-native-panels', label: t('teamCapability.runtime.manage') },
        {
          id: 'teloa-im-channels',
          label: t(optionalConnectionSections['teloa-im-channels'].title),
        },
        {
          id: 'teloa-hardware-devices',
          label: t(optionalConnectionSections['teloa-hardware-devices'].title),
        },
        { id: 'employee-integrations', label: employeeIntegrationSettingsTitle(locale) },
        { id: 'accounts', label: t('credentialStore.settingsTitle') },
        { id: 'application-oauth', label: t('market.application.auth.oauth2') },
        {
          id: 'briefings',
          label: t('workspaceModel.briefing'),
          group: directoryChoiceCopy(locale, 'work'),
        },
        { id: 'private-memory', label: t('memory.private') },
        { id: 'teloa-auto-dream', label: t('autoDream.name') },
        { id: 'approval-delegations', label: t('delegate.title') },
        {
          id: 'plugins',
          label: t('settings.systemComponents'),
          group: directoryChoiceCopy(locale, 'advanced'),
        },
        { id: 'teloa-about', label: t('settings.about') },
      ]}
      onSelect={(section) => {
        go(section)
      }}
    >
      {(tab === 'accounts' || tab === 'credentials') && (
        <header className={css.page + ' ' + css.accessHeader}>
          <h2>{t('credentialStore.settingsTitle')}</h2>
          <SegmentedControl
            id="account-access"
            label={t('credentialStore.settingsTitle')}
            value={tab}
            options={[
              { value: 'accounts', label: t('credentialStore.form.accounts') },
              { value: 'credentials', label: t('credentialStore.title') },
            ]}
            onChange={go}
            disabled={busy}
          />
        </header>
      )}
      {tab === 'general' || tab === 'profile' ? (
        <section className={tab === 'general' ? shellCss.general : undefined}>
          {tab === 'general' && <h2 className={shellCss.pageTitle}>{t('settings.general')}</h2>}
          <PersonalProfileSettings
            key={tab}
            nameOnly={tab === 'general'}
            profile={profile}
            scope={owner.sessionId + ':' + owner.workspace.id}
            openMemory={() => go('private-memory')}
          />
          {tab === 'general' && (
            <DisplaySettings display={display} scope={owner.sessionId + ':' + owner.workspace.id} />
          )}
          {tab === 'general' && keyboard && <KeyboardSettings keyboard={keyboard} />}
        </section>
      ) : tab === 'teloa-native-panels' ? (
        <RuntimeConnectionSettings />
      ) : tab === 'plugins' ? (
        <Suspense fallback={null}>
          <ComponentsPage owner={owner} />
        </Suspense>
      ) : tab === 'teloa-about' ? (
        <Suspense fallback={null}>
          <AboutSettings theme={theme} />
        </Suspense>
      ) : isOptionalConnectionSection(tab) ? (
        <ConnectionSettingsStatus section={tab} />
      ) : tab === 'application-oauth' ? (
        <Suspense fallback={null}>
          <ApplicationOAuthSettings />
        </Suspense>
      ) : tab === 'approval-delegations' ? (
        <ApprovalDelegationSettings />
      ) : tab === 'employee-integrations' ? (
        <EmployeeIntegrationSettings api={callerApi} />
      ) : tab === 'teloa-market-categories' ? (
        <Suspense fallback={null}>
          <MarketCategorySettings owner={owner} />
        </Suspense>
      ) : tab === 'locations' ? (
        <DeviceLocations owner={owner} />
      ) : tab === 'briefings' ? (
        <BriefingSettings owner={owner} onSessionRefresh={onSessionRefresh} />
      ) : tab === 'teloa-local-models' ? (
        <Suspense fallback={null}>
          <NodeLocalModels owner={owner} />
          <LocalRetrievalSettings api={platformRetrievalApi} />
        </Suspense>
      ) : tab === 'agent-presets' ? (
        <Suspense fallback={null}>
          <PrivatePresetSettingsPage
            owner={owner}
            createDraft={createPrivateDraft}
            creating={creatingPrivateDraft}
          />
        </Suspense>
      ) : tab === 'models' ? (
        <>
          <ModelProviderSettings teams={teams} onSaved={() => setModelRevision((v) => v + 1)} />
          <WorkspaceModels
            owner={owner}
            onSessionRefresh={onSessionRefresh}
            modelRevision={modelRevision}
          />
          <Suspense fallback={null}>
            <LocalRetrievalSettings api={platformRetrievalApi} />
          </Suspense>
        </>
      ) : tab === 'teloa-auto-dream' ? (
        <Suspense fallback={null}>
          <AutoDreamSettingsPage owner={owner} onSessionRefresh={onSessionRefresh} />
        </Suspense>
      ) : tab === 'private-memory' ? (
        <MemoryPanel
          owner={owner}
          onSessionRefresh={onSessionRefresh}
          scope={{ kind: 'private' }}
        />
      ) : (
        <section
          key={tab}
          className={css.page}
          id={`account-access-${tab}-panel`}
          role="tabpanel"
          aria-labelledby={`account-access-${tab}`}
        >
          {tab === 'credentials' && (
            <div className={css.info}>
              <HardDrive size={14} aria-hidden="true" />
              <span>{t('credentialStore.form.protection')}</span>
            </div>
          )}
          {error && <p role="alert">{error}</p>}
          {notice && <p role="status">{notice}</p>}
          <form onSubmit={save} className={css.card}>
            <label className={css.row + ' ' + css.rowControl}>
              {t('credentialStore.form.scope')}{' '}
              <select
                aria-label={t('credentialStore.form.scope')}
                disabled={!!edit}
                value={team}
                onChange={(e) => {
                  setTeam(e.target.value)
                  setRef('')
                }}
              >
                <option value="">{t('credentialUsage.shared')}</option>
                {teams.map((value) => (
                  <option key={value.id} value={value.id}>
                    {value.name}
                  </option>
                ))}
              </select>
            </label>
            <label className={css.row + ' ' + css.rowControl}>
              {t('credentialStore.form.name')}{' '}
              <input
                required
                value={name}
                disabled={!!edit}
                onChange={(e) => setName(e.target.value)}
              />
            </label>
            {tab === 'credentials' ? (
              <>
                <label className={css.row + ' ' + css.rowControl}>
                  {t('credentialStore.form.kind')}
                  <select
                    aria-label={t('credentialStore.form.kind')}
                    value={material}
                    disabled={!!edit}
                    onChange={(e) => setMaterial(e.target.value as MaterialKind)}
                  >
                    {[edit?.materialKind ?? 'key'].map((kind) => (
                      <option key={kind} value={kind}>
                        {materialLabels[kind]}
                      </option>
                    ))}
                  </select>
                </label>
                <CredentialMaterialFields
                  key={[edit?.id, material, refresh].join(':')}
                  kind={material}
                  fields={edit?.materialKind === 'headers' ? edit.fields : undefined}
                />
              </>
            ) : (
              <>
                <label className={css.row + ' ' + css.rowControl}>
                  {t('credentialStore.form.kind')}{' '}
                  <select
                    aria-label={t('credentialStore.form.kind')}
                    value={accountKind}
                    onChange={(e) => setAccountKind(e.target.value as AccountKind)}
                  >
                    {[
                      ['account', t('credentialStore.form.account')],
                      ['connection', t('credentialUsage.connection')],
                      ['collector', t('credentialUsage.collector')],
                    ].map(([id, label]) => (
                      <option key={id} value={id}>
                        {label}
                      </option>
                    ))}
                  </select>
                </label>
                {accountKind !== 'connection' && (
                  <label className={css.row + ' ' + css.rowControl}>
                    {t('credentialStore.form.principal')}{' '}
                    <input
                      value={principal}
                      required
                      onChange={(e) => setPrincipal(e.target.value)}
                    />
                  </label>
                )}
                {accountKind === 'connection' && (
                  <label className={css.row + ' ' + css.rowControl}>
                    {t('credentialStore.form.url')}{' '}
                    <input
                      type="url"
                      required={accountKind === 'connection'}
                      value={url}
                      onChange={(e) => setUrl(e.target.value)}
                    />
                  </label>
                )}
                <label className={css.row + ' ' + css.rowControl}>
                  {t('credentialStore.form.source')}{' '}
                  <select value={mode} onChange={(e) => setMode(e.target.value)}>
                    <option value="none">{t('market.catalog.none')}</option>
                    <option value="platform">{t('credentialStore.form.vault')}</option>
                    <option value="environment">{t('credentialStore.form.environment')}</option>
                  </select>
                </label>
                {mode === 'platform' && (
                  <label className={css.row + ' ' + css.rowControl}>
                    {t('credentialStore.form.select')}{' '}
                    <select value={ref} required onChange={(e) => setRef(e.target.value)}>
                      <option value="" />
                      {list
                        .filter(
                          (v) =>
                            !v.revokedAt &&
                            (v.materialKind ?? 'key') === 'key' &&
                            (!v.teamId || v.teamId === team),
                        )
                        .map((v) => (
                          <option key={v.id} value={v.id}>
                            {v.name}
                          </option>
                        ))}
                    </select>
                  </label>
                )}
                {mode === 'environment' && (
                  <label className={css.row + ' ' + css.rowControl}>
                    {t('credentialStore.form.variable')}{' '}
                    <input
                      required
                      value={variable}
                      onChange={(e) => setVariable(e.target.value)}
                    />
                  </label>
                )}
              </>
            )}
            <div className={css.row}>
              <button type="submit" disabled={busy}>
                {t('localModels.save')}
              </button>
            </div>
          </form>
          {tab === 'credentials' && list.length > 0 && (
            <div className={css.card} role="list">
              {list.map((v) => (
                <div key={v.id} data-credential-id={v.id} className={css.row} role="listitem">
                  <div className={css.rowText}>
                    <strong>
                      {v.name}
                      {' · '}
                      <span className={css.status}>
                        {v.revokedAt
                          ? t('credentialStore.form.revoked')
                          : t('credentialStore.form.configured')}
                      </span>
                    </strong>
                    <p>{materialLabels[v.materialKind ?? 'key']}</p>
                  </div>
                  <div className={css.rowControl}>
                    <CredentialConnections credential={v} />
                    {!v.revokedAt && (
                      <>
                        <button
                          type="button"
                          onClick={() => {
                            setMaterial(v.materialKind ?? 'key')
                            setEdit(v)
                            setTeam(v.teamId ?? '')
                            setName(v.name)
                          }}
                        >
                          {t('credentialStore.form.rotate')}
                        </button>
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => {
                            if (window.confirm(t('credentialStore.form.revokeConfirm')))
                              void run(() =>
                                teamRequest('/api/credentials/' + v.id + '/change', 'POST', {
                                  action: 'revoke',
                                  version: v.version,
                                }),
                              )
                          }}
                        >
                          {t('collaboration.agentGrant.revoke')}
                        </button>
                      </>
                    )}
                  </div>
                </div>
              ))}
            </div>
          )}
        </section>
      )}
    </SettingsLayout>
  )
}
