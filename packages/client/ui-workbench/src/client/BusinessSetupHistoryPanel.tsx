import {useEffect,useRef,useState} from 'react'
import {businessSetupRestoreKey,type BusinessSetupHistory,type BusinessSetupHistoryVersion,type BusinessSetupRestoreSelection} from '@teloa/contract'
import type {BusinessBuilderApi} from './business-builder-api.js'
import {useI18n} from './i18n/provider.js'
import css from './BusinessSetupManualEditor.module.css'

/** 只读正式配置版本；回到旧版须由宿主打开新草案，随后复核/采用成新版本。 */
export function BusinessSetupHistoryPanel({api,scope,onRestore,current}:{api:BusinessBuilderApi;scope:string;onRestore:(version:number,hash:string,selection?:BusinessSetupRestoreSelection)=>Promise<void>;current?:()=>boolean}){
 const {t}=useI18n(),[history,setHistory]=useState<BusinessSetupHistory>(),[busy,setBusy]=useState(false),[error,setError]=useState(false),epoch=useRef(0),flight=useRef(false)
 const [detail,setDetail]=useState<BusinessSetupHistoryVersion>(),[selected,setSelected]=useState<string[]>([]),[attempt,setAttempt]=useState<string>(),details=useRef(new Map<string,BusinessSetupHistoryVersion>())
 const load=async(beforeVersion?:number)=>{if(flight.current)return;const generation=epoch.current;flight.current=true;setBusy(true);setError(false);try{const next=await api.setupHistory({scope,...(beforeVersion?{beforeVersion}:{})});if(generation===epoch.current&&current?.()!==false)setHistory(previous=>beforeVersion&&previous?{...next,items:[...previous.items,...next.items]}:next)}catch{if(generation===epoch.current&&current?.()!==false)setError(true)}finally{if(generation===epoch.current){flight.current=false;setBusy(false)}}}
 useEffect(()=>{const generation=++epoch.current;flight.current=false;setHistory(undefined);setDetail(undefined);setSelected([]);setAttempt(undefined);details.current.clear();void load();return()=>{if(epoch.current===generation)epoch.current++}},[api,scope])
 const choose=async(version:number,hash:string)=>{
  if(flight.current||attempt||current?.()===false)return
  const key=history?.currentVersion+':'+hash,cached=details.current.get(key)
  if(cached){setDetail(cached);setSelected([]);return}
  const generation=epoch.current;flight.current=true;setBusy(true);setError(false)
  try{const value=await api.setupHistoryVersion({scope,version,expectedHash:hash});if(generation===epoch.current&&current?.()!==false){if(details.current.size>=8)details.current.delete(details.current.keys().next().value!);details.current.set(key,value);setDetail(value);setSelected([])}}catch{if(generation===epoch.current&&current?.()!==false)setError(true)}finally{if(generation===epoch.current){flight.current=false;setBusy(false)}}
 }
 const restore=async(version:number,hash:string,selection?:BusinessSetupRestoreSelection)=>{if(flight.current||current?.()===false)return;const key=version+':'+(selection?'resources':'all');if(attempt&&attempt!==key)return;setAttempt(key);const generation=epoch.current;flight.current=true;setBusy(true);setError(false);try{await onRestore(version,hash,selection)}catch{if(generation===epoch.current&&current?.()!==false)setError(true)}finally{if(generation===epoch.current){flight.current=false;setBusy(false)}}}
 return <section className={css.editor} aria-label={t('business.history.title')}><h3>{t('business.history.title')}</h3><p>{t('business.history.note')}</p>{error&&<p role="alert">{t('business.manual.error')}</p>}{!history&&<button disabled={busy} onClick={()=>void load()}>{t('business.manual.reload')}</button>}
  {history?.items.map(row=><div key={row.version} className={css.item}><strong>{row.title} · v{row.version}</strong><p>{new Date(row.createdAt).toLocaleString()} · {t('business.history.pages',{count:row.pages})}</p>
   {row.restoration&&<p>{t(row.restoration.status==='exact'?'business.history.exact':'business.history.customized',{version:row.restoration.sourceVersion})}</p>}
   {row.version===history.currentVersion?<span>{t('business.history.current')}</span>:<div className={css.actions}><button disabled={busy||!!attempt&&attempt!==row.version+':all'} onClick={()=>void restore(row.version,row.hash)}>{t('business.history.restore')}</button><button disabled={busy||!!attempt} onClick={()=>void choose(row.version,row.hash)}>{t('business.history.choose')}</button></div>}
   {detail?.version===row.version&&<fieldset disabled={busy||!!attempt}><legend>{t('business.history.choose')} · v{row.version}</legend><p>{t('business.history.selectionNote')}</p>
    <div className={css.actions}><button onClick={()=>setSelected(detail.resources.map(businessSetupRestoreKey))}>{t('business.history.selectAll')}</button><button onClick={()=>setSelected([])}>{t('business.history.clear')}</button></div>
    {detail.resources.map(resource=>{const key=businessSetupRestoreKey(resource);return <label key={key} className={css.check}><input type="checkbox" checked={selected.includes(key)} onChange={event=>setSelected(previous=>event.target.checked?[...previous,key]:previous.filter(id=>id!==key))}/><span>{resource.title} · {t('business.history.kind.'+resource.kind)}{!resource.inTarget&&<small> · {t('business.history.remove')}</small>}</span></label>})}
   </fieldset>}
   {detail?.version===row.version&&<button disabled={busy||!selected.length||!!attempt&&attempt!==row.version+':resources'} onClick={()=>void restore(row.version,row.hash,{kind:'resources',resources:detail.resources.filter(r=>selected.includes(businessSetupRestoreKey(r))).map(({kind,localId})=>({kind,localId}))})}>{t('business.history.restoreSelected')}</button>}
  </div>)}
  {history?.beforeVersion&&<button disabled={busy} onClick={()=>void load(history.beforeVersion!)}>{t('business.history.more')}</button>}
 </section>
}
