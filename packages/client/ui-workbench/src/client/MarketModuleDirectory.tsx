import {useEffect,useMemo,useRef,useState,useSyncExternalStore,type ReactNode} from 'react'
import {useMarketLibrary} from './MarketLibraryInstall.js'
import {useMarketModuleCatalog} from './market-module-catalog-context.js'
import type {MarketModuleCatalogState} from './market-module-catalog-api.js'
import type {MarketLibraryCollection,MarketLibraryApi} from './market-library-api.js'
import {marketModuleIndex,marketModuleKinds,type MarketModuleSource} from './market-module-index.js'
import {marketDirectoryIndex,marketDirectoryType,type MarketDirectoryType} from './market-directory-index.js'
import {marketSkillModuleIndex,type MarketRuntimeModuleRow} from './market-skill-module-index.js'
import type {MarketSkillRuntime} from './market-runtime-state.js'
import {useBusinessScopes} from './business-scope-context.js'
import type {IndustryLoadRecord} from './industry-load-api.js'
import {marketModuleLabel} from './MarketModuleNavigation.js'
import type {MarketItem} from './market-preview.js'
import {useI18n} from './i18n/provider.js'
import {localizeWorkError} from './i18n/errors.js'
import {useMarketCategories} from './market-category-context.js'
import {filterTaxonomyRows,type TaxonomyFilter} from './market-taxonomy-filter.js'
import {MarketFilterBar} from './MarketUnifiedList.js'
import {COLLECTION_BATCH_SIZE,useCollectionWindow} from './collection-window.js'
import {CollectionFooter} from './CollectionFooter.js'
import {marketCatalogStore,type MarketCatalogState} from './market-catalog-store.js'
import type {MarketCatalogApi} from './market-catalog-api.js'
import css from './MarketModuleDirectory.module.css'

const unavailable:MarketLibraryCollection={loading:false,configurationRevision:0},idle:ReturnType<MarketLibraryApi['getStatus']>={saving:false},noop=()=>()=>{},getUnavailable=()=>unavailable,getIdle=()=>idle
const noCatalog:MarketModuleCatalogState={loading:false},getNoCatalog=()=>noCatalog
export type MarketModuleViewState={view:'catalog'|'installed';taxonomy:TaxonomyFilter;selectedSource?:string;position?:{key:string;limit:number;scrollTop:number}}
const noLegacy:MarketCatalogState={loading:false},getNoLegacy=()=>noLegacy
const noTeamLoads:readonly IndustryLoadRecord[]=[]
const sourceNavigationKey=(source:MarketModuleSource)=>source.catalog?JSON.stringify(['catalog-source',source.catalog.entryId,source.catalog.version,source.catalog.treeHash,source.resourceId,...(source.component?[source.component.kind,source.component.id]:[])]):source.key
const skillNavigationKey=(id:string,loadId?:string,itemInstanceId?:string)=>JSON.stringify(['skill-installation',id,loadId,itemInstanceId])
export function MarketModuleDirectory({type,items,query,onQueryChange,open,openContent,openCatalog,importCatalog,catalogApi:legacyApi,viewState,onViewStateChange,teamLoads=noTeamLoads,teamLoadsKnown=false,teamLoadsError,manageTeam,skillRuntime,refreshSkillRuntime,manageSkill,children}:{type:MarketDirectoryType;items:readonly MarketItem[];query:string;onQueryChange:(query:string)=>void;open:(id:string)=>void;openContent?:((contentId:string)=>Promise<unknown>)|undefined;openCatalog?:((entryId:string)=>void)|undefined;importCatalog?:((source:NonNullable<MarketModuleSource['catalog']>)=>Promise<unknown>)|undefined;catalogApi?:MarketCatalogApi|undefined;viewState?:MarketModuleViewState|undefined;onViewStateChange?:((state:MarketModuleViewState)=>void)|undefined;teamLoads?:readonly IndustryLoadRecord[]|undefined;teamLoadsKnown?:boolean|undefined;teamLoadsError?:string|undefined;manageTeam?:((loadId:string)=>void)|undefined;skillRuntime?:MarketSkillRuntime|undefined;refreshSkillRuntime?:(()=>void)|undefined;manageSkill?:((id:string)=>void)|undefined;children?:ReactNode}){
 const api=useMarketLibrary(),{locale}=useI18n(),configuration=useMarketCategories(),scopeNames=useBusinessScopes(),c=(zh:string,en:string)=>locale.startsWith('zh')?zh:en
 const catalogApi=useMarketModuleCatalog(),catalog=useSyncExternalStore(catalogApi?.subscribe??noop,catalogApi?.getSnapshot??getNoCatalog,catalogApi?.getSnapshot??getNoCatalog)
 const legacyStore=legacyApi?marketCatalogStore(legacyApi):undefined,legacy=useSyncExternalStore(legacyStore?.subscribe??noop,legacyStore?.getSnapshot??getNoLegacy,legacyStore?.getSnapshot??getNoLegacy)
 const collection=useSyncExternalStore(api?.subscribe??noop,api?.getCollectionSnapshot??getUnavailable,api?.getCollectionSnapshot??getUnavailable)
 const status=useSyncExternalStore(api?.subscribe??noop,api?.getStatus??getIdle,api?.getStatus??getIdle)
 const [ownView,setOwnView]=useState<MarketModuleViewState>({view:'catalog',taxonomy:{industry:null,fn:null}}),[error,setError]=useState<unknown>(),[notice,setNotice]=useState(''),[importing,setImporting]=useState(false),mounted=useRef(true)
 const selectedView=viewState??ownView,{view,taxonomy}=selectedView,setViewState=(next:MarketModuleViewState)=>{setOwnView(next);onViewStateChange?.(next)},setView=(view:MarketModuleViewState['view'])=>setViewState({...selectedView,view}),setTaxonomy=(taxonomy:TaxonomyFilter)=>setViewState({...selectedView,taxonomy})
 const panelRef=useRef<HTMLElement>(null),restoredSource=useRef<{key:string;element:HTMLButtonElement}>()
 const scroller=()=>{for(let node=panelRef.current?.parentElement;node;node=node.parentElement)if(/auto|scroll/.test(getComputedStyle(node).overflowY)&&node.scrollHeight>node.clientHeight)return node;return document.scrollingElement}
 useEffect(()=>{mounted.current=true;return()=>{mounted.current=false}},[api])
 useEffect(()=>{void api?.refreshCollection().catch(()=>{})},[api,collection.configurationRevision])
 useEffect(()=>{void catalogApi?.refresh().catch(()=>{})},[catalogApi])
 useEffect(()=>{void legacyStore?.refresh().catch(()=>{})},[legacyStore])
 useEffect(()=>{setNotice('');setError(undefined)},[type])
 useEffect(()=>{if(!viewState)setOwnView({view:'catalog',taxonomy:{industry:null,fn:null}})},[type])
 const indexed=useMemo<MarketRuntimeModuleRow[]>(()=>marketSkillModuleIndex(type==='all'?marketDirectoryIndex(items,collection.items??[],locale,catalog.items,legacy.listing?.items,teamLoads,scopeNames,collection.configurationAdoptions):marketModuleIndex(items,collection.items??[],locale,catalog.items,legacy.listing?.items,collection.configurationAdoptions,scopeNames),skillRuntime,teamLoads,locale,scopeNames),[type,items,collection.items,collection.configurationAdoptions,locale,catalog.items,legacy.listing,teamLoads,skillRuntime,scopeNames])
 useEffect(()=>{
  const selected=selectedView.selectedSource;if(!selected||selectedView.position&&selectedView.position.key!==positionKey)return
  const button=[...panelRef.current?.querySelectorAll<HTMLButtonElement>('[data-module-source]')??[]].find(button=>button.dataset.moduleSource===selected)
  if(button&&!(restoredSource.current?.key===selected&&restoredSource.current.element===button)){const details=button.closest('details');if(details)details.open=true;button.focus({preventScroll:true});restoredSource.current={key:selected,element:button};if(selectedView.position?.key===positionKey){const container=scroller();if(container)container.scrollTop=selectedView.position.scrollTop}}
 },[selectedView,indexed])
 const readsSkills=!!skillRuntime&&(type==='all'||type==='skill'),skillsKnown=skillRuntime?.directoryLoaded||skillRuntime?.state==='ready'
 const rows=indexed.filter(row=>(type==='all'||(marketModuleKinds[type] as readonly string[]).includes(row.kind))&&(view==='catalog'||row.sources.some(source=>source.installed||source.adoptions?.length)||row.skillInstallations?.length))
 const q=query.trim().toLocaleLowerCase(),searched=rows.filter(row=>[row.title,row.identity?.namespace??'',row.identity?.name??'',marketModuleLabel(marketDirectoryType(row.kind),locale),...row.sources.flatMap(source=>[source.title,source.version,source.summary??'',...(source.via??[]).map(use=>use.title),...(source.adoptions??[]).map(use=>use.title)]),...(row.skillInstallations??[]).flatMap(installation=>[installation.fact.record.native.name,installation.fact.record.source.resourceVersion,...installation.uses.flatMap(use=>[use.teamTitle,use.title,use.scope])])].some(value=>value.toLocaleLowerCase().includes(q)))
 const filtered=filterTaxonomyRows(searched,row=>row.taxonomy,taxonomy,configuration)
 const positionKey=JSON.stringify([type,view,query,taxonomy])
 const savedPosition=selectedView.position?.key===positionKey?selectedView.position:undefined
 const selectedSource=savedPosition?selectedView.selectedSource:undefined
 const selectedRow=selectedSource?filtered.find(row=>
  row.sources.some(source=>sourceNavigationKey(source)===selectedSource)||row.skillInstallations?.some(({fact,uses})=>
   skillNavigationKey(fact.record.id)===selectedSource||uses.some(use=>skillNavigationKey(fact.record.id,use.loadId,use.itemInstanceId)===selectedSource),
  ),
 ):undefined
 const limit=savedPosition?.limit??COLLECTION_BATCH_SIZE
 const position=()=>({key:positionKey,limit,scrollTop:Math.round(scroller()?.scrollTop??0)})
 const window=useCollectionWindow(filtered,row=>row.key,selectedRow?.key,{limit,change:limit=>setViewState({...selectedView,position:{...position(),limit}})})
 const rememberSource=(source:MarketModuleSource)=>setViewState({...selectedView,selectedSource:sourceNavigationKey(source),position:position()})
 const complete=(!catalogApi||!!catalog.items)&&(!legacyApi||!!legacy.listing)
 const libraryKnown=!!collection.items&&!collection.error
 const adoptionsKnown=teamLoadsKnown&&!teamLoadsError
 const installationsKnown=libraryKnown&&(type!=='all'||adoptionsKnown)&&(!readsSkills||skillsKnown&&skillRuntime.state!=='error')
 const run=async(source?:MarketModuleSource)=>{
  if(!api)return
  setError(undefined);setNotice('')
  try{await(source?.target?api.install(source.target,[source.resourceId]):api.retry());if(mounted.current)setNotice(source?.component?c('所属配置已安装到个人资源库。','Containing configuration installed in your library.'):c('模块已安装到个人资源库。','Module installed in your library.'))}catch(error){if(mounted.current)setError(error)}
 }
 const openSource=async(source:MarketModuleSource)=>{rememberSource(source);setError(undefined);try{if(source.itemId)open(source.itemId);else if(source.catalogEntry)openCatalog?.(source.catalogEntry.entryId);else if(source.target)await openContent?.(source.target.contentId);else if(source.catalog)openCatalog?.(source.catalog.entryId)}catch(error){if(mounted.current)setError(error)}}
 const acquire=async(source:MarketModuleSource)=>{
  if(!source.catalog||!importCatalog||importing)return
  const sourceView={...selectedView,selectedSource:sourceNavigationKey(source),position:position()};setViewState(sourceView)
  setImporting(true);setError(undefined)
  try{await importCatalog(source.catalog);await Promise.all([catalogApi?.refresh(true),legacyStore?.refresh(true,true)]);if(mounted.current){restoredSource.current=undefined;setViewState(sourceView)}}catch(error){if(mounted.current)setError(error)}finally{if(mounted.current)setImporting(false)}
 }
 return <section ref={panelRef} className={css.panel} aria-label={type==='apps'?c('应用模块','Application modules'):marketModuleLabel(type,locale)}>
  <div className={css.toolbar}>
   <label data-teloa-field-shell className={css.search}><span className={css.searchLabel}>{c('搜索模块','Search modules')}</span><input value={query} onChange={event=>onQueryChange(event.target.value)} placeholder={c('名称、版本或来源','Name, version or source')}/></label>
   <div className={css.modes} aria-label={c('目录与已安装','Catalog and installed')}><button type="button" aria-pressed={view==='catalog'} onClick={()=>setView('catalog')}>{c('目录','Catalog')}</button><button type="button" aria-pressed={view==='installed'} onClick={()=>setView('installed')}>{c('已安装','Installed')}</button></div>
   <button type="button" disabled={(!api&&!refreshSkillRuntime)||collection.loading||readsSkills&&skillRuntime.refreshing} onClick={()=>{void api?.refreshCollection(true).catch(()=>{});if(readsSkills)refreshSkillRuntime?.()}}>{c('刷新安装记录','Refresh installations')}</button>
  </div>
  {view==='catalog'&&(catalogApi||legacyStore)&&<div className={css.actions}><button type="button" disabled={catalog.loading||legacy.loading} onClick={()=>void Promise.allSettled([catalogApi?.refresh(true),legacyStore?.refresh(true)])}>{c('刷新远程目录','Refresh remote catalog')}</button>{(catalog.loading&&!catalog.items||legacy.loading&&!legacy.listing)&&<p role="status">{c('正在读取完整目录…','Reading the complete catalog…')}</p>}</div>}
  {!!catalog.error&&<p role="alert">{c('远程模块目录读取失败，保留已有内容。','The remote module catalog could not be read. Existing content is retained.')} {localizeWorkError(locale,catalog.error)}</p>}
  {!!legacy.error&&<p role="alert">{c('独立资源目录读取失败，保留已有内容。','The independent resource catalog could not be read. Existing content is retained.')} {localizeWorkError(locale,legacy.error)}</p>}
  {!!catalog.issues?.length&&<details><summary>{c('部分业务包内容需要核对','Some package contents need checking')} · {catalog.issues.length}</summary><ul>{catalog.issues.map(issue=><li key={issue.entryId}>{issue.entryId} · {issue.reason}</li>)}</ul></details>}
  {!!(error||collection.error||status.error)&&<p role="alert">{c('记录需要核对：','Records need checking: ')}{localizeWorkError(locale,error??collection.error??status.error)}</p>}
  {!collection.items&&<p role="status">{collection.loading?c('正在读取安装记录…','Reading installations…'):c('安装状态未知','Installation status unknown')}</p>}
  {readsSkills&&!skillsKnown&&<p role="status">{skillRuntime.state==='loading'?c('正在读取技能安装记录…','Reading skill installation records…'):c('技能运行安装记录未知','Skill runtime installation records unknown')}</p>}
  {readsSkills&&!!skillRuntime.usages?.length&&!teamLoadsKnown&&<p role="status">{c('团队采用记录待核对','Team adoption records need checking')}</p>}
  {readsSkills&&skillRuntime.state==='error'&&<p role="alert">{skillsKnown?c('技能安装记录刷新失败，保留上次记录，当前状态待核对。','Skill installation refresh failed. Previous records are retained; current state needs checking.'):c('技能安装记录读取失败，请刷新重试。','Skill installation records could not be read. Refresh to retry.')}</p>}
  {type==='all'&&!teamLoadsKnown&&<p role="status">{c('团队采用状态未知','Team adoption status unknown')}</p>}
  {type==='all'&&teamLoadsError&&<p role="alert">{localizeWorkError(locale,teamLoadsError)}</p>}
  {status.pending&&!status.saving&&<div className={css.actions}><p>{c('上次安装结果尚未核对。','The previous installation result is unconfirmed.')}</p><button type="button" onClick={()=>void run()}>{c('重试原安装请求','Retry original request')}</button></div>}
  <MarketFilterBar rows={searched} tags={row=>row.taxonomy} filter={taxonomy} onChange={setTaxonomy}/>
  {(view==='catalog'||collection.items||readsSkills&&(skillsKnown||skillRuntime.facts.length>0)||type==='all'&&(teamLoadsKnown||teamLoads.length>0))&&<>
   <p className={css.muted} role="status">{filtered.length.toLocaleString(locale)} {c('项资源','resources')}{view==='installed'?' · '+c('安装记录不代表已采用或员工已获授权','Installation does not imply adoption or employee access')+(!installationsKnown?' · '+c('安装或采用记录尚未完整','Installation or adoption records are incomplete'):''):!complete?' · '+c('目录尚未完整','Catalog is incomplete'):''}</p>
   <ul className={css.list}>{window.items.map(row=>{
    const team=row.kind==='team',versions=[...new Set([...row.sources.filter(source=>source.installed).map(source=>source.version),...(row.skillInstallations??[]).filter(installation=>installation.fact.record.state==='installed').map(installation=>installation.fact.record.source.resourceVersion)])]
    const adoptions=[...new Map(row.sources.flatMap(source=>(source.adoptions??[]).map(use=>[use.id,{...use,source}] as const))).values()]
    const installedLabel=versions.length?(row.sources.some(source=>source.component)?c('随配置安装 ','Installed with configuration '):c('已安装版本：','Installed versions: '))+versions.join('、'):''
    const adoptedLabel=adoptions.length?(team?c('已采用版本：','Adopted versions: '):c('团队已采用 ','Adopted by team '))+[...new Set(adoptions.map(use=>use.version))].join('、'):''
    const statusLabel=[installedLabel,adoptedLabel].filter(Boolean).join(' · ')|| (team
      ? adoptionsKnown?c('尚未建立团队','No team created'):c('团队采用状态未知','Team adoption status unknown')
      : row.skillInstallations?.length?c('安装待核对','Installation needs checking')
       : libraryKnown?c('资源库未安装','Not installed in library'):c('安装状态未知','Installation status unknown'))
    return <li key={row.key}><details className={css.card} data-module={row.key} data-resource-type={marketDirectoryType(row.kind)}><summary><strong>{row.title}</strong>{type==='all'&&<small>{marketModuleLabel(marketDirectoryType(row.kind),locale)}</small>}<small>{statusLabel}</small></summary>
     {row.identity&&<p className={css.muted}>{row.identity.namespace}/{row.identity.name}</p>}
     {row.conflict&&<p role="alert">{c('资源类型或同版本内容不一致，请核对来源。','Resource types or contents of the same version differ. Check the sources.')}</p>}
     <ul>{row.sources.map(source=><li key={source.key}><strong>{source.title}</strong>{source.summary&&<p>{source.summary}</p>}<p>{c('版本','Version')} {source.version} · {source.installed?source.component?c('随配置安装到资源库','Installed with configuration'):c('已安装到资源库','Installed in library'):source.catalogEntry?source.catalogEntry.delivery==='builtin'?c('平台内置','Built into platform'):c('目录来源，使用状态见详情','Catalog source; see details for usage status'):source.available?source.catalog&&!source.target?c('可取得内容','Content available'):c('内容已固定','Content saved'):c('来源待核对','Source needs checking')}</p><div className={css.actions}>
      {(source.itemId||source.target&&openContent||(source.catalog||source.catalogEntry)&&openCatalog)&&<button type="button" data-module-source={sourceNavigationKey(source)} data-catalog-row={source.catalogEntry?.entryId} onClick={()=>void openSource(source)}>{c('查看来源与详情','View source and details')}</button>}
      {!source.target&&source.catalog&&source.available&&importCatalog&&<button type="button" disabled={importing||row.conflict} onClick={()=>void acquire(source)}>{importing?c('正在取得内容…','Retrieving content…'):c('取得来源内容','Retrieve source content')}</button>}
      {!source.installed&&source.target&&source.available&&<button type="button" disabled={!api||!collection.items||!!collection.error||status.saving||!!status.pending||row.conflict} onClick={()=>void run(source)}>{source.component?c('安装所属配置','Install containing configuration'):row.skillInstallations?.some(installation=>installation.fact.record.state==='installed'&&installation.fact.record.source.resourceVersion===source.version)?c('保存到资源库','Save to library'):c('安装此版本','Install this version')}</button>}
     </div>{!!source.via?.length&&<p className={css.muted}>{c('包含于：','Included in: ')}{source.via.map(use=>use.title+' '+use.version).join('、')}</p>}</li>)}</ul>
     {!!adoptions.length&&<ul aria-label={c('采用此资源的团队','Teams using this resource')}>{adoptions.map(use=><li key={use.id}>{use.title} · {c('采用版本','Adopted version')} {use.version}{team&&manageTeam&&<button type="button" data-module-source={sourceNavigationKey(use.source)} onClick={()=>{rememberSource(use.source);manageTeam(use.id)}}>{c('管理团队','Manage team')}</button>}</li>)}</ul>}
     {!!row.skillInstallations?.length&&<ul aria-label={c('技能安装与团队采用','Skill installations and team adoption')}>{row.skillInstallations.map(installation=>{
      const record=installation.fact.record,remember=(loadId?:string,itemInstanceId?:string)=>setViewState({...selectedView,selectedSource:skillNavigationKey(record.id,loadId,itemInstanceId),position:position()})
      return <li key={record.id} data-skill-installation={record.id}><strong>{record.native.name}</strong><p>{c('版本','Version')} {record.source.resourceVersion} · {record.state==='preparing'?c('安装待核对','Installation needs checking'):c('已安装到运行环境，可用性未核验','Installed in runtime; availability unverified')}</p>{manageSkill&&<button type="button" data-module-source={skillNavigationKey(record.id)} onClick={()=>{remember();manageSkill(record.id)}}>{c('管理技能安装','Manage skill installation')}</button>}
       {installation.uses.map(use=><p key={use.loadId+':'+use.itemInstanceId}>{use.teamTitle} · {c('采用版本','Adopted version')} {record.source.resourceVersion}{manageTeam&&<button type="button" data-module-source={skillNavigationKey(record.id,use.loadId,use.itemInstanceId)} onClick={()=>{remember(use.loadId,use.itemInstanceId);manageTeam(use.loadId)}}>{c('管理团队','Manage team')}</button>}</p>)}
       {installation.unresolvedUses>0&&<p className={css.muted}>{c('部分团队采用关系待核对','Some team adoption records need checking')}</p>}
      </li>
     })}</ul>}
    </details></li>
   })}</ul><CollectionFooter {...window}/>
   {!filtered.length&&(view==='installed'?installationsKnown:complete)&&<p>{view==='installed'?type==='all'?c('没有匹配的安装或采用记录。','No matching installations or adoptions.'):c('没有匹配的安装记录。','No matching installations.'):c('可见目录中没有匹配的模块。','No matching modules in the visible catalog.')}</p>}
  </>}
  {notice&&<p role="status">{notice}</p>}
  {children&&view==='installed'&&<section className={css.remote} aria-label={c('现有连接与原生安装','Existing connections and native installations')}>{children}</section>}
 </section>
}
