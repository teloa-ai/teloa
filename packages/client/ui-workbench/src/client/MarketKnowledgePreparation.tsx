import {useState,useSyncExternalStore} from 'react'
import type {BusinessScopeLabel,MarketKnowledgePreparationReceipt,MarketLibraryEntry} from '@teloa/contract'
import type {MarketLibraryApi} from './market-library-api.js'
import {useI18n} from './i18n/provider.js'
import {localizeWorkError} from './i18n/errors.js'
import {useCollectionWindow} from './collection-window.js'
import {CollectionFooter} from './CollectionFooter.js'
import css from './MarketLibraryInstall.module.css'

type Props={api:MarketLibraryApi;entries:readonly MarketLibraryEntry[];spaces:readonly BusinessScopeLabel[];openResource?:((id:string)=>void)|undefined}

export function MarketKnowledgePreparation(props:Props){
 const {locale}=useI18n(),[open,setOpen]=useState(false)
 if(!props.entries.length)return null
 return <details onToggle={event=>setOpen(event.currentTarget.open)}>
  <summary>{locale.startsWith('zh')?'加入业务资料':'Add to business knowledge'}</summary>
  {open&&<Preparation {...props}/>}
 </details>
}

function Preparation({api,entries,spaces,openResource}:Props){
 const {locale}=useI18n(),c=(zh:string,en:string)=>locale.startsWith('zh')?zh:en
 const status=useSyncExternalStore(api.subscribe,api.getKnowledgeStatus,api.getKnowledgeStatus)
 const targets=spaces.filter(space=>space.scope!=='general')
 const [scope,setScope]=useState(''),[selected,setSelected]=useState<string[]>([]),[error,setError]=useState<unknown>()
 const [result,setResult]=useState<MarketKnowledgePreparationReceipt>()
 const chosen=entries.length===1?[entries[0]!.id]:selected.filter(id=>entries.some(entry=>entry.id===id))
 const window=useCollectionWindow(entries,entry=>entry.id)
 const run=async(retry=false)=>{
  setError(undefined);setResult(undefined)
  try{setResult(await (retry?api.retryKnowledge():api.prepareKnowledge(scope,chosen)))}
  catch(error){setError(error)}
 }
 const targetTitle=(id:string)=>targets.find(target=>target.scope===id)?.title??id
 const blocked=status.saving||!!status.pending
 return <section className={css.panel} aria-label={c('加入业务资料','Add to business knowledge')}>
  {(error!==undefined||status.error!==undefined)&&<p role="alert">{localizeWorkError(locale,error??status.error)}</p>}
  {status.pending?<div className={css.actions}>
   <p role="status">{c('加入结果待核对','Addition needs checking')} · {targetTitle(status.pending.scope)}</p>
   <button type="button" disabled={status.saving} onClick={()=>void run(true)}>{c('核对原请求','Check original request')}</button>
  </div>:<form onSubmit={event=>{event.preventDefault();void run()}}>
   <label className={css.check}>{c('目标业务','Business')} <select value={scope} disabled={blocked} onChange={event=>{setScope(event.target.value);setResult(undefined)}}>
    <option value="">{c('选择业务','Select business')}</option>
    {targets.map(item=><option key={item.scope} value={item.scope}>{item.title}</option>)}
   </select></label>
   {entries.length>1&&<>
    <ul className={css.list}>{window.items.map(entry=><li key={entry.id}><label className={css.check}>
     <input type="checkbox" checked={selected.includes(entry.id)} disabled={blocked} onChange={event=>{
      const checked=event.target.checked
      setSelected(old=>checked?[...old,entry.id]:old.filter(id=>id!==entry.id));setResult(undefined)
     }}/>{entry.title} · {entry.version}
    </label></li>)}</ul>
    <CollectionFooter {...window}/>
   </>}
   {chosen.length>100&&<p role="status">{c('每次最多加入 100 项知识。','Add up to 100 knowledge items at a time.')}</p>}
   <button type="submit" disabled={blocked||!targets.some(target=>target.scope===scope)||!chosen.length||chosen.length>100}>{c('加入所选资料','Add selected knowledge')}</button>
  </form>}
  {status.error!==undefined&&<button type="button" disabled={status.saving} onClick={()=>{
   try{api.discardKnowledgeRecovery();setError(undefined)}catch(error){setError(error)}
  }}>{c('清除本机核对记录','Clear local recovery record')}</button>}
  {result&&<>
   <p role="status">{targetTitle(result.scope)} · {result.items.length} {c('项知识的加入记录已确认。','knowledge additions confirmed.')}</p>
   {openResource&&result.items.map(item=><button key={item.resourceId} type="button" onClick={()=>openResource(item.resourceId)}>
    {c('查看资料','View knowledge')} {entries.find(entry=>entry.id===item.entryId)?.title??''}
   </button>)}
  </>}
 </section>
}
