import {useEffect,useRef,useState} from 'react'
import {WorkError,type BusinessConfigurationApplyResult,type BusinessConfigurationCurrentResponseVersioned,type BusinessConfigurationPreviewResponse,type BusinessScopeLabel,type MarketDefinitionPreparation,type MarketLibraryItem} from '@teloa/contract'
import {BusinessTemplateUpgradeImpact} from './BusinessTemplateUpgradeImpact.js'
import type {DashboardMarketPending} from './business-dashboard-market-journal.js'
import type {BusinessDashboardResourceApi,DashboardApplyInput} from './business-dashboard-resource-api.js'
import {useI18n} from './i18n/provider.js'
import {localizeWorkError} from './i18n/errors.js'
import css from './MarketLibraryInstall.module.css'

const rejected=(error:unknown)=>!!error&&typeof error==='object'&&'code' in error&&
 ['teloa/invalid-input','teloa/forbidden','teloa/not-found','teloa/source-unavailable','teloa/version-conflict','teloa/conflict'].includes(String(error.code))
export type MarketDefinitionAdoptionOptions={api:BusinessDashboardResourceApi;spaces:readonly BusinessScopeLabel[]}

export function MarketDefinitionAdoption({api,spaces,contentId,rows}:{contentId:string;rows:readonly MarketLibraryItem[]}&MarketDefinitionAdoptionOptions){
 const {locale,t}=useI18n(),c=(zh:string,en:string)=>locale.startsWith('zh')?zh:en
 const journalId='definitions/'+contentId
 const [recovery,setRecovery]=useState<{value?:DashboardMarketPending;error?:unknown}>(()=>{
  try{const value=api.journal?.read(journalId);return value?{value}:{}}catch(error){return {error}}
 })
 const [pending,setPending]=useState(recovery.value)
 const [scope,setScope]=useState(pending?.definitionPrepare?.scope??''),[selected,setSelected]=useState(pending?.definitionPrepare?.entryIds??[])
 const [current,setCurrent]=useState<BusinessConfigurationCurrentResponseVersioned|null>()
 const [preview,setPreview]=useState<BusinessConfigurationPreviewResponse>()
 const [error,setError]=useState<unknown>(),[busy,setBusy]=useState(false),[saved,setSaved]=useState<BusinessConfigurationApplyResult>()
 const running=useRef(false),draft=pending?.draft,prepareRequest=pending?.definitionPrepare
 const entries=rows.filter(row=>row.installed?.identity&&(row.kind==='object-type'||row.kind==='business-view'))
 const target=spaces.find(space=>space.scope===scope)
 const chosen=entries.filter(row=>selected.includes(row.installed!.id))
 useEffect(()=>{
  const controller=new AbortController()
  setCurrent(undefined)
  if(scope&&!prepareRequest)void api.current({scope},controller.signal).then(value=>{
   if(!controller.signal.aborted)setCurrent(value)
  },error=>{if(!controller.signal.aborted)setError(error)})
  return()=>controller.abort()
 },[scope,api,prepareRequest])
 const persist=(value:DashboardMarketPending)=>{
  api.journal?.write(journalId,value)
  setPending(value)
 }
 const clear=()=>{
  api.journal?.clear(journalId)
  setPending(undefined);setPreview(undefined)
 }
 const run=async(operation:()=>Promise<void>)=>{
  if(running.current)return
  running.current=true;setBusy(true);setError(undefined)
  try{await operation()}catch(error){setError(error)}finally{running.current=false;setBusy(false)}
 }
 const prepare=()=>run(async()=>{
  const request:MarketDefinitionPreparation=prepareRequest??{requestId:crypto.randomUUID(),scope,expectedVersion:current!.version,entryIds:chosen.map(row=>row.installed!.id)}
  let candidate=draft
  if(!candidate){
   persist({definitionPrepare:request})
   try{candidate=await api.prepareDefinitions(request)}catch(error){if(rejected(error))clear();throw error}
   if(candidate.status==='discarded'){clear();return}
   persist({definitionPrepare:request,draft:candidate})
  }
  if(candidate.status==='applied'){
   const result=await api.adoption({draftId:candidate.id})
   if(!result||result.scope!==candidate.scope||result.version!==candidate.baseVersion+1)throw new WorkError('teloa/invalid-host-response','业务采用结果与原草案不一致。')
   clear();setScope('');return
  }
  const next=await api.preview({draftId:candidate.id,expectedRevision:candidate.revision})
  if(next.candidateHash!==candidate.hash||next.baseVersion!==candidate.baseVersion)throw new WorkError('teloa/invalid-host-response','业务预览与原草案不一致。')
  setPreview(next)
 })
 const apply=()=>run(async()=>{
  if(!draft||!pending)return
  const request:DashboardApplyInput|undefined=pending.apply??(preview&&!preview.impact?.blocked?{
   requestId:crypto.randomUUID(),draftId:draft.id,expectedRevision:draft.revision,expectedBaseVersion:draft.baseVersion,previewReceipt:preview.receipt,
  }:undefined)
  if(!request)return
  persist({...pending,apply:request})
  let result
  try{result=await api.apply(request)}catch(error){
   if(rejected(error)){const {apply:_,...rest}=pending;persist(rest);setPreview(undefined)}
   throw error
  }
  if(result.scope!==draft.scope)throw new WorkError('teloa/invalid-host-response','业务采用结果与原草案不一致。')
  clear();setSaved(result);setScope('');setSelected([])
 })
 if(recovery.error!==undefined)return <section className={css.panel} aria-label={c('采用业务定义','Adopt business definitions')}>
  <p role="alert">{c('本地采用记录无法读取。','The local adoption record could not be read.')}</p>
  <button type="button" disabled={busy} onClick={()=>void run(async()=>{clear();setRecovery({})})}>{c('清除本地核对记录','Clear local recovery record')}</button>
  {error!==undefined&&<p role="alert">{localizeWorkError(locale,error)}</p>}
 </section>
 if(!entries.length&&!pending&&!saved)return null
 return <section className={css.panel} aria-label={c('采用业务定义','Adopt business definitions')}>
  <h3>{c('采用业务定义','Adopt business definitions')}</h3>
  {error!==undefined&&<p role="alert">{localizeWorkError(locale,error)}</p>}
  {saved&&<p role="status">{t('business.builder.saved')} · v{saved.version}</p>}
  {pending?<p>{target?.title??scope} · v{prepareRequest?.expectedVersion}</p>:<>
   <label>{c('目标业务','Target business')} <select value={scope} onChange={event=>{setSaved(undefined);setError(undefined);setScope(event.target.value)}}>
    <option value="">{c('选择业务','Choose a business')}</option>
    {spaces.filter(space=>space.scope!=='general').map(space=><option key={space.scope} value={space.scope}>{space.title}</option>)}
   </select></label>
   {scope&&current===null&&<p>{c('请先保存目标业务的配置。','Save a configuration for the target business first.')}</p>}
   <ul className={css.list}>{entries.map(row=>{
    const id=row.installed!.id
    return <li key={row.localId}><label className={css.check}>
     <input type="checkbox" checked={selected.includes(id)} onChange={event=>setSelected(values=>event.target.checked?[...values,id]:values.filter(value=>value!==id))}/>
     <span>{row.title} · v{row.version}</span>
    </label></li>
   })}</ul>
  </>}
  {preview?.impact&&<BusinessTemplateUpgradeImpact impact={preview.impact}/>}
  {preview&&<details open><summary>{c('配置变更','Configuration changes')}</summary>
   <ul className={css.list}>{preview.changes.rows.map(row=><li key={row.path}><code className={css.status}>{row.path}</code><span className={css.status}>{row.before??'∅'} → {row.after??'∅'}</span></li>)}</ul>
   {preview.changes.truncated&&<p>{c('预览显示前 200 项变更。','The preview shows the first 200 changes.')}</p>}
  </details>}
  <div className={css.actions}>
   {pending?.apply?<button type="button" disabled={busy} onClick={()=>void apply()}>{t('business.builder.check')}</button>:<>
    <button type="button" disabled={busy||!pending&&(!chosen.length||current?.scope!==scope||current.manifest.format!=='teloa.business-configuration/v2')} onClick={()=>void prepare()}>{pending&&!draft?c('核对草案','Check draft'):c('预览采用','Preview adoption')}</button>
    {draft&&<button type="button" disabled={busy||!preview||!!preview.impact?.blocked} onClick={()=>void apply()}>{c('保存采用','Save adoption')}</button>}
    {draft?.status==='draft'&&<button type="button" disabled={busy} onClick={()=>void run(async()=>{await api.discard({draftId:draft.id,expectedRevision:draft.revision});clear()})}>{c('放弃草稿','Discard draft')}</button>}
   </>}
  </div>
 </section>
}
