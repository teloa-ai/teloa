import { useState } from 'react'
import {
  changeMcpConnection,
  type AccountDescriptor,
  type ChangeMcpConnection,
  type McpConnectionReview,
} from '@teloa/protocol'
import { RequestStatus, useBusinessRead } from '../business/read.tsx'
import { useI18n } from '../i18n/provider.tsx'
import { useWorkbenchWrite } from '../use-workbench-write.ts'
import type { DirectoryOwner } from '../work/directory-data.ts'
import css from './CustomMcpAppEntry.module.css'
import buttons from './McpConnectionView.module.css'

type Account = Extract<AccountDescriptor, { kind: 'connection' }> & { id: string; active: boolean }
type Credential = { id: string; name: string; teamId: string | null; revokedAt: string | null }
type Selection = ChangeMcpConnection['target']

export function McpConnectionSettings({
  team,
  app,
  owner,
  title,
  revision,
  done,
}: {
  team: string
  app: string
  owner: DirectoryOwner
  title: string
  revision: number
  done: () => void
}) {
  const { t } = useI18n(),
    path = '/api/teams/' + team + '/applications/' + app + '/mcp-connection'
  const [reload, setReload] = useState(0),
    state = useBusinessRead<McpConnectionReview>(path, revision + reload, true)
  const accounts = useBusinessRead<{
    accounts: (AccountDescriptor & { id: string; active: boolean })[]
  }>('/api/teams/' + team + '/accounts', reload)
  const vault = useBusinessRead<{ credentials: Credential[] }>('/api/credentials', reload)
  const [which, setWhich] = useState<'existing' | 'new'>('new'),
    [account, setAccount] = useState(''),
    [url, setUrl] = useState(''),
    [source, setSource] = useState<'platform' | 'environment'>('platform'),
    [credential, setCredential] = useState(''),
    [variable, setVariable] = useState('')
  const [preview, setPreview] = useState<{
    basis: McpConnectionReview
    target: Selection
    label: string
  } | null>(null)
  const [invalid, setInvalid] = useState(false)
  const write = useWorkbenchWrite(owner.sessionId + ':' + team + ':' + app, 'mcp-connection')
  const view = state.data
  const retryRead = () => setReload((n) => n + 1)
  if (!view) return <RequestStatus error={state.error} retry={retryRead} />
  const available =
    accounts.data?.accounts.filter(
      (a): a is Account =>
        a.kind === 'connection' &&
        a.active &&
        (view.authentication === 'none' ||
          view.authentication === 'oauth' ||
          (view.authentication === 'environment'
            ? a.settings.secret.mode === 'environment'
            : a.settings.secret.mode !== 'none')),
    ) ?? []
  const eligible =
    vault.data?.credentials.filter(
      (v) => !v.revokedAt && (v.teamId === null || v.teamId === team),
    ) ?? []
  function review(target: Selection, label: string) {
    if (!view) return
    const valid = changeMcpConnection.shape.target.safeParse(target)
    setInvalid(!valid.success)
    if (!valid.success) return
    write.clearError()
    setPreview({ basis: view, target, label })
  }
  function reviewSelection() {
    if (!view) return
    if (which === 'existing') {
      const picked = available.find((a) => a.id === account)
      if (picked)
        review({ kind: 'existing', id: picked.id }, picked.name + ' · ' + picked.settings.url)
    } else {
      const mode = view.authentication === 'environment' ? 'environment' : source
      const secret =
        view.authentication === 'none' || view.authentication === 'oauth'
          ? ({ mode: 'none' } as const)
          : mode === 'environment'
            ? ({ mode, variable: variable.trim() } as const)
            : ({ mode, credentialId: credential } as const)
      review({ kind: 'new', name: title, settings: { url: url.trim(), secret } }, url.trim())
    }
  }
  const unknownResponse = !!write.error && write.status === undefined
  const stale =
    preview &&
    ((preview.basis.digest !== view.digest && !unknownResponse) ||
      write.error === 'mcp_connection_review_changed')
  const previewSecret = preview?.target.kind === 'new' ? preview.target.settings.secret : null
  const changingTarget =
    preview?.basis.current &&
    !(preview.target.kind === 'existing' && preview.target.id === preview.basis.current.id)
  async function save() {
    if (!preview || stale) return
    const receipt = await write.send<{ connectionId: string | null }>(path, {
      expectedDigest: preview.basis.digest,
      target: preview.target,
    })
    if (receipt) done()
    else setReload((n) => n + 1)
  }
  if (preview)
    return (
      <section className={css.form} aria-label={t('mcp.setup.review')}>
        <h3>{t('mcp.setup.review')}</h3>
        {preview.basis.current && (
          <p>
            {t('mcp.setup.current')} · {preview.basis.current.name} · {preview.basis.current.url}
          </p>
        )}
        <p>{preview.target.kind === 'disconnect' ? t('create.app.disconnect') : preview.label}</p>
        {previewSecret?.mode === 'environment' && (
          <p>
            {t('mcp.setup.env')} · {previewSecret.variable}
          </p>
        )}
        {previewSecret?.mode === 'platform' && (
          <p>
            {t('credentialStore.title')} ·{' '}
            {eligible.find((v) => v.id === previewSecret.credentialId)?.name}
          </p>
        )}
        {changingTarget && (
          <>
            {preview.basis.grants.length > 0 && (
              <div>
                <p>{t('mcp.setup.withdraw')}</p>
                <ul>
                  {preview.basis.grants.map((g) => (
                    <li key={g.id}>
                      {g.employee} · {g.account} · {g.tool}
                    </li>
                  ))}
                </ul>
              </div>
            )}
            {preview.basis.unsettled > 0 && (
              <p>{t('mcp.setup.unsettled', { count: preview.basis.unsettled })}</p>
            )}
          </>
        )}
        {(stale || write.error) && (
          <p role="alert">{stale ? t('mcp.setup.changed') : write.error}</p>
        )}
        <div className={buttons.actions}>
          <button
            type="button"
            className={buttons.btn + ' ' + buttons.btnPrimary}
            disabled={!!stale || write.busy}
            onClick={() => void save()}
          >
            {t('mcp.setup.confirm')}
          </button>
          <button
            className={buttons.btn}
            type="button"
            disabled={write.busy}
            onClick={() => {
              setPreview(null)
              write.clearError()
              setReload((n) => n + 1)
            }}
          >
            {t('market.skill.adoption.cancel')}
          </button>
        </div>
      </section>
    )
  return (
    <form
      className={css.form}
      onSubmit={(e) => {
        e.preventDefault()
        reviewSelection()
      }}
    >
      {view.current && (
        <p>
          {t('mcp.setup.current')} · {view.current.name} · {view.current.url}
        </p>
      )}
      <label>
        {t('mcp.inventory.connection')}
        <select
          aria-label={t('mcp.inventory.connection')}
          value={which}
          onChange={(e) => setWhich(e.target.value === 'new' ? 'new' : 'existing')}
        >
          <option value="new">{t('mcp.setup.new')}</option>
          <option value="existing">{t('mcp.setup.existing')}</option>
        </select>
      </label>
      {which === 'existing' ? (
        <label>
          {t('mcp.setup.existing')}
          <select
            aria-label={t('mcp.setup.existing')}
            required
            value={account}
            onChange={(e) => setAccount(e.target.value)}
          >
            <option value="">—</option>
            {available.map((a) => (
              <option key={a.id} value={a.id}>
                {a.name} · {a.settings.url}
              </option>
            ))}
          </select>
        </label>
      ) : (
        <>
          <label>
            {t('create.app.url')}
            <input
              required
              type="url"
              value={url}
              onChange={(e) => setUrl(e.target.value)}
              placeholder="https://example.org/mcp"
            />
          </label>
          {view.authentication !== 'none' && view.authentication !== 'oauth' && (
            <>
              {view.authentication !== 'environment' && (
                <label>
                  {t('market.catalog.connector.credentialsLabel')}
                  <select
                    aria-label={t('market.catalog.connector.credentialsLabel')}
                    value={source}
                    onChange={(e) =>
                      setSource(e.target.value === 'environment' ? 'environment' : 'platform')
                    }
                  >
                    <option value="platform">{t('credentialStore.title')}</option>
                    <option value="environment">{t('mcp.setup.env')}</option>
                  </select>
                </label>
              )}
              {source === 'environment' || view.authentication === 'environment' ? (
                <label>
                  {t('mcp.setup.env')}
                  <input
                    required
                    value={variable}
                    pattern="[a-zA-Z_][a-zA-Z0-9_]{0,95}"
                    onChange={(e) => setVariable(e.target.value)}
                  />
                </label>
              ) : (
                <>
                  <label>
                    {t('credentialStore.title')}
                    <select
                      aria-label={t('credentialStore.title')}
                      required
                      value={credential}
                      onChange={(e) => setCredential(e.target.value)}
                    >
                      <option value="">—</option>
                      {eligible.map((v) => (
                        <option key={v.id} value={v.id}>
                          {v.name}
                        </option>
                      ))}
                    </select>
                  </label>
                  <a href="#settings?section=credentials">{t('credentialStore.title')}</a>
                </>
              )}
            </>
          )}
        </>
      )}
      {view.authentication === 'oauth' && view.current && (
        <a
          href={
            '#settings?section=application-oauth&application=' +
            encodeURIComponent(app) +
            '&connection=' +
            encodeURIComponent(view.current.id)
          }
        >
          {t('market.application.auth.oauth2')}
        </a>
      )}
      {accounts.error && which === 'existing' && (
        <RequestStatus error={accounts.error} retry={retryRead} />
      )}
      {vault.error &&
        which === 'new' &&
        view.authentication === 'bearer' &&
        source === 'platform' && <RequestStatus error={vault.error} retry={retryRead} />}
      {invalid && <p role="alert">{t('mcp.setup.invalidUrl')}</p>}
      <div className={buttons.actions}>
        <button
          className={buttons.btn + ' ' + buttons.btnPrimary}
          type="submit"
          disabled={which === 'existing' && account === view.current?.id}
        >
          {t('mcp.setup.review')}
        </button>
        {view.current && (
          <button
            type="button"
            className={buttons.btn}
            onClick={() => review({ kind: 'disconnect' }, '')}
          >
            {t('create.app.disconnect')}
          </button>
        )}
      </div>
    </form>
  )
}
