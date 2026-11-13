import {useEffect,useMemo,useRef,useState,useSyncExternalStore,type ReactNode} from 'react'
import {isMarketTeamResourceKind,marketLibraryInstallLimits,type BusinessScopeLabel,type MarketLibraryEntry,type MarketLibraryInstallTarget} from '@teloa/contract'
import {useMarketLibrary} from './MarketLibraryInstall.js'
import {useMarketModuleCatalog} from './market-module-catalog-context.js'
import type {MarketModuleCatalogState} from './market-module-catalog-api.js'
import type {MarketLibraryCollection,MarketLibraryApi} from './market-library-api.js'
import type {MarketModuleSource} from './market-module-index.js'
import {marketDirectoryIndex,marketDirectoryType,marketInstalledTeamIndex,type MarketDirectoryType} from './market-directory-index.js'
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
import {MarketFilterBar,MarketListRows,type MarketListRow} from './MarketUnifiedList.js'
import {catalogListRow} from './MarketCatalogSection.js'
import {solutionRoleCount} from './market-home-presentation.js'
import {COLLECTION_BATCH_SIZE,useCollectionWindow} from './collection-window.js'
import {CollectionFooter} from './CollectionFooter.js'
import {marketCatalogStore,type MarketCatalogState} from './market-catalog-store.js'
import type {MarketCatalogApi} from './market-catalog-api.js'
import {MarketEmployeePreparation,MarketKnowledgePreparation,MarketTeamResourcePreparation} from './MarketLibraryTeamPreparation.js'
import css from './MarketModuleDirectory.module.css'
import catalogCss from './MarketCatalogSection.module.css'

const unavailable:MarketLibraryCollection={loading:false,adoptionRevision:0},idle:ReturnType<MarketLibraryApi['getStatus']>={saving:false},noop=()=>()=>{},getUnavailable=()=>unavailable,getIdle=()=>idle
const noCatalog:MarketModuleCatalogState={loading:false},getNoCatalog=()=>noCatalog
export type MarketModuleViewState={view:'catalog'|'installed';taxonomy:TaxonomyFilter;selectedSource?:string;position?:{key:string;limit:number;scrollTop:number}}
const noLegacy:MarketCatalogState={loading:false},getNoLegacy=()=>noLegacy
const noTeamLoads:readonly IndustryLoadRecord[]=[]
const noTeamScopes:readonly BusinessScopeLabel[]=[]
const sourceNavigationKey=(source:MarketModuleSource)=>source.catalog?JSON.stringify(['catalog-source',source.catalog.entryId,source.catalog.version,source.catalog.treeHash,source.resourceId,...(source.component?[source.component.kind,source.component.id]:[])]):source.key
const skillNavigationKey=(id:string,loadId?:string,itemInstanceId?:string)=>JSON.stringify(['skill-installation',id,loadId,itemInstanceId])
const teamLoadNavigationKey=(id:string)=>JSON.stringify(['team-load',id])
const moduleLoadNavigationKey=(id:string)=>JSON.stringify(['module-adoption',id])
const installSourceKey=(source:MarketModuleSource)=>source.target&&source.available&&!source.installed
 ?JSON.stringify([source.target.contentId,source.target.contentHash,source.resourceId]):undefined
export function MarketModuleDirectory({type,items,query,onQueryChange,open,openContent,openCatalog,importCatalog,catalogApi:legacyApi,viewState,onViewStateChange,teamLoads=noTeamLoads,teamLoadsKnown=false,teamLoadsError,teamScopes=noTeamScopes,teamScopesKnown=true,teamSearch,openTeam,manageTeam,teamResourcesAdopted,openResource,skillRuntime,refreshSkillRuntime,manageSkill,children}:{type:MarketDirectoryType;items:readonly MarketItem[];query:string;onQueryChange:(query:string)=>void;open:(id:string)=>void;openContent?:((contentId:string)=>Promise<unknown>)|undefined;openCatalog?:((entryId:string)=>void)|undefined;importCatalog?:((source:NonNullable<MarketModuleSource['catalog']>)=>Promise<unknown>)|undefined;catalogApi?:MarketCatalogApi|undefined;viewState?:MarketModuleViewState|undefined;onViewStateChange?:((state:MarketModuleViewState)=>void)|undefined;teamLoads?:readonly IndustryLoadRecord[]|undefined;teamLoadsKnown?:boolean|undefined;teamLoadsError?:string|undefined;teamScopes?:readonly BusinessScopeLabel[]|undefined;teamScopesKnown?:boolean|undefined;teamSearch?:ReactNode;openTeam?:((scope:string)=>void)|undefined;manageTeam?:((loadId:string,itemInstanceId?:string)=>void)|undefined;teamResourcesAdopted?:(()=>void)|undefined;openResource?:((id:string)=>void)|undefined;skillRuntime?:MarketSkillRuntime|undefined;refreshSkillRuntime?:(()=>void)|undefined;manageSkill?:((id:string)=>void)|undefined;children?:ReactNode}){
 const api=useMarketLibrary(),{t,locale,number}=useI18n(),configuration=useMarketCategories(),scopeNames=useBusinessScopes(),c=(zh:string,en:string)=>locale.startsWith('zh')?zh:en
 const teams=type==='teams',showsTeams=teams||type==='all'
 const catalogApi=useMarketModuleCatalog(),catalog=useSyncExternalStore(catalogApi?.subscribe??noop,catalogApi?.getSnapshot??getNoCatalog,catalogApi?.getSnapshot??getNoCatalog)
 const legacyStore=legacyApi?marketCatalogStore(legacyApi):undefined,legacy=useSyncExternalStore(legacyStore?.subscribe??noop,legacyStore?.getSnapshot??getNoLegacy,legacyStore?.getSnapshot??getNoLegacy)
 const collection=useSyncExternalStore(api?.subscribe??noop,api?.getCollectionSnapshot??getUnavailable,api?.getCollectionSnapshot??getUnavailable)
 const status=useSyncExternalStore(api?.subscribe??noop,api?.getStatus??getIdle,api?.getStatus??getIdle)
 const [ownView,setOwnView]=useState<MarketModuleViewState>({view:'catalog',taxonomy:{industry:null,fn:null}}),[error,setError]=useState<unknown>(),[notice,setNotice]=useState(''),[importing,setImporting]=useState(false),mounted=useRef(true)
 const [selection,setSelection]=useState<Set<string>|null>(null)
 const selectedView=viewState??ownView,{view,taxonomy}=selectedView,setViewState=(next:MarketModuleViewState)=>{setOwnView(next);onViewStateChange?.(next)},setView=(view:MarketModuleViewState['view'])=>setViewState({...selectedView,view}),setTaxonomy=(taxonomy:TaxonomyFilter)=>setViewState({...selectedView,taxonomy})
 const panelRef=useRef<HTMLElement>(null),restoredSource=useRef<{key:string;element:HTMLButtonElement}>()
 const scroller=()=>{for(let node=panelRef.current?.parentElement;node;node=node.parentElement)if(/auto|scroll/.test(getComputedStyle(node).overflowY)&&node.scrollHeight>node.clientHeight)return node;return document.scrollingElement}
 useEffect(()=>{mounted.current=true;return()=>{mounted.current=false}},[api])
 useEffect(()=>{if(!teams)void api?.refreshCollection().catch(()=>{})},[api,collection.adoptionRevision,teams])
 useEffect(()=>{if(!teams)void catalogApi?.refresh().catch(()=>{})},[catalogApi,teams])
 useEffect(()=>{void legacyStore?.refresh().catch(()=>{})},[legacyStore])
 useEffect(()=>{setNotice('');setError(undefined)},[type])
 useEffect(()=>{setSelection(null)},[type,view])
 useEffect(()=>{if(!viewState)setOwnView({view:'catalog',taxonomy:{industry:null,fn:null}})},[type])
 const indexed=useMemo<MarketRuntimeModuleRow[]>(()=>marketSkillModuleIndex(marketDirectoryIndex(items,collection.items??[],locale,catalog.items,legacy.listing?.items,teamLoads,scopeNames,collection.configurationAdoptions,collection.moduleAdoptions),skillRuntime,teamLoads,locale,scopeNames),[items,collection.items,collection.configurationAdoptions,collection.moduleAdoptions,locale,catalog.items,legacy.listing,teamLoads,skillRuntime,scopeNames])
 const installedTeams=useMemo(()=>marketInstalledTeamIndex(indexed,teamScopes,locale),[indexed,teamScopes,locale])
 useEffect(()=>{
  const selected=selectedView.selectedSource;if(!selected||selectedView.position&&selectedView.position.key!==positionKey)return
  const button=[...panelRef.current?.querySelectorAll<HTMLButtonElement>('[data-module-source]')??[]].find(button=>button.dataset.moduleSource===selected)
  if(button&&!(restoredSource.current?.key===selected&&restoredSource.current.element===button)){const details=button.closest('details');if(details)details.open=true;button.focus({preventScroll:true});restoredSource.current={key:selected,element:button};if(selectedView.position?.key===positionKey){const container=scroller();if(container)container.scrollTop=selectedView.position.scrollTop}}
 },[selectedView,indexed,installedTeams])
 const readsSkills=!!skillRuntime&&(type==='all'||type==='skill'),skillsKnown=skillRuntime?.directoryLoaded||skillRuntime?.state==='ready'
 const directory:readonly MarketRuntimeModuleRow[]=view==='installed'?[...installedTeams,...indexed.filter(row=>row.kind!=='team')]:indexed.filter(row=>!row.installedOnly)
 const rows=directory.filter(row=>(type==='all'||marketDirectoryType(row.kind)===type)&&(view==='catalog'||row.team||row.sources.some(source=>source.installed||source.adoptions?.length)||row.skillInstallations?.length))
 const q=query.trim().toLocaleLowerCase(),searched=rows.filter(row=>[row.title,row.team?.scope??'',row.identity?.namespace??'',row.identity?.name??'',marketModuleLabel(marketDirectoryType(row.kind),locale),...row.sources.flatMap(source=>[source.title,source.version,source.summary??'',...(source.via??[]).map(use=>use.title),...(source.adoptions??[]).map(use=>use.title)]),...(row.skillInstallations??[]).flatMap(installation=>[installation.fact.record.native.name,installation.fact.record.source.resourceVersion,...installation.uses.flatMap(use=>[use.teamTitle,use.title,use.scope])])].some(value=>value.toLocaleLowerCase().includes(q)))
 const filtered=filterTaxonomyRows(searched,row=>row.taxonomy,taxonomy,configuration)
 const teamResourceAdoption=type==='all'||type==='apps'||isMarketTeamResourceKind(type)
 const canAdopt=(entry:MarketLibraryEntry)=>entry.identity&&(entry.kind==='role'
  ?type==='employees'||type==='all'
  :type!=='employees'&&isMarketTeamResourceKind(entry.kind))
 const installedEntries=(modules:readonly MarketRuntimeModuleRow[])=>modules.flatMap(row=>row.conflict?[]:
  row.sources.flatMap(({installed})=>installed&&canAdopt(installed)?[[installed.id,installed] as const]:[]))
 const visibleAdoptions=view==='installed'&&(type==='employees'||teamResourceAdoption)?new Map(installedEntries(filtered)):undefined
 const adoptionEntries=type==='all'&&visibleAdoptions?[...new Map(installedEntries(rows)).values()]:[...visibleAdoptions?.values()??[]]
 const positionKey=JSON.stringify([type,view,query,taxonomy])
 const savedPosition=selectedView.position?.key===positionKey?selectedView.position:undefined
 const selectedSource=savedPosition?selectedView.selectedSource:undefined
 const selectedRow=selectedSource?filtered.find(row=>
  row.team&&row.key===selectedSource||row.sources.some(source=>sourceNavigationKey(source)===selectedSource||source.adoptions?.some(use=>row.team?teamLoadNavigationKey(use.id)===selectedSource:!!use.loadId&&moduleLoadNavigationKey(use.id)===selectedSource))||row.skillInstallations?.some(({fact,uses})=>
   skillNavigationKey(fact.record.id)===selectedSource||uses.some(use=>skillNavigationKey(fact.record.id,use.loadId,use.itemInstanceId)===selectedSource),
  ),
 ):undefined
 const limit=savedPosition?.limit??COLLECTION_BATCH_SIZE
 const position=()=>({key:positionKey,limit,scrollTop:Math.round(scroller()?.scrollTop??0)})
 const window=useCollectionWindow(filtered,row=>row.key,selectedRow?.key,{limit,change:limit=>setViewState({...selectedView,position:{...position(),limit}})})
 const rememberSource=(source:MarketModuleSource)=>setViewState({...selectedView,selectedSource:sourceNavigationKey(source),position:position()})
 const complete=(teams||!catalogApi||!!catalog.items)&&(!legacyApi||!!legacy.listing)
 const libraryKnown=!!collection.items&&!collection.error
 const canInstall=!!api&&libraryKnown&&!status.saving&&!status.pending
 const batchOpen=!teams&&view==='catalog'&&selection!==null
 const {selected,targets}=useMemo(()=>{
  const selected=new Map<string,{source:MarketModuleSource;title:string}>(),groups=new Map<string,MarketLibraryInstallTarget>()
  if(batchOpen&&selection?.size)for(const row of indexed){
   if(row.kind==='team'||row.installedOnly||row.conflict||type!=='all'&&marketDirectoryType(row.kind)!==type)continue
   for(const source of row.sources){
    const key=installSourceKey(source)
    if(!source.target||!key||!selection.has(key)||selected.has(key))continue
    selected.set(key,{source,title:row.title})
    const pin=JSON.stringify(source.target),target=groups.get(pin)
    if(target)target.resourceIds.push(source.resourceId)
    else groups.set(pin,{...source.target,resourceIds:[source.resourceId]})
   }
  }
  return {selected,targets:[...groups.values()]}
 },[batchOpen,indexed,selection,type])
 const toggleSource=(key:string)=>setSelection(current=>{
  if(!current)return current
  const next=new Set(current)
  if(!next.delete(key))next.add(key)
  return next
 })
 const batchTooLarge=targets.length>marketLibraryInstallLimits.targets||selected.size>marketLibraryInstallLimits.resources
 const adoptionsKnown=teamLoadsKnown&&!teamLoadsError
 const installationsKnown=(teams||libraryKnown)&&(!showsTeams||adoptionsKnown&&teamScopesKnown)&&(!readsSkills||skillsKnown&&skillRuntime.state!=='error')
 const run=async(source?:MarketModuleSource)=>{
  if(!api)return
  setError(undefined);setNotice('')
  try{
   const result=await(source?.target?api.install(source.target,[source.resourceId]):api.retry())
   if(mounted.current){
    if('targets'in result)setSelection(null)
    setNotice('targets'in result?c('所选模块已安装到个人资源库。','Selected modules installed in your library.'):source?.component?c('所属配置已安装到个人资源库。','Containing configuration installed in your library.'):c('模块已安装到个人资源库。','Module installed in your library.'))
   }
  }catch(error){if(mounted.current)setError(error)}
 }
 const installSelected=async()=>{
  if(!api||!canInstall||!selected.size||batchTooLarge)return
  setError(undefined);setNotice('')
  try{
   await api.installBatch(targets)
   if(mounted.current){setSelection(null);setNotice(c('所选模块已安装到个人资源库。','Selected modules installed in your library.'))}
  }catch(error){if(mounted.current)setError(error)}
 }
 const openSource=async(source:MarketModuleSource)=>{rememberSource(source);setError(undefined);try{if(source.itemId)open(source.itemId);else if(source.catalogEntry)openCatalog?.(source.catalogEntry.entryId);else if(source.target)await openContent?.(source.target.contentId);else if(source.catalog)openCatalog?.(source.catalog.entryId)}catch(error){if(mounted.current)setError(error)}}
 const acquire=async(source:MarketModuleSource)=>{
  if(!source.catalog||!importCatalog||importing)return
  const sourceView={...selectedView,selectedSource:sourceNavigationKey(source),position:position()};setViewState(sourceView)
  setImporting(true);setError(undefined)
  try{await importCatalog(source.catalog);await Promise.all([catalogApi?.refresh(true),legacyStore?.refresh(true,true)]);if(mounted.current){restoredSource.current=undefined;setViewState(sourceView)}}catch(error){if(mounted.current)setError(error)}finally{if(mounted.current)setImporting(false)}
 }
 const hasDetails=(source:MarketModuleSource)=>!!(source.itemId||source.target&&openContent||(source.catalog||source.catalogEntry)&&openCatalog)
 const sourceButton=(source:MarketModuleSource)=>hasDetails(source)&&<button type="button" data-module-source={sourceNavigationKey(source)} data-catalog-row={source.catalogEntry?.entryId} onClick={()=>void openSource(source)}>{c('查看来源与详情','View source and details')}</button>
 const teamCards=teams&&view==='catalog'
 const teamCardRows:MarketListRow[]=teamCards?window.items.map(row=>{
  const source=row.sources.find(value=>value.catalogEntry)??row.sources[0]!
  const entry=source.catalogEntry&&legacy.listing?.items.find(item=>item.entry.id===source.catalogEntry?.entryId)
  const local=source.itemId?items.find(item=>item.id===source.itemId):undefined
  const members=local?solutionRoleCount(local):undefined
  const open=()=>void openSource(source)
  const base:MarketListRow=entry?catalogListRow(entry,{t,locale,number,openEntry:open}):{
   key:row.key,title:row.title,summary:source.summary??'',facts:source.version,
   credit:members?t('market.primary.teamMembers',{count:number(members)}):local?.author??source.title,
   mark:null,art:{kind:'industry',seed:row.key},taxonomy:row.taxonomy,open,
   ...(source.itemId?{itemId:source.itemId,tag:t('market.catalog.localTag')}:{})
  }
  return {...base,key:row.key,title:row.title,open,directoryType:'teams',sourceKey:sourceNavigationKey(source),
   mark:row.conflict?'conflict':base.mark,
   ...(row.sources.length>1?{after:<details><summary>{c('来源与版本','Sources and versions')} · {number(row.sources.length)}</summary>
    <ul>{row.sources.map(value=><li key={value.key}>{value.title} · {value.version}{value!==source&&sourceButton(value)}</li>)}</ul>
   </details>}:{}),
  }
 }):[]
 const search=<label data-teloa-field-shell className={css.search}><span className={css.searchLabel}>{c('搜索模块','Search modules')}</span><input value={query} onChange={event=>onQueryChange(event.target.value)} placeholder={c('名称、版本或来源','Name, version or source')}/></label>
 const filters=<MarketFilterBar rows={searched} tags={row=>row.taxonomy} filter={taxonomy} onChange={setTaxonomy} compact={teams}/>
 const readError=error??(teams?undefined:collection.error??status.error)
 return <section ref={panelRef} className={css.panel} aria-label={type==='apps'?c('应用模块','Application modules'):marketModuleLabel(type,locale)}>
  {teams&&<div className={catalogCss.toolRow}>{teamSearch??search}{filters}</div>}
  <div className={css.toolbar}>
   {!teams&&search}
   <div className={css.modes} aria-label={c('目录与已安装','Catalog and installed')}><button type="button" aria-pressed={view==='catalog'} onClick={()=>setView('catalog')}>{c('目录','Catalog')}</button><button type="button" aria-pressed={view==='installed'} onClick={()=>setView('installed')}>{c('已安装','Installed')}</button></div>
   {!teams&&<button type="button" disabled={(!api&&!refreshSkillRuntime)||collection.loading||readsSkills&&skillRuntime.refreshing} onClick={()=>{void api?.refreshCollection(true).catch(()=>{});if(readsSkills)refreshSkillRuntime?.()}}>{c('刷新安装记录','Refresh installations')}</button>}
   {!teams&&view==='catalog'&&api&&!batchOpen&&<button type="button" disabled={!canInstall} onClick={()=>setSelection(new Set())}>{c('批量安装','Batch install')}</button>}
  </div>
  {view==='catalog'&&(!teams&&catalogApi||legacyStore)&&<div className={css.actions}><button type="button" disabled={!teams&&catalog.loading||legacy.loading} onClick={()=>void Promise.allSettled([teams?undefined:catalogApi?.refresh(true),legacyStore?.refresh(true)])}>{c('刷新远程目录','Refresh remote catalog')}</button>{(!teams&&catalog.loading&&!catalog.items||legacy.loading&&!legacy.listing)&&<p role="status">{c('正在读取完整目录…','Reading the complete catalog…')}</p>}</div>}
  {!teams&&!!catalog.error&&<p role="alert">{c('远程模块目录读取失败，保留已有内容。','The remote module catalog could not be read. Existing content is retained.')} {localizeWorkError(locale,catalog.error)}</p>}
  {!!legacy.error&&<p role="alert">{teams?c('团队目录读取失败，保留已有内容。','The team catalog could not be read. Existing content is retained.'):c('独立资源目录读取失败，保留已有内容。','The independent resource catalog could not be read. Existing content is retained.')} {localizeWorkError(locale,legacy.error)}</p>}
  {!teams&&!!catalog.issues?.length&&<details><summary>{c('部分业务包内容需要核对','Some package contents need checking')} · {catalog.issues.length}</summary><ul>{catalog.issues.map(issue=><li key={issue.entryId}>{issue.entryId} · {issue.reason}</li>)}</ul></details>}
  {!!readError&&<p role="alert">{localizeWorkError(locale,readError)}</p>}
  {!teams&&!collection.items&&<p role="status">{collection.loading?c('正在读取安装记录…','Reading installations…'):c('安装状态未知','Installation status unknown')}</p>}
  {readsSkills&&!skillsKnown&&<p role="status">{skillRuntime.state==='loading'?c('正在读取技能安装记录…','Reading skill installation records…'):c('技能运行安装记录未知','Skill runtime installation records unknown')}</p>}
  {readsSkills&&!!skillRuntime.usages?.length&&!teamLoadsKnown&&<p role="status">{c('团队采用记录待核对','Team adoption records need checking')}</p>}
  {readsSkills&&skillRuntime.state==='error'&&<p role="alert">{skillsKnown?c('技能安装记录刷新失败，保留上次记录，当前状态待核对。','Skill installation refresh failed. Previous records are retained; current state needs checking.'):c('技能安装记录读取失败，请刷新重试。','Skill installation records could not be read. Refresh to retry.')}</p>}
  {showsTeams&&(!teamLoadsKnown||view==='installed'&&!teamScopesKnown)&&<p role="status">{c('团队记录待核对','Team records need checking')}</p>}
  {showsTeams&&teamLoadsError&&<p role="alert">{localizeWorkError(locale,teamLoadsError)}</p>}
  {!teams&&status.pending&&!status.saving&&<div className={css.actions}><p>{c('上次安装结果尚未核对。','The previous installation result is unconfirmed.')}</p><button type="button" onClick={()=>void run()}>{c('重试原安装请求','Retry original request')}</button></div>}
  {!teams&&filters}
  {batchOpen&&<div className={css.actions} role="group" aria-label={c('批量安装','Batch install')}>
   {selected.size>0&&<details><summary>{c('已选模块','Selected modules')} · {number(selected.size)}</summary><ul>{[...selected].map(([key,{source,title}])=><li key={key}>{title} · {source.version}{source.title!==title&&' · '+source.title}{' '}<button type="button" disabled={status.saving||!!status.pending} aria-label={c('取消选择 ','Remove ')+title+' '+source.version} onClick={()=>toggleSource(key)}>{c('移除','Remove')}</button></li>)}</ul></details>}
   <button type="button" disabled={!canInstall||!selected.size||batchTooLarge} onClick={()=>void installSelected()}>{c('安装所选模块','Install selected modules')}</button>
   <button type="button" disabled={status.saving} onClick={()=>setSelection(null)}>{c('取消批量安装','Cancel batch installation')}</button>
   {batchTooLarge&&<p role="status">{c(`每批最多 ${number(marketLibraryInstallLimits.targets)} 个来源、${number(marketLibraryInstallLimits.resources)} 项模块。`,`Select up to ${number(marketLibraryInstallLimits.targets)} sources and ${number(marketLibraryInstallLimits.resources)} modules per batch.`)}</p>}
  </div>}
  {api&&type==='employees'&&<MarketEmployeePreparation api={api} entries={adoptionEntries} spaces={teamScopes} openLoad={manageTeam} onAdopted={teamResourcesAdopted}/>}
  {api&&teamResourceAdoption&&<MarketTeamResourcePreparation api={api} entries={adoptionEntries} visibleEntries={type==='all'?visibleAdoptions:undefined} spaces={teamScopes} openLoad={manageTeam} onAdopted={teamResourcesAdopted}/>}
  {(view==='catalog'||collection.items||readsSkills&&(skillsKnown||skillRuntime.facts.length>0)||showsTeams&&(teamScopes.length>0||teamLoadsKnown||teamLoads.length>0))&&<>
   <p className={css.muted} role="status">{number(filtered.length)} {teams?(view==='installed'?c('个团队','teams'):c('项业务包','business packages')):c('项资源','resources')}{view==='installed'&&!installationsKnown?' · '+c('安装或采用记录尚未完整','Installation or adoption records are incomplete'):view==='catalog'&&!complete?' · '+c('目录尚未完整','Catalog is incomplete'):''}</p>
   {teamCards?<MarketListRows rows={teamCardRows} layout="cards" paginate={false}/>:<ul className={css.list}>{window.items.map(row=>{
    const team=row.kind==='team',versions=[...new Set([...row.sources.filter(source=>source.installed).map(source=>source.version),...(row.skillInstallations??[]).filter(installation=>installation.fact.record.state==='installed').map(installation=>installation.fact.record.source.resourceVersion)])]
    const adoptions=[...new Map(row.sources.flatMap(source=>(source.adoptions??[]).map(use=>[use.id,{...use,source}] as const))).values()]
    const installedLabel=versions.length?(row.sources.some(source=>source.component)?c('随配置安装 ','Installed with configuration '):c('已安装版本：','Installed versions: '))+versions.join('、'):''
    const adoptedLabel=adoptions.length?(team?c('已采用版本：','Adopted versions: '):c('团队已采用 ','Adopted by team '))+[...new Set(adoptions.map(use=>use.version))].join('、'):''
    const teamStatus=row.team?.workState==='archived'?c('已归档','Archived'):row.team?.workState==='draining'?c('正在归档','Archiving'):row.team?c('已建立业务','Business exists'):''
    const statusLabel=[teamStatus,installedLabel,adoptedLabel].filter(Boolean).join(' · ')|| (team
      ? adoptionsKnown?c('尚未建立团队','No team created'):c('团队采用状态未知','Team adoption status unknown')
      : row.skillInstallations?.length?c('安装待核对','Installation needs checking')
       : libraryKnown?c('资源库未安装','Not installed in library'):c('安装状态未知','Installation status unknown'))
    return <li key={row.key}><details className={css.card} data-module={row.key} data-resource-type={marketDirectoryType(row.kind)}><summary><strong>{row.title}</strong>{type==='all'&&<small>{marketModuleLabel(marketDirectoryType(row.kind),locale)}</small>}<small>{statusLabel}</small></summary>
     {row.identity&&<p className={css.muted}>{row.identity.namespace}/{row.identity.name}</p>}
     {row.team&&openTeam&&<button type="button" data-module-source={row.key} onClick={()=>{setViewState({...selectedView,selectedSource:row.key,position:position()});openTeam(row.team!.scope)}}>{c('打开业务','Open business')}</button>}
     {row.conflict&&<p role="alert">{c('资源类型或同版本内容不一致，请核对来源。','Resource types or contents of the same version differ. Check the sources.')}</p>}
     {!!row.sources.length&&<ul>{row.sources.map(source=>{const installKey=installSourceKey(source);return <li key={source.key}><strong>{source.title}</strong>{source.summary&&<p>{source.summary}</p>}<p>{c('版本','Version')} {source.version} · {source.installed?source.component?c('随配置安装到资源库','Installed with configuration'):c('已安装到资源库','Installed in library'):row.team?c('已采用','Adopted'):source.catalogEntry?source.catalogEntry.delivery==='builtin'?c('平台内置','Built into platform'):c('目录来源，使用状态见详情','Catalog source; see details for usage status'):source.available?source.catalog&&!source.target?c('可取得内容','Content available'):c('内容已固定','Content saved'):c('来源待核对','Source needs checking')}</p><div className={css.actions}>
      {sourceButton(source)}
      {row.team&&manageTeam&&source.adoptions?.map(use=><button key={use.id} type="button" data-module-source={teamLoadNavigationKey(use.id)} onClick={()=>{setViewState({...selectedView,selectedSource:teamLoadNavigationKey(use.id),position:position()});manageTeam(use.id)}}>{c('管理采用','Manage adoption')}</button>)}
      {!source.target&&source.catalog&&source.available&&importCatalog&&<button type="button" disabled={importing||row.conflict} onClick={()=>void acquire(source)}>{importing?c('正在取得内容…','Retrieving content…'):c('取得来源内容','Retrieve source content')}</button>}
      {installKey&&(batchOpen&&!team?<label><input type="checkbox" aria-label={c('选择 ','Select ')+row.title+' '+source.version+(source.title!==row.title?' '+source.title:'')} checked={selected.has(installKey)} disabled={!canInstall||row.conflict} onChange={()=>toggleSource(installKey)}/>{source.component?c('选择所属配置','Select containing configuration'):c('选择此版本','Select this version')}</label>:<button type="button" disabled={!canInstall||row.conflict} onClick={()=>void run(source)}>{source.component?c('安装所属配置','Install containing configuration'):row.skillInstallations?.some(installation=>installation.fact.record.state==='installed'&&installation.fact.record.source.resourceVersion===source.version)?c('保存到资源库','Save to library'):c('安装此版本','Install this version')}</button>)}
     </div>{!!source.via?.length&&<p className={css.muted}>{c('包含于：','Included in: ')}{source.via.map(use=>use.title+' '+use.version).join('、')}</p>}</li>})}</ul>}
     {view==='installed'&&row.kind==='knowledge'&&!row.conflict&&api&&<MarketKnowledgePreparation api={api} spaces={teamScopes} openResource={openResource}
      entries={[...new Map(row.sources.flatMap(source=>source.installed?.identity?[[source.installed.id,source.installed] as const]:[])).values()]}/>}
     {!row.team&&!!adoptions.length&&<ul aria-label={c('采用此资源的团队','Teams using this resource')}>{adoptions.map(use=><li key={use.id}>{use.title} · {c('采用版本','Adopted version')} {use.version}{use.withdrawn&&c(' · 资料已撤回',' · Knowledge withdrawn')}{use.loadId&&manageTeam&&<button type="button" data-module-source={moduleLoadNavigationKey(use.id)} onClick={()=>{setViewState({...selectedView,selectedSource:moduleLoadNavigationKey(use.id),position:position()});manageTeam(use.loadId!,row.kind==='role'?undefined:use.id)}}>{row.kind==='role'?c('准备员工','Prepare employee'):c('打开团队资源','Open team resource')}</button>}</li>)}</ul>}
     {!!row.skillInstallations?.length&&<ul aria-label={c('技能安装与团队采用','Skill installations and team adoption')}>{row.skillInstallations.map(installation=>{
      const record=installation.fact.record,remember=(loadId?:string,itemInstanceId?:string)=>setViewState({...selectedView,selectedSource:skillNavigationKey(record.id,loadId,itemInstanceId),position:position()})
      return <li key={record.id} data-skill-installation={record.id}><strong>{record.native.name}</strong><p>{c('版本','Version')} {record.source.resourceVersion} · {record.state==='preparing'?c('安装待核对','Installation needs checking'):c('已安装到运行环境，可用性未核验','Installed in runtime; availability unverified')}</p>{manageSkill&&<button type="button" data-module-source={skillNavigationKey(record.id)} onClick={()=>{remember();manageSkill(record.id)}}>{c('管理技能安装','Manage skill installation')}</button>}
       {installation.uses.map(use=><p key={use.loadId+':'+use.itemInstanceId}>{use.teamTitle} · {c('采用版本','Adopted version')} {record.source.resourceVersion}{manageTeam&&<button type="button" data-module-source={skillNavigationKey(record.id,use.loadId,use.itemInstanceId)} onClick={()=>{remember(use.loadId,use.itemInstanceId);manageTeam(use.loadId)}}>{c('管理团队','Manage team')}</button>}</p>)}
       {installation.unresolvedUses>0&&<p className={css.muted}>{c('部分团队采用关系待核对','Some team adoption records need checking')}</p>}
      </li>
     })}</ul>}
    </details></li>
   })}</ul>}<CollectionFooter {...window}/>
   {!filtered.length&&(view==='installed'?installationsKnown:complete)&&<p>{teams?c('没有匹配的团队。','No matching teams.'):view==='installed'?type==='all'?c('没有匹配的安装或采用记录。','No matching installations or adoptions.'):c('没有匹配的安装记录。','No matching installations.'):c('可见目录中没有匹配的模块。','No matching modules in the visible catalog.')}</p>}
  </>}
  {notice&&<p role="status">{notice}</p>}
  {children&&view==='installed'&&<section className={css.remote} aria-label={c('现有连接与原生安装','Existing connections and native installations')}>{children}</section>}
 </section>
}
