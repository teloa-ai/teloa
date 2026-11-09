import {ValueChange} from './ValueChange.js'
import {useMemo,useState} from 'react'
import {knowledgeAdoptionKey,type TeamPackageKnowledgeVersions} from '@teloa/contract'
import {useI18n} from './i18n/provider.js'
import css from './KnowledgeAdoptionPanel.module.css'

export function PackageKnowledgeVersions({value}:{value:TeamPackageKnowledgeVersions}){
 const {t}=useI18n(),[open,setOpen]=useState(false),[limit,setLimit]=useState(20)
 const afterKeys=useMemo(()=>new Set(value.after.map(knowledgeAdoptionKey)),[value]),count=value.after.length+value.before.filter(v=>!afterKeys.has(knowledgeAdoptionKey(v))).length
 const rows=useMemo(()=>{
  if(!open)return []
  const before=new Map(value.before.map(v=>[knowledgeAdoptionKey(v),v]))
  return [...value.after.map(v=>({...v,after:true,before:before.get(knowledgeAdoptionKey(v))})),...value.before.filter(v=>!afterKeys.has(knowledgeAdoptionKey(v))).map(v=>({...v,after:false,before:undefined,employees:[],available:false}))]
 },[value,afterKeys,open])
 return <section className={css.notice} aria-label={t('teamConfiguration.packageKnowledgeVersions.impact')}>
  <h5>{t('teamConfiguration.packageKnowledgeVersions.impact')}</h5><p>{t('teamConfiguration.packageKnowledgeVersions.boundary')}</p>
  {value.after.some(v=>!v.available)&&<p role="status">{t('teamConfiguration.packageKnowledgeVersions.unready')}</p>}
  <details onToggle={event=>setOpen(event.currentTarget.open)}><summary>{t('teamConfiguration.appAdoption.changes',{count})}</summary>{open&&<>
   <ul className={css.list}>{rows.slice(0,limit).map(v=><li key={knowledgeAdoptionKey(v)}><strong>{v.title}</strong><p>{v.before?<ValueChange before={v.before.publishedVersion} after={v.publishedVersion}/>:t(v.after?'teamConfiguration.packageKnowledgeVersions.restore':'teamConfiguration.packageKnowledgeVersions.remove',{version:v.publishedVersion})}</p>{v.after&&!v.available&&<p>{t('teamConfiguration.packageKnowledgeVersions.pending')}</p>}{!!v.employees.length&&<KnowledgeEmployees employees={v.employees}/>}</li>)}</ul>
   {limit<rows.length&&<button type="button" onClick={()=>setLimit(v=>v+20)}>{t('teamConfiguration.restore.moreChanges')}</button>}
  </>}</details>
 </section>
}
function KnowledgeEmployees({employees}:{employees:TeamPackageKnowledgeVersions['after'][number]['employees']}){
 const {t}=useI18n(),[open,setOpen]=useState(false),[limit,setLimit]=useState(20)
 return <details onToggle={event=>setOpen(event.currentTarget.open)}><summary>{t('teamConfiguration.appAdoption.employees')} · {employees.length}</summary>{open&&<><ul>{employees.slice(0,limit).map(e=><li key={e.roleId}>{e.name}</li>)}</ul>{limit<employees.length&&<button type="button" onClick={()=>setLimit(v=>v+20)}>{t('teamConfiguration.restore.moreChanges')}</button>}</>}</details>
}
