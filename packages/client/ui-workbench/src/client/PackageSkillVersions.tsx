import {ValueChange} from './ValueChange.js'
import {useMemo,useState} from 'react'
import {skillAdoptionKey,type TeamPackageSkillVersions} from '@teloa/contract'
import {useI18n} from './i18n/provider.js'
import css from './KnowledgeAdoptionPanel.module.css'

export function PackageSkillVersions({value}:{value:TeamPackageSkillVersions}){
 const {t}=useI18n(),[open,setOpen]=useState(false),[limit,setLimit]=useState(20)
 const afterKeys=useMemo(()=>new Set(value.after.map(skillAdoptionKey)),[value]),count=value.after.length+value.before.filter(v=>!afterKeys.has(skillAdoptionKey(v))).length
 const rows=useMemo(()=>{
  if(!open)return []
  const before=new Map(value.before.map(v=>[skillAdoptionKey(v),v.version]))
  return [...value.after.map(v=>({...v,after:true,before:before.get(skillAdoptionKey(v))})),...value.before.filter(v=>!afterKeys.has(skillAdoptionKey(v))).map(v=>({...v,after:false,before:undefined,employees:[],ready:false}))]
 },[value,afterKeys,open])
 return <section className={css.notice} aria-label={t('teamConfiguration.packageSkills.impact')}>
  <h5>{t('teamConfiguration.packageSkills.impact')}</h5><p>{t('teamConfiguration.packageSkills.boundary')}</p>
  {value.after.some(v=>!v.ready)&&<p role="status">{t('teamConfiguration.packageSkills.unready')}</p>}
  <details onToggle={event=>setOpen(event.currentTarget.open)}><summary>{t('teamConfiguration.appAdoption.changes',{count})}</summary>{open&&<>
   <ul className={css.list}>{rows.slice(0,limit).map(v=><li key={skillAdoptionKey(v)}><strong>{v.version.nativeName}</strong><p>{v.before?<ValueChange before={v.before.resourceVersion} after={v.version.resourceVersion}/>:t(v.after?'teamConfiguration.packageSkills.restore':'teamConfiguration.packageSkills.remove',{version:v.version.resourceVersion})}</p>{v.after&&!v.ready&&<p>{t('teamConfiguration.packageSkills.pending')}</p>}{!!v.employees.length&&<SkillEmployees employees={v.employees}/>}</li>)}</ul>
   {limit<rows.length&&<button type="button" onClick={()=>setLimit(v=>v+20)}>{t('teamConfiguration.restore.moreChanges')}</button>}
  </>}</details>
 </section>
}
function SkillEmployees({employees}:{employees:TeamPackageSkillVersions['after'][number]['employees']}){
 const {t}=useI18n(),[open,setOpen]=useState(false),[limit,setLimit]=useState(20)
 return <details onToggle={event=>setOpen(event.currentTarget.open)}><summary>{t('teamConfiguration.appAdoption.employees')} · {employees.length}</summary>{open&&<><ul>{employees.slice(0,limit).map(e=><li key={e.id}>{e.name}</li>)}</ul>{limit<employees.length&&<button type="button" onClick={()=>setLimit(v=>v+20)}>{t('teamConfiguration.restore.moreChanges')}</button>}</>}</details>
}
