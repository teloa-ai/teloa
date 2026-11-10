import {readApplicationOAuth,readApplicationTls} from '@teloa/contract'
import {useI18n} from './i18n/provider.js'
import css from './ApplicationAccessPanel.module.css'

export type ApplicationOAuthDraft={tokenEndpoint:string;network:'public'|'private';clientAuthentication:'client_secret_basic'|'client_secret_post';caBundle:string}
export const emptyApplicationOAuthDraft:ApplicationOAuthDraft={tokenEndpoint:'',network:'public',clientAuthentication:'client_secret_basic',caBundle:''}
export const applicationOAuthConfiguration=(draft:ApplicationOAuthDraft)=>readApplicationOAuth({grant:'client_credentials',tokenEndpoint:draft.tokenEndpoint.trim(),network:draft.network,clientAuthentication:draft.clientAuthentication,...(draft.caBundle.trim()?{tls:readApplicationTls({caBundle:draft.caBundle})}:{})})
export function ApplicationOAuthEditor({value,onChange,scopes}:{value:ApplicationOAuthDraft;onChange:(value:ApplicationOAuthDraft)=>void;scopes:string[]}){
 const {locale}=useI18n(),c=(zh:string,en:string)=>locale.startsWith('zh')?zh:en
 return <fieldset><legend>{c('OAuth 客户端凭据','OAuth client credentials')}</legend>
  <p className={css.muted}>{c('适用于已配置的服务账号，暂不支持用户登录授权。保存连接后填写客户端 ID 和密钥，令牌由平台按需获取。','For configured service accounts; user sign-in authorization is not supported here yet. Enter the client ID and secret after saving the connection. The platform obtains tokens as needed.')}</p>
  <label>{c('OAuth 令牌地址','OAuth token URL')}<input type="url" value={value.tokenEndpoint} onChange={event=>onChange({...value,tokenEndpoint:event.target.value})}/></label>
  <label>{c('令牌服务网络范围','Token service network scope')}<select aria-label={c('令牌服务网络范围','Token service network scope')} value={value.network} onChange={event=>onChange({...value,network:event.target.value as ApplicationOAuthDraft['network']})}><option value="public">{c('公网 HTTPS','Public HTTPS')}</option><option value="private">{c('指定内网 HTTPS','Specified private HTTPS')}</option></select></label>
  <label>{c('客户端认证方式','Client authentication')}<select value={value.clientAuthentication} onChange={event=>onChange({...value,clientAuthentication:event.target.value as ApplicationOAuthDraft['clientAuthentication']})}><option value="client_secret_basic">HTTP Basic</option><option value="client_secret_post">{c('请求表单','Request form')}</option></select></label>
  <p>{c('应用要求的 scope：','Scopes required by this application: ')}{scopes.join(' ')||c('未声明','Not declared')}</p>
  <details><summary>{c('令牌服务信任证书（可选）','Token service trust certificates (optional)')}</summary><label>{c('令牌服务附加信任证书（PEM）','Token service additional trust certificates (PEM)')}<textarea rows={4} spellCheck={false} value={value.caBundle} onChange={event=>onChange({...value,caBundle:event.target.value})}/></label><p className={css.muted}>{c('此证书仅用于令牌服务。代理配置沿用此应用连接，服务地址与令牌地址分别验证。','These certificates apply only to the token service. The token service uses this connection’s proxy; application and token endpoints are verified separately.')}</p></details>
 </fieldset>
}
