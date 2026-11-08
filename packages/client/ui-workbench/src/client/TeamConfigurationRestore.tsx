import {useEffect,useMemo,useRef,useState} from 'react'
import type {TeamConfigurationComparison,TeamConfigurationRestorePreview,TeamConfigurationRestoreReceipt} from '@teloa/contract'
import type {TeamConfigurationRestoreApi} from './team-configuration-restore-api.js'
import {useI18n} from './i18n/provider.js'
import {localizeWorkError} from './i18n/errors.js'
import {BusinessTemplateUpgradeImpact} from './BusinessTemplateUpgradeImpact.js'
import {BusinessSyncBaselineImpact} from './BusinessSyncBaselineImpact.js'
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
    {state.preview.skillAdoptions&&<SkillRestoration key={state.preview.previewHash+':skills'} value={state.preview.skillAdoptions}/>}
    {state.preview.packageKnowledgeAdoptions&&<PackageKnowledgeRestoration key={state.preview.previewHash+':package-knowledge'} value={state.preview.packageKnowledgeAdoptions}/>}
    {state.preview.knowledgeSelections&&<KnowledgeRestoration key={state.preview.previewHash+':knowledge'} value={state.preview.knowledgeSelections} comparison={comparison}/>}
    {state.preview.businessConfiguration&&<BusinessRestoration key={state.preview.previewHash} value={state.preview.businessConfiguration}/>}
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

function BusinessRestoration({value}:{value:NonNullable<TeamConfigurationRestorePreview['businessConfiguration']>}){
 const {t}=useI18n(),[open,setOpen]=useState(false),[limit,setLimit]=useState(20)
 const display=(text:string|null)=>text===null?t('teamConfiguration.absent'):text.length>4096?text.slice(0,4096)+t('teamConfiguration.restore.valueTruncated'):text
 return <section className={css.businessRestore} aria-label={t('teamConfiguration.restore.business')}>
  <h5>{t('teamConfiguration.restore.business')}</h5>
  <p>{t('teamConfiguration.restore.businessVersions',{current:value.currentVersion,target:value.targetVersion})}</p>
  <BusinessTemplateUpgradeImpact impact={value.impact} pageSize={20}/>
  {value.synchronization&&<BusinessSyncBaselineImpact key={value.synchronization.hash} plan={value.synchronization}/>}
  <details onToggle={event=>setOpen(event.currentTarget.open)}><summary>{t('teamConfiguration.restore.businessChanges')}</summary>
   {open&&<>
    {value.changes.truncated&&<p>{t('teamConfiguration.restore.changesTruncated')}</p>}
    <ul className={css.changes}>{value.changes.rows.slice(0,limit).map(row=><li key={row.path}><strong>{row.path}</strong><div className={css.values}><section><h5>{t('teamConfiguration.current')}</h5><pre>{display(row.before)}</pre></section><section><h5>{t('teamConfiguration.target')}</h5><pre>{display(row.after)}</pre></section></div></li>)}</ul>
    {limit<value.changes.rows.length&&<button type="button" onClick={()=>setLimit(n=>n+20)}>{t('teamConfiguration.restore.moreChanges')}</button>}
   </>}
  </details>
 </section>
}

function KnowledgeRestoration({value,comparison}:{value:NonNullable<TeamConfigurationRestorePreview['knowledgeSelections']>;comparison:TeamConfigurationComparison}){
 const {t}=useI18n(),[open,setOpen]=useState(false),[limit,setLimit]=useState(20)
 const resources=useMemo(()=>new Map('knowledge'in comparison.target.snapshot?comparison.target.snapshot.knowledge.resources.map(row=>[row.resourceId,row.spec.title]):[]),[comparison])
 const employees=useMemo(()=>new Map('employees'in comparison.target.snapshot?comparison.target.snapshot.employees.map(row=>[row.roleId,row.definition.name]):[]),[comparison])
 return <section className={css.businessRestore} aria-label={t('teamConfiguration.restore.knowledge')}>
  <h5>{t('teamConfiguration.restore.knowledge')}</h5><p>{t('teamConfiguration.restore.knowledgeBoundary',{count:value.length})}</p>
  {value.some(row=>!row.available)&&<p role="status">{t('teamConfiguration.restore.knowledgeUnavailable')}</p>}
  <details onToggle={event=>setOpen(event.currentTarget.open)}><summary>{t('teamConfiguration.restore.knowledgeChanges')}</summary>
   {open&&<><ul className={css.changes}>{value.slice(0,limit).map(row=><li key={row.roleId+':'+row.originResourceId}><strong>{employees.get(row.roleId)}</strong><p>{resources.get(row.resourceId)}</p>{!row.available&&<p>{t('teamConfiguration.restore.knowledgeUnavailable')}</p>}</li>)}</ul>{limit<value.length&&<button type="button" onClick={()=>setLimit(n=>n+20)}>{t('teamConfiguration.restore.moreChanges')}</button>}</>}
  </details>
 </section>
}

function SkillRestoration({value}:{value:NonNullable<TeamConfigurationRestorePreview['skillAdoptions']>}){
 const {t}=useI18n(),[open,setOpen]=useState(false),[limit,setLimit]=useState(20),changes=useMemo(()=>value.flatMap(batch=>batch.changes),[value])
 return <section className={css.businessRestore} aria-label={t('teamConfiguration.restore.skills')}>
  <h5>{t('teamConfiguration.restore.skills')}</h5>
  <p>{t('teamConfiguration.restore.skillBoundary',{count:changes.length})}</p>
  {changes.some(change=>change.target.availability==='disabled')&&<p>{t('teamConfiguration.restore.skillsDisabled')}</p>}
  <details onToggle={event=>setOpen(event.currentTarget.open)}><summary>{t('teamConfiguration.restore.skillChanges')}</summary>
   {open&&<>
    <ul className={css.changes}>{changes.slice(0,limit).map(change=><li key={change.loadId+':'+change.itemInstanceId}><strong>{change.title}</strong><p>{change.current.resourceVersion} → {change.target.resourceVersion}</p>{change.target.availability==='disabled'&&<p>{t('teamConfiguration.restore.skillDisabled')}</p>}</li>)}</ul>
    {limit<changes.length&&<button type="button" onClick={()=>setLimit(n=>n+20)}>{t('teamConfiguration.restore.moreChanges')}</button>}
   </>}
  </details>
 </section>
}

function PackageKnowledgeRestoration({value}:{value:NonNullable<TeamConfigurationRestorePreview['packageKnowledgeAdoptions']>}){
 const {t}=useI18n(),[open,setOpen]=useState(false),[limit,setLimit]=useState(20),changes=useMemo(()=>value.flatMap(p=>p.changes),[value])
 return <section className={css.businessRestore} aria-label={t('teamConfiguration.restore.packageKnowledge')}>
  <h5>{t('teamConfiguration.restore.packageKnowledge')}</h5><p>{t('teamConfiguration.restore.packageKnowledgeBoundary',{count:changes.length})}</p>
  {changes.some(c=>!c.available)&&<p role="status">{t('teamConfiguration.restore.knowledgeUnavailable')}</p>}
  <details onToggle={event=>setOpen(event.currentTarget.open)}><summary>{t('teamConfiguration.restore.knowledgeChanges')}</summary>{open&&<><ul className={css.changes}>{changes.slice(0,limit).map(c=><li key={c.loadId+':'+c.itemInstanceId}><strong>{c.title}</strong><p>{c.currentPublishedVersion} → {c.targetPublishedVersion}</p>{!c.available&&<p>{t('teamConfiguration.restore.knowledgeUnavailable')}</p>}</li>)}</ul>{limit<changes.length&&<button type="button" onClick={()=>setLimit(n=>n+20)}>{t('teamConfiguration.restore.moreChanges')}</button>}</>}</details>
 </section>
}
