import {useEffect,useState} from 'react'
import type {ApplicationConnection,ApplicationCredential,ApplicationOAuthLoginStatus} from '@teloa/contract'
import type {ApplicationAccessApi} from './application-access-api.js'
import {ApplicationOAuthRedirect} from './ApplicationOAuthEditor.js'
import {useI18n} from './i18n/provider.js'
import {localizeWorkError} from './i18n/errors.js'

const failures:Record<Extract<ApplicationOAuthLoginStatus,{state:'failed'}>['reason'],[string,string]>={
 expired:['登录已过期，请重新发起。','The sign-in expired. Start again.'],
 provider:['授权服务未完成登录，请核对连接配置后重试。','The authorization server could not complete sign-in. Check the connection and retry.'],
 'account-changed':['登录的账号与原身份不同，请用原账号登录或新建调用身份。','The signed-in account differs. Use the original account or create a new calling identity.'],
 'authorization-changed':['连接或调用身份已变化，请重新发起登录。','The connection or calling identity changed. Start sign-in again.'],
 storage:['授权未保存，请检查密钥存储。','Authorization could not be saved. Check credential storage.'],
}
export function ApplicationOAuthLoginFields({api,connection,selected,name,onSaved}:{api:ApplicationAccessApi;connection:ApplicationConnection;selected:ApplicationCredential|undefined;name:string;onSaved:(id:string)=>void}){
 const {locale}=useI18n(),c=(zh:string,en:string)=>locale.startsWith('zh')?zh:en
 const [secret,setSecret]=useState(''),[starting,setStarting]=useState(false),[login,setLogin]=useState<Awaited<ReturnType<ApplicationAccessApi['beginOAuthLogin']>>>(),[outcome,setOutcome]=useState<ApplicationOAuthLoginStatus>(),[error,setError]=useState<unknown>()
 useEffect(()=>{
  if(!login)return
  let live=true,timer:ReturnType<typeof setTimeout>|undefined
  const poll=async()=>{
   try{
    const result=await api.oauthLoginStatus(login.state)
    if(!live)return
    if(result.state==='waiting'){timer=setTimeout(()=>void poll(),1200);return}
    setLogin(undefined);setOutcome(result)
    if(result.state==='saved')onSaved(result.credentialId)
   }catch(error){if(live){setLogin(undefined);setError(error)}}
  }
  timer=setTimeout(()=>void poll(),700)
  return()=>{live=false;clearTimeout(timer)}
 },[api,login,onSaved])
 const config=connection.oauth
 if(config?.grant!=='authorization_code')return null
 const confidential=config.clientAuthentication!=='none'
 const start=async()=>{
  const popup=window.open('about:blank','_blank')
  if(popup)popup.opener=null
  setStarting(true);setSecret('');setOutcome(undefined);setError(undefined)
  try{
   const result=await api.beginOAuthLogin({connectionId:connection.id,expectedConnectionVersion:connection.version,expectedCredentialVersion:selected?.version??0,name:name.trim(),...(selected?{credentialId:selected.id}:{}),...(confidential?{clientSecret:secret}:{})})
   setLogin(result);if(popup&&!popup.closed)popup.location.replace(result.startUrl)
  }catch(error){popup?.close();setError(error)}finally{setStarting(false)}
 }
 return <>
  <ApplicationOAuthRedirect issuer={config.issuer} read={api.oauthRedirect}/>
  {confidential&&<label>{c('客户端密钥','Client secret')}<input type="password" autoComplete="new-password" value={secret} disabled={starting||!!login} onChange={event=>setSecret(event.target.value)}/></label>}
  <button type="button" disabled={starting||!!login||!name.trim()||confidential&&!secret} onClick={()=>void start()}>{selected?c('重新登录此身份','Sign in again for this identity'):c('登录并保存调用身份','Sign in and save calling identity')}</button>
  {login&&<p role="status">{c('请在授权页完成登录。','Complete sign-in on the authorization page.')} <a href={login.startUrl} target="_blank" rel="noopener noreferrer">{c('打开授权页','Open authorization page')}</a></p>}
  {outcome?.state==='saved'&&<p role="status">{c('调用身份已保存。','The calling identity was saved.')}</p>}
  {outcome?.state==='failed'&&<p role="alert">{c(...failures[outcome.reason])}</p>}
  {!!error&&<p role="alert">{localizeWorkError(locale,error)}</p>}
 </>
}
