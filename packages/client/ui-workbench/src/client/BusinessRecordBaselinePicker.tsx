import {useEffect,useRef,useState} from 'react'
import type {BusinessRecordBaselinePage,BusinessRecordBaselineSummary} from '@teloa/contract'
import type {BusinessRecordApi} from './business-record-api.js'
import {useI18n} from './i18n/provider.js'
import css from './BusinessRecordPage.module.css'

type Props={api:BusinessRecordApi;scope:string;type:string;selected:BusinessRecordBaselineSummary|undefined;select:(item?:BusinessRecordBaselineSummary)=>void}
const key=(item:BusinessRecordBaselineSummary)=>item.mappingId+':'+item.generation

export function BusinessRecordBaselinePicker({api,scope,type,selected,select}:Props){
 const {t,dateTime}=useI18n(),[page,setPage]=useState<BusinessRecordBaselinePage>(),[busy,setBusy]=useState(false),[failed,setFailed]=useState(false)
 const request=useRef<AbortController>()
 useEffect(()=>()=>request.current?.abort(),[])
 const load=async(more=false)=>{
  if(request.current)return
  const abort=new AbortController();request.current=abort
  const cursor=more?page?.nextCursor:undefined
  setBusy(true);setFailed(false)
  try{
   const next=await api.baselines({scope,type,limit:20,...cursor?{cursor}:{}},abort.signal)
   if(!abort.signal.aborted)setPage({...next,items:more?[...(page?.items??[]),...next.items]:next.items})
  }catch{if(!abort.signal.aborted)setFailed(true)}
  finally{request.current=undefined;if(!abort.signal.aborted)setBusy(false)}
 }
 return <div className={css.baselines}>
  <details onToggle={event=>{if(event.currentTarget.open)void load()}}>
   <summary>{t('business.records.baselines')}</summary>
   {busy&&<p role="status">{t('business.records.loading')}</p>}
   {failed&&<p role="alert">{t('business.records.readError')} <button type="button" onClick={()=>void load()}>{t('business.records.retry')}</button></p>}
   {!busy&&!failed&&page?.items.length===0&&<p>{t('business.records.baselinesEmpty')}</p>}
   {!!page?.items.length&&<ul>{page.items.map(item=><li key={key(item)}><button type="button" aria-pressed={selected&&key(selected)===key(item)||false} onClick={()=>select(item)}>
    <span>{item.title} · {t('business.records.baselineGeneration',{generation:item.generation})}</span>
    <small>{item.source} · {dateTime(item.createdAt)} · {t(item.current?'business.records.collection.current':'business.records.collection.previous')}</small>
   </button></li>)}</ul>}
   {page?.nextCursor&&<button type="button" disabled={busy} onClick={()=>void load(true)}>{t('business.records.more')}</button>}
  </details>
  {selected&&<div className={css.baselineSelection}>
   <span>{selected.title} · {selected.source} · {t('business.records.baselineGeneration',{generation:selected.generation})}</span>
   <button type="button" onClick={()=>select()}>{t('business.records.clearBaseline')}</button>
  </div>}
 </div>
}
