import {useState,useSyncExternalStore} from 'react'
import type {BusinessScopeLabel,MarketEmployeeAdoptionReceipt,MarketKnowledgePreparationReceipt,MarketLibraryEntry} from '@teloa/contract'
import type {MarketLibraryApi} from './market-library-api.js'
import {useI18n} from './i18n/provider.js'
import {localizeWorkError} from './i18n/errors.js'
import {useCollectionWindow} from './collection-window.js'
import {CollectionFooter} from './CollectionFooter.js'
import css from './MarketLibraryInstall.module.css'

type Common={api:MarketLibraryApi;entries:readonly MarketLibraryEntry[];spaces:readonly BusinessScopeLabel[]}
type Knowledge=Common&{openResource?:((id:string)=>void)|undefined}
type Employees=Common&{openLoad?:((loadId:string)=>void)|undefined;onAdopted?:(()=>void)|undefined}
type Props=({kind:'knowledge'}&Knowledge)|({kind:'employee'}&Employees)

export function MarketKnowledgePreparation(props:Knowledge){return <TeamPreparation {...props} kind="knowledge"/>}
export function MarketEmployeePreparation(props:Employees){return <TeamPreparation {...props} kind="employee"/>}

function TeamPreparation(props:Props){
 const {locale}=useI18n(),[open,setOpen]=useState(false)
 if(!props.entries.length)return null
 const label=props.kind==='employee'?(locale.startsWith('zh')?'采用员工模板':'Adopt employee templates'):(locale.startsWith('zh')?'加入业务资料':'Add to business knowledge')
 return <details onToggle={event=>setOpen(event.currentTarget.open)}>
  <summary>{label}</summary>
  {open&&<Preparation {...props} label={label}/>}
 </details>
}

function Preparation(props:Props&{label:string}){
 const {api,entries,spaces,label}=props
 const {locale}=useI18n(),c=(zh:string,en:string)=>locale.startsWith('zh')?zh:en
 const employees=props.kind==='employee'
 const getStatus=employees?api.employeeAdoptions.getStatus:api.getKnowledgeStatus
 const status=useSyncExternalStore(api.subscribe,getStatus,getStatus)
 const targets=spaces.filter(space=>space.scope!=='general'&&(!employees||space.kind==='domain'&&space.workState!=='draining'))
 const [scope,setScope]=useState(''),[selected,setSelected]=useState<string[]>([]),[error,setError]=useState<unknown>()
 const [result,setResult]=useState<MarketKnowledgePreparationReceipt|MarketEmployeeAdoptionReceipt>()
 const chosen=entries.length===1?[entries[0]!.id]:selected.filter(id=>entries.some(entry=>entry.id===id))
 const window=useCollectionWindow(entries,entry=>entry.id)
 const run=async(retry=false)=>{
  setError(undefined);setResult(undefined)
  try{
   if(props.kind==='employee'){
    setResult(await (retry?api.employeeAdoptions.retry():api.employeeAdoptions.prepare(scope,chosen)))
    props.onAdopted?.()
   }else setResult(await (retry?api.retryKnowledge():api.prepareKnowledge(scope,chosen)))
  }
  catch(error){setError(error)}
 }
 const targetTitle=(id:string)=>targets.find(target=>target.scope===id)?.title??id
 const blocked=status.saving||!!status.pending
 return <section className={css.panel} aria-label={label}>
  {(error!==undefined||status.error!==undefined)&&<p role="alert">{localizeWorkError(locale,error??status.error)}</p>}
  {status.pending?<div className={css.actions}>
   <p role="status">{employees?c('采用结果待核对','Adoption needs checking'):c('加入结果待核对','Addition needs checking')} · {targetTitle(status.pending.scope)}</p>
   <button type="button" disabled={status.saving} onClick={()=>void run(true)}>{c('核对原请求','Check original request')}</button>
  </div>:<form onSubmit={event=>{event.preventDefault();void run()}}>
   <label className={css.check}>{c('目标业务','Business')} <select value={scope} disabled={blocked} onChange={event=>{setScope(event.target.value);setResult(undefined)}}>
    <option value="">{c('选择业务','Select business')}</option>
    {targets.map(item=><option key={item.scope} value={item.scope}>{item.title}{employees&&item.workState==='archived'?c('（已归档）',' (archived)'):''}</option>)}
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
   {chosen.length>100&&<p role="status">{c('每次最多选择 100 项。','Select up to 100 items at a time.')}</p>}
   <button type="submit" disabled={blocked||!targets.some(target=>target.scope===scope)||!chosen.length||chosen.length>100}>{employees?c('采用所选模板','Adopt selected templates'):c('加入所选资料','Add selected knowledge')}</button>
  </form>}
  {status.error!==undefined&&<button type="button" disabled={status.saving} onClick={()=>{
   try{(employees?api.employeeAdoptions.discard:api.discardKnowledgeRecovery)();setError(undefined)}catch(error){setError(error)}
  }}>{c('清除本机核对记录','Clear local recovery record')}</button>}
  {result&&<>
   <p role="status">{targetTitle(result.scope)} · {result.items.length} {employees?c('项员工模板已采用。','employee templates adopted.'):c('项知识的加入记录已确认。','knowledge additions confirmed.')}</p>
   {result.items.map(item=>{
    const title=entries.find(entry=>entry.id===item.entryId)?.title??''
    if('loadId' in item&&props.kind==='employee'&&props.openLoad){
     return <button key={item.itemInstanceId} type="button" onClick={()=>props.openLoad?.(item.loadId)}>{c('准备员工','Prepare employee')} {title}</button>
    }
    if('resourceId' in item&&props.kind==='knowledge'&&props.openResource){
     return <button key={item.resourceId} type="button" onClick={()=>props.openResource?.(item.resourceId)}>{c('查看资料','View knowledge')} {title}</button>
    }
    return null
   })}
  </>}
 </section>
}
