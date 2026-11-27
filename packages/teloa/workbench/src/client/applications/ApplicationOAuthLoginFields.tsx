import { useEffect, useState } from 'react'
import type { ApplicationOAuthConfig, ApplicationOAuthIdentity } from '@teloa/protocol'
import { useI18n } from '../i18n/provider.tsx'
import { TeamRequestError, teamRequest } from '../teams-client.ts'
import { ApplicationOAuthEditor } from './ApplicationOAuthEditor.tsx'
import css from './McpConnectionView.module.css'

type Started = { state: string; startUrl: string; redirectUri: string }
const blank: ApplicationOAuthConfig = {
  grant: 'client_credentials',
  network: 'public',
  issuer: '',
  clientId: '',
  clientAuthentication: 'client_secret_basic',
  scopes: '',
  subjectField: 'sub',
}
type ProviderFields = Pick<
  ApplicationOAuthConfig,
  'authorizationEndpoint' | 'tokenEndpoint' | 'accountEndpoint'
>
type Props = {
  path: string
  connection: string
  identity: ApplicationOAuthIdentity
  scopes: string[]
  onSaved: () => void
}

/** The original OAuth editor and consent controls use platform-owned connection and identity revisions. */
export function ApplicationOAuthLoginFields({
  path,
  connection,
  identity,
  scopes,
  onSaved,
}: Props) {
  const { locale, t } = useI18n(),
    c = (zh: string, en: string) => (locale.startsWith('zh') ? zh : en)
  const [config, setConfig] = useState<ApplicationOAuthConfig>(identity.config ?? blank),
    [secret, setSecret] = useState(''),
    [login, setLogin] = useState<Started>(),
    [statusUnreadable, setStatusUnreadable] = useState(false),
    [redirect, setRedirect] = useState(''),
    [error, setError] = useState(''),
    [busy, setBusy] = useState(false),
    [confirm, setConfirm] = useState(false),
    [saved, setSaved] = useState(false)
  const update = (values: Partial<ApplicationOAuthConfig>) => {
    if ('grant' in values || 'issuer' in values) setRedirect('')
    if ('grant' in values || 'clientAuthentication' in values || 'issuer' in values) setSecret('')
    setConfig((v) => ({ ...v, ...values }))
    setError('')
    setSaved(false)
  }
  const machine = config.grant === 'client_credentials'
  useEffect(() => {
    if (!login || statusUnreadable) return
    const controller = new AbortController()
    let timer: ReturnType<typeof setTimeout>
    const poll = async () => {
      try {
        const result = await teamRequest<{
          state: 'waiting' | 'exchanging' | 'saved' | 'failed'
          reason?: string
        }>('/api/application-oauth/logins/' + login.state, 'GET', undefined, controller.signal)
        if (controller.signal.aborted) return
        if (result.state === 'waiting' || result.state === 'exchanging') {
          timer = setTimeout(() => void poll(), 1000)
          return
        }
        setLogin(undefined)
        if (result.state === 'saved') {
          setSaved(true)
          onSaved()
        } else setError(result.reason ?? 'oauth_provider_unavailable')
      } catch (e) {
        if (controller.signal.aborted) return
        const expired =
          e instanceof TeamRequestError && e.status === 404 && e.message === 'oauth_login_expired'
        if (expired || (e instanceof TeamRequestError && (e.status === 401 || e.status === 403))) {
          setError(e.message)
          setLogin(undefined)
          if (expired) onSaved()
        } else setStatusUnreadable(true)
      }
    }
    timer = setTimeout(() => void poll(), 500)
    return () => {
      controller.abort()
      clearTimeout(timer)
    }
  }, [login, onSaved, statusUnreadable])
  async function submit() {
    if (busy || login) return
    const popup = machine ? null : window.open('about:blank', '_blank')
    if (popup) popup.opener = null
    setError('')
    setBusy(true)
    setSecret('')
    setSaved(false)
    try {
      const result = await teamRequest<Started | { state: 'saved' }>(path + '/logins', 'POST', {
        connectionId: connection,
        identityId: identity.identityId,
        expectedRevision: identity.revision,
        config: {
          ...config,
          issuer:
            config.issuer ||
            (machine && config.tokenEndpoint ? new URL(config.tokenEndpoint).origin : ''),
          scopes: scopes.join(' '),
        },
        ...(secret ? { clientSecret: secret } : {}),
      })
      if ('startUrl' in result) {
        setLogin(result)
        if (popup && !popup.closed) popup.location.replace(result.startUrl)
      } else {
        setSaved(true)
        onSaved()
      }
    } catch (e) {
      popup?.close()
      setError((e as Error).message)
    } finally {
      setBusy(false)
    }
  }
  async function provider(mode: 'discover' | 'redirect') {
    setError('')
    setBusy(true)
    try {
      if (mode === 'discover')
        update(
          await teamRequest<ProviderFields>('/api/application-oauth/discover', 'POST', {
            issuer: config.issuer,
            grant: config.grant,
            network: config.network,
            caBundle: config.caBundle,
          }),
        )
      else
        setRedirect(
          (
            await teamRequest<{ redirectUri: string }>('/api/application-oauth/redirect', 'POST', {
              issuer: config.issuer,
            })
          ).redirectUri,
        )
    } catch (e) {
      setError((e as Error).message)
    } finally {
      setBusy(false)
    }
  }
  async function revoke() {
    setError('')
    setBusy(true)
    try {
      await teamRequest(path + '/revoke', 'POST', {
        connectionId: connection,
        identityId: identity.identityId,
        expectedRevision: identity.revision,
      })
      setConfirm(false)
      setSaved(false)
      onSaved()
    } catch (e) {
      setError((e as Error).message)
    } finally {
      setBusy(false)
    }
  }
  const labels: Record<ApplicationOAuthIdentity['state'], string> = {
    unconfigured: c('待登录', 'Awaiting sign-in'),
    active: c('已连接', 'Connected'),
    refreshing: c('正在续期', 'Refreshing'),
    'login-required': c('需要重新登录', 'Sign in again'),
    revoked: c('已撤销', 'Revoked'),
  }
  const errors: Record<string, string> = {
    oauth_provider_unavailable: c(
      '平台无法完成授权，请核对授权服务的地址和连接配置。',
      'The platform could not complete authorization. Check the authorization server and its settings.',
    ),
    oauth_identity_changed: c(
      '调用身份或连接已更改，请重新读取。',
      'The calling identity or connection changed. Reload its settings.',
    ),
    oauth_subject_changed: c(
      '登录的账号与原身份不同，请使用原账号或另建调用身份。',
      'Sign in with the original account or create a new calling identity.',
    ),
    oauth_public_origin_required: c(
      '请先配置平台对外的 HTTPS 地址。',
      'Configure the platform’s public HTTPS origin first.',
    ),
    oauth_short_token_required: t('credentialStore.oauth.tokenLifetime'),
    oauth_login_expired: t('credentialStore.oauth.expiredStatus'),
    oauth_scope_changed: c(
      '授权范围与应用声明不符，请核对应用版本和授权服务。',
      'The granted scopes differ from the application declaration. Check the adopted version and authorization server.',
    ),
    oauth_login_required: c('请重新登录此调用身份。', 'Sign in again for this calling identity.'),
    invalid_oauth_trust: c(
      '请核对授权服务的信任证书。',
      'Check the authorization server trust certificates.',
    ),
    oauth_login_declined: c('已取消授权。', 'Authorization was declined.'),
  }
  const notice = error || identity.loginHint
  return (
    <form
      className={css.form}
      onSubmit={(e) => {
        e.preventDefault()
        void submit()
      }}
    >
      <p role="status">
        {labels[identity.state]}
        {identity.subject ? ' · ' + identity.subject : ''}
      </p>
      <ApplicationOAuthEditor
        config={config}
        scopes={scopes}
        disabled={busy || !!login}
        redirect={redirect}
        update={update}
        provider={provider}
      />
      <fieldset
        className={css.fieldset}
        disabled={busy || !!login}
        aria-label={c('保存调用身份', 'Save calling identity')}
      >
        {config.clientAuthentication !== 'none' && (
          <label>
            {c('客户端密钥', 'Client secret')}
            <input
              type="password"
              required
              autoComplete="new-password"
              value={secret}
              onChange={(e) => setSecret(e.target.value)}
            />
          </label>
        )}
        <button type="submit">
          {machine
            ? c('验证并保存服务账号', 'Verify and save service account')
            : identity.state === 'unconfigured' || identity.state === 'revoked'
              ? c('登录并保存调用身份', 'Sign in and save calling identity')
              : c('重新登录此身份', 'Sign in again for this identity')}
        </button>
      </fieldset>
      {login && statusUnreadable && (
        <div>
          <p role="status">{t('credentialStore.oauth.unreadableStatus')}</p>
          <button type="button" onClick={() => setStatusUnreadable(false)}>
            {t('credentialStore.oauth.recheckStatus')}
          </button>
        </div>
      )}
      {login && !statusUnreadable && (
        <p role="status">
          {c('请在授权页完成登录。', 'Complete sign-in on the authorization page.')}{' '}
          <a href={login.startUrl} target="_blank" rel="noopener noreferrer">
            {c('打开授权页', 'Open authorization page')}
          </a>
        </p>
      )}
      {saved && <p role="status">{c('调用身份已保存。', 'The calling identity was saved.')}</p>}
      {notice && <p role="alert">{errors[notice] ?? notice}</p>}
      {identity.revision > 0 && identity.state !== 'revoked' && (
        <div>
          <button
            type="button"
            disabled={busy || !!login}
            onClick={() => (confirm ? void revoke() : setConfirm(true))}
          >
            {confirm
              ? c('确认撤销', 'Confirm revocation')
              : c('撤销此身份', 'Revoke this identity')}
          </button>
          {confirm && (
            <button type="button" disabled={busy} onClick={() => setConfirm(false)}>
              {c('取消', 'Cancel')}
            </button>
          )}
        </div>
      )}
    </form>
  )
}
