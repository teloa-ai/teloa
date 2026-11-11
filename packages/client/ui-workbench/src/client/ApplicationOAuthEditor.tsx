import {readApplicationOAuth,readApplicationTls} from '@teloa/contract'
import {useState} from 'react'
import {useI18n} from './i18n/provider.js'
import {localizeWorkError} from './i18n/errors.js'
import css from './ApplicationAccessPanel.module.css'

export type ApplicationOAuthDraft={grant:'client_credentials'|'authorization_code';tokenEndpoint:string;network:'public'|'private';clientAuthentication:'none'|'client_secret_basic'|'client_secret_post';caBundle:string;issuer:string;authorizationEndpoint:string;accountEndpoint:string;clientId:string;subjectField:string}
export const emptyApplicationOAuthDraft:ApplicationOAuthDraft={grant:'client_credentials',tokenEndpoint:'',network:'public',clientAuthentication:'client_secret_basic',caBundle:'',issuer:'',authorizationEndpoint:'',accountEndpoint:'',clientId:'',subjectField:'sub'}
export const applicationOAuthConfiguration=(draft:ApplicationOAuthDraft)=>readApplicationOAuth({grant:draft.grant,tokenEndpoint:draft.tokenEndpoint.trim(),network:draft.network,clientAuthentication:draft.clientAuthentication,...(draft.caBundle.trim()?{tls:readApplicationTls({caBundle:draft.caBundle})}:{}),...(draft.grant==='authorization_code'?{issuer:draft.issuer.trim(),authorizationEndpoint:draft.authorizationEndpoint.trim(),accountEndpoint:draft.accountEndpoint.trim(),clientId:draft.clientId.trim(),subjectField:draft.subjectField.trim()}:{})})

export function ApplicationOAuthRedirect({issuer,read}:{issuer:string;read:(issuer:string)=>Promise<string>}){
 const {locale}=useI18n(),c=(zh:string,en:string)=>locale.startsWith('zh')?zh:en
 const [result,setResult]=useState<{issuer:string;url?:string;error?:unknown}|undefined>(),[busy,setBusy]=useState(false)
 const value=result?.issuer===issuer?result:undefined
 return <>
  <button type="button" disabled={busy||!issuer.trim()} onClick={()=>{setBusy(true);void read(issuer.trim()).then(url=>setResult({issuer,url}),error=>setResult({issuer,error})).finally(()=>setBusy(false))}}>{c('显示 OAuth 回调地址','Show OAuth redirect URI')}</button>
  {value?.url&&<label>{c('在授权服务中登记此回调地址','Register this redirect URI with the authorization server')}<input readOnly value={value.url} onFocus={event=>event.currentTarget.select()}/></label>}
  {!!value?.error&&<p role="alert">{localizeWorkError(locale,value.error)}</p>}
 </>
}
export function ApplicationOAuthEditor({value,onChange,scopes,readRedirect,discover}:{value:ApplicationOAuthDraft;onChange:(value:ApplicationOAuthDraft)=>void;scopes:string[];readRedirect:(issuer:string)=>Promise<string>;discover:()=>void}){
 const {locale}=useI18n(),c=(zh:string,en:string)=>locale.startsWith('zh')?zh:en
 const userLogin=value.grant==='authorization_code'
 return <fieldset><legend>OAuth</legend>
  <label>{c('OAuth 授权方式','OAuth grant')}<select aria-label={c('OAuth 授权方式','OAuth grant')} value={value.grant} onChange={event=>{const grant=event.target.value as ApplicationOAuthDraft['grant'];onChange({...value,grant,clientAuthentication:grant==='authorization_code'?'none':'client_secret_basic'})}}><option value="client_credentials">{c('服务账号','Service account')}</option><option value="authorization_code">{c('用户登录','User sign-in')}</option></select></label>
  <label>{c('授权服务发行者','Authorization server issuer')}<input type="url" value={value.issuer} onChange={event=>onChange({...value,issuer:event.target.value,tokenEndpoint:'',authorizationEndpoint:'',accountEndpoint:''})}/></label>
  <button type="button" disabled={!value.issuer.trim()} onClick={discover}>{c('发现授权服务器','Discover authorization server')}</button>
  {userLogin?<>
   <ApplicationOAuthRedirect issuer={value.issuer} read={readRedirect}/>
   <label>OAuth Client ID<input autoComplete="off" value={value.clientId} onChange={event=>onChange({...value,clientId:event.target.value})}/></label>
   <label>{c('OAuth 登录地址','OAuth authorization URL')}<input type="url" value={value.authorizationEndpoint} onChange={event=>onChange({...value,authorizationEndpoint:event.target.value})}/></label>
   <label>{c('OAuth 账号查询地址','OAuth account URL')}<input type="url" value={value.accountEndpoint} onChange={event=>onChange({...value,accountEndpoint:event.target.value})}/></label>
   <label>{c('账号标识字段','Account ID field')}<input value={value.subjectField} onChange={event=>onChange({...value,subjectField:event.target.value})}/></label>
  </>:<p className={css.muted}>{c('保存连接后填写服务账号的客户端 ID 和密钥，令牌由平台按需获取。','Enter the service account client ID and secret after saving the connection. The platform obtains tokens as needed.')}</p>}
  <label>{c('OAuth 令牌地址','OAuth token URL')}<input type="url" value={value.tokenEndpoint} onChange={event=>onChange({...value,tokenEndpoint:event.target.value})}/></label>
  <label>{c('令牌服务网络范围','Token service network scope')}<select aria-label={c('令牌服务网络范围','Token service network scope')} value={value.network} onChange={event=>onChange({...value,network:event.target.value as ApplicationOAuthDraft['network']})}><option value="public">{c('公网 HTTPS','Public HTTPS')}</option><option value="private">{c('指定内网 HTTPS','Specified private HTTPS')}</option></select></label>
  <label>{c('客户端认证方式','Client authentication')}<select value={value.clientAuthentication} onChange={event=>onChange({...value,clientAuthentication:event.target.value as ApplicationOAuthDraft['clientAuthentication']})}>{userLogin&&<option value="none">{c('公开客户端（PKCE）','Public client (PKCE)')}</option>}<option value="client_secret_basic">HTTP Basic</option><option value="client_secret_post">{c('请求表单','Request form')}</option></select></label>
  <p>{c('应用要求的 scope：','Scopes required by this application: ')}{scopes.join(' ')||c('未声明','Not declared')}</p>
  <details>
   <summary>{c('令牌服务信任证书（可选）','Token service trust certificates (optional)')}</summary>
   <label>{c('令牌服务附加信任证书（PEM）','Token service additional trust certificates (PEM)')}<textarea rows={4} spellCheck={false} value={value.caBundle} onChange={event=>onChange({...value,caBundle:event.target.value})}/></label>
   <p className={css.muted}>{userLogin
    ?c('发现授权服务器、交换令牌和查询账号均使用此信任证书及应用连接的代理。','Discovery, token exchange and account lookup use these certificates and the application connection’s proxy.')
    :c('发现授权服务器和交换令牌均使用此信任证书及应用连接的代理。','Discovery and token exchange use these certificates and the application connection’s proxy.')}</p>
  </details>
 </fieldset>
}
