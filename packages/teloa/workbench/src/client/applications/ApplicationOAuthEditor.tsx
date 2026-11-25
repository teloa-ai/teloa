import type { ApplicationOAuthConfig } from '@teloa/protocol'
import { useI18n } from '../i18n/provider.tsx'
import css from './ApplicationAccessPanel.module.css'

type Props = {
  config: ApplicationOAuthConfig
  scopes: string[]
  disabled: boolean
  redirect: string
  update: (patch: Partial<ApplicationOAuthConfig>) => void
  provider: (operation: 'redirect' | 'discover') => Promise<void>
}

export function ApplicationOAuthEditor({
  config,
  scopes,
  disabled,
  redirect,
  update,
  provider,
}: Props) {
  const { locale } = useI18n()
  const c = (zh: string, en: string) => (locale.startsWith('zh') ? zh : en)
  const userLogin = config.grant === 'authorization_code'
  return (
    <fieldset disabled={disabled}>
      <legend>OAuth</legend>
      <label>
        {c('OAuth 授权方式', 'OAuth grant')}
        <select
          aria-label={c('OAuth 授权方式', 'OAuth grant')}
          value={config.grant}
          onChange={(event) => {
            const grant = event.target.value as ApplicationOAuthConfig['grant']
            update({
              grant,
              clientAuthentication: grant === 'authorization_code' ? 'none' : 'client_secret_basic',
              authorizationEndpoint: undefined,
              tokenEndpoint: undefined,
              accountEndpoint: undefined,
            })
          }}
        >
          <option value="client_credentials">{c('服务账号', 'Service account')}</option>
          <option value="authorization_code">{c('用户登录', 'User sign-in')}</option>
        </select>
      </label>
      <label>
        {c('授权服务发行者', 'Authorization server issuer')}
        <input
          type="url"
          required={userLogin || !config.tokenEndpoint}
          value={config.issuer}
          onChange={(event) =>
            update({
              issuer: event.target.value,
              authorizationEndpoint: undefined,
              tokenEndpoint: undefined,
              accountEndpoint: undefined,
            })
          }
        />
      </label>
      <button
        type="button"
        disabled={!config.issuer.trim()}
        onClick={() => void provider('discover')}
      >
        {c('发现授权服务器', 'Discover authorization server')}
      </button>
      {userLogin && (
        <button
          type="button"
          disabled={!config.issuer.trim()}
          onClick={() => void provider('redirect')}
        >
          {c('显示 OAuth 回调地址', 'Show OAuth redirect URI')}
        </button>
      )}
      {userLogin && redirect && (
        <label>
          {c(
            '在授权服务中登记此回调地址',
            'Register this redirect URI with the authorization server',
          )}
          <input readOnly value={redirect} onFocus={(event) => event.currentTarget.select()} />
        </label>
      )}
      <label>
        OAuth Client ID
        <input
          autoComplete="off"
          required
          value={config.clientId}
          onChange={(event) => update({ clientId: event.target.value })}
        />
      </label>
      {userLogin && (
        <>
          <label>
            {c('OAuth 登录地址', 'OAuth authorization URL')}
            <input
              type="url"
              value={config.authorizationEndpoint ?? ''}
              onChange={(event) =>
                update({ authorizationEndpoint: event.target.value || undefined })
              }
            />
          </label>
          <label>
            {c('OAuth 账号查询地址', 'OAuth account URL')}
            <input
              type="url"
              value={config.accountEndpoint ?? ''}
              onChange={(event) => update({ accountEndpoint: event.target.value || undefined })}
            />
          </label>
          <label>
            {c('账号标识字段', 'Account ID field')}
            <input
              required
              value={config.subjectField}
              onChange={(event) => update({ subjectField: event.target.value })}
            />
          </label>
        </>
      )}
      <label>
        {c('OAuth 令牌地址', 'OAuth token URL')}
        <input
          type="url"
          value={config.tokenEndpoint ?? ''}
          onChange={(event) => update({ tokenEndpoint: event.target.value || undefined })}
        />
      </label>
      <label>
        {c('令牌服务网络范围', 'Token service network scope')}
        <select
          aria-label={c('令牌服务网络范围', 'Token service network scope')}
          value={config.network}
          onChange={(event) =>
            update({ network: event.target.value as ApplicationOAuthConfig['network'] })
          }
        >
          <option value="public">{c('公网 HTTPS', 'Public HTTPS')}</option>
          <option value="private">{c('指定内网', 'Specified private network')}</option>
        </select>
      </label>
      <label>
        {c('客户端认证方式', 'Client authentication')}
        <select
          value={config.clientAuthentication}
          onChange={(event) =>
            update({
              clientAuthentication: event.target
                .value as ApplicationOAuthConfig['clientAuthentication'],
            })
          }
        >
          {userLogin && (
            <option value="none">{c('公开客户端（PKCE）', 'Public client (PKCE)')}</option>
          )}
          <option value="client_secret_basic">HTTP Basic</option>
          <option value="client_secret_post">{c('请求表单', 'Request form')}</option>
        </select>
      </label>
      <p>
        {c('应用要求的 scope：', 'Scopes required by this application: ')}
        {scopes.join(' ') || c('未声明', 'Not declared')}
      </p>
      <details>
        <summary>
          {c('令牌服务信任证书（可选）', 'Token service trust certificates (optional)')}
        </summary>
        <label>
          {c('令牌服务附加信任证书（PEM）', 'Additional token service trust certificates (PEM)')}
          <textarea
            rows={4}
            spellCheck={false}
            value={config.caBundle ?? ''}
            onChange={(event) => update({ caBundle: event.target.value || undefined })}
          />
        </label>
        <p className={css.muted}>
          {c(
            '平台访问此授权服务时使用这些附加证书。',
            'The platform uses these additional certificates when contacting this authorization server.',
          )}
        </p>
      </details>
    </fieldset>
  )
}
