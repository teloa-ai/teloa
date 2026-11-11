import {ValueChange} from './ValueChange.js'
import {useMemo,useState} from 'react'
import {applicationAdoptionKey,type TeamPackageApplicationVersions} from '@teloa/contract'
import {ApplicationAdoptionEmployees,ApplicationAdoptionRemoteNotice} from './ApplicationAdoptionEffects.js'
import {useI18n} from './i18n/provider.js'
import css from './KnowledgeAdoptionPanel.module.css'

export function PackageApplicationVersions({value}:{value:TeamPackageApplicationVersions}){
 const {t}=useI18n(),[open,setOpen]=useState(false),[limit,setLimit]=useState(20)
 const afterKeys=useMemo(()=>new Set(value.after.map(applicationAdoptionKey)),[value]),count=value.after.length+value.before.filter(v=>!afterKeys.has(applicationAdoptionKey(v))).length
 const rows=useMemo(()=>{
  if(!open)return []
  const before=new Map(value.before.map(v=>[applicationAdoptionKey(v),v.resource]))
  return [...value.after.map(v=>({...v,after:true,before:before.get(applicationAdoptionKey(v))})),...value.before.filter(v=>!afterKeys.has(applicationAdoptionKey(v))).map(v=>({...v,after:false,before:undefined,employees:[]}))]
 },[value,afterKeys,open])
 return <section className={css.notice} aria-label={t('teamConfiguration.appAdoption.impact')}>
  <h5>{t('teamConfiguration.appAdoption.impact')}</h5><p>{t('teamConfiguration.appAdoption.boundary')}</p>
  <ApplicationAdoptionRemoteNotice resources={value.after.map(change=>change.resource)}/>
  {value.after.some(v=>v.employees.some(e=>!e.ready))&&<p role="status">{t('teamConfiguration.appAdoption.unready')}</p>}
  <details onToggle={event=>setOpen(event.currentTarget.open)}><summary>{t('teamConfiguration.appAdoption.changes',{count})}</summary>{open&&<>
   <ul className={css.list}>{rows.slice(0,limit).map(v=><li key={applicationAdoptionKey(v)}><strong>{v.resource.definition.title}</strong><p>{v.before?<ValueChange before={v.before.definition.version} after={v.resource.definition.version}/>:t(v.after?'teamConfiguration.restore.applicationVersion':'teamConfiguration.restore.applicationRemove',{version:v.resource.definition.version})}</p>{!!v.employees.length&&<ApplicationAdoptionEmployees employees={v.employees}/>}</li>)}</ul>
   {limit<rows.length&&<button type="button" onClick={()=>setLimit(v=>v+20)}>{t('teamConfiguration.restore.moreChanges')}</button>}
  </>}</details>
 </section>
}
