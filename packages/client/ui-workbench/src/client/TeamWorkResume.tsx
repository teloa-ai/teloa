import {useEffect,useMemo,useRef,useState} from 'react'
import type {TeamWorkResumePreview} from '@teloa/contract'
import type {TeamWorkResumeApi} from './team-work-resume-api.js'
import {useI18n} from './i18n/provider.js'
import {localizeWorkError} from './i18n/errors.js'
import css from './TeamConfigurationHistory.module.css'

/** 用户展开并点击时才检查；回包只更新原业务，恢复后只刷新当前接单状态。 */
export function TeamWorkResume({api,scope,changed,history}:{api:TeamWorkResumeApi;scope:string;changed:()=>Promise<void>;history?:()=>void}){
 const {t,locale}=useI18n(),origin=useMemo(()=>({}),[api,scope]),active=useRef<object>(),busy=useRef<object>()
 const [value,setValue]=useState<{origin:object;preview?:TeamWorkResumePreview|undefined;busy:boolean;error?:string|undefined;done?:boolean;discarded?:boolean;shown?:number}>()
 active.current=origin
 useEffect(()=>{active.current=origin;return()=>{if(active.current===origin)active.current=undefined}},[origin])
 const state:NonNullable<typeof value>=value?.origin===origin?value:{origin,busy:false},pending=api.pending(),recoveryError=api.recoveryMessage()
 const patch=(next:Partial<NonNullable<typeof value>>)=>{if(active.current===origin)setValue(old=>({...old?.origin===origin?old:{origin,busy:false},...next}))}
 const run=async(action:'check'|'confirm'|'recover')=>{
  if(busy.current===origin)return
  busy.current=origin;patch({busy:true,error:undefined})
  try{
   if(action==='check'){const preview=await api.preview(scope);patch({preview,done:false,shown:20})}
   else{if(action==='recover')await api.recover(scope);else{if(!state.preview)return;await api.confirm(state.preview)}patch({done:true,preview:undefined});if(active.current===origin)await changed()}
  }catch(error){patch({error:localizeWorkError(locale,error)})}finally{if(busy.current===origin)busy.current=undefined;patch({busy:false})}
 }
 return <details className={css.panel}><summary>{t('teamWork.resume.title')}</summary>
  <p>{t('teamWork.resume.note')}</p>
  {history&&<button type="button" onClick={history}>{t('teamConfiguration.title')}</button>}
  {state.error&&<p role="alert">{state.error}</p>}
  {state.done&&<p role="status">{t('teamWork.resume.done')}</p>}
  {state.discarded&&<p role="status">{t('recovery.discarded')}</p>}
  {recoveryError&&<p role="alert">{t('teamConfiguration.restore.localError')}</p>}
  {pending||recoveryError?<>
   <p>{t('teamWork.resume.pending')}</p>
   {pending?.scope===scope&&<button type="button" disabled={state.busy} onClick={()=>void run('recover')}>{t('teamConfiguration.restore.recover')}</button>}
   <details><summary>{t('teamConfiguration.restore.discard')}</summary><p>{t('teamWork.resume.discardNote')}</p><button type="button" disabled={state.busy} onClick={()=>{try{api.discard();setValue({origin,busy:false,discarded:true})}catch(error){patch({error:localizeWorkError(locale,error)})}}}>{t('recovery.discard')}</button></details>
  </>:<>
   <button type="button" disabled={state.busy} onClick={()=>void run('check')}>{t('teamWork.resume.check')}</button>
   {state.preview&&<>
    <p>{t('teamWork.resume.paused',{employees:state.preview.employees.filter(e=>e.state==='paused').length,plans:state.preview.plans.filter(p=>p.state==='paused').length})}</p>
    {state.preview.blockers.length?<><ul className={css.changes}>{state.preview.blockers.slice(0,state.shown??20).map(b=><li key={b.kind+':'+b.id}>{b.title} — {b.message}</li>)}</ul>{(state.shown??20)<state.preview.blockers.length&&<button type="button" onClick={()=>patch({shown:(state.shown??20)+20})}>{t('teamWork.resume.more')}</button>}</>:<><p>{t('teamWork.resume.ready')}</p><button type="button" disabled={state.busy} onClick={()=>void run('confirm')}>{t('teamWork.resume.title')}</button></>}
   </>}
  </>}
 </details>
}
