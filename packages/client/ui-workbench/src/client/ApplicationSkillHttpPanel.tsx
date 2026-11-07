import {useEffect,useRef,useState,useSyncExternalStore} from 'react'
import {applicationSkillHttpSourceKey,type ApplicationConnection,type ApplicationSubject,type ApplicationSkillHttpMapping} from '@teloa/contract'
import type {ApplicationAccessApi} from './application-access-api.js'
import {useI18n} from './i18n/provider.js'
import {localizeWorkError} from './i18n/errors.js'
import css from './ApplicationAccessPanel.module.css'

export function ApplicationSkillHttpPanel({api,connection,subject,editable}:{api:ApplicationAccessApi;connection:ApplicationConnection;subject:ApplicationSubject;editable:boolean}){
 const {locale}=useI18n(),c=(zh:string,en:string)=>locale.startsWith('zh')?zh:en,state=useSyncExternalStore(api.subscribe,api.getSnapshot,api.getSnapshot)
 const [open,setOpen]=useState(false),[skill,setSkill]=useState(''),[view,setView]=useState<Awaited<ReturnType<ApplicationAccessApi['describeSkillHttp']>>>(),[origin,setOrigin]=useState(''),[name,setName]=useState(''),[account,setAccount]=useState(''),[confirmed,setConfirmed]=useState(false),[busy,setBusy]=useState(false),[error,setError]=useState<unknown>(),[notice,setNotice]=useState(''),alive=useRef(true)
 useEffect(()=>{alive.current=true;return()=>{alive.current=false}},[])
 const disabled=busy||state.saving||state.pending,source=view?.source,mapping=view?.mappings.find(row=>row.origin===origin),origins=source?[...new Set(source.secrets.flatMap(secret=>secret.endpoints.map(endpoint=>endpoint.origin)))]:[]
 const load=async()=>{const result=await api.describeSkillHttp(skill.trim(),subject);if(alive.current){setView(result);setOrigin(current=>result.source?.secrets.some(secret=>secret.endpoints.some(endpoint=>endpoint.origin===current))?current:result.source?.secrets.some(secret=>secret.endpoints.some(endpoint=>endpoint.origin===new URL(connection.baseUrl).origin))?new URL(connection.baseUrl).origin:'')}return result}
 const run=async(action:()=>Promise<unknown>)=>{setBusy(true);setError(undefined);setNotice('');try{await action()}catch(error){if(alive.current)setError(error)}finally{if(alive.current)setBusy(false)}}
 const map=(status:'active'|'revoked')=>run(async()=>{if(!source)return;await api.change('applications/skill-http/map',{skill:source.skill,expectedSource:applicationSkillHttpSourceKey(source),expectedVersion:mapping?.version??0,subject,connectionId:connection.id,origin,state:status});await load();if(alive.current)setNotice(c('关联已保存。新的工作会采用此关联；操作授权与账号绑定分别配置。','Mapping saved. New work uses it; configure operation grants and identity bindings separately.'))})
 const revoke=(value:ApplicationSkillHttpMapping)=>run(async()=>{await api.change('applications/skill-http/revoke',{id:value.id,expectedVersion:value.version});await load();if(alive.current)setNotice(c('旧技能关联已撤销，后续调用停止。','Legacy mapping revoked; further calls are blocked.'))})
 if(!open)return <button type="button" onClick={()=>setOpen(true)}>{c('关联旧技能 HTTP 调用','Link legacy skill HTTP calls')}</button>
 return <fieldset disabled={disabled}><legend>{c('旧技能 HTTP 迁移','Legacy skill HTTP migration')}</legend>
  <p>{c('为当前选定主体关联旧技能与此应用连接。原技能的地址、方法和请求头限制继续生效，还须单独配置受限 HTTP 操作权限。','Map a legacy skill to this application connection for the selected subject. Original target, method, and header restrictions remain; a separate HTTP operation grant is also required.')}</p>
  <label>{c('旧技能名称','Legacy skill name')}<input aria-label={c('旧技能名称','Legacy skill name')} value={skill} onChange={event=>{setSkill(event.target.value);setView(undefined);setOrigin('');setNotice('')}}/></label>
  <button type="button" disabled={!skill.trim()} onClick={()=>void run(load)}>{c('读取旧技能声明与关联','Read legacy skill declaration and mapping')}</button>
  {error!==undefined&&<p role="alert">{localizeWorkError(locale,error)}</p>}
  {view&&!source&&<p>{c('当前选定安装没有有效的旧 HTTP 声明，请先核对技能来源及已有授权。','The selected installation has no valid legacy HTTP declaration. Check its source and prior authorization.')}</p>}
  {!source&&view?.mappings.filter(row=>row.connectionId===connection.id&&row.state==='active').map(row=><div key={row.id}><p>{row.skill} · {row.origin}</p><button type="button" onClick={()=>void revoke(row)}>{c('撤销此旧技能关联','Revoke this legacy mapping')}</button></div>)}
  {source&&<>
   {source.group&&<p>{c('旧密钥来源为共享组：','Legacy key comes from shared group: ')}{source.group}</p>}
   <label>{c('旧请求目标','Legacy request origin')}<select aria-label={c('旧请求目标','Legacy request origin')} value={origin} onChange={event=>setOrigin(event.target.value)}><option value="">{c('选择旧声明中的地址','Choose a declared origin')}</option>{origins.map(value=><option key={value} value={value}>{value}</option>)}</select></label>
   {origin&&<p>{c('原请求地址：','Original request origin: ')}{origin}</p>}
   <details><summary>{c('查看原请求限制','View original request restrictions')}</summary><pre className={css.schema}>{JSON.stringify(source.secrets.map(secret=>({target:secret.target,name:secret.name,endpoints:secret.endpoints,methods:secret.methods,allowHeaders:secret.allowHeaders})),null,2)}</pre></details>
   {mapping&&<p>{c('当前关联：','Current mapping: ')}{state.value?.connections.find(row=>row.id===mapping.connectionId)?.name??c('原连接','Previous connection')} · {mapping.state==='active'?c('已启用','Active'):c('已撤销','Revoked')}{mapping.bundleHash!==source.bundleHash||mapping.declarationHash!==source.declarationHash||mapping.installationId!==source.installationId?c('；来源已变化，需要重新确认','; source changed, reconfirm required'):''}</p>}
   {origin&&!mapping&&<p>{c('此主体尚未关联该旧请求目标。','This subject has no mapping for this legacy target.')}</p>}
   <div className={css.actions}><button type="button" disabled={!editable||!origin} onClick={()=>void map('active')}>{c('将当前主体关联到此连接','Map selected subject to this connection')}</button>{mapping?.state==='active'&&<button type="button" onClick={()=>void revoke(mapping)}>{c('撤销旧技能关联','Revoke legacy skill mapping')}</button>}</div>
   <details><summary>{c('复制旧密钥为应用账号','Copy legacy key into an application account')}</summary>
    <p>{c('复制会创建独立的应用凭据，保留旧密钥及其其他使用方。之后在应用账号中维护密钥；在上方选择该账号进行身份绑定，再配置操作权限。','Copying creates an independent application credential and retains the old key for its other users. Maintain the key in the application account afterward, select it above to bind an identity, then configure operation permissions.')}</p>
    <label>{c('新账号显示名称','New account display name')}<input aria-label={c('新账号显示名称','New account display name')} value={name} onChange={event=>setName(event.target.value)}/></label>
    <label>{c('实际上游账号标识','Actual upstream account identifier')}<input aria-label={c('实际上游账号标识','Actual upstream account identifier')} value={account} onChange={event=>setAccount(event.target.value)}/></label>
    <label className={css.check}><input type="checkbox" checked={confirmed} onChange={event=>setConfirmed(event.target.checked)}/>{c('我已核对旧密钥属于上述账号','I verified the legacy key belongs to this account')}</label>
    <button type="button" disabled={!origin||!name.trim()||!account.trim()} onClick={()=>void run(async()=>{await api.change('applications/skill-http/import-key',{skill:source.skill,expectedSource:applicationSkillHttpSourceKey(source),connectionId:connection.id,origin,name:name.trim(),upstreamSubject:account.trim(),accountConfirmed:confirmed});if(alive.current){setNotice(c('旧密钥已复制为应用凭据，请在上方核对账号并配置身份绑定。','Legacy key copied. Review the account above and configure its identity binding.'));setName('');setAccount('');setConfirmed(false)}})}>{c('复制旧密钥','Copy legacy key')}</button>
   </details>
  </>}
  {notice&&<p role="status">{notice}</p>}
 </fieldset>
}
