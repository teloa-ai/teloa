import {ValueChange} from './ValueChange.js'
import {AutomationRestoration} from './PlanRestorationPanel.js'
import {useEffect,useMemo,useRef,useState} from 'react'
import {selectedTeamConfigurationComparison,selectTeamConfigurationSnapshot,teamConfigurationPackageInstanceKinds,teamConfigurationRestoreSelectionLimit,type TeamConfigurationComparison,type TeamConfigurationComposition,type TeamConfigurationRestorePreview,type TeamConfigurationRestoreReceipt,type TeamPackageRestoration} from '@teloa/contract'
import type {TeamConfigurationRestoreApi} from './team-configuration-restore-api.js'
import {useI18n} from './i18n/provider.js'
import {localizeWorkError} from './i18n/errors.js'
import {BusinessTemplateUpgradeImpact} from './BusinessTemplateUpgradeImpact.js'
import {BusinessSyncBaselineImpact} from './BusinessSyncBaselineImpact.js'
import {ApplicationAdoptionEffects} from './ApplicationAdoptionEffects.js'
import {PackageApplicationVersions} from './PackageApplicationVersions.js'
import {PackageSkillVersions} from './PackageSkillVersions.js'
import {PackageKnowledgeVersions} from './PackageKnowledgeVersions.js'
import {TeamRestoredRemoteServices} from './TeamRestoredRemoteServices.js'
import css from './TeamConfigurationHistory.module.css'

function pendingPackageResources(plan:TeamPackageRestoration,snapshot:TeamConfigurationComposition):number{
 const restored=new Set(plan.restored.map(load=>load.sourceLoadId))
 const registered=new Set('packageInstances'in snapshot?snapshot.packageInstances.map(item=>item.itemInstanceId):[])
 const missing=snapshot.packages.filter(pack=>restored.has(pack.loadId)).reduce((count,pack)=>count+pack.items.filter(item=>
  item.required&&!item.skipped&&!registered.has(item.instanceId)&&(teamConfigurationPackageInstanceKinds as readonly string[]).includes(item.kind)).length,0)
 return missing+(plan.instanceAdoptions?.needsPreparation.length??0)
}

export function TeamConfigurationRestore({api,comparison,changed,prepareResources}:{api:TeamConfigurationRestoreApi;comparison:TeamConfigurationComparison;changed:(receipt:TeamConfigurationRestoreReceipt)=>void;prepareResources?:()=>void}){
 const {t,locale}=useI18n(),origin=useMemo(()=>({}),[api,comparison.comparisonHash]),active=useRef<object>();active.current=origin
 const [value,setValue]=useState<{origin:object;preview?:TeamConfigurationRestorePreview|undefined;receipt?:TeamConfigurationRestoreReceipt|undefined;selection?:readonly string[];busy:boolean;error?:string|undefined;confirmed:boolean;discarded?:boolean}>({origin,busy:false,confirmed:false}),inFlight=useRef(false)
 const state:typeof value=value.origin===origin?value:{origin,busy:false,confirmed:false},pending=api.pending(),recoveryError=api.recoveryMessage(),scope=comparison.scope,version=comparison.target.version
 const previewComparison=useMemo(()=>selectedTeamConfigurationComparison(comparison,state.preview?.selection),[comparison,state.preview])
 const pendingInstances=useMemo(()=>{
  const receipt=state.receipt
  if(!receipt?.packageLayout)return 0
  const {base,plan}=receipt.packageLayout,target=receipt.request.selection?selectTeamConfigurationSnapshot(base.snapshot,receipt.target.snapshot,receipt.request.selection):receipt.target.snapshot
  return pendingPackageResources(plan,target)
 },[state.receipt])
 useEffect(()=>{active.current=origin;inFlight.current=false;return()=>{active.current=undefined}},[origin])
 const patch=(next:Partial<typeof value>)=>{if(active.current===origin)setValue(old=>({...old?.origin===origin?old:{origin,busy:false,confirmed:false},...next}))}
 const prepare=async(selection?:readonly string[])=>{
  if(inFlight.current)return;inFlight.current=true;setValue({origin,busy:true,confirmed:false,...selection?{selection}:{}})
  try{const preview=await api.preview(scope,version,selection);if(preview.comparison.comparisonHash!==comparison.comparisonHash)patch({error:t('teamConfiguration.restore.changed')});else patch({preview})}
  catch(error){patch({error:(error as {details?:{reason?:string}})?.details?.reason==='team-restore-selection-dependencies'?t('teamConfiguration.restore.selectionDependencies'):localizeWorkError(locale,error)})}finally{if(active.current===origin){inFlight.current=false;patch({busy:false})}}
 }
 const apply=async(recover=false)=>{
  if(inFlight.current||!recover&&(!state.preview||!state.confirmed))return;inFlight.current=true;patch({busy:true,error:undefined,discarded:false})
  try{const receipt=recover?await api.recover(scope,version):await api.confirm(state.preview!);if(active.current===origin){patch({receipt,preview:undefined,confirmed:false});changed(receipt)}}
  catch(error){patch({error:localizeWorkError(locale,error),confirmed:false})}finally{if(active.current===origin){inFlight.current=false;patch({busy:false})}}
 }
 const mine=pending?.scope===scope&&pending.version===version,blocked=!!state.preview?.blockers.length,pauses=[...new Set([...(state.preview?.employees??[]),...(state.preview?.applicationConfiguration?.employees??[])].filter(e=>e.pause).map(e=>e.roleId))]
 const skillVersions=state.preview?.packageLayout?.skillVersions??state.preview?.skillVersions
 const employeeNames=new Map([comparison.current,comparison.target.snapshot].flatMap(snapshot=>'employees'in snapshot?snapshot.employees.map(e=>[e.roleId,e.definition.name] as const):[]))
 const employeeName=(roleId:string)=>employeeNames.get(roleId)??roleId
 const attaching=state.preview?.employees.filter(e=>e.membership==='attach').map(e=>employeeName(e.roleId))??[]
 const detaching=state.preview?.employees.filter(e=>e.membership==='detach').map(e=>employeeName(e.roleId))??[]
 const membership=state.receipt?.employeeMembership
 return <section className={css.restore} aria-label={t('teamConfiguration.restore.title')}>
  <h4>{t('teamConfiguration.restore.title')}</h4>
  {state.error&&<p role="alert">{state.error}</p>}
  {recoveryError&&<p role="alert">{t('teamConfiguration.restore.localError')}</p>}
  {state.discarded&&<p role="status">{t('recovery.discarded')}</p>}
  {recoveryError&&<p>{t('recovery.nextStep')}</p>}
  {state.receipt&&<p role="status">{t(state.receipt.request.selection?'teamConfiguration.restore.selectionApplied':'teamConfiguration.restore.applied',{version:state.receipt.result.version})}</p>}
  {!!membership?.attached.length&&<p role="status">{t('teamConfiguration.restore.employeesAttached',{employees:membership.attached.map(employeeName).join(' / ')})}</p>}
  {!!membership?.detached.length&&<p role="status">{t('teamConfiguration.restore.employeesDetached',{employees:membership.detached.map(employeeName).join(' / ')})}</p>}
  {pendingInstances>0&&<div className={css.businessRestore}>
   <p role="status">{t('teamConfiguration.restore.packageInstancesSaved',{count:pendingInstances})}</p>
   {prepareResources&&<button type="button" onClick={prepareResources}>{t('teamConfiguration.restore.prepareResources')}</button>}
  </div>}
  {state.receipt&&<TeamRestoredRemoteServices key={state.receipt.receiptHash} scope={scope} snapshot={state.receipt.result.snapshot} restored/>}
  {state.receipt&&comparison.differences.some(d=>d.layer==='application-connections')&&<p>{t('teamConfiguration.restore.applicationBoundary')}</p>}
  {(pending||recoveryError)?<>
   <p>{pending?t('teamConfiguration.restore.pending',{scope:pending.scope,version:pending.version}):t('teamConfiguration.restore.discardNote')}</p>
   {pending?.selection&&<p>{t('teamConfiguration.restore.selectionBoundary',{count:pending.selection.length})}</p>}
   {mine&&<button type="button" disabled={state.busy} onClick={()=>void apply(true)}>{t('teamConfiguration.restore.recover')}</button>}
   <details><summary>{t('teamConfiguration.restore.discard')}</summary><p>{t('teamConfiguration.restore.discardNote')}</p><button type="button" disabled={state.busy} onClick={()=>{try{api.discard();setValue({origin,busy:false,confirmed:false,discarded:true})}catch(error){patch({error:localizeWorkError(locale,error)})}}}>{t('recovery.discard')}</button></details>
  </>:<>
   <button type="button" disabled={state.busy||!comparison.differences.length} onClick={()=>void prepare()}>{t('teamConfiguration.restore.prepare')}</button>
   {comparison.differences.length>1&&!comparison.unrecordedLayers.length&&
    <RestoreSelection key={comparison.comparisonHash} comparison={comparison} selection={state.selection??[]} busy={state.busy}
     change={selection=>patch({selection,preview:undefined,receipt:undefined,confirmed:false,error:undefined})} prepare={selection=>void prepare(selection)}/>}
   {state.preview&&<>
    {state.preview.selection&&<p>{t('teamConfiguration.restore.selectionBoundary',{count:state.preview.selection.length})}</p>}
    <p>{t('teamConfiguration.restore.boundary')}</p>
    <TeamRestoredRemoteServices key={state.preview.previewHash+':remote'} scope={scope} snapshot={previewComparison.target.snapshot}/>
    {state.preview.packageLayout&&<PackageRestoration key={state.preview.previewHash+':packages'} value={state.preview.packageLayout} comparison={previewComparison}/>}
    {state.preview.packageLayout?.applicationVersions&&<PackageApplicationVersions key={state.preview.previewHash+':package-applications'} value={state.preview.packageLayout.applicationVersions}/>}
    {skillVersions&&<PackageSkillVersions key={state.preview.previewHash+':package-skills'} value={skillVersions}/>}
    {state.preview.packageLayout?.knowledgeVersions&&<PackageKnowledgeVersions key={state.preview.previewHash+':package-knowledge-versions'} value={state.preview.packageLayout.knowledgeVersions}/>}
    {state.preview.skillAdoptions&&<SkillRestoration key={state.preview.previewHash+':skills'} value={state.preview.skillAdoptions}/>}
    {state.preview.packageKnowledgeAdoptions&&<PackageKnowledgeRestoration key={state.preview.previewHash+':package-knowledge'} value={state.preview.packageKnowledgeAdoptions}/>}
    {state.preview.automationConfiguration&&<AutomationRestoration key={state.preview.previewHash+':automations'} value={state.preview.automationConfiguration} comparison={previewComparison}/>}
    {state.preview.applicationConfiguration&&<ApplicationRestoration key={state.preview.previewHash+':applications'} value={state.preview.applicationConfiguration} comparison={previewComparison}/>}
    {state.preview.applicationAdoptions&&<ApplicationAdoptionEffects key={state.preview.previewHash+':application-adoptions'} changes={state.preview.applicationAdoptions}/>}
    {state.preview.knowledgeSelections&&<KnowledgeRestoration key={state.preview.previewHash+':knowledge'} value={state.preview.knowledgeSelections} comparison={previewComparison}/>}
    {state.preview.businessConfiguration&&<BusinessRestoration key={state.preview.previewHash} value={state.preview.businessConfiguration}/>}
    {blocked?<ul>{state.preview.blockers.map(blocker=><li key={blocker.key+blocker.code}><span>{comparison.differences.find(d=>d.key===blocker.key)?.label||t(`teamConfiguration.layer.${blocker.layer}`)}</span> — {t(`teamConfiguration.restore.blocker.${blocker.code}`)}</li>)}</ul>:<>
     {!!pauses.length&&<p>{t('teamConfiguration.restore.pause',{employees:pauses.map(employeeName).join(' / ')})}</p>}
     {!!attaching.length&&<p>{t('teamConfiguration.restore.attachEmployees',{employees:attaching.join(' / ')})}</p>}
     {!!detaching.length&&<p>{t('teamConfiguration.restore.detachEmployees',{employees:detaching.join(' / ')})}</p>}
     <label className={css.confirm}><input type="checkbox" checked={state.confirmed} disabled={state.busy} onChange={event=>patch({confirmed:event.target.checked})}/><span>{t(attaching.length||detaching.length?'teamConfiguration.restore.confirmEmployeeMembership':'teamConfiguration.restore.confirm')}</span></label>
     <button type="button" disabled={state.busy||!state.confirmed} onClick={()=>void apply()}>{t(state.preview.selection?'teamConfiguration.restore.selectionApply':'teamConfiguration.restore.apply')}</button>
    </>}
   </>}
  </>}
  {state.busy&&<p role="status">{t('teamConfiguration.restore.working')}</p>}
 </section>
}

function RestoreSelection({comparison,selection,busy,change,prepare}:{comparison:TeamConfigurationComparison;selection:readonly string[];busy:boolean;change:(selection:string[])=>void;prepare:(selection:readonly string[])=>void}){
 const {t}=useI18n(),[open,setOpen]=useState(false),[limit,setLimit]=useState(20),selected=new Set(selection),differences=comparison.differences
 return <details className={css.businessRestore} onToggle={event=>setOpen(event.currentTarget.open)}>
  <summary>{t('teamConfiguration.restore.select')}</summary>
  {open&&<>
   <ul className={css.changes}>{differences.slice(0,limit).map(difference=>{
    const checked=selected.has(difference.key),layer=t(`teamConfiguration.layer.${difference.layer}`)
    return <li key={difference.key}><label className={css.confirm}>
     <input type="checkbox" checked={checked} disabled={busy||!checked&&selection.length>=teamConfigurationRestoreSelectionLimit}
      onChange={()=>change(checked?selection.filter(key=>key!==difference.key):[...selection,difference.key])}/>
     <span>{difference.label?`${layer} · ${difference.label}`:layer} · {t(`teamConfiguration.${difference.action}`)}</span>
    </label></li>
   })}</ul>
   {limit<differences.length&&<button type="button" onClick={()=>setLimit(value=>value+20)}>{t('teamConfiguration.restore.moreChanges')}</button>}
   <button type="button" disabled={busy||!selection.length||selection.length===differences.length} onClick={()=>prepare(selection)}>{t('teamConfiguration.restore.selectionPrepare',{count:selection.length})}</button>
  </>}
 </details>
}

function PackageRestoration({value,comparison}:{value:NonNullable<TeamConfigurationRestorePreview['packageLayout']>;comparison:TeamConfigurationComparison}){
 const {t}=useI18n(),[open,setOpen]=useState(false),[limit,setLimit]=useState(20),count=value.restored.length+value.removedLoadIds.length
 const pending=useMemo(()=>pendingPackageResources(value,comparison.target.snapshot),[value,comparison.target.snapshot])
 const rows=useMemo(()=>{
  if(!open)return []
  const before=new Map(comparison.current.packages.map(p=>[p.loadId,p])),after=new Map(comparison.target.snapshot.packages.map(p=>[p.loadId,p]))
  return [...value.restored.map(r=>({key:r.sourceLoadId,pack:after.get(r.sourceLoadId)!,restored:true,reused:r.items.filter(i=>i.carriedFrom!==null).length})),...value.removedLoadIds.map(id=>({key:id,pack:before.get(id)!,restored:false,reused:0}))]
 },[value,comparison,open])
 return <section className={css.businessRestore} aria-label={t('teamConfiguration.restore.packages')}>
  <h5>{t('teamConfiguration.restore.packages')}</h5><p>{t('teamConfiguration.restore.packageBoundary')}</p>
  {!!value.cancelledKnowledgeImports&&<p>{t('teamConfiguration.restore.cancelledKnowledgeImports',{count:value.cancelledKnowledgeImports})}</p>}
  {!!value.instanceAdoptions?.detachInstanceIds.length&&<p>{t('teamConfiguration.restore.packageInstancesDetach',{count:value.instanceAdoptions.detachInstanceIds.length})}</p>}
  {pending>0&&<p role="status">{t('teamConfiguration.restore.packageInstancesPending',{count:pending})}</p>}
  {value.dataImpact&&<BusinessTemplateUpgradeImpact impact={value.dataImpact.impact} pageSize={20}/>}
  <details onToggle={event=>setOpen(event.currentTarget.open)}><summary>{t('teamConfiguration.restore.packageChanges',{count})}</summary>{open&&<><ul className={css.changes}>{rows.slice(0,limit).map(row=><li key={row.key}><strong>{row.pack.templateId} · {row.pack.templateVersion}</strong><p>{t(row.restored?'teamConfiguration.restore.packageAdopt':'teamConfiguration.restore.packageRemove')}</p>{row.reused>0&&<p>{t('teamConfiguration.restore.packageReuse',{count:row.reused})}</p>}</li>)}</ul>{limit<rows.length&&<button type="button" onClick={()=>setLimit(n=>n+20)}>{t('teamConfiguration.restore.moreChanges')}</button>}</>}</details>
 </section>
}

function ApplicationRestoration({value,comparison}:{value:NonNullable<TeamConfigurationRestorePreview['applicationConfiguration']>;comparison:TeamConfigurationComparison}){
 const {t}=useI18n(),[open,setOpen]=useState(false),[limit,setLimit]=useState(20)
 const rows=useMemo(()=>{
  if(!('applications'in comparison.current)||!('applications'in comparison.target.snapshot))return []
  const before=new Map(comparison.current.applications.connections.map(c=>[c.id,c.name])),after=new Map(comparison.target.snapshot.applications.connections.map(c=>[c.id,c.name])),employees=new Map(comparison.target.snapshot.employees.map(e=>[e.roleId,e.definition.name])),titles=new Map([...comparison.current.applications.connections,...comparison.target.snapshot.applications.connections].map(c=>[c.id,c.definition.title]))
  return [...value.connections.map(c=>({key:'connection:'+c.id,title:t('teamConfiguration.restore.connectionName'),before:before.get(c.id),after:after.get(c.id),ready:true})),...(value.selections??[]).map(s=>({key:'selection:'+s.roleId,title:employees.get(s.roleId)+' · '+t('teamConfiguration.restore.connectionSelection'),before:s.before.map(id=>before.get(id)).join(' / ')||t('teamConfiguration.restore.noSelection'),after:s.after.map(id=>after.get(id)).join(' / ')||t('teamConfiguration.restore.noSelection'),ready:s.ready})),...value.defaults.map(d=>({key:d.roleId+':'+d.application,title:employees.get(d.roleId)+' · '+titles.get((d.after??d.before)!),before:d.before?before.get(d.before):t('teamConfiguration.restore.noDefault'),after:d.after?after.get(d.after):t('teamConfiguration.restore.noDefault'),ready:d.ready}))]
 },[value,comparison,t])
 return <section className={css.businessRestore} aria-label={t('teamConfiguration.restore.applications')}>
  <h5>{t('teamConfiguration.restore.applications')}</h5><p>{t('teamConfiguration.restore.applicationBoundary')}</p>
  {(value.defaults.some(d=>!d.ready)||value.selections?.some(s=>!s.ready))&&<p role="status">{t('teamConfiguration.restore.applicationPending')}</p>}
  <details onToggle={event=>setOpen(event.currentTarget.open)}><summary>{t('teamConfiguration.restore.applicationChanges',{count:rows.length})}</summary>{open&&<><ul className={css.changes}>{rows.slice(0,limit).map(row=><li key={row.key}><strong>{row.title}</strong><p><ValueChange before={row.before} after={row.after}/></p>{!row.ready&&<p>{t('teamConfiguration.restore.applicationPending')}</p>}</li>)}</ul>{limit<rows.length&&<button type="button" onClick={()=>setLimit(n=>n+20)}>{t('teamConfiguration.restore.moreChanges')}</button>}</>}</details>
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
 const changes=useMemo(()=>{
  const current=comparison.current,target=comparison.target.snapshot
  const resources=new Map([current,target].flatMap(snapshot=>'knowledge'in snapshot?snapshot.knowledge.resources.map(row=>[row.resourceId,row.spec.title] as const):[]))
  const employees=new Map('employees'in target?target.employees.map(row=>[row.roleId,row.definition.name]):[])
  const actions=new Map(comparison.differences.map(row=>[row.key,row.action]))
  return value.map(row=>{
   const key=row.roleId+':'+row.originResourceId,action=actions.get('knowledge-adoptions:employee:'+key)??'replace'
   return {key,action,employee:employees.get(row.roleId),title:resources.get(row.resourceId),unavailable:action!=='remove'&&!row.available}
  })
 },[value,comparison])
 return <section className={css.businessRestore} aria-label={t('teamConfiguration.restore.knowledge')}>
  <h5>{t('teamConfiguration.restore.knowledge')}</h5><p>{t('teamConfiguration.restore.knowledgeBoundary',{count:value.length})}</p>
  {changes.some(row=>row.unavailable)&&<p role="status">{t('teamConfiguration.restore.knowledgeUnavailable')}</p>}
  <details onToggle={event=>setOpen(event.currentTarget.open)}><summary>{t('teamConfiguration.restore.knowledgeChanges')}</summary>
   {open&&<><ul className={css.changes}>{changes.slice(0,limit).map(row=><li key={row.key}><strong>{row.employee}</strong><p>{t(`teamConfiguration.${row.action}`)} {row.title}</p>{row.unavailable&&<p>{t('teamConfiguration.restore.knowledgeUnavailable')}</p>}</li>)}</ul>{limit<value.length&&<button type="button" onClick={()=>setLimit(n=>n+20)}>{t('teamConfiguration.restore.moreChanges')}</button>}</>}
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
    <ul className={css.changes}>{changes.slice(0,limit).map(change=><li key={change.loadId+':'+change.itemInstanceId}><strong>{change.title}</strong><p><ValueChange before={change.current.resourceVersion} after={change.target.resourceVersion}/></p>{change.target.availability==='disabled'&&<p>{t('teamConfiguration.restore.skillDisabled')}</p>}</li>)}</ul>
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
  <details onToggle={event=>setOpen(event.currentTarget.open)}><summary>{t('teamConfiguration.restore.knowledgeChanges')}</summary>{open&&<><ul className={css.changes}>{changes.slice(0,limit).map(c=><li key={c.loadId+':'+c.itemInstanceId}><strong>{c.title}</strong><p><ValueChange before={c.currentPublishedVersion} after={c.targetPublishedVersion}/></p>{!c.available&&<p>{t('teamConfiguration.restore.knowledgeUnavailable')}</p>}</li>)}</ul>{limit<changes.length&&<button type="button" onClick={()=>setLimit(n=>n+20)}>{t('teamConfiguration.restore.moreChanges')}</button>}</>}</details>
 </section>
}
