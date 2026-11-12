import {useRef,useState} from 'react'
import {
 industryConnectorAdoptionChoices,isRecord,readIndustryConnectorPreviewRequest,readIndustryWorkflowDefinition,type IndustryConnectorCandidates,type IndustryConnectorPreview,
 type IndustryConnectorSelection,type IndustryPackageEmployeeTemplate,type IndustryWorkflowDefinition,
} from '@teloa/contract'
import type {IndustryLoadApi,IndustryLoadRecord,IndustryLoadUpgradeResult} from './industry-load-api.js'
import {useI18n} from './i18n/provider.js'
import {localizeWorkError} from './i18n/errors.js'
import {EmployeeTemplateDifferences} from './EmployeeTemplateDifferences.js'
import css from './KnowledgeAdoptionPanel.module.css'

export type IndustryConnectorVersionPort={
 api:Pick<IndustryLoadApi,'connectorCandidates'|'previewConnectorAdoption'|'upgrade'|'upgradePending'|'recoverUpgrade'>
 onApplied:(result:IndustryLoadUpgradeResult)=>Promise<void>
}
type WorkflowDraft={text:string;definition?:IndustryWorkflowDefinition}

function workflowDraft(text:string):WorkflowDraft{
 try{
  const definition=readIndustryWorkflowDefinition(JSON.parse(text))
  if(new TextEncoder().encode(JSON.stringify(definition)).byteLength<=128*1024)return {text,definition}
 }catch{}
 return {text}
}
function readNewTemplates(text:string,load:IndustryLoadRecord):IndustryConnectorSelection[]|undefined{
 if(!text.trim())return []
 try{
  const entries:unknown=JSON.parse(text)
  if(!Array.isArray(entries))return
  if(!entries.length)return []
  return readIndustryConnectorPreviewRequest({loadId:load.id,expectedMappingHash:load.mappingHash,changes:entries.map(row=>{
   if(!isRecord(row))throw Error()
   const {localId,...create}=row
   return {localId,entryId:null,create}
  })}).changes
 }catch{return undefined}
}

export function IndustryConnectorVersionPanel({load,port:{api,onApplied}}:{load:IndustryLoadRecord;port:IndustryConnectorVersionPort}){
 const {t,locale}=useI18n()
 const [directory,setDirectory]=useState<IndustryConnectorCandidates>(),[choices,setChoices]=useState<Record<string,string>>({})
 const [templates,setTemplates]=useState<Record<string,IndustryPackageEmployeeTemplate['definition']>>({})
 const [workflowDrafts,setWorkflowDrafts]=useState<Record<string,WorkflowDraft>>({})
 const [newTemplateText,setNewTemplateText]=useState('')
 const [employeeChoices,setEmployeeChoices]=useState<Record<string,IndustryConnectorSelection['employeeChoice']>>({})
 const [review,setReview]=useState<{preview:IndustryConnectorPreview;key:string}>(),[busy,setBusy]=useState(false),[error,setError]=useState('')
 const operation=useRef(false)
 const pending=api.upgradePending(),recoverHere=!!pending?.connectorAdoption&&pending.candidateContentId===load.contentId
 const statuses=new Map(load.items.map(item=>[item.localId,item.status]))
 const existingChanges=directory?.items.flatMap<IndustryConnectorSelection>(({localId,employeeTemplate,workflowTemplate})=>{
  const selected=choices[localId]
  const employeeChoice=employeeChoices[localId]
  const resolution=employeeChoice?{employeeChoice}:{}
  if(selected==='edit'){
   if(workflowTemplate){
    const definition=workflowDrafts[localId]?.definition
    return definition&&JSON.stringify(definition)!==JSON.stringify(workflowTemplate.definition)?
     [{localId,entryId:null,workflowEdit:{fileHash:workflowTemplate.fileHash,definition}}]:[]
   }
   const definition=templates[localId]
   return employeeTemplate&&definition&&JSON.stringify(definition)!==JSON.stringify(employeeTemplate.definition)?
    [{localId,entryId:null,employeeEdit:{fileHash:employeeTemplate.fileHash,definition},...resolution}]:[]
  }
  if(selected==='remove')return [{localId,entryId:null,remove:true}]
  return selected?[{localId,entryId:selected==='original'?null:selected,...resolution}]:[]
 })??[]
 const newTemplates=readNewTemplates(newTemplateText,load),changes=[...existingChanges,...newTemplates??[]]
 const fields=[['name','team.form.name',80],['duty','team.form.mission',4000],['dataScope','team.form.dataScope',4000],['executionScope','team.form.executionScope',4000]] as const
 const valid=!!newTemplates&&new Set(changes.map(change=>change.localId)).size===changes.length&&
  Object.entries(templates).every(([id,definition])=>choices[id]!=='edit'||fields.every(([key])=>definition[key].trim()))&&
  Object.entries(workflowDrafts).every(([id,draft])=>choices[id]!=='edit'||draft.definition!==undefined)
 const preview=review?.preview,previewCurrent=review?.key===JSON.stringify(changes)
 const unresolved=preview?.items.some(item=>item.employee?.fields.some(field=>field.change==='conflict')&&!employeeChoices[item.localId])
 const run=async(action:()=>Promise<void>)=>{
  if(operation.current)return
  operation.current=true;setBusy(true);setError('')
  try{await action()}catch(cause){setError(localizeWorkError(locale,cause))}
  finally{operation.current=false;setBusy(false)}
 }
 const reload=()=>run(async()=>{
  const result=await api.connectorCandidates(load.id)
  if(result.mappingHash!==load.mappingHash)throw Object.assign(Error(),{code:'teloa/version-conflict'})
  setDirectory(result);setChoices({});setTemplates({});setWorkflowDrafts({});setNewTemplateText('');setEmployeeChoices({});setReview(undefined)
 })
 const inspect=()=>run(async()=>{
  setReview(undefined)
  const preview=await api.previewConnectorAdoption({loadId:load.id,expectedMappingHash:load.mappingHash,changes})
  setReview({preview,key:JSON.stringify(changes)})
 })
 const apply=()=>run(async()=>{
  if(!preview||!previewCurrent||unresolved)return
  const result=await api.upgrade({
   requestId:crypto.randomUUID(),loadId:load.id,expectedMappingHash:load.mappingHash,candidateContentId:load.contentId,
   choices:industryConnectorAdoptionChoices(changes),connectorAdoption:{changes,previewHash:preview.previewHash},
  })
  setReview(undefined)
  await onApplied(result)
 })
 return <details className={css.panel} onToggle={event=>{if(event.currentTarget.open&&!directory&&!recoverHere)void reload()}}>
  <summary>{t('teamConfiguration.connectors.title')}</summary>
  <div className={css.contents}>
   {error&&<p role="alert">{error}</p>}
   {busy&&<p role="status">{t('teamConfiguration.connectors.working')}</p>}
   {pending&&<div className={css.notice}>
    <p>{t('teamConfiguration.connectors.pending')}</p>
    {recoverHere&&<button type="button" disabled={busy} onClick={()=>void run(async()=>{await onApplied(await api.recoverUpgrade())})}>{t('teamConfiguration.connectors.recover')}</button>}
   </div>}
   <div className={css.actions}>
    <button type="button" disabled={busy||!!pending} onClick={()=>void reload()}>{t('teamConfiguration.connectors.refresh')}</button>
    <button type="button" disabled={busy||!!pending||!changes.length||!valid} onClick={()=>void inspect()}>{t('teamConfiguration.adoption.preview',{count:changes.length})}</button>
   </div>
   {directory&&<details className={css.workflowDiff}>
    <summary>{t('teamConfiguration.connectors.addTemplates')}</summary>
    <label className={css.templateFields}>{t('teamConfiguration.connectors.newTemplateJson')}
     <textarea rows={8} disabled={busy||!!pending} aria-invalid={!newTemplates} value={newTemplateText} onChange={event=>{
      setNewTemplateText(event.currentTarget.value);setReview(undefined)
     }}/>
    </label>
    <p>{t('teamConfiguration.connectors.newTemplateHelp')}</p>
    {!newTemplates&&<p role="alert">{t('teamConfiguration.connectors.invalidDefinition')}</p>}
   </details>}
   {directory&&!directory.items.length&&<p>{t('teamConfiguration.connectors.empty')}</p>}
   {!!directory?.items.length&&<ul className={css.list}>{directory.items.map(item=><li key={item.localId}>
    <label><strong>{item.title}</strong>
     <select disabled={busy||!!pending} value={choices[item.localId]??''} onChange={event=>{
      const value=event.currentTarget.value
      setChoices(current=>({...current,[item.localId]:value}))
      setEmployeeChoices(current=>({...current,[item.localId]:undefined}));setReview(undefined)
     }}>
      <option value="">{statuses.get(item.localId)==='skipped'?t('market.industry.saved.status.skipped'):
       statuses.get(item.localId)==='detached'?t('market.industry.saved.status.detached'):t('teamConfiguration.adoption.current',{version:item.version})}</option>
      {item.versions.map(version=><option key={version.entryId??'original'} value={version.entryId??'original'}>
       {version.entryId?version.version:t('teamConfiguration.connectors.original',{version:version.version})}
      </option>)}
      {item.employeeTemplate&&<option value="edit">{t('teamConfiguration.connectors.editEmployee')}</option>}
      {item.workflowTemplate&&<option value="edit">{t(item.kind==='plan'?'teamConfiguration.connectors.editPlan':'teamConfiguration.connectors.editWork')}</option>}
      {item.canRemove&&<option value="remove">{t('teamConfiguration.connectors.remove')}</option>}
     </select>
    </label>
    {item.employeeTemplate&&choices[item.localId]==='edit'&&<fieldset className={css.templateFields} disabled={busy||!!pending}>
     <legend>{t('teamConfiguration.connectors.editEmployee')}</legend>
     {fields.map(([field,label,maxLength])=>{
      const definition=templates[item.localId]??item.employeeTemplate!.definition
      const update=(value:string)=>{
       setTemplates(current=>({...current,[item.localId]:{...definition,[field]:value}}))
       setEmployeeChoices(current=>({...current,[item.localId]:undefined}));setReview(undefined)
      }
      return <label key={field}>{t(label)}{field==='name'?<input required aria-label={t(label)} maxLength={maxLength} value={definition[field]} onChange={event=>update(event.target.value)}/>:
       <textarea required aria-label={t(label)} rows={3} maxLength={maxLength} value={definition[field]} onChange={event=>update(event.target.value)}/>}</label>
     })}
    </fieldset>}
    {item.workflowTemplate&&choices[item.localId]==='edit'&&<fieldset className={css.templateFields} disabled={busy||!!pending}>
     <legend>{t(item.kind==='plan'?'teamConfiguration.connectors.editPlan':'teamConfiguration.connectors.editWork')}</legend>
     <label>{t('teamConfiguration.connectors.definitionJson')}
      <textarea aria-label={t('teamConfiguration.connectors.definitionJson')+' · '+item.title} rows={10} maxLength={128*1024}
       aria-invalid={!!workflowDrafts[item.localId]&&!workflowDrafts[item.localId]?.definition}
       value={workflowDrafts[item.localId]?.text??JSON.stringify(item.workflowTemplate.definition,null,2)}
       onChange={event=>{
        const draft=workflowDraft(event.currentTarget.value)
        setWorkflowDrafts(current=>({...current,[item.localId]:draft}));setReview(undefined)
       }}/>
     </label>
     {!!workflowDrafts[item.localId]&&!workflowDrafts[item.localId]?.definition&&<p>{t('teamConfiguration.connectors.invalidDefinition')}</p>}
    </fieldset>}
   </li>)}</ul>}
   {preview&&<section className={css.notice} aria-label={t('teamConfiguration.connectors.preview')}>
    <ul>{preview.items.map(item=><li key={item.localId}>
     <p>{item.title} · {item.beforeVersion??t('teamConfiguration.connectors.newTemplate')} → {item.version??t('teamConfiguration.connectors.remove')}</p>
     {item.employee&&<EmployeeTemplateDifferences fields={item.employee.fields}/>}
     {item.workflow&&<details className={css.workflowDiff}>
      <summary>{t('teamConfiguration.connectors.workflowDiff')}</summary>
      {item.workflow.before&&<><p>{t('teamConfiguration.connectors.definitionBefore')}</p><pre>{JSON.stringify(item.workflow.before,null,2)}</pre></>}
      <p>{t('teamConfiguration.connectors.definitionAfter')}</p><pre>{JSON.stringify(item.workflow.after,null,2)}</pre>
     </details>}
     {item.employee?.fields.some(field=>field.change==='conflict')&&<label>{t('teamConfiguration.connectors.conflict')}<select disabled={busy||!!pending}
      value={employeeChoices[item.localId]??''} onChange={event=>{
       const choice=event.currentTarget.value
       setEmployeeChoices(current=>({...current,[item.localId]:choice==='keep-local'||choice==='use-template'?choice:undefined}))
      }}><option value=""/><option value="keep-local">{t('market.industry.update.keepLocal')}</option><option value="use-template">{t('market.industry.update.useTemplate')}</option></select></label>}
    </li>)}</ul>
    {preview.items.some(item=>item.requiresPreparation)&&<p>{t('teamConfiguration.connectors.prepare')}</p>}
    {preview.plansToPause>0&&<p>{t('teamConfiguration.connectors.plans',{count:preview.plansToPause})}</p>}
    <div className={css.actions}><button type="button" disabled={busy||!!pending||!previewCurrent||!!unresolved} onClick={()=>void apply()}>{t('teamConfiguration.connectors.apply')}</button></div>
   </section>}
  </div>
 </details>
}
