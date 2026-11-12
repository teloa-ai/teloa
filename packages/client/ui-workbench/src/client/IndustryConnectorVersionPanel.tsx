import {useRef,useState} from 'react'
import {
 industryConnectorAdoptionChoices,type IndustryConnectorCandidates,type IndustryConnectorPreview,type IndustryConnectorSelection,
} from '@teloa/contract'
import type {IndustryLoadApi,IndustryLoadRecord,IndustryLoadUpgradeResult} from './industry-load-api.js'
import {useI18n} from './i18n/provider.js'
import {localizeWorkError} from './i18n/errors.js'
import css from './KnowledgeAdoptionPanel.module.css'

export type IndustryConnectorVersionPort={
 api:Pick<IndustryLoadApi,'connectorCandidates'|'previewConnectorAdoption'|'upgrade'|'upgradePending'|'recoverUpgrade'>
 onApplied:(result:IndustryLoadUpgradeResult)=>Promise<void>
}

export function IndustryConnectorVersionPanel({load,port:{api,onApplied}}:{load:IndustryLoadRecord;port:IndustryConnectorVersionPort}){
 const {t,locale}=useI18n()
 const [directory,setDirectory]=useState<IndustryConnectorCandidates>(),[choices,setChoices]=useState<Record<string,string>>({})
 const [preview,setPreview]=useState<IndustryConnectorPreview>(),[busy,setBusy]=useState(false),[error,setError]=useState('')
 const operation=useRef(false)
 const pending=api.upgradePending(),recoverHere=!!pending?.connectorAdoption&&pending.candidateContentId===load.contentId
 const statuses=new Map(load.items.map(item=>[item.localId,item.status]))
 const changes:IndustryConnectorSelection[]=directory?.items.flatMap(({localId})=>{
  const selected=choices[localId]
  return selected?[{localId,entryId:selected==='original'?null:selected}]:[]
 })??[]
 const run=async(action:()=>Promise<void>)=>{
  if(operation.current)return
  operation.current=true;setBusy(true);setError('')
  try{await action()}catch(cause){setError(localizeWorkError(locale,cause))}
  finally{operation.current=false;setBusy(false)}
 }
 const reload=()=>run(async()=>{
  const result=await api.connectorCandidates(load.id)
  if(result.mappingHash!==load.mappingHash)throw Object.assign(Error(),{code:'teloa/version-conflict'})
  setDirectory(result);setChoices({});setPreview(undefined)
 })
 const inspect=()=>run(async()=>{
  setPreview(undefined)
  setPreview(await api.previewConnectorAdoption({loadId:load.id,expectedMappingHash:load.mappingHash,changes}))
 })
 const apply=()=>run(async()=>{
  if(!preview)return
  const result=await api.upgrade({
   requestId:crypto.randomUUID(),loadId:load.id,expectedMappingHash:load.mappingHash,candidateContentId:load.contentId,
   choices:industryConnectorAdoptionChoices(changes),connectorAdoption:{changes,previewHash:preview.previewHash},
  })
  setPreview(undefined)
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
    <button type="button" disabled={busy||!!pending||!changes.length} onClick={()=>void inspect()}>{t('teamConfiguration.adoption.preview',{count:changes.length})}</button>
   </div>
   {directory&&!directory.items.length&&<p>{t('teamConfiguration.connectors.empty')}</p>}
   {!!directory?.items.length&&<ul className={css.list}>{directory.items.map(item=><li key={item.localId}>
    <label><strong>{item.title}</strong>
     <select disabled={busy||!!pending} value={choices[item.localId]??''} onChange={event=>{
      const value=event.currentTarget.value
      setChoices(current=>({...current,[item.localId]:value}));setPreview(undefined)
     }}>
      <option value="">{statuses.get(item.localId)==='skipped'?t('market.industry.saved.status.skipped'):
       statuses.get(item.localId)==='detached'?t('market.industry.saved.status.detached'):t('teamConfiguration.adoption.current',{version:item.version})}</option>
      {item.versions.map(version=><option key={version.entryId??'original'} value={version.entryId??'original'}>
       {version.entryId?version.version:t('teamConfiguration.connectors.original',{version:version.version})}
      </option>)}
     </select>
    </label>
   </li>)}</ul>}
   {preview&&<section className={css.notice} aria-label={t('teamConfiguration.connectors.preview')}>
    <ul>{preview.items.map(item=><li key={item.localId}>{item.title} · {item.beforeVersion} → {item.version}</li>)}</ul>
    {preview.items.some(item=>item.requiresPreparation)&&<p>{t('teamConfiguration.connectors.prepare')}</p>}
    {preview.plansToPause>0&&<p>{t('teamConfiguration.connectors.plans',{count:preview.plansToPause})}</p>}
    <div className={css.actions}><button type="button" disabled={busy||!!pending} onClick={()=>void apply()}>{t('teamConfiguration.connectors.apply')}</button></div>
   </section>}
  </div>
 </details>
}
