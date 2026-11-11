import {useEffect,useRef,useState} from 'react'
import {applicationAdoptionKey,industryUpdateCanonical,type ApplicationAdoptionState,type ApplicationAdoptionResource,type ApplicationAdoptionPreview,type ApplicationAdoptionReceipt,type ApplicationAdoptionSource} from '@teloa/contract'
import type {ApplicationAdoptionApi} from './application-adoption-api.js'
import {ApplicationAdoptionEffects,ApplicationAdoptionRemoteNotice} from './ApplicationAdoptionEffects.js'
import {useI18n} from './i18n/provider.js'
import {localizeWorkError} from './i18n/errors.js'
import css from './KnowledgeAdoptionPanel.module.css'
const same=(a:unknown,b:unknown)=>industryUpdateCanonical(a)===industryUpdateCanonical(b)
export function ApplicationAdoptionPanel({api,loadId,onChanged}:{api:ApplicationAdoptionApi;loadId:string;onChanged:()=>void}){
 const {t}=useI18n(),[opened,setOpened]=useState(false)
 return <details className={css.panel} onToggle={event=>{if(event.currentTarget.open)setOpened(true)}}><summary>{t('teamConfiguration.appAdoption.title')}</summary>{opened&&<Contents key={loadId} api={api} loadId={loadId} onChanged={onChanged}/>}</details>
}
function Contents({api,loadId,onChanged}:{api:ApplicationAdoptionApi;loadId:string;onChanged:()=>void}){
 const {t,locale,dateTime}=useI18n(),[items,setItems]=useState<ApplicationAdoptionState[]>(),[choices,setChoices]=useState<Record<string,string>>({}),[preview,setPreview]=useState<ApplicationAdoptionPreview>(),[history,setHistory]=useState<Awaited<ReturnType<ApplicationAdoptionApi['history']>>>(),[error,setError]=useState(''),[busy,setBusy]=useState(false),[loading,setLoading]=useState(true),[limit,setLimit]=useState(20),[saved,setSaved]=useState<ApplicationAdoptionReceipt>(),[confirmed,setConfirmed]=useState(false),[discarded,setDiscarded]=useState(false)
 const mounted=useRef(true),operation=useRef(false),generation=useRef(0)
 const reload=async()=>{const token=++generation.current;setLoading(true);try{const result=await api.directory(loadId);if(mounted.current&&token===generation.current){setItems(result.items);setChoices({});setPreview(undefined);setConfirmed(false)}}finally{if(mounted.current&&token===generation.current)setLoading(false)}}
 useEffect(()=>{mounted.current=true;void reload().catch(cause=>{if(mounted.current)setError(localizeWorkError(locale,cause))});return()=>{mounted.current=false;generation.current++}},[api,loadId])
 const run=async(action:()=>Promise<void>)=>{if(operation.current)return;operation.current=true;setBusy(true);setError('');setDiscarded(false);try{await action()}catch(cause){if(mounted.current)setError(localizeWorkError(locale,cause))}finally{operation.current=false;if(mounted.current)setBusy(false)}}
 const pending=api.pending(),pendingHere=pending?.loadId===loadId,recoveryError=api.recoveryMessage(),blocked=busy||loading||!!pending||!!recoveryError,changes=items?.flatMap(s=>{const value=choices[applicationAdoptionKey(s)];return !value||value==='current'||value===s.current.libraryEntryId||value==='original'&&same(s.current,s.original)?[]:[{loadId:s.loadId,itemInstanceId:s.itemInstanceId,libraryEntryId:value==='original'?null:value}]})??[]
 const prepare=(source:ApplicationAdoptionSource)=>run(async()=>{setSaved(undefined);setPreview(undefined);setConfirmed(false);const result=await api.preview(loadId,source);if(mounted.current)setPreview(result)})
 const apply=(recover=false)=>run(async()=>{if(!recover&&!confirmed)return;const receipt=await(recover?api.recover():api.change(loadId,preview!));if(!mounted.current)return;setSaved(receipt);setPreview(undefined);setConfirmed(false);setHistory(undefined);onChanged();await reload()})
 const readHistory=(more=false)=>run(async()=>{const next=await api.history(loadId,more?history?.nextBefore??undefined:undefined);if(mounted.current)setHistory(old=>({...next,items:more?[...(old?.items??[]),...next.items]:next.items}))})
 return <div className={css.contents}>
  <p>{t('teamConfiguration.appAdoption.boundary')}</p>{error&&<p role="alert">{error}</p>}{loading&&<p role="status">{t('teamConfiguration.appAdoption.loading')}</p>}
  {saved&&<><p role="status">{t('teamConfiguration.appAdoption.saved')}</p><ApplicationAdoptionRemoteNotice resources={saved.preview.changes.map(change=>change.target)}/></>}
  {(pending||recoveryError)&&<div className={css.notice}><p>{t('teamConfiguration.appAdoption.retry')}</p>{pendingHere&&<button type="button" disabled={busy||!!recoveryError} onClick={()=>void apply(true)}>{t('teamConfiguration.restore.recover')}</button>}
   {pending&&!pendingHere&&<p>{t('teamConfiguration.adoption.otherPending')}</p>}
   {recoveryError&&<p role="alert">{localizeWorkError(locale,recoveryError)} {t('recovery.nextStep')}</p>}
   <details><summary>{t('teamConfiguration.restore.discard')}</summary><p>{t('market.skill.adoption.discardBoundary')}</p><button type="button" disabled={busy} onClick={()=>void run(async()=>{api.discard();setPreview(undefined);setConfirmed(false);setSaved(undefined);setDiscarded(true)})}>{t('recovery.discard')}</button></details>
  </div>}
  {discarded&&<p role="status">{t('recovery.discarded')}</p>}
  <div className={css.actions}><button type="button" disabled={busy||loading} onClick={()=>void run(reload)}>{t('teamConfiguration.appAdoption.refresh')}</button><button type="button" disabled={blocked||!changes.length||changes.length>100} onClick={()=>void prepare({kind:'select',changes})}>{t('teamConfiguration.adoption.preview',{count:changes.length})}</button></div>
  {changes.length>100&&<p role="status">{t('teamConfiguration.appAdoption.batchLimit')}</p>}
  {items&&!items.length&&<p>{t('teamConfiguration.appAdoption.empty')}</p>}
  <ul className={css.list}>{items?.slice(0,limit).map(s=><ChoiceRow key={applicationAdoptionKey(s)} state={s} api={api} disabled={blocked} value={choices[applicationAdoptionKey(s)]??'current'} choose={value=>{setChoices(old=>({...old,[applicationAdoptionKey(s)]:value}));setPreview(undefined);setConfirmed(false)}}/>)}</ul>
  {items&&limit<items.length&&<button type="button" onClick={()=>setLimit(v=>v+20)}>{t('teamConfiguration.restore.moreChanges')}</button>}
  {preview&&<><ApplicationAdoptionEffects key={preview.impactDigest} changes={preview.changes} showBoundary={false}/><label className={css.confirm}><input type="checkbox" disabled={blocked} checked={confirmed} onChange={event=>setConfirmed(event.target.checked)}/><span>{t('teamConfiguration.appAdoption.confirm')}</span></label><button type="button" disabled={blocked||!confirmed} onClick={()=>void apply()}>{t('teamConfiguration.adoption.apply')}</button></>}
  <details onToggle={event=>{if(event.currentTarget.open&&history===undefined&&!operation.current)void readHistory()}}><summary>{t('teamConfiguration.appAdoption.history')}</summary>
   {history?.items.length===0&&<p>{t('teamConfiguration.adoption.historyEmpty')}</p>}<ul className={css.list}>{history?.items.map(row=><li key={row.requestId}><span>{dateTime(row.createdAt)} · {row.results.length}</span><button type="button" disabled={blocked} onClick={()=>void prepare({kind:'restore',requestId:row.requestId})}>{t('teamConfiguration.adoption.restoreBatch')}</button></li>)}</ul>
   {history?.nextBefore&&<button type="button" disabled={busy} onClick={()=>void readHistory(true)}>{t('teamConfiguration.appAdoption.moreHistory')}</button>}
  </details>
 </div>
}
function ChoiceRow({state,api,disabled,value,choose}:{state:ApplicationAdoptionState;api:ApplicationAdoptionApi;disabled:boolean;value:string;choose:(value:string)=>void}){
 const {t,locale}=useI18n(),[opened,setOpened]=useState(false),[items,setItems]=useState<ApplicationAdoptionResource[]>([]),[query,setQuery]=useState(''),[appliedQuery,setAppliedQuery]=useState(''),[cursor,setCursor]=useState<string|null>(),[busy,setBusy]=useState(false),[error,setError]=useState(''),generation=useRef(0),inFlight=useRef(false)
 useEffect(()=>()=>{generation.current++},[])
 const read=async(more=false)=>{if(inFlight.current)return;inFlight.current=true;const token=++generation.current;setBusy(true);setError('');try{const text=more?appliedQuery:query,result=await api.candidates(state,text,more?cursor??undefined:undefined);if(token===generation.current){setItems(old=>more?[...old,...result.items]:result.items);setCursor(result.nextCursor);setAppliedQuery(text)}}catch(cause){if(token===generation.current)setError(localizeWorkError(locale,cause))}finally{inFlight.current=false;if(token===generation.current)setBusy(false)}}
 const options=items.filter(item=>item.libraryEntryId!==state.current.libraryEntryId),selected=items.find(item=>item.libraryEntryId===value)
 return <li><strong>{state.title}</strong><p>{t('teamConfiguration.adoption.current',{version:state.current.definition.version})}</p>
  <label><span>{t('teamConfiguration.adoption.target')}</span><select disabled={disabled} value={value} onChange={event=>choose(event.target.value)}><option value="current">{t('teamConfiguration.appAdoption.keep',{version:state.current.definition.version})}</option><option value="original">{t('teamConfiguration.appAdoption.original',{version:state.original.definition.version})}</option>{options.map(item=><option key={item.libraryEntryId!} value={item.libraryEntryId!}>{item.definition.title} · {item.definition.version}</option>)}{value!=='current'&&value!=='original'&&!selected&&<option value={value}>{t('teamConfiguration.appAdoption.selected')}</option>}</select></label>
  <details onToggle={event=>{if(event.currentTarget.open&&!opened){setOpened(true);void read()}}}><summary>{t('teamConfiguration.appAdoption.chooseInstalled')}</summary>{opened&&<>
   <form onSubmit={event=>{event.preventDefault();void read()}}><label><span>{t('teamConfiguration.appAdoption.search')}</span><input maxLength={200} value={query} onChange={event=>setQuery(event.target.value)}/></label><button type="submit" disabled={disabled||busy}>{t('teamConfiguration.appAdoption.search')}</button></form>
   {busy&&<p role="status">{t('teamConfiguration.appAdoption.loading')}</p>}{error&&<p role="alert">{error}</p>}
   {cursor===null&&!items.length&&!busy&&!error&&<p>{t('teamConfiguration.appAdoption.noVersions')}</p>}
   {cursor&&<button type="button" disabled={disabled||busy} onClick={()=>void read(true)}>{t('teamConfiguration.appAdoption.moreVersions')}</button>}
  </>}</details>
 </li>
}
