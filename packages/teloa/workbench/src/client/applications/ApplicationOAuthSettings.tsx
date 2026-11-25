import { useCallback, useState } from 'react'
import type { ApplicationOAuthView } from '@teloa/protocol'
import { RequestStatus, useBusinessRead } from '../business/read.tsx'
import { useI18n } from '../i18n/provider.tsx'
import { ApplicationOAuthLoginFields } from './ApplicationOAuthLoginFields.tsx'
import css from './McpConnectionView.module.css'
import original from './ApplicationAccessPanel.module.css'

type App = { teamId: string; teamName: string; applicationId: string; title: string }

function Connections({ app, initial }: { app: App; initial: string | null }) {
  const { locale, t } = useI18n(),
    zh = locale.startsWith('zh')
  const path = '/api/teams/' + app.teamId + '/applications/' + app.applicationId + '/oauth'
  const [connection, setConnection] = useState(initial),
    [identity, setIdentity] = useState(''),
    [revision, setRevision] = useState(0)
  const refresh = useCallback(() => setRevision((n) => n + 1), [])
  const read = useBusinessRead<ApplicationOAuthView>(
    path + (connection ? '?connection=' + encodeURIComponent(connection) : ''),
    revision,
    true,
  )
  if (!read.data) return <RequestStatus error={read.error} />
  const { connections, connection: selected, identities } = read.data
  const account = identities.find((i) => i.identityId === (identity || selected?.id))
  return (
    <>
      <label className={css.label}>
        {t('mcp.inventory.connection')}
        <select
          aria-label={t('mcp.inventory.connection')}
          value={selected?.id ?? ''}
          onChange={(e) => {
            setConnection(e.target.value || null)
            setIdentity('')
          }}
        >
          <option value="">—</option>
          {connections.map((c) => (
            <option key={c.id} value={c.id}>
              {c.name} · {c.url}
            </option>
          ))}
        </select>
      </label>
      {!connections.length && (
        <a href="#settings?section=accounts">{t('credentialStore.form.accounts')}</a>
      )}
      {selected && (
        <label className={css.label}>
          {zh ? '调用身份' : 'Calling identity'}
          <select
            aria-label={zh ? '调用身份' : 'Calling identity'}
            value={account?.identityId ?? ''}
            onChange={(e) => setIdentity(e.target.value)}
          >
            {identities.map((i) => (
              <option key={i.identityId} value={i.identityId}>
                {i.name} · {t('credentialUsage.' + i.kind)}
              </option>
            ))}
          </select>
        </label>
      )}
      {selected && account && (
        <ApplicationOAuthLoginFields
          key={selected.id + ':' + account.identityId}
          path={path}
          connection={selected.id}
          identity={account}
          scopes={read.data.scopes}
          onSaved={refresh}
        />
      )}
    </>
  )
}

export default function ApplicationOAuthSettings() {
  const { t, locale } = useI18n(),
    zh = locale.startsWith('zh')
  const params = new URLSearchParams(location.hash.split('?')[1])
  const [id, setId] = useState<string | null>(() => params.get('application'))
  const read = useBusinessRead<{ items: App[] }>('/api/application-oauth/apps')
  const app = id ? read.data?.items.find((v) => v.applicationId === id) : read.data?.items[0]
  return (
    <section className={original.panel} aria-label={t('market.application.auth.oauth2')}>
      <h2 className={css.title}>{t('market.application.auth.oauth2')}</h2>
      {!read.data ? (
        <RequestStatus error={read.error} />
      ) : read.data.items.length === 0 ? (
        <p>
          {zh
            ? '当前团队尚未添加使用 OAuth 的应用。'
            : 'No team has added an OAuth application yet.'}
        </p>
      ) : (
        <label className={css.label}>
          {zh ? '团队应用' : 'Team application'}
          <select
            aria-label={zh ? '团队应用' : 'Team application'}
            value={app?.applicationId ?? ''}
            onChange={(e) => setId(e.target.value)}
          >
            {!app && <option value="">—</option>}
            {read.data.items.map((a) => (
              <option value={a.applicationId} key={a.applicationId}>
                {a.teamName} · {a.title}
              </option>
            ))}
          </select>
        </label>
      )}
      {app && (
        <Connections
          key={app.applicationId}
          app={app}
          initial={
            params.get('application') === app.applicationId ? params.get('connection') : null
          }
        />
      )}
    </section>
  )
}
