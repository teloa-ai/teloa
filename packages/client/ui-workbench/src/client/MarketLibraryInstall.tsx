import {createContext,useCallback,useContext,useEffect,useRef,useState,useSyncExternalStore,type ReactNode} from 'react'
import type {MarketLibraryApi} from './market-library-api.js'
import {useI18n} from './i18n/provider.js'
import {localizeWorkError} from './i18n/errors.js'
import {useCollectionWindow} from './collection-window.js'
import {CollectionFooter} from './CollectionFooter.js'
import {MarketDefinitionAdoption,type MarketDefinitionAdoptionOptions} from './MarketDefinitionAdoption.js'
import {MarketEmployeePreparation,MarketKnowledgePreparation,MarketTeamResourcePreparation} from './MarketLibraryTeamPreparation.js'
import {isMarketTeamResourceKind,type BusinessScopeLabel} from '@teloa/contract'
import css from './MarketLibraryInstall.module.css'

const Context=createContext<MarketLibraryApi|undefined>(undefined)
export const useMarketLibrary=()=>useContext(Context)
export function MarketLibraryProvider({api,children}:{api:MarketLibraryApi;children?:ReactNode}){return <Context.Provider value={api}>{children}</Context.Provider>}
type Props={contentId:string;contentHash:string;definitionAdoption?:MarketDefinitionAdoptionOptions|undefined;knowledgeSpaces?:readonly BusinessScopeLabel[]|undefined;openResource?:((id:string)=>void)|undefined;openTeamResourceLoad?:((id:string,itemInstanceId?:string)=>void)|undefined;teamResourcesAdopted?:(()=>void)|undefined}
export function MarketLibraryInstall(props:Props){
 const api=useContext(Context)
 return api?<Panel key={props.contentId+':'+props.contentHash} {...props} api={api}/>:null
}
function Panel({api,contentId,contentHash,definitionAdoption,knowledgeSpaces,openResource,openTeamResourceLoad,teamResourcesAdopted}:Props&{api:MarketLibraryApi}){
 const {locale,t}=useI18n(),c=(zh:string,en:string)=>locale.startsWith('zh')?zh:en
 const snapshot=useCallback(()=>api.getSnapshot({contentId,contentHash}),[api,contentId,contentHash])
 const state=useSyncExternalStore(api.subscribe,snapshot,snapshot),status=useSyncExternalStore(api.subscribe,api.getStatus,api.getStatus)
 const [selected,setSelected]=useState<string[]>([]),[error,setError]=useState<unknown>(),[notice,setNotice]=useState(''),mounted=useRef(true)
 useEffect(()=>{mounted.current=true;void api.refresh({contentId,contentHash}).catch(()=>{});return()=>{mounted.current=false}},[api,contentId,contentHash])
 const rows=state.value?.items??[],available=rows.filter(row=>!row.installed),chosen=available.filter(row=>selected.includes(row.localId)),window=useCollectionWindow(rows,row=>row.localId)
 const run=async(retry=false)=>{
  setError(undefined);setNotice('')
  try{await(retry?api.retry():api.install({contentId,contentHash},chosen.map(row=>row.localId)));if(mounted.current){setSelected([]);setNotice(c('模块已安装到个人资源库。','Modules installed in your library.'))}}
  catch(error){if(mounted.current)setError(error)}
 }
 return <section className={css.panel} aria-label={c('模块安装','Module installation')}>
  <header><h3>{c('安装到个人资源库','Install in your library')}</h3><button type="button" disabled={state.loading||status.saving} onClick={()=>void api.refresh({contentId,contentHash},true).catch(()=>{})}>{c('刷新状态','Refresh status')}</button></header>
  <p>{c('选择需要的模块。安装后可由团队采用，再为员工配置使用权限。','Choose the modules you need. Teams can then adopt them and configure employee access.')}</p>
  {!!(error||state.error||status.error)&&<p role="alert">{c('安装状态需要核对：','Installation needs checking: ')}{localizeWorkError(locale,error??state.error??status.error)}</p>}
  {status.pending&&!status.saving&&<div className={css.actions}><p role="status">{c('上次安装结果尚未核对。','The previous installation result is unconfirmed.')}</p><button type="button" onClick={()=>void run(true)}>{c('重试原安装请求','Retry original request')}</button></div>}
  {!state.value&&<p role="status">{state.loading?c('正在读取安装状态…','Reading installation status…'):c('安装状态未知','Installation status unknown')}</p>}
  {state.value&&<>
   {available.length>1&&<label className={css.check}><input type="checkbox" checked={chosen.length===available.length} disabled={status.saving||!!status.pending||!!state.error} onChange={event=>setSelected(event.target.checked?available.map(row=>row.localId):[])}/>{c('选择全部可安装模块','Select all available modules')}</label>}
   <ul className={css.list}>{window.items.map(row=><li key={row.localId}><label className={css.check}><input type="checkbox" checked={!!row.installed||selected.includes(row.localId)} disabled={!!row.installed||status.saving||!!status.pending||!!state.error} onChange={event=>setSelected(current=>event.target.checked?[...current,row.localId]:current.filter(id=>id!==row.localId))}/><span><strong title={row.identity?row.identity.namespace+'/'+row.identity.name:undefined}>{row.title}</strong><small>{t(`market.industry.resource.${row.kind}` as Parameters<typeof t>[0])} · {row.version}</small></span></label><span className={css.status}>{row.installed?c('已安装到资源库','Installed in library'):c('可安装','Available')}</span></li>)}</ul>
   <CollectionFooter {...window}/>
   {!rows.length&&<p>{c('当前内容没有可安装的模块。','This content has no installable modules.')}</p>}
   {!!available.length&&<div className={css.actions}><button type="button" disabled={!chosen.length||status.saving||!!status.pending||!!state.error} onClick={()=>void run()}>{status.saving?c('正在安装…','Installing…'):c('安装所选模块','Install selected modules')}</button><span>{chosen.length.toLocaleString(locale)} / {available.length.toLocaleString(locale)}</span></div>}
  </>}
  {notice&&<p role="status">{notice}</p>}
  {definitionAdoption&&<MarketDefinitionAdoption {...definitionAdoption} contentId={contentId} rows={rows}/>}
  {knowledgeSpaces&&<MarketKnowledgePreparation api={api} spaces={knowledgeSpaces} openResource={openResource} entries={rows.flatMap(row=>row.kind==='knowledge'&&row.installed?.identity?[row.installed]:[])}/>}
  {knowledgeSpaces&&<MarketEmployeePreparation api={api} spaces={knowledgeSpaces} openLoad={openTeamResourceLoad} onAdopted={teamResourcesAdopted}
   entries={rows.flatMap(row=>row.kind==='role'&&row.installed?.identity?[row.installed]:[])}/>}
  {knowledgeSpaces&&<MarketTeamResourcePreparation api={api} spaces={knowledgeSpaces} openLoad={openTeamResourceLoad} onAdopted={teamResourcesAdopted}
   entries={rows.flatMap(row=>isMarketTeamResourceKind(row.kind)&&row.installed?.identity?[row.installed]:[])}/>}
 </section>
}
