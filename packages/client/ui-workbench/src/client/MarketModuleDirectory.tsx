import {useEffect,useMemo,useRef,useState,useSyncExternalStore,type ReactNode} from 'react'
import {useMarketLibrary} from './MarketLibraryInstall.js'
import {useMarketModuleCatalog} from './market-module-catalog-context.js'
import type {MarketModuleCatalogState} from './market-module-catalog-api.js'
import type {MarketLibraryCollection,MarketLibraryApi} from './market-library-api.js'
import {marketModuleIndex,marketModuleKinds,type MarketModuleSource,type MarketModuleType} from './market-module-index.js'
import {marketModuleLabel} from './MarketModuleNavigation.js'
import type {MarketItem} from './market-preview.js'
import {useI18n} from './i18n/provider.js'
import {localizeWorkError} from './i18n/errors.js'
import {useMarketCategories} from './market-category-context.js'
import {filterTaxonomyRows,type TaxonomyFilter} from './market-taxonomy-filter.js'
import {MarketFilterBar} from './MarketUnifiedList.js'
import {useCollectionWindow} from './collection-window.js'
import {CollectionFooter} from './CollectionFooter.js'
import css from './MarketModuleDirectory.module.css'

const unavailable:MarketLibraryCollection={loading:false},idle:ReturnType<MarketLibraryApi['getStatus']>={saving:false},noop=()=>()=>{},getUnavailable=()=>unavailable,getIdle=()=>idle
const noCatalog:MarketModuleCatalogState={loading:false},getNoCatalog=()=>noCatalog
export function MarketModuleDirectory({type,items,query,onQueryChange,open,openContent,openCatalog,importCatalog,children}:{type:MarketModuleType;items:readonly MarketItem[];query:string;onQueryChange:(query:string)=>void;open:(id:string)=>void;openContent?:((contentId:string)=>Promise<unknown>)|undefined;openCatalog?:((entryId:string)=>void)|undefined;importCatalog?:((source:NonNullable<MarketModuleSource['catalog']>)=>Promise<unknown>)|undefined;children?:ReactNode}){
 const api=useMarketLibrary(),{locale}=useI18n(),configuration=useMarketCategories(),c=(zh:string,en:string)=>locale.startsWith('zh')?zh:en
 const catalogApi=useMarketModuleCatalog(),catalog=useSyncExternalStore(catalogApi?.subscribe??noop,catalogApi?.getSnapshot??getNoCatalog,catalogApi?.getSnapshot??getNoCatalog)
 const collection=useSyncExternalStore(api?.subscribe??noop,api?.getCollectionSnapshot??getUnavailable,api?.getCollectionSnapshot??getUnavailable)
 const status=useSyncExternalStore(api?.subscribe??noop,api?.getStatus??getIdle,api?.getStatus??getIdle)
 const [view,setView]=useState<'catalog'|'installed'>('catalog'),[taxonomy,setTaxonomy]=useState<TaxonomyFilter>({industry:null,fn:null}),[error,setError]=useState<unknown>(),[notice,setNotice]=useState(''),[importing,setImporting]=useState(false),mounted=useRef(true)
 useEffect(()=>{mounted.current=true;void api?.refreshCollection().catch(()=>{});return()=>{mounted.current=false}},[api])
 useEffect(()=>{void catalogApi?.refresh().catch(()=>{})},[catalogApi])
 useEffect(()=>{setTaxonomy({industry:null,fn:null});setNotice('');setError(undefined)},[type])
 const indexed=useMemo(()=>marketModuleIndex(items,collection.items??[],locale,catalog.items),[items,collection.items,locale,catalog.items])
 const rows=indexed.filter(row=>(marketModuleKinds[type] as readonly string[]).includes(row.kind)&&(view==='catalog'||row.sources.some(source=>source.installed)))
 const q=query.trim().toLocaleLowerCase(),searched=rows.filter(row=>[row.title,row.identity?.namespace??'',row.identity?.name??'',...row.sources.flatMap(source=>[source.title,source.version,...(source.via??[]).map(use=>use.title)])].some(value=>value.toLocaleLowerCase().includes(q)))
 const filtered=filterTaxonomyRows(searched,row=>row.taxonomy,taxonomy,configuration),window=useCollectionWindow(filtered,row=>row.key)
 const run=async(source?:MarketModuleSource)=>{
  if(!api)return
  setError(undefined);setNotice('')
  try{await(source?.target?api.install(source.target,[source.resourceId]):api.retry());if(mounted.current)setNotice(c('模块已安装到个人资源库。','Module installed in your library.'))}catch(error){if(mounted.current)setError(error)}
 }
 const openSource=async(source:MarketModuleSource)=>{setError(undefined);try{if(source.itemId)open(source.itemId);else if(source.target)await openContent?.(source.target.contentId);else if(source.catalog)openCatalog?.(source.catalog.entryId)}catch(error){if(mounted.current)setError(error)}}
 const acquire=async(source:MarketModuleSource)=>{
  if(!source.catalog||!importCatalog||importing)return
  setImporting(true);setError(undefined)
  try{await importCatalog(source.catalog);await catalogApi?.refresh(true)}catch(error){if(mounted.current)setError(error)}finally{if(mounted.current)setImporting(false)}
 }
 return <section className={css.panel} aria-label={type==='apps'?c('应用模块','Application modules'):marketModuleLabel(type,locale)}>
  <div className={css.toolbar}><div className={css.modes} aria-label={c('目录与已安装','Catalog and installed')}><button type="button" aria-pressed={view==='catalog'} onClick={()=>setView('catalog')}>{c('目录','Catalog')}</button><button type="button" aria-pressed={view==='installed'} onClick={()=>setView('installed')}>{c('已安装','Installed')}</button></div><button type="button" disabled={!api||collection.loading} onClick={()=>void api?.refreshCollection(true).catch(()=>{})}>{c('刷新安装记录','Refresh installations')}</button></div>
  <label className={css.search}>{c('搜索模块','Search modules')}<input value={query} onChange={event=>onQueryChange(event.target.value)} placeholder={c('名称、版本或来源','Name, version or source')}/></label>
  {view==='catalog'&&catalogApi&&<div className={css.actions}><button type="button" disabled={catalog.loading} onClick={()=>void catalogApi.refresh(true).catch(()=>{})}>{c('刷新远程目录','Refresh remote catalog')}</button>{catalog.loading&&!catalog.items&&<p role="status">{c('正在读取远程包模块…','Reading remote package modules…')}</p>}</div>}
  {!!catalog.error&&<p role="alert">{c('远程模块目录读取失败，保留已有内容。','The remote module catalog could not be read. Existing content is retained.')} {localizeWorkError(locale,catalog.error)}</p>}
  {!!catalog.issues?.length&&<details><summary>{c('部分业务包内容需要核对','Some package contents need checking')} · {catalog.issues.length}</summary><ul>{catalog.issues.map(issue=><li key={issue.entryId}>{issue.entryId} · {issue.reason}</li>)}</ul></details>}
  {!!(error||collection.error||status.error)&&<p role="alert">{c('记录需要核对：','Records need checking: ')}{localizeWorkError(locale,error??collection.error??status.error)}</p>}
  {!collection.items&&<p role="status">{collection.loading?c('正在读取安装记录…','Reading installations…'):c('安装状态未知','Installation status unknown')}</p>}
  {status.pending&&!status.saving&&<div className={css.actions}><p>{c('上次安装结果尚未核对。','The previous installation result is unconfirmed.')}</p><button type="button" onClick={()=>void run()}>{c('重试原安装请求','Retry original request')}</button></div>}
  <MarketFilterBar rows={searched} tags={row=>row.taxonomy} filter={taxonomy} onChange={setTaxonomy}/>
  {(view==='catalog'||collection.items)&&<>
   <p className={css.muted} role="status">{filtered.length.toLocaleString(locale)} {c('项资源','resources')}{view==='installed'?' · '+c('安装记录不代表已采用或员工已获授权','Installation does not imply adoption or employee access'):''}</p>
   <ul className={css.list}>{window.items.map(row=>{
    const versions=[...new Set(row.sources.filter(source=>source.installed).map(source=>source.version))]
    return <li key={row.key}><details className={css.card} data-module={row.key}><summary><strong>{row.title}</strong><small>{versions.length?c('已安装版本：','Installed versions: ')+versions.join('、'):collection.items?c('待安装','Not installed'):c('安装状态未知','Installation status unknown')}</small></summary>
     {row.identity&&<p className={css.muted}>{row.identity.namespace}/{row.identity.name}</p>}
     {row.conflict&&<p role="alert">{c('资源类型或同版本内容不一致，请核对来源。','Resource types or contents of the same version differ. Check the sources.')}</p>}
     <ul>{row.sources.map(source=><li key={source.key}><strong>{source.title}</strong><p>{c('版本','Version')} {source.version} · {source.installed?c('已安装到资源库','Installed in library'):source.available?source.catalog&&!source.target?c('可取得内容','Content available'):c('内容已固定','Content saved'):c('来源待核对','Source needs checking')}</p><div className={css.actions}>
      {(source.itemId||source.target&&openContent||source.catalog&&openCatalog)&&<button type="button" onClick={()=>void openSource(source)}>{c('查看来源与详情','View source and details')}</button>}
      {!source.target&&source.catalog&&source.available&&importCatalog&&<button type="button" disabled={importing||row.conflict} onClick={()=>void acquire(source)}>{importing?c('正在取得内容…','Retrieving content…'):c('取得来源内容','Retrieve source content')}</button>}
      {!source.installed&&source.target&&source.available&&<button type="button" disabled={!api||!collection.items||!!collection.error||status.saving||!!status.pending||row.conflict} onClick={()=>void run(source)}>{c('安装此版本','Install this version')}</button>}
     </div>{!!source.via?.length&&<p className={css.muted}>{c('包含于：','Included in: ')}{source.via.map(use=>use.title+' '+use.version).join('、')}</p>}</li>)}</ul>
    </details></li>
   })}</ul><CollectionFooter {...window}/>
   {!filtered.length&&<p>{view==='installed'?c('没有匹配的资源库安装记录。','No matching library installations.'):c('本机可见内容中没有匹配的模块。','No matching modules in visible saved content.')}</p>}
  </>}
  {notice&&<p role="status">{notice}</p>}
  {children&&<section hidden={view!=='catalog'} className={css.remote} aria-label={c('发现更多资源','Discover more resources')}>{children}</section>}
 </section>
}
