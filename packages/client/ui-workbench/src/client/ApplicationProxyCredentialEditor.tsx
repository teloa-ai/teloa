import {useEffect,useState} from 'react'
import type {ApplicationConnection,ApplicationProxyCredential} from '@teloa/contract'
import type {ApplicationAccessApi} from './application-access-api.js'
import {useI18n} from './i18n/provider.js'
import css from './ApplicationAccessPanel.module.css'

export function ApplicationProxyCredentialEditor({api,connection,credential,disabled,run}:{api:ApplicationAccessApi;connection:ApplicationConnection;credential:ApplicationProxyCredential|undefined;disabled:boolean;run:(action:()=>Promise<unknown>)=>Promise<void>}){
 const {locale}=useI18n(),c=(zh:string,en:string)=>locale.startsWith('zh')?zh:en,[password,setPassword]=useState(''),[version,setVersion]=useState<number|undefined>(),[confirmed,setConfirmed]=useState(false),auth=connection.proxy?.authentication
 const saved=api.getSnapshot().lastChange
 useEffect(()=>{if(saved?.endpoint==='applications/proxy-credential'&&(saved.value as ApplicationProxyCredential).connectionId===connection.id)setVersion(undefined)},[saved,connection.id])
 if(!auth)return null
 const change=(action:'replace'|'confirm'|'revoke')=>run(async()=>{
  const value=password;setPassword('');setConfirmed(false)
  const result=await api.change('applications/proxy-credential',{connectionId:connection.id,expectedVersion:version??credential?.version??0,action,...(action==='replace'?{accountConfirmed:confirmed,material:{username:auth.username,password:value}}:{})});setVersion(undefined);return result
 })
 return <fieldset disabled={disabled}><legend>{c('代理账号与密码','Proxy account and password')}</legend>
  <p>{c('固定账号：','Fixed account: ')}{auth.username} · {credential?.state==='confirmed'?c('已配置','Configured'):credential?.state==='revoked'?c('已撤销','Revoked'):credential?.state==='pending'?c('待确认','Pending confirmation'):c('待配置','Not configured')}</p>
  <p className={css.muted}>{c('对此连接已有授权的主体共用此代理账号，业务系统账号仍分别绑定。密码不回显；保存不会增加员工操作权限。更换代理账号需要新建连接。','Subjects already authorized for this connection share its proxy account; business accounts remain separately bound. Passwords are never displayed and saving does not grant employee permissions. Create a new connection to change the proxy account.')}</p>
  <label>{c('代理新密码','New proxy password')}<input type="password" autoComplete="new-password" value={password} onChange={event=>{setPassword(event.target.value);setVersion(previous=>previous??credential?.version??0)}}/></label>
  <label className={css.check}><input type="checkbox" checked={confirmed} onChange={event=>setConfirmed(event.target.checked)}/>{c('我已核对这是上述代理账号的密码','I verified this password belongs to the proxy account above')}</label>
  <button type="button" disabled={!password} onClick={()=>void change('replace')}>{c('保存代理密码','Save proxy password')}</button>
  {credential?.state==='pending'&&<button type="button" onClick={()=>void change('confirm')}>{c('确认代理账号','Confirm proxy account')}</button>}
  {credential&&credential.state!=='revoked'&&<button type="button" onClick={()=>void change('revoke')}>{c('撤销代理密码','Revoke proxy password')}</button>}
  {version!==undefined&&<button type="button" onClick={()=>{setPassword('');setVersion(undefined);setConfirmed(false)}}>{c('放弃代理密码编辑','Discard proxy password edit')}</button>}
 </fieldset>
}
