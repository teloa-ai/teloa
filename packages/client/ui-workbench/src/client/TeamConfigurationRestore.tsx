import {useEffect,useMemo,useRef,useState} from 'react'
import type {TeamConfigurationComparison,TeamConfigurationRestorePreview,TeamConfigurationRestoreReceipt} from '@teloa/contract'
import type {TeamConfigurationRestoreApi} from './team-configuration-restore-api.js'
import {useI18n} from './i18n/provider.js'
import {localizeWorkError} from './i18n/errors.js'
import css from './TeamConfigurationHistory.module.css'

export function TeamConfigurationRestore({api,comparison,changed}:{api:TeamConfigurationRestoreApi;comparison:TeamConfigurationComparison;changed:()=>void}){
 const {t,locale}=useI18n(),origin=useMemo(()=>({}),[api,comparison.comparisonHash]),active=useRef<object>();active.current=origin
 const [value,setValue]=useState<{origin:object;preview?:TeamConfigurationRestorePreview|undefined;receipt?:TeamConfigurationRestoreReceipt|undefined;busy:boolean;error?:string|undefined;confirmed:boolean}>({origin,busy:false,confirmed:false}),inFlight=useRef(false)
 const state:typeof value=value.origin===origin?value:{origin,busy:false,confirmed:false},pending=api.pending(),recoveryError=api.recoveryMessage(),scope=comparison.scope,version=comparison.target.version
 useEffect(()=>{active.current=origin;inFlight.current=false;return()=>{active.current=undefined}},[origin])
 const patch=(next:Partial<typeof value>)=>{if(active.current===origin)setValue(old=>({...old?.origin===origin?old:{origin,busy:false,confirmed:false},...next}))}
 const prepare=async()=>{
  if(inFlight.current)return;inFlight.current=true;setValue({origin,busy:true,confirmed:false})
  try{const preview=await api.preview(scope,version);if(preview.comparison.comparisonHash!==comparison.comparisonHash)patch({error:t('teamConfiguration.restore.changed')});else patch({preview})}
  catch(error){patch({error:localizeWorkError(locale,error)})}finally{if(active.current===origin){inFlight.current=false;patch({busy:false})}}
 }
 const apply=async(recover=false)=>{
  if(inFlight.current||!recover&&(!state.preview||!state.confirmed))return;inFlight.current=true;patch({busy:true,error:undefined})
  try{const receipt=recover?await api.recover(scope,version):await api.confirm(state.preview!);if(active.current===origin){patch({receipt,preview:undefined,confirmed:false});changed()}}
  catch(error){patch({error:localizeWorkError(locale,error),confirmed:false})}finally{if(active.current===origin){inFlight.current=false;patch({busy:false})}}
 }
 const mine=pending?.scope===scope&&pending.version===version,blocked=!!state.preview?.blockers.length
 const employeeName=(roleId:string)=>'employees'in comparison.target.snapshot?comparison.target.snapshot.employees.find(e=>e.roleId===roleId)?.definition.name??roleId:roleId
 return <section className={css.restore} aria-label={t('teamConfiguration.restore.title')}>
  <h4>{t('teamConfiguration.restore.title')}</h4>
  {state.error&&<p role="alert">{state.error}</p>}
  {recoveryError&&<p role="alert">{t('teamConfiguration.restore.localError')}</p>}
  {state.receipt&&<p role="status">{t('teamConfiguration.restore.applied',{version:state.receipt.result.version})}</p>}
  {(pending||recoveryError)?<>
   <p>{pending?t('teamConfiguration.restore.pending',{scope:pending.scope,version:pending.version}):t('teamConfiguration.restore.discardNote')}</p>
   {mine&&<button type="button" disabled={state.busy} onClick={()=>void apply(true)}>{t('teamConfiguration.restore.recover')}</button>}
   <details><summary>{t('teamConfiguration.restore.discard')}</summary><p>{t('teamConfiguration.restore.discardNote')}</p><button type="button" disabled={state.busy} onClick={()=>{try{api.discard();setValue({origin,busy:false,confirmed:false})}catch(error){patch({error:localizeWorkError(locale,error)})}}}>{t('teamConfiguration.restore.discardConfirm')}</button></details>
  </>:<>
   <button type="button" disabled={state.busy||!comparison.differences.length} onClick={()=>void prepare()}>{t('teamConfiguration.restore.prepare')}</button>
   {state.preview&&<>
    <p>{t('teamConfiguration.restore.boundary')}</p>
    {blocked?<ul>{state.preview.blockers.map(blocker=><li key={blocker.key+blocker.code}><span>{comparison.differences.find(d=>d.key===blocker.key)?.label||t(`teamConfiguration.layer.${blocker.layer}`)}</span> — {t(`teamConfiguration.restore.blocker.${blocker.code}`)}</li>)}</ul>:<>
     {!!state.preview.employees.some(e=>e.pause)&&<p>{t('teamConfiguration.restore.pause',{employees:state.preview.employees.filter(e=>e.pause).map(e=>employeeName(e.roleId)).join(' / ')})}</p>}
     <label className={css.confirm}><input type="checkbox" checked={state.confirmed} disabled={state.busy} onChange={event=>patch({confirmed:event.target.checked})}/><span>{t('teamConfiguration.restore.confirm')}</span></label>
     <button type="button" disabled={state.busy||!state.confirmed} onClick={()=>void apply()}>{t('teamConfiguration.restore.apply')}</button>
    </>}
   </>}
  </>}
  {state.busy&&<p role="status">{t('teamConfiguration.restore.working')}</p>}
 </section>
}
