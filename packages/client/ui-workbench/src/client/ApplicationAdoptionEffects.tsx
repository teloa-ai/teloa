import {ValueChange} from './ValueChange.js'
import {useState} from 'react'
import {applicationAdoptionKey,type ApplicationAdoptionEffect,type ApplicationAdoptionResource} from '@teloa/contract'
import {useI18n} from './i18n/provider.js'
import css from './KnowledgeAdoptionPanel.module.css'
export function ApplicationAdoptionRemoteNotice({resources}:{resources:readonly ApplicationAdoptionResource[]}){
 const {t}=useI18n()
 return resources.some(({definition:{capabilities}})=>capabilities.kind==='http'||capabilities.kind==='mcp'&&capabilities.transport==='http')?<p role="status">{t('teamConfiguration.remote.adoption')}</p>:null
}
export function ApplicationAdoptionEffects({changes,showBoundary=true}:{changes:readonly ApplicationAdoptionEffect[];showBoundary?:boolean}){
 const {t}=useI18n(),[open,setOpen]=useState(false),[limit,setLimit]=useState(20)
 return <section className={css.notice} aria-label={t('teamConfiguration.appAdoption.impact')}>
  <h5>{t('teamConfiguration.appAdoption.impact')}</h5>{showBoundary&&<p>{t('teamConfiguration.appAdoption.boundary')}</p>}
  <ApplicationAdoptionRemoteNotice resources={changes.map(change=>change.target)}/>
  {changes.some(c=>c.employees.some(e=>!e.ready))&&<p role="status">{t('teamConfiguration.appAdoption.unready')}</p>}
  <details onToggle={event=>setOpen(event.currentTarget.open)}><summary>{t('teamConfiguration.appAdoption.changes',{count:changes.length})}</summary>{open&&<>
   <ul className={css.list}>{changes.slice(0,limit).map(c=><li key={applicationAdoptionKey(c)}><strong>{c.title}</strong><p><ValueChange before={c.current.definition.version} after={c.target.definition.version}/></p>{!!c.employees.length&&<ApplicationAdoptionEmployees employees={c.employees}/>}</li>)}</ul>
   {limit<changes.length&&<button type="button" onClick={()=>setLimit(v=>v+20)}>{t('teamConfiguration.restore.moreChanges')}</button>}
  </>}</details>
 </section>
}
export function ApplicationAdoptionEmployees({employees}:{employees:ApplicationAdoptionEffect['employees']}){
 const {t}=useI18n(),[open,setOpen]=useState(false),[limit,setLimit]=useState(20)
 return <details onToggle={event=>setOpen(event.currentTarget.open)}><summary>{t('teamConfiguration.appAdoption.employees')} · {employees.length}</summary>{open&&<><ul>{employees.slice(0,limit).map(e=><li key={e.roleId}>{e.name} · {t(e.ready?'teamConfiguration.appAdoption.ready':'teamConfiguration.appAdoption.pending')}</li>)}</ul>{limit<employees.length&&<button type="button" onClick={()=>setLimit(v=>v+20)}>{t('teamConfiguration.restore.moreChanges')}</button>}</>}</details>
}
