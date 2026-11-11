import {useEffect,useRef,useState} from 'react'
import {industryAutomaticUpdateKinds,readIndustryAutomaticUpdatePolicy,type IndustryAutomaticUpdatePolicy,type IndustryAutomaticUpdateView} from '@teloa/contract'
import type {IndustryLoadApi,IndustryLoadRecord} from './industry-load-api.js'
import {useI18n} from './i18n/provider.js'
import css from './MarketPage.module.css'

export function IndustryAutomaticUpdatePanel({api,load,refreshLoad}:{
 api:IndustryLoadApi['automaticUpdates']
 load:IndustryLoadRecord
 refreshLoad?:(loadId:string)=>Promise<void>
}){
 const {t}=useI18n(),[open,setOpen]=useState(false),[attempt,setAttempt]=useState(0)
 const [view,setView]=useState<IndustryAutomaticUpdateView>(),[draft,setDraft]=useState<IndustryAutomaticUpdatePolicy>()
 const [error,setError]=useState<'read'|'save'|'policy'>(),[busy,setBusy]=useState(false)
 const request=useRef<{id:string;key:string}>(),mounted=useRef(true)
 useEffect(()=>{mounted.current=true;return()=>{mounted.current=false}},[])
 useEffect(()=>{
  if(!open)return
  let live=true
  void api.get(load.id).then(value=>{
   if(!live)return
   setView(value);setError(undefined)
   setDraft(value.policy??{sourceKey:value.sources[0]?.key??'',minimumVersion:load.templateVersion,maximumVersion:'',changes:[]})
  },()=>{if(live)setError('read')})
  return()=>{live=false}
 },[api,load.id,load.templateVersion,open,attempt])
 const save=async(value:IndustryAutomaticUpdatePolicy|null)=>{
  if(!view||busy)return
  let policy:IndustryAutomaticUpdatePolicy|null
  try{policy=value===null?null:readIndustryAutomaticUpdatePolicy(value)}catch{setError('policy');return}
  const key=JSON.stringify([view.version,policy])
  if(request.current?.key!==key)request.current={key,id:crypto.randomUUID()}
  setBusy(true);setError(undefined)
  try{
   const result=await api.set({requestId:request.current.id,loadId:load.id,expectedVersion:view.version,policy})
   if(mounted.current)setView({...view,...result,observation:null})
   request.current=undefined
  }catch{if(mounted.current)setError('save')}
  finally{if(mounted.current)setBusy(false)}
 }
 return <details onToggle={event=>setOpen(event.currentTarget.open)}>
  <summary>{t('market.automaticUpdates.title')}</summary>
  {open&&<>
   {error&&<p role="alert">{t(`market.automaticUpdates.error.${error}`)}</p>}
   {!view&&!error&&<p role="status">{t('market.catalog.solution.loading')}</p>}
   {view&&<p role="status">{t(view.policy?'market.automaticUpdates.enabled':'market.automaticUpdates.notify')}</p>}
   {view?.observation&&<p role="status">
    {t(view.observation.state==='adopted'?'market.automaticUpdates.adopted':'market.automaticUpdates.review',{version:view.observation.candidateVersion})}
    {view.observation.reason&&<> {t(`market.automaticUpdates.reason.${view.observation.reason}`)}</>}
   </p>}
   {view&&view.activeLoadId&&view.activeLoadId!==load.id&&refreshLoad?
    <button type="button" disabled={busy} onClick={()=>{const successor=view.activeLoadId!;setBusy(true);void refreshLoad(successor).catch(()=>setError('read')).finally(()=>{if(mounted.current)setBusy(false)})}}>{t('market.automaticUpdates.openCurrent')}</button>:
    view&&draft&&view.sources.length>0?
     <form className={css.automaticUpdateForm} aria-label={t('market.automaticUpdates.title')} onSubmit={event=>{event.preventDefault();void save(draft)}}>
      <label>{t('market.automaticUpdates.source')}
       <select disabled={busy} value={draft.sourceKey} onChange={event=>setDraft({...draft,sourceKey:event.target.value})}>
        {view.sources.map(source=><option key={source.key} value={source.key}>{source.label}</option>)}
       </select>
      </label>
      <label>{t('market.automaticUpdates.minimum')}
       <input required maxLength={100} disabled={busy} value={draft.minimumVersion} onChange={event=>setDraft({...draft,minimumVersion:event.target.value})}/>
      </label>
      <label>{t('market.automaticUpdates.maximum')}
       <input required maxLength={100} disabled={busy} value={draft.maximumVersion} onChange={event=>setDraft({...draft,maximumVersion:event.target.value})}/>
      </label>
      <fieldset disabled={busy}>
       <legend>{t('market.automaticUpdates.changes')}</legend>
       {industryAutomaticUpdateKinds.map(kind=><label key={kind}>
        <input type="checkbox" checked={draft.changes.includes(kind)} onChange={event=>setDraft({...draft,
         changes:event.target.checked?[...draft.changes,kind]:draft.changes.filter(current=>current!==kind),
        })}/>
        {t(`market.automaticUpdates.change.${kind}`)}
       </label>)}
      </fieldset>
      <p className={css.actionHint}>{t('market.automaticUpdates.boundary')}</p>
      <button type="submit" disabled={busy||!draft.changes.length}>{t('market.automaticUpdates.save')}</button>
     </form>:
     view&&<p>{t('market.automaticUpdates.noSource')}</p>}
   {view?.policy&&<button type="button" disabled={busy} onClick={()=>void save(null)}>{t('market.automaticUpdates.turnOff')}</button>}
   <button type="button" disabled={busy} onClick={()=>setAttempt(count=>count+1)}>{t('market.automaticUpdates.refresh')}</button>
  </>}
 </details>
}
