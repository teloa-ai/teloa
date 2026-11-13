import {useEffect,useMemo,useRef,useState} from 'react'
import {teamConfigurationCoverage,type TeamConfigurationComparison,type TeamConfigurationDifference,type TeamConfigurationHistory as History,type TeamConfigurationLayer} from '@teloa/contract'
import type {TeamConfigurationApi} from './team-configuration-api.js'
import {TeamConfigurationRestore} from './TeamConfigurationRestore.js'
import type {TeamConfigurationRestoreApi} from './team-configuration-restore-api.js'
import type {TeamConfigurationRestoreReceipt} from '@teloa/contract'
import {useI18n} from './i18n/provider.js'
import css from './TeamConfigurationHistory.module.css'

type Reading<T>={origin:object;value?:T;busy:boolean;failed:boolean}
const layerKey=(layer:TeamConfigurationLayer)=>`teamConfiguration.layer.${layer}` as const
function Difference({change}:{change:TeamConfigurationDifference}){
 const {t}=useI18n(),[open,setOpen]=useState(false)
 return <li><div className={css.header}><strong>{change.label||t(layerKey(change.layer))}</strong><span>{t(`teamConfiguration.${change.action}`)}</span></div><details onToggle={event=>setOpen(event.currentTarget.open)}><summary>{t('teamConfiguration.details')}</summary>{open&&<div className={css.values}>{(['before','after'] as const).map(side=><section key={side}><h5>{t(side==='before'?'teamConfiguration.current':'teamConfiguration.target')}</h5><pre>{change[side]===null?t('teamConfiguration.absent'):JSON.stringify(change[side],null,2)}</pre></section>)}</div>}</details></li>
}
function DifferenceGroup({layer,changes}:{layer:TeamConfigurationLayer;changes:TeamConfigurationDifference[]}){
 const {t}=useI18n(),[limit,setLimit]=useState(30)
 return <section><h4>{t(layerKey(layer))} · {changes.length}</h4><ul className={css.changes}>{changes.slice(0,limit).map(change=><Difference key={change.key} change={change}/>)}</ul>{changes.length>limit&&<button type="button" onClick={()=>setLimit(value=>value+30)}>{t('teamConfiguration.moreDifferences',{count:changes.length-limit})}</button>}</section>
}

/** 仅打开时读取，历史按页加载；迟到响应必须仍属于同一业务、服务和读取代次。 */
export function TeamConfigurationHistory({api,scope,restoreApi,prepareResources,restored}:{api:TeamConfigurationApi;scope:string;restoreApi?:TeamConfigurationRestoreApi;prepareResources?:()=>void;restored?:(receipt:TeamConfigurationRestoreReceipt)=>void}){
 const {t,locale}=useI18n(),origin=useMemo(()=>({}),[api,scope,restoreApi]),active=useRef<object>();active.current=origin
 const [historyState,setHistory]=useState<Reading<History>>(),[comparisonState,setComparison]=useState<Reading<TeamConfigurationComparison>&{version:number}>()
 const historyRequest=useRef(0),comparisonRequest=useRef(0),historyBusy=useRef(false),comparisonPending=useRef<{origin:object;version:number;request:number}>()
 const history=historyState?.origin===origin?historyState:undefined,comparison=comparisonState?.origin===origin?comparisonState:undefined
 const readHistory=async(earlier=false)=>{
  if(historyBusy.current)return
  const before=earlier?history?.value?.nextBefore:undefined;if(earlier&&!before)return
  const request=++historyRequest.current;historyBusy.current=true
  setHistory(old=>({origin,...old?.origin===origin&&old.value?{value:old.value}:{},busy:true,failed:false}))
  try{
   const page=await api.history(scope,before?{before}:{})
   if(active.current!==origin||request!==historyRequest.current)return
   if(before&&history?.value){const last=history.value.items.at(-1),first=page.items[0];if(!last||!first||first.version!==last.version-1||first.hash!==last.parentHash)throw Error('History page is not contiguous')}
   setHistory(old=>({origin,value:before&&old?.origin===origin&&old.value?{items:[...old.value.items,...page.items],nextBefore:page.nextBefore}:page,busy:false,failed:false}))
  }catch{if(active.current===origin&&request===historyRequest.current)setHistory(old=>({origin,...old?.origin===origin&&old.value?{value:old.value}:{},busy:false,failed:true}))}
  finally{if(active.current===origin&&request===historyRequest.current)historyBusy.current=false}
 }
 const compare=async(version:number)=>{
  if(comparisonPending.current?.origin===origin&&comparisonPending.current.version===version)return
  const request=++comparisonRequest.current
  comparisonPending.current={origin,version,request}
  setComparison(old=>({origin,version,...old?.origin===origin&&old.version===version&&old.value?{value:old.value}:{},busy:true,failed:false}))
  try{const value=await api.compare(scope,version);if(active.current===origin&&request===comparisonRequest.current)setComparison({origin,version,value,busy:false,failed:false})}
  catch{if(active.current===origin&&request===comparisonRequest.current)setComparison(old=>({origin,version,...old?.origin===origin&&old.version===version&&old.value?{value:old.value}:{},busy:false,failed:true}))}
  finally{if(comparisonPending.current?.request===request)comparisonPending.current=undefined}
 }
 useEffect(()=>{
  active.current=origin;historyBusy.current=false;void readHistory()
  return()=>{active.current=undefined;historyRequest.current++;comparisonRequest.current++;historyBusy.current=false}
 },[origin])
 const value=comparison?.value
 const groups=useMemo(()=>{const result=new Map<TeamConfigurationLayer,TeamConfigurationDifference[]>();for(const change of value?.differences??[]){const items=result.get(change.layer);if(items)items.push(change);else result.set(change.layer,[change])}return result},[value])
 return <section className={css.panel} aria-label={t('teamConfiguration.title')}>
  <header className={css.header}><p>{scope}</p><button type="button" disabled={history?.busy!==false} onClick={()=>void readHistory()}>{t('teamConfiguration.refresh')}</button></header>
  {history?.busy&&<p role="status">{t('teamConfiguration.loading')}</p>}
  {history?.failed&&<p role="alert">{t(history.value?'teamConfiguration.failed':'teamConfiguration.initialFailed')} <button type="button" disabled={history.busy} onClick={()=>void readHistory()}>{t('common.retry')}</button></p>}
  {history?.value&&<>
   {!history.value.items.length&&<p>{t('teamConfiguration.empty')}</p>}
   <ol className={css.revisions}>{history.value.items.map(item=><li key={item.version}><button type="button" aria-pressed={comparison?.version===item.version} aria-label={t('teamConfiguration.compare',{version:item.version})} onClick={()=>void compare(item.version)}><span>{t('teamConfiguration.revision',{version:item.version})}{item.change.kind==='configuration-restore-selection'&&` · ${t('teamConfiguration.restore.customCombination')}`}{item.change.conversation&&` · ${t('teamConfiguration.conversationChange')}`}</span><time dateTime={item.createdAt}>{new Date(item.createdAt).toLocaleString(locale)}</time></button></li>)}</ol>
   {history.value.nextBefore!==null&&<button type="button" disabled={history.busy} onClick={()=>void readHistory(true)}>{t('teamConfiguration.more')}</button>}
  </>}
  {comparison&&<section className={css.comparison} aria-label={t('teamConfiguration.compared',{version:comparison.version})}>
   <header className={css.header}><h3>{t('teamConfiguration.compared',{version:comparison.version})}</h3><button type="button" disabled={comparison.busy} onClick={()=>void compare(comparison.version)}>{t('teamConfiguration.recompare')}</button></header>
   {comparison.busy&&<p role="status">{t('teamConfiguration.comparing')}</p>}
   {comparison.failed&&<p role="alert">{t(value?'teamConfiguration.failed':'teamConfiguration.initialFailed')}</p>}
   {value&&<>{value.target.change.conversation&&<details><summary>{t('teamConfiguration.conversationChange')}</summary>
    <p>{t('teamConfiguration.conversationSession')} <code>{value.target.change.conversation.sessionId}</code></p>
    <p>{t('teamConfiguration.conversationInstruction')} <code>{value.target.change.conversation.instructionId}</code> · {value.target.change.conversation.instructionSeq}</p>
   </details>}<p>{t('teamConfiguration.note')}</p>{!value.matchesCurrentRevision&&<p className={css.notice}>{t('teamConfiguration.drift')}</p>}{!!value.unrecordedLayers.length&&<p className={css.notice}>{t('teamConfiguration.unknown',{layers:value.unrecordedLayers.map(layer=>t(layerKey(layer))).join(' / ')})}</p>}
    {!value.differences.length&&<p>{t('teamConfiguration.same')}</p>}
    {teamConfigurationCoverage.map(layer=>{const changes=groups.get(layer);return changes?.length?<DifferenceGroup key={value.comparisonHash+':'+layer} layer={layer} changes={changes}/>:null})}
    {restoreApi&&<TeamConfigurationRestore api={restoreApi} comparison={value} changed={receipt=>{void readHistory();restored?.(receipt)}} {...prepareResources?{prepareResources}:{}}/>}
   </>}
  </section>}
 </section>
}
