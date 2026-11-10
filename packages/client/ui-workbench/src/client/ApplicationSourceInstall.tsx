import {useCallback,useEffect,useState,useSyncExternalStore,type ReactNode} from 'react'
import type {ApplicationAdoptionResource} from '@teloa/contract'
import type {MarketLibraryApi} from './market-library-api.js'
import {useMarketLibrary} from './MarketLibraryInstall.js'
import {useI18n} from './i18n/provider.js'
import {localizeWorkError} from './i18n/errors.js'

/** 只安装当前采用的固定模块；同一发行从其他包安装时复用已核验的资源库记录。 */
export function ApplicationSourceInstall({source,children}:{source:ApplicationAdoptionResource;children:(libraryEntryId:string)=>ReactNode}){
 const api=useMarketLibrary(),{locale}=useI18n()
 if(source.libraryEntryId)return children(source.libraryEntryId)
 if(!api)return <p>{locale.startsWith('zh')?'请先将此版本应用安装到个人资源库。':'Install this application version in your library first.'}</p>
 return <Installation key={source.contentId+':'+source.contentHash+':'+source.resourceId} api={api} source={source}>{children}</Installation>
}
function Installation({api,source,children}:{api:MarketLibraryApi;source:ApplicationAdoptionResource;children:(libraryEntryId:string)=>ReactNode}){
 const {locale}=useI18n(),c=(zh:string,en:string)=>locale.startsWith('zh')?zh:en
 const target={contentId:source.contentId,contentHash:source.contentHash}
 const snapshot=useCallback(()=>api.getSnapshot(target),[api,source.contentId,source.contentHash])
 const state=useSyncExternalStore(api.subscribe,snapshot,snapshot),status=useSyncExternalStore(api.subscribe,api.getStatus,api.getStatus),[error,setError]=useState<unknown>()
 useEffect(()=>{void api.refresh(target).catch(()=>{})},[api,source.contentId,source.contentHash])
 const row=state.value?.items.find(item=>item.localId===source.resourceId),definition=source.definition
 const matches=row?.kind==='application'&&row.version===definition.version&&row.identity?.namespace===definition.identity.namespace&&row.identity.name===definition.identity.name
 if(matches&&row.installed)return children(row.installed.id)
 const run=async(retry:boolean)=>{setError(undefined);try{await(retry?api.retry():api.install(target,[source.resourceId]))}catch(cause){setError(cause)}}
 return <section aria-label={c('安装此应用','Install this application')}>
  <p>{c('先安装此版本的应用定义，再配置连接、账号和权限。','Install this application version before configuring connections, accounts and permissions.')}</p>
  {!!(error||state.error||status.error)&&<p role="alert">{localizeWorkError(locale,error??state.error??status.error)}</p>}
  {state.value&&!matches&&<p role="alert">{c('安装来源与团队采用的应用不一致，请重新核对。','The installation source does not match the adopted application. Check it again.')}</p>}
  {!state.value&&<p role="status">{c('正在核对安装状态…','Checking installation status…')}</p>}
  <button type="button" disabled={!matches||state.loading||!!state.error||status.saving||!!status.pending} onClick={()=>void run(false)}>{c('安装此版本应用','Install this application version')}</button>
  {status.pending&&<><p role="status">{c('上次模块安装结果尚未核对，先核对原请求。','Verify the previous module installation result first.')}</p><button type="button" disabled={status.saving} onClick={()=>void run(true)}>{c('核对原安装请求','Retry original installation')}</button></>}
  <button type="button" disabled={state.loading||status.saving} onClick={()=>void api.refresh(target,true).catch(()=>{})}>{c('重新核对安装','Check installation again')}</button>
 </section>
}
