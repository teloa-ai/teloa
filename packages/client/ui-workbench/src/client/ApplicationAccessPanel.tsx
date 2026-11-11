import {createContext,useContext,useEffect,useRef,useState,useSyncExternalStore,type ReactNode} from 'react'
import {applicationProgramDigest,applicationConnectionAuthorizationVersion,applicationKey,applicationSubjectKey,applicationOperationGrants,type ApplicationConnection,type ApplicationCredential,type ApplicationDefinition,type ApplicationSubject,type ApplicationOperationGrant,type ApplicationAdoptionResource} from '@teloa/contract'
import type {ApplicationAccessApi} from './application-access-api.js'
import {useI18n} from './i18n/provider.js'
import {localizeWorkError} from './i18n/errors.js'
import css from './ApplicationAccessPanel.module.css'
import {applicationRestrictedHttpOperation,readApplicationOperationGrant} from '@teloa/contract'
import {readApplicationTls,applicationTlsCertificates,readApplicationProxy,applicationAuthenticationSupported,usesApplicationHttpSignatures} from '@teloa/contract'
import {ApplicationHttpScopeEditor,emptyApplicationHttpScope,applicationHttpScopeReady} from './ApplicationHttpScopeEditor.js'
import {ApplicationProgramPanel} from './ApplicationProgramPanel.js'
import {ApplicationProxyCredentialEditor} from './ApplicationProxyCredentialEditor.js'
import {ApplicationOAuthEditor,applicationOAuthConfiguration,emptyApplicationOAuthDraft} from './ApplicationOAuthEditor.js'
import {ApplicationOAuthLoginFields} from './ApplicationOAuthLoginFields.js'
import {ApplicationSourceInstall} from './ApplicationSourceInstall.js'
import {applicationDefinitionHash,applicationPresetOperationGrant,applicationPresetReviewHash,type ApplicationPresetDirectory,WorkError} from '@teloa/contract'

const Context=createContext<ApplicationAccessApi|undefined>(undefined)
export function ApplicationAccessProvider({api,children}:{api:ApplicationAccessApi;children?:ReactNode}){return <Context.Provider value={api}>{children}</Context.Provider>}
export function useApplicationAccessApi(){return useContext(Context)}
/** 已确认的写入先通知清单；其后的配置刷新失败也不丢掉变更通知。订阅本身不读取目录。 */
export function useApplicationConfigurationChanges(onChanged:()=>void){
 const api=useContext(Context),current=useRef(onChanged);current.current=onChanged
 useEffect(()=>{if(!api)return;let last=api.getSnapshot().lastChange;return api.subscribe(()=>{const next=api.getSnapshot().lastChange;if(next!==last){last=next;if(next)current.current()}})},[api])
}
export type ApplicationPresetSource={loadId:string;itemInstanceId:string;rolesKey:string}
type PreparedPresets={source:ApplicationPresetSource;directory:ApplicationPresetDirectory}
export function ApplicationAccessPanel({definition,source,initialOpen=false,presetSource}:{definition:ApplicationDefinition;source?:ApplicationAdoptionResource;initialOpen?:boolean;presetSource?:ApplicationPresetSource}){
 const api=useContext(Context),[open,setOpen]=useState(initialOpen),{locale}=useI18n(),zh=locale.startsWith('zh')
 if(!api)return null
 const props={api,definition,presetSource}
 return <div>{!open?<button type="button" onClick={()=>setOpen(true)}>{zh?'配置连接与调用身份':'Configure connections and identities'}</button>:source?<ApplicationSourceInstall source={source}>{libraryEntryId=><Panel {...props} libraryEntryId={libraryEntryId}/>}</ApplicationSourceInstall>:<Panel {...props}/>}</div>
}
function ConnectionNameEditor({api,connection,disabled,run}:{api:ApplicationAccessApi;connection:ApplicationConnection;disabled:boolean;run:(action:()=>Promise<unknown>)=>Promise<void>}){
 const {locale}=useI18n(),zh=locale.startsWith('zh'),[draft,setDraft]=useState<{name:string;version:number}|null>(null)
 return <fieldset disabled={disabled}><legend>{zh?'连接显示名称':'Connection display name'}</legend><label>{zh?'显示名称':'Display name'}<input value={draft?.name??connection.name} onChange={event=>{const name=event.target.value;setDraft(previous=>({name,version:previous?.version??connection.version}))}}/></label><button type="button" disabled={!draft?.name.trim()||draft.name.trim()===connection.name} onClick={()=>void run(async()=>{
  if(!draft)return
  await api.change('applications/connection',{id:connection.id,expectedVersion:draft.version,libraryEntryId:connection.libraryEntryId,name:draft.name.trim(),environment:connection.environment,baseUrl:connection.baseUrl,network:connection.network,...(connection.tls?{tls:connection.tls}:{}),...(connection.proxy?{proxy:connection.proxy}:{}),...(connection.oauth?{oauth:connection.oauth}:{}),state:connection.state})
  setDraft(null)
 })}>{zh?'保存名称':'Save name'}</button>{draft&&<button type="button" onClick={()=>setDraft(null)}>{zh?'取消编辑':'Cancel edit'}</button>}</fieldset>
}
function Panel({api,definition,libraryEntryId,presetSource}:{api:ApplicationAccessApi;definition:ApplicationDefinition;libraryEntryId?:string;presetSource:ApplicationPresetSource|undefined}){
 const {locale}=useI18n(),c=(zh:string,en:string)=>locale.startsWith('zh')?zh:en,state=useSyncExternalStore(api.subscribe,api.getSnapshot,api.getSnapshot)
 const [connectionId,setConnectionId]=useState(''),[name,setName]=useState(''),[environment,setEnvironment]=useState(''),[baseUrl,setBaseUrl]=useState(''),[network,setNetwork]=useState<'public'|'private'>('public'),[error,setError]=useState<unknown>(),[notice,setNotice]=useState('')
 const [caBundle,setCaBundle]=useState('')
 const [proxyEnabled,setProxyEnabled]=useState(false),[proxyUrl,setProxyUrl]=useState(''),[proxyNetwork,setProxyNetwork]=useState<'public'|'private'>('private'),[proxyCa,setProxyCa]=useState('')
 const [proxyAuthentication,setProxyAuthentication]=useState(false),[proxyUsername,setProxyUsername]=useState('')
 const [proxyPassword,setProxyPassword]=useState(''),[proxyAccountConfirmed,setProxyAccountConfirmed]=useState(false)
 const [oauth,setOAuth]=useState(emptyApplicationOAuthDraft)
 const [discoveringOAuth,setDiscoveringOAuth]=useState(false)
 const [presets,setPresets]=useState<PreparedPresets>(),[presetError,setPresetError]=useState<unknown>(),[presetRevision,setPresetRevision]=useState(0)
 useEffect(()=>{void api.refresh().catch(()=>{})},[api])
 useEffect(()=>{
  setPresets(undefined);setPresetError(undefined)
  if(!presetSource?.rolesKey)return
  let live=true
  void api.packagePresets(presetSource.loadId,presetSource.itemInstanceId).then(directory=>{
   if(directory.definitionHash!==applicationDefinitionHash(definition))throw new WorkError('teloa/version-conflict','应用已变化，请重新读取团队应用。')
   if(live)setPresets({source:presetSource,directory})
  }).catch(error=>{if(live)setPresetError(error)})
  return()=>{live=false}
 },[api,definition,presetSource?.loadId,presetSource?.itemInstanceId,presetSource?.rolesKey,presetRevision])
 const entry=libraryEntryId?{id:libraryEntryId}:state.installed?.find(row=>row.identity?.namespace===definition.identity.namespace&&row.identity.name===definition.identity.name&&row.version===definition.version)
 const connections=state.value?.connections.filter(row=>row.libraryEntryId===entry?.id)??[],connection=connections.find(row=>row.id===connectionId),local=definition.capabilities.kind==='mcp'&&definition.capabilities.transport==='stdio',disabled=state.saving||state.pending||state.loading||discoveringOAuth||!state.value||local&&state.executorLoading
 const supported=applicationAuthenticationSupported(definition)
 const oauthFieldsMissing=definition.authentication.kind==='oauth2'&&(!oauth.tokenEndpoint.trim()||oauth.grant==='authorization_code'&&[oauth.issuer,oauth.authorizationEndpoint,oauth.accountEndpoint,oauth.clientId,oauth.subjectField].some(value=>!value.trim()))
 useEffect(()=>{if(state.lastChange?.endpoint==='applications/connection'){const row=state.lastChange.value as ApplicationConnection;if(row.libraryEntryId===entry?.id)setConnectionId(row.id)}},[state.lastChange,entry?.id])
 const run=async(action:()=>Promise<unknown>)=>{setError(undefined);setNotice('');try{await action();setNotice(c('配置已保存。','Configuration saved.'))}catch(error){setError(error)}}
 const clearProxyPassword=()=>{setProxyPassword('');setProxyAccountConfirmed(false)}
 const draftProxy=()=>proxyEnabled?readApplicationProxy({url:proxyUrl.trim(),network:proxyNetwork,...(proxyAuthentication?{authentication:{kind:'basic',username:proxyUsername.trim()}}:{}),...(proxyCa.trim()?{tls:readApplicationTls({caBundle:proxyCa})}:{})}):undefined
 const discoverOAuth=async()=>{
  if(discoveringOAuth)return
  const draft=oauth
  setDiscoveringOAuth(true);setError(undefined);setNotice('')
  try{
   const proxy=draftProxy()
   const metadata=await api.oauthMetadata({
    issuer:draft.issuer.trim(),grant:draft.grant,network:draft.network,
    ...(draft.caBundle.trim()?{tls:readApplicationTls({caBundle:draft.caBundle})}:{}),
    ...(proxy?{proxy}:{}),
    ...(proxy?.authentication&&proxyPassword?{proxyPassword}:{}),
   })
   const clientAuthentication=metadata.clientAuthentications.includes(draft.clientAuthentication)
    ?draft.clientAuthentication:metadata.clientAuthentications[0]!
   setOAuth(value=>value===draft?{
    ...value,clientAuthentication,
    tokenEndpoint:metadata.tokenEndpoint,
    authorizationEndpoint:metadata.authorizationEndpoint??value.authorizationEndpoint,
    accountEndpoint:metadata.accountEndpoint??value.accountEndpoint,
   }:value)
   setNotice(c('已读取授权服务器端点。','Authorization server endpoints loaded.'))
  }catch(error){setError(error)}finally{setDiscoveringOAuth(false)}
 }
 return <section className={css.panel} aria-label={c('应用连接与身份','Application connections and identities')}>
  <header><h4>{c('连接与调用身份','Connections and identities')}</h4><button type="button" disabled={state.loading||state.saving} onClick={()=>void api.refresh(true).catch(()=>{})}>{c('刷新配置','Refresh configuration')}</button></header>
  <p>{c('绑定账号与授权操作分别保存。多名员工可以共用账号，每位员工的操作权限仍独立生效。','Identity bindings and operation permissions are saved separately. Employees may share an account while keeping individual permissions.')}</p>
  {!!(error||state.error)&&<p role="alert">{localizeWorkError(locale,error??state.error)}</p>}
  {!!presetError&&<div role="alert"><p>{c('包内授权预设读取失败。','Could not read package permission presets.')} {localizeWorkError(locale,presetError)}</p><button type="button" onClick={()=>setPresetRevision(value=>value+1)}>{c('重读授权预设','Reload permission presets')}</button></div>}
  {state.pending&&<div className={css.actions}><p>{c('上次保存结果尚未核对。密钥仅临时保存在当前页面内存中。','The previous save is unconfirmed. Credentials remain only in this page’s memory.')}</p><button type="button" disabled={state.saving} onClick={()=>void run(api.retry)}>{c('核对原请求','Retry original request')}</button><button type="button" disabled={state.saving} onClick={()=>{api.discard();void api.refresh(true).catch(()=>{})}}>{c('清除待核对请求并刷新','Clear pending request and refresh')}</button></div>}
  {!state.value&&<p role="status">{c('正在读取配置…','Reading configuration…')}</p>}
  {state.value&&!entry&&<p>{c('请先将此版本应用安装到个人资源库，再配置连接。','Install this application version in your library before configuring a connection.')}</p>}
  {!supported&&<p>{c('此接入方式的运行适配仍未完成，当前可以查看和安装定义。','Runtime support for this connection type is not available yet. The definition can be viewed and installed.')}</p>}
  {entry&&supported&&<>
   {local&&<ApplicationProgramPanel api={api} definition={definition} connection={connection} run={run}/>}
   <label>{c('应用连接','Application connection')}<select aria-label={c('应用连接','Application connection')} value={connectionId} disabled={disabled} onChange={event=>{setConnectionId(event.target.value);clearProxyPassword()}}><option value="">{c('新建连接','New connection')}</option>{connections.map(row=><option key={row.id} value={row.id}>{row.name} · {row.environment}{row.state==='disabled'?c('（已停用）',' (disabled)'):''}</option>)}</select></label>
   {!connection?<fieldset disabled={disabled}>
    <legend>{c('新建连接','New connection')}</legend>
    <label>{c('连接名称','Connection name')}<input value={name} onChange={event=>setName(event.target.value)}/></label>
    <label>{c('环境名称（例如生产、测试）','Environment (for example production or test)')}<input value={environment} onChange={event=>setEnvironment(event.target.value)}/></label>
    <label>{c('服务基础地址','Service base URL')}<input type="url" placeholder="https://logs.example.com:8089" value={baseUrl} onChange={event=>setBaseUrl(event.target.value)}/></label>
    <label>{c('网络范围','Network scope')}<select aria-label={c('网络范围','Network scope')} value={network} onChange={event=>setNetwork(event.target.value as 'public'|'private')}><option value="public">{c('公网 HTTPS','Public HTTPS')}</option><option value="private">{c('指定内网服务（HTTP / HTTPS）','Specified private service (HTTP / HTTPS)')}</option></select></label>
    <details><summary>{c('自定义 HTTPS 信任证书（可选）','Custom HTTPS trust certificates (optional)')}</summary>
     <p className={css.muted}>{c('企业内网或自签名服务可添加公开证书，仅对此连接生效。仍检查主机名和有效期。留空使用默认信任证书；请勿粘贴私钥。','Add public certificates for internal or self-signed services. They apply only to this connection; hostname and expiry checks remain enabled. Leave blank to use default trust. Do not paste private keys.')}</p>
     <label>{c('附加信任证书（PEM）','Additional trust certificates (PEM)')}<textarea aria-label={c('附加信任证书（PEM）','Additional trust certificates (PEM)')} rows={5} spellCheck={false} value={caBundle} onChange={event=>setCaBundle(event.target.value)}/></label>
    </details>
    <details><summary>{c('代理（可选）','Proxy (optional)')}</summary>
     <label className={css.check}><input type="checkbox" checked={proxyEnabled} onChange={event=>{setProxyEnabled(event.target.checked);clearProxyPassword()}}/>{c('通过代理连接','Connect through a proxy')}</label>
     {proxyEnabled&&<>
      <p className={css.muted}>{c('支持 HTTP／HTTPS CONNECT 代理及用户名／密码认证。仅对此连接生效，代理不可用时不会改为直连。请勿在地址中填写账号或密码。','Supports HTTP/HTTPS CONNECT proxies and username/password authentication. Applies only to this connection and never falls back to a direct connection. Do not include credentials in the address.')}</p>
      <label>{c('代理地址','Proxy URL')}<input type="url" placeholder="http://127.0.0.1:7890" value={proxyUrl} onChange={event=>{setProxyUrl(event.target.value);clearProxyPassword()}}/></label>
      <label>{c('代理网络范围','Proxy network scope')}<select aria-label={c('代理网络范围','Proxy network scope')} value={proxyNetwork} onChange={event=>{setProxyNetwork(event.target.value as 'public'|'private');clearProxyPassword()}}><option value="private">{c('指定内网代理（HTTP / HTTPS）','Specified private proxy (HTTP / HTTPS)')}</option><option value="public">{c('公网 HTTPS 代理','Public HTTPS proxy')}</option></select></label>
      <label>{c('代理附加信任证书（PEM，可选）','Proxy trust certificates (PEM, optional)')}<textarea aria-label={c('代理附加信任证书（PEM，可选）','Proxy trust certificates (PEM, optional)')} rows={4} spellCheck={false} value={proxyCa} onChange={event=>{setProxyCa(event.target.value);clearProxyPassword()}}/></label>
      <p className={css.muted}>{c('仅用于 HTTPS 代理；服务本身的证书请在上方单独配置。','For HTTPS proxies only; configure service certificates separately above.')}</p>
      <label className={css.check}><input type="checkbox" checked={proxyAuthentication} onChange={event=>{setProxyAuthentication(event.target.checked);clearProxyPassword()}}/>{c('代理需要用户名和密码','Proxy requires a username and password')}</label>
      {proxyAuthentication&&<><label>{c('代理用户名','Proxy username')}<input value={proxyUsername} autoComplete="off" onChange={event=>{setProxyUsername(event.target.value);clearProxyPassword()}}/></label>{definition.authentication.kind==='oauth2'?<>
       <label>{c('代理密码','Proxy password')}<input type="password" autoComplete="new-password" value={proxyPassword} onChange={event=>{setProxyPassword(event.target.value);setProxyAccountConfirmed(false)}}/></label>
       {proxyPassword&&<label className={css.check}><input type="checkbox" checked={proxyAccountConfirmed} onChange={event=>setProxyAccountConfirmed(event.target.checked)}/>{c('我已核对代理账号和密码','I have verified the proxy account and password')}</label>}
       <p className={css.muted}>{c('发现授权服务器时使用此代理。填写的密码可随新连接一并保存。','Authorization discovery uses this proxy. You can save the password with the new connection.')}</p>
      </>:<p className={css.muted}>{c('先保存连接，再在专用入口填写代理密码。','Save the connection, then enter the proxy password in its dedicated form.')}</p>}</>}
     </>}
    </details>
    {definition.authentication.kind==='oauth2'&&<ApplicationOAuthEditor value={oauth} onChange={setOAuth} scopes={definition.authentication.scopes} readRedirect={api.oauthRedirect} discover={()=>void discoverOAuth()}/>}
    <button type="button" disabled={!name.trim()||!environment.trim()||!baseUrl.trim()||oauthFieldsMissing||proxyEnabled&&(!proxyUrl.trim()||proxyAuthentication&&!proxyUsername.trim())} onClick={()=>void run(async()=>{
     const proxy=draftProxy(),oauthConfiguration=definition.authentication.kind==='oauth2'?applicationOAuthConfiguration(oauth):undefined
     const initialProxy=oauthConfiguration&&proxy?.authentication&&proxyPassword?{material:{username:proxy.authentication.username,password:proxyPassword},proxyAccountConfirmed}:undefined
     const tls=caBundle.trim()?readApplicationTls({caBundle}):undefined
     clearProxyPassword()
     const result=await api.change('applications/connection',{expectedVersion:0,libraryEntryId:entry.id,name:name.trim(),environment:environment.trim(),baseUrl:baseUrl.trim(),network,...(oauthConfiguration?{oauth:oauthConfiguration}:{}),...(tls?{tls}:{}),...(proxy?{proxy}:{}),...initialProxy,state:'active'}) as ApplicationConnection
     setConnectionId(result.id);setName('');setEnvironment('');setBaseUrl('');setCaBundle('');setProxyEnabled(false);setProxyUrl('');setProxyCa('');setProxyAuthentication(false);setProxyUsername('');setOAuth(emptyApplicationOAuthDraft)
    })}>{c('保存连接','Save connection')}</button>
   </fieldset>:<>
    <p>{connection.baseUrl} · {connection.environment}</p><p className={css.muted}>{c('这是已配置的连接；保存配置不代表已经通过上游认证。更换地址、环境、代理或信任证书需要新建连接。','This connection is configured; saving it does not verify upstream authentication. Create a new connection to change its address, environment, proxy or trust certificates.')}</p>
    {connection.tls&&<p>{c(`已添加 ${applicationTlsCertificates(connection.tls).length} 张信任证书，仅对此连接生效。`,`Added ${applicationTlsCertificates(connection.tls).length} trust certificates for this connection only.`)}</p>}
    {connection.proxy&&<p>{c('指定代理：','Configured proxy: ')}{connection.proxy.url}{connection.proxy.tls&&c(`（${applicationTlsCertificates(connection.proxy.tls).length} 张附加信任证书）`,` (${applicationTlsCertificates(connection.proxy.tls).length} additional trust certificates)`)}</p>}
    {connection.oauth&&<p>{c('OAuth 令牌服务：','OAuth token service: ')}{connection.oauth.tokenEndpoint}</p>}
    {connection.proxy?.authentication&&<ApplicationProxyCredentialEditor key={connection.id+':proxy'} api={api} connection={connection} credential={state.value?.proxyCredentials?.find(row=>row.connectionId===connection.id)} disabled={disabled} run={run}/>}
    <ConnectionNameEditor key={connection.id+':name'} api={api} connection={connection} disabled={disabled} run={run}/>
    <button type="button" disabled={disabled} onClick={()=>void run(()=>{const {definition:_definition,authorizationVersion:_authorizationVersion,version,id,...rest}=connection;return api.change('applications/connection',{...rest,id,expectedVersion:version,state:connection.state==='active'?'disabled':'active'})})}>{connection.state==='active'?c('停用连接（后续调用立即停止）','Disable connection (stop further calls)'):c('重新启用连接','Enable connection')}</button>
    <CredentialPanel key={connection.id+':credentials'} api={api} connection={connection} run={run}/>
    <BindingPanel key={connection.id+':bindings'} api={api} connection={connection} run={run} presets={presets}/>
   </>}
  </>}
  {notice&&<p role="status">{notice}</p>}
 </section>
}
type Runner=(action:()=>Promise<unknown>)=>Promise<void>
function CredentialPanel({api,connection,run}:{api:ApplicationAccessApi;connection:ApplicationConnection;run:Runner}){
 const state=useSyncExternalStore(api.subscribe,api.getSnapshot,api.getSnapshot),{locale}=useI18n(),c=(zh:string,en:string)=>locale.startsWith('zh')?zh:en
 const [id,setId]=useState(''),[name,setName]=useState(''),[account,setAccount]=useState(''),[token,setToken]=useState(''),[username,setUsername]=useState(''),[password,setPassword]=useState(''),[confirmed,setConfirmed]=useState(false)
 const credentials=state.value?.credentials.filter(row=>row.connectionId===connection.id)??[],selected=credentials.find(row=>row.id===id),users=state.value?.bindings.filter(row=>row.credentialId===id&&row.state==='active')??[],auth=connection.definition.authentication.kind,disabled=state.saving||state.pending||state.loading
 useEffect(()=>{setToken('');setUsername('');setPassword('');setConfirmed(false);setName(selected?.name??'');setAccount(selected?.upstreamSubject??'')},[id,selected?.version])
 useEffect(()=>{if(state.lastChange?.endpoint==='applications/credential'){const row=state.lastChange.value as ApplicationCredential;if(row.connectionId===connection.id)setId(row.id)}},[state.lastChange,connection.id])
 if(auth==='none')return <p>{c('此应用无需密钥。仍需为本人或员工建立连接绑定并授权操作。','This application needs no credential. A connection binding and operation permission are still required.')}</p>
 const signed=usesApplicationHttpSignatures(connection.definition.authentication)
 const userLogin=connection.oauth?.grant==='authorization_code'
 const change=(action:'confirm'|'revoke')=>{if(!selected)return;void run(()=>api.change('applications/credential',{id:selected.id,expectedVersion:selected.version,connectionId:connection.id,name:selected.name,upstreamSubject:selected.upstreamSubject,action}))}
 return <fieldset disabled={disabled}><legend>{c('账号与密钥','Accounts and credentials')}</legend>
  <label>{c('调用身份','Calling identity')}<select value={id} onChange={event=>setId(event.target.value)}><option value="">{c('新建调用身份','New calling identity')}</option>{credentials.map(row=><option value={row.id} key={row.id}>{row.name} · {row.upstreamSubject} · {row.state==='confirmed'?c('已核验','Confirmed'):row.state==='pending'?c('待核验','Pending verification'):c('已停用','Revoked')}</option>)}</select></label>
  {selected&&<><p>{userLogin?c('重新登录时会核验原账号。','Sign-in verifies the original account.'):c('密钥不回显。下方填写新密钥会替换当前材料。','Stored credentials are never returned. Entering a new credential rotates the material.')}</p><p>{c('受影响的有效绑定：','Active bindings affected: ')}{users.map(row=>row.subject.kind==='owner'?c('本人','Me'):state.roles?.find(role=>role.id===('id'in row.subject?row.subject.id:''))?.name??applicationSubjectKey(row.subject)).join('、')||c('暂无','None')}</p>{!userLogin&&selected.state==='pending'&&<button type="button" onClick={()=>change('confirm')}>{c('我已确认此版本仍属于该账号','I have verified this version belongs to the same account')}</button>}{selected.state!=='revoked'&&<button type="button" onClick={()=>change('revoke')}>{c('停用此身份及上述绑定的调用','Revoke this identity for the bindings listed above')}</button>}</>}
  <label>{c('身份名称','Identity name')}<input autoComplete="off" value={name} onChange={event=>setName(event.target.value)}/></label>
  {userLogin?<ApplicationOAuthLoginFields api={api} connection={connection} selected={selected} name={name} onSaved={setId}/>:<>
  <label>{auth==='oauth2'?'OAuth Client ID':signed?c('签名密钥标识','Signing key ID'):c('上游账号标识','Upstream account identifier')}<input autoComplete="off" value={account} disabled={!!selected} onChange={event=>setAccount(event.target.value)}/></label>
  {auth==='basic'?<><label>{selected?c('原登录名（更换登录名请新建身份）','Current username (create an identity to change it)'):c('登录名','Username')}<input autoComplete="off" value={username} onChange={event=>setUsername(event.target.value)}/></label><label>{c('新密码','New password')}<input type="password" autoComplete="new-password" value={password} onChange={event=>setPassword(event.target.value)}/></label></>:<label>{auth==='oauth2'?c('客户端密钥','Client secret'):signed?c('签名密钥（Base64）','Signing key (Base64)'):c('新密钥','New API key')}<input type="password" autoComplete="new-password" value={token} onChange={event=>setToken(event.target.value)}/></label>}
  <label className={css.check}><input type="checkbox" checked={confirmed} onChange={event=>setConfirmed(event.target.checked)}/>{c('我已核对，新密钥属于上方账号。此项记录人工确认，平台尚未自动验证账号。','I have checked that this credential belongs to the account above. This records my confirmation; the platform has not automatically verified it.')}</label>
  <button type="button" disabled={!name.trim()||!account.trim()||(auth==='basic'?!username||!password:!token)} onClick={()=>void run(async()=>{const material=auth==='basic'?{username,password}:auth==='bearer'?{token}:auth==='oauth2'?{clientSecret:token}:{key:token};setToken('');setUsername('');setPassword('');const result=await api.change('applications/credential',{...(selected?{id:selected.id}:{}),expectedVersion:selected?.version??0,connectionId:connection.id,name:name.trim(),upstreamSubject:account.trim(),action:'replace',accountConfirmed:confirmed,material}) as ApplicationCredential;setId(result.id)})}>{selected?c('轮换密钥','Rotate credential'):c('保存调用身份','Save calling identity')}</button>
  </>}
 </fieldset>
}
function BindingPanel({api,connection,run,presets}:{api:ApplicationAccessApi;connection:ApplicationConnection;run:Runner;presets:PreparedPresets|undefined}){
 const state=useSyncExternalStore(api.subscribe,api.getSnapshot,api.getSnapshot),{locale}=useI18n(),c=(zh:string,en:string)=>locale.startsWith('zh')?zh:en,[subjectId,setSubjectId]=useState('owner'),[credentialId,setCredentialId]=useState('')
 const subject:ApplicationSubject=subjectId==='owner'?{kind:'owner'}:{kind:'employee',id:subjectId},key=applicationSubjectKey(subject),binding=state.value?.bindings.find(row=>row.connectionId===connection.id&&applicationSubjectKey(row.subject)===key),credentials=state.value?.credentials.filter(row=>row.connectionId===connection.id&&row.state==='confirmed')??[],role=state.roles?.find(row=>row.id===subjectId),canBind=subject.kind==='owner'||role?.kind==='employee'&&role.state==='paused',disabled=state.saving||state.pending||state.executorLoading
 const preset=presets?.directory.items.find(item=>item.roleId===subjectId)
 useEffect(()=>{setCredentialId(binding?.credentialId??'')},[subjectId,binding?.version])
 const save=(status:'active'|'revoked')=>run(()=>api.change('applications/binding',{expectedVersion:binding?.version??0,subject,connectionId:connection.id,credentialId:connection.definition.authentication.kind==='none'?null:credentialId||null,state:status}))
 return <fieldset disabled={disabled}><legend>{c('身份绑定与操作授权','Identity bindings and operation permissions')}</legend>
  <label>{c('使用主体','Calling subject')}<select aria-label={c("使用主体","Calling subject")} value={subjectId} onChange={event=>setSubjectId(event.target.value)}><option value="owner">{c('本人','Me')}</option>{state.roles?.filter(row=>row.kind==='employee').map(row=><option value={row.id} key={row.id}>{row.name}{row.state==='paused'?c('（已暂停）',' (paused)'):c('（在岗）',' (active)')}</option>)}</select></label>
  {subject.kind==='employee'&&<ConnectionSelection api={api} connection={connection} roleId={subject.id} run={run}/>}
  {subject.kind==='owner'&&<p>{c('本人普通对话使用这里绑定的账号和已选操作。每轮工作固定连接；修改授权、账号或默认连接后，请发起新的工作。员工使用各自的绑定。','Ordinary personal chats use this account and the selected operations. Connections stay fixed for each instruction; start new work after changing permissions, accounts, or defaults. Employees use their own bindings.')}</p>}
  {!canBind&&<p>{c('请先暂停该员工，再修改身份绑定或授权。撤销现有绑定可以立即进行。','Pause this employee before changing identity bindings or grants. Existing bindings can be revoked immediately.')}</p>}
  {preset&&(binding?.state!=='active'||preset.credentialSlot)&&<p>{preset.credentialSlot&&<>{c('凭据槽位','Credential slot')} <code>{preset.credentialSlot}</code> </>}{binding?.state!=='active'&&c('采用包内预设前，请为该员工保存连接绑定。','Save this employee’s connection binding before adopting the package preset.')}</p>}
  {connection.definition.authentication.kind!=='none'&&<label>{c('采用账号','Account to use')}<select aria-label={c("采用账号","Account to use")} value={credentialId} onChange={event=>setCredentialId(event.target.value)}><option value="">{c('请选择已核验身份','Choose a confirmed identity')}</option>{credentials.map(row=><option value={row.id} key={row.id}>{row.name} · {row.upstreamSubject}</option>)}</select></label>}
  <div className={css.actions}><button type="button" disabled={!canBind||connection.definition.authentication.kind!=='none'&&!credentialId||binding?.state==='active'&&binding.credentialId===(credentialId||null)} onClick={()=>void save('active')}>{c('保存身份绑定','Save identity binding')}</button>{binding?.state==='active'&&<button type="button" onClick={()=>void save('revoked')}>{c('撤销此主体的绑定','Revoke this subject’s binding')}</button>}</div>
  <p>{c('保存绑定不会授予任何操作。','Saving a binding does not grant any operation.')}</p>
  {binding?.state==='active'&&<Permissions key={key} api={api} connection={connection} subject={subject} editable={canBind} run={run} presets={presets} bindingEdited={credentialId!==(binding.credentialId??'')}/>}
 </fieldset>
}
function Permissions({api,connection,subject,editable,run,presets,bindingEdited}:{api:ApplicationAccessApi;connection:ApplicationConnection;subject:ApplicationSubject;editable:boolean;run:Runner;presets:PreparedPresets|undefined;bindingEdited:boolean}){
 const state=useSyncExternalStore(api.subscribe,api.getSnapshot,api.getSnapshot),{locale}=useI18n(),c=(zh:string,en:string)=>locale.startsWith('zh')?zh:en
 const changedGrant=state.lastChange?.endpoint==='role-tools/change'||state.lastChange?.endpoint==='applications/presets/adopt'?state.lastChange.value as {roleId:string;roleVersion:number}:undefined,changedVersion=subject.kind==='employee'&&changedGrant?.roleId===subject.id?changedGrant?.roleVersion:undefined
 const [baseline,setBaseline]=useState<Awaited<ReturnType<ApplicationAccessApi['rolePermissions']>>>(),[selected,storeSelected]=useState<ApplicationOperationGrant[]>(),[ownerVersion,setOwnerVersion]=useState<number>(),[error,setError]=useState<unknown>(),[revision,setRevision]=useState(0),[visible,setVisible]=useState(50)
 const setSelected=(value:ApplicationOperationGrant[]|undefined)=>{if(selected===undefined||value===undefined)setOwnerVersion(value===undefined?undefined:state.value?.ownerPermissionVersion);storeSelected(value)}
 useEffect(()=>{let live=true;setBaseline(undefined);setSelected(undefined);setError(undefined);if(subject.kind==='employee')void api.rolePermissions(subject.id).then(value=>{if(live)setBaseline(value)}).catch(error=>{if(live)setError(error)});return()=>{live=false}},[api,applicationSubjectKey(subject),revision,changedVersion])
 const binding=state.value?.bindings.find(row=>row.connectionId===connection.id&&applicationSubjectKey(row.subject)===applicationSubjectKey(subject)),credential=state.value?.credentials.find(row=>row.id===binding?.credentialId),savedCatalog=state.value?.catalogs.find(row=>row.bindingId===binding?.id),isMcp=connection.definition.capabilities.kind==='mcp'
 const proxyCredential=state.value?.proxyCredentials?.find(row=>row.connectionId===connection.id),proxyReady=!connection.proxy?.authentication||proxyCredential?.state==='confirmed'
 const local=isMcp&&connection.definition.capabilities.kind==='mcp'&&connection.definition.capabilities.transport==='stdio',programPermission=state.value?.programPermissions?.find(row=>row.connectionId===connection.id),programReady=!local||programPermission?.state==='granted'&&programPermission.digest===applicationProgramDigest(connection),credentialReady=connection.definition.authentication.kind==='none'||credential?.state==='confirmed'
 const currentCatalog=programReady&&connection.state==='active'&&credentialReady&&proxyReady&&savedCatalog?.proxyMaterialRevision===(connection.proxy?.authentication?proxyCredential?.materialRevision:undefined)&&savedCatalog?.connectionVersion===applicationConnectionAuthorizationVersion(connection)&&savedCatalog.bindingVersion===binding?.version&&savedCatalog.credentialId===(credential?.id??null)&&savedCatalog.materialRevision===(credential?.materialRevision??null)&&savedCatalog.authorizationVersion===(credential?.authorizationVersion??null)?savedCatalog:undefined,catalog=currentCatalog?.state==='ready'?currentCatalog:undefined
 const current=subject.kind==='owner'?state.value?.ownerPermissions??[]:baseline?.grant?.state==='active'?applicationOperationGrants(baseline.grant.rules):[],chosen=selected??current.filter(row=>row.connectionId===connection.id),disabled=state.saving||state.pending||!editable||subject.kind==='employee'&&!baseline
 const ops=connection.definition.capabilities.kind==='http'?connection.definition.capabilities.operations.map(op=>({...op,tool:undefined})):catalog?.tools.filter(tool=>tool.available).map(tool=>({id:tool.name,title:tool.title??tool.name,description:tool.description??'',effect:tool.annotations?.readOnlyHint===true?'read':'write',tool}))??[]
 const availableOperations=new Set(ops.map(op=>op.id)),withdrawn=catalog?chosen.filter(grant=>!availableOperations.has(grant.operation)):[]
 const matches=(grant:ApplicationOperationGrant,op:typeof ops[number])=>grant.operation===op.id&&grant.toolHash===op.tool?.hash&&grant.toolRevision===op.tool?.revision
 const toggle=(op:typeof ops[number],enabled:boolean)=>{const rest=chosen.filter(row=>row.operation!==op.id);setSelected(enabled?[...rest,{application:applicationKey(connection.definition),connectionId:connection.id,operation:op.id,parameterLimits:'{}',confirmation:'always',...(op.tool?{toolHash:op.tool.hash,toolRevision:op.tool.revision}:{})}]:rest)}
 const update=(operation:string,patch:Partial<ApplicationOperationGrant>)=>setSelected(chosen.map(row=>row.operation===operation?{...row,...patch}:row))
 const preferred=state.value?.defaults.find(row=>row.application===applicationKey(connection.definition)&&applicationSubjectKey(row.subject)===applicationSubjectKey(subject))
 const connectionSelected=subject.kind!=='employee'||(state.value?.selections?.find(s=>s.roleId===subject.id)?.connectionIds.includes(connection.id)??true)
 const grantCount=current.filter(row=>row.connectionId!==connection.id).length+chosen.length
 const http=chosen.find(row=>row.httpScope!==undefined),httpInvalid=http?.httpScope!==undefined&&!applicationHttpScopeReady(http.httpScope)
 const ownerConflict=subject.kind==='owner'&&selected!==undefined&&ownerVersion!==state.value?.ownerPermissionVersion
 const preset=subject.kind==='employee'?presets?.directory.items.find(item=>item.roleId===subject.id):undefined
 const existingPresetOperations=new Set(current.filter(grant=>grant.connectionId===connection.id).map(grant=>grant.operation))
 const pendingPreset=preset?.operations.filter(op=>!existingPresetOperations.has(op.operation))??[]
 const offeredPreset=pendingPreset.flatMap(op=>{
  const candidate=ops.find(value=>value.id===op.operation&&value.tool?.execution?.taskSupport!=='required')
  const restricted=op.operation===applicationRestrictedHttpOperation&&connection.definition.capabilities.kind==='http'&&connection.definition.capabilities.restrictedHttp
  if(!candidate&&!restricted)return []
  return [applicationPresetOperationGrant(op,{application:applicationKey(connection.definition),connectionId:connection.id,operation:op.operation,parameterLimits:'{}',confirmation:'always',...(candidate?.tool?{toolHash:candidate.tool.hash,toolRevision:candidate.tool.revision}:{}),...(restricted?{httpScope:'{"rules":[]}'}:{})})]
 })
 return <><h4>{c('允许的命名操作','Allowed named operations')}</h4>{!!error&&<p role="alert">{localizeWorkError(locale,error)}</p>}
  {isMcp&&<div role="region" aria-label={c('MCP 工具目录','MCP tool catalog')} className={css.operation}>
   <p role="status">{!currentCatalog?c('尚未发现当前身份的工具目录。','The current identity’s tool catalog has not been discovered.'):currentCatalog.state==='refreshing'?c('工具目录正在刷新；暂不允许调用。','The tool catalog is refreshing; calls are paused.'):currentCatalog.state==='error'?c('工具发现失败；旧目录暂不可调用。','Tool discovery failed; the previous catalog cannot be used.'):ops.length?c(`已发现 ${ops.length} 个工具。新增工具需要单独授权。`,`${ops.length} tools discovered. New tools require explicit grants.`):c('发现成功：该身份没有可见工具。','Discovery succeeded: this identity has no visible tools.')}</p>
   {catalog&&<p>{c('协商协议版本：','Negotiated protocol version: ')}{catalog.protocolVersion}</p>}
   {(!credentialReady||!proxyReady)&&<p>{c('请先核验当前账号及所需代理账号，再发现工具。','Confirm the current account and any required proxy account before discovering tools.')}</p>}
   {local&&!programReady&&<p>{c('允许程序运行仅用于准备此连接，不会自动授权任何工具。','Allowing the program prepares this connection and does not grant any tools.')}</p>}
   <button type="button" disabled={state.saving||state.pending||state.loading||connection.state!=='active'||!credentialReady||!proxyReady||local&&(state.executorLoading||state.executor?.state!=='ready')} onClick={()=>void run(()=>api.discover(subject,connection.id,local&&!programReady))}>{local&&!programReady?c('允许程序并发现工具','Allow program and discover tools'):c('发现或刷新此身份的工具','Discover or refresh this identity’s tools')}</button>
  </div>}
  {preset&&presets&&<details className={css.operation}>
   <summary>{c('核对包内授权预设','Review package permission preset')}</summary>
   {credential&&<p>{c('当前绑定账号','Bound account')} <strong>{credential.name} · {credential.upstreamSubject}</strong></p>}
   {bindingEdited&&<p>{c('请先保存账号变更。','Save the account change first.')}</p>}
   <ul>{preset.operations.map(op=><li key={op.operation}>
    <code>{op.operation}</code> · {op.confirmation==='never'?c('按授权直接执行','Execute under the grant'):c('每次确认','Confirm each call')}
    {existingPresetOperations.has(op.operation)?<> · {c('保留已有授权','Keep existing grant')}</>:!offeredPreset.some(grant=>grant.operation===op.operation)?<> · {c('当前连接尚未提供','Unavailable on this connection')}</>:null}
    <pre className={css.schema}>{JSON.stringify(op.httpScope??op.parameterLimits??{},null,2)}</pre>
   </li>)}</ul>
   <button type="button" disabled={disabled||state.loading||selected!==undefined||bindingEdited||!credentialReady||!proxyReady||connection.state!=='active'||!offeredPreset.length||offeredPreset.length!==pendingPreset.length||grantCount+offeredPreset.length>128} onClick={()=>void run(async()=>{
    if(!baseline||!binding)return
    await api.change('applications/presets/adopt',{loadId:presets.source.loadId,itemInstanceId:presets.source.itemInstanceId,contentHash:presets.directory.contentHash,roleId:preset.roleId,expectedRoleVersion:baseline.roleVersion,connectionId:connection.id,reviewHash:applicationPresetReviewHash(connection,binding,credential??null,proxyCredential??null,offeredPreset)})
   })}>{c('采用预设并保存授权','Adopt preset and save permissions')}</button>
  </details>}
  {ops.slice(0,visible).map(op=>{const grant=chosen.find(row=>matches(row,op)),stale=chosen.some(row=>row.operation===op.id)&&!grant,unsupported=op.tool?.execution?.taskSupport==='required';return <div className={css.operation} key={op.id}><label className={css.check}><input type="checkbox" disabled={disabled||unsupported} checked={!!grant} onChange={event=>toggle(op,event.target.checked)}/><span>{op.title} · {op.effect==='read'?c('读取（作者标注）','Read (author declared)'):isMcp?c('读写未核验','Effects unverified'):c('写入','Write')} · {op.id}</span></label>{stale&&<p>{c('工具定义已变化，重新勾选才会采用当前版本。','The tool definition changed. Select it again to grant the current version.')}</p>}{unsupported&&<p>{c('此工具要求异步任务协议，当前尚不能授权。','This tool requires task-based execution, which is not yet supported.')}</p>}{op.tool&&<details><summary>{c('查看工具参数与返回结构','View tool input and output schemas')}</summary><p>{op.description}</p><pre className={css.schema}>{JSON.stringify({input:op.tool.inputSchema,output:op.tool.outputSchema},null,2)}</pre></details>}{grant&&<><label>{c('执行确认','Execution confirmation')}<select aria-label={c("执行确认","Execution confirmation")} disabled={disabled} value={grant.confirmation} onChange={event=>update(op.id,{confirmation:event.target.value as 'always'|'never'})}><option value="always">{c('每次确认','Confirm each call')}</option><option value="never">{c('按此授权直接执行（包括写入）','Execute under this grant (including writes)')}</option></select></label><label>{c('参数允许值（JSON；空对象表示不额外限制）','Allowed parameter values (JSON; an empty object adds no restriction)')}<textarea disabled={disabled} value={grant.parameterLimits} onChange={event=>update(op.id,{parameterLimits:event.target.value})}/></label></>}</div>})}
  {ops.length>visible&&<button type="button" onClick={()=>setVisible(value=>value+50)}>{c('显示更多工具','Show more tools')}</button>}
  {withdrawn.map(grant=><div key={grant.operation} className={css.operation}>
   <p>{c(`当前工具目录未提供 ${grant.operation}，原授权已失效。`,`${grant.operation} is absent from the current tool catalog. Its prior grant is inactive.`)}</p>
   <button type="button" disabled={disabled} onClick={()=>setSelected(chosen.filter(row=>row.operation!==grant.operation))}>{c(`移除 ${grant.operation} 的授权`,`Remove grant for ${grant.operation}`)}</button>
  </div>)}
  {connection.definition.capabilities.kind==='http'&&connection.definition.capabilities.restrictedHttp&&<div className={css.operation}>
   <label className={css.check}><input type="checkbox" disabled={disabled} checked={!!http} onChange={event=>setSelected(event.target.checked?[...chosen,{application:applicationKey(connection.definition),connectionId:connection.id,operation:applicationRestrictedHttpOperation,parameterLimits:'{}',httpScope:emptyApplicationHttpScope(),confirmation:'always'}]:chosen.filter(row=>row.httpScope===undefined))}/>{c('单独授权受限 HTTP','Grant restricted HTTP separately')}</label>
   <p>{c('已有命名操作权限不包含此能力。仅在需要直接请求接口时，明确配置请求范围。','Named-operation permissions do not include this capability. Configure explicit request scopes when direct HTTP requests are needed.')}</p>
   {http?.httpScope!==undefined&&<><ApplicationHttpScopeEditor disabled={disabled} value={http.httpScope} onChange={httpScope=>update(http.operation,{httpScope})}/><label>{c('受限 HTTP 执行确认','Restricted HTTP confirmation')}<select aria-label={c('受限 HTTP 执行确认','Restricted HTTP confirmation')} disabled={disabled} value={http.confirmation} onChange={event=>update(http.operation,{confirmation:event.target.value as 'always'|'never'})}><option value="always">{c('每次确认','Confirm each call')}</option><option value="never">{c('按此范围直接执行（包括写入）','Execute within this scope (including writes)')}</option></select></label></>}
  </div>}
  {isMcp&&chosen.some(grant=>!ops.some(op=>matches(grant,op)))&&<div><p>{c('部分原授权已不可用或需要复核，可先撤销当前连接的全部操作。','Some prior grants are unavailable or need review. You can revoke all operations for this connection.')}</p><button type="button" disabled={disabled} onClick={()=>setSelected([])}>{c('清除此连接的操作授权','Clear operation grants for this connection')}</button></div>}
  <p className={css.muted}>{c('参数限制按值精确匹配，不解析查询语句或替代上游账号权限。新增操作不会自动获得授权。','Parameter limits use exact values; they do not parse queries or replace upstream account permissions. New operations are never granted automatically.')}</p>
  {grantCount>128&&<p role="alert">{c('同一主体最多授权 128 个应用操作，请减少所选操作后保存。','One subject can have up to 128 application operations. Reduce the selection before saving.')}</p>}
  {ownerConflict&&<p role="alert">{c('编辑期间本人授权已变化，请重新读取后核对范围。','Your permissions changed during editing. Reload and review the scope.')}</p>}
  <button type="button" disabled={disabled||ownerConflict||httpInvalid||grantCount>128||JSON.stringify(chosen)===JSON.stringify(current.filter(row=>row.connectionId===connection.id))} onClick={()=>void run(async()=>{for(const grant of chosen)readApplicationOperationGrant(grant);await api.permissions(subject,connection.id,chosen,baseline,ownerVersion);setSelected(undefined);setRevision(value=>value+1)})}>{c('保存操作授权','Save operation permissions')}</button>
  {selected!==undefined&&<button type="button" disabled={disabled} onClick={()=>void run(async()=>{await api.refresh(true);setSelected(undefined);setRevision(value=>value+1)})}>{c('重新读取授权（放弃未保存修改）','Reload permissions (discard unsaved edits)')}</button>}
  <p>{c('当前默认连接：','Current default: ')}{state.value?.connections.find(row=>row.id===preferred?.connectionId)?.name??c('未设置（只有一个合法连接时自动使用）','Not set (use the sole allowed connection)')}</p>
  <button type="button" disabled={state.saving||state.pending||!connectionSelected||!current.some(row=>row.connectionId===connection.id)||preferred?.connectionId===connection.id} onClick={()=>void run(()=>api.change('applications/default',{expectedVersion:preferred?.version??0,subject,connectionId:connection.id}))}>{c('将此连接设为后续工作的默认目标','Use this connection by default for future work')}</button>
 </>
}

function ConnectionSelection({api,connection,roleId,run}:{api:ApplicationAccessApi;connection:ApplicationConnection;roleId:string;run:Runner}){
 const state=useSyncExternalStore(api.subscribe,api.getSnapshot,api.getSnapshot),{locale}=useI18n(),c=(zh:string,en:string)=>locale.startsWith('zh')?zh:en
 const selection=state.value?.selections?.find(s=>s.roleId===roleId),ids=selection?.connectionIds??[...new Set([...(state.value?.bindings.filter(b=>b.subject.kind==='employee'&&b.subject.id===roleId).map(b=>b.connectionId)??[]),...(state.value?.defaults.filter(d=>d.subject.kind==='employee'&&d.subject.id===roleId).map(d=>d.connectionId)??[])])],selected=ids.includes(connection.id)
 return <section aria-label={c('员工应用选择','Employee application selection')}><p>{selected?c('后续工作已选用此连接。','This connection is selected for future work.'):c('后续工作尚未选用此连接。','This connection is not selected for future work.')}</p><p>{c('选用不授予权限或绑定账号；取消选用会清除该连接的默认目标。已开始的工作保留原选择，需要立即停止使用时请撤销操作权限或身份绑定。','Selection does not grant permissions or bind an account. Removing a selection also removes its default target. Existing work keeps its original selection; revoke permissions or the account binding to stop further calls immediately.')}</p><button type="button" onClick={()=>void run(()=>api.change('applications/selections',{changes:[{roleId,expectedVersion:selection?.version??0,connectionIds:selected?ids.filter(id=>id!==connection.id):[...ids,connection.id]}]}))}>{selected?c('后续工作不再选用','Remove from future work'):c('为后续工作选用','Select for future work')}</button></section>
}
