import {useEffect,useMemo,useRef,useState} from 'react'
import {teamPurgeAreas,teamPurgeRetainedAreas,type TeamPurgeImpact,type TeamPurgeReceipt,type TeamPurgeRequest,type TeamPurgeStatus} from '@teloa/contract'
import type {TeamPurgeImpactApi} from './team-purge-impact-api.js'
import {useI18n} from './i18n/provider.js'
import {localizeWorkError} from './i18n/errors.js'
import {useToast} from './Toast.js'
import css from './TeamConfigurationHistory.module.css'

const areaLabels=[...teamPurgeAreas,...teamPurgeRetainedAreas,'business-configuration','shared-references','project-extraction','package-instances','restored-loads','shared-loads','native-store','managed-files'] as const
function purgeAreaLabel(area:string){return areaLabels.find(label=>label===area)}

export function TeamPurgeImpactPanel({api,scope,history,changed,recovery=false}:{api:TeamPurgeImpactApi;scope:string;history?:()=>void;changed?:(receipt:TeamPurgeReceipt)=>Promise<void>;recovery?:boolean}){
 const {t,locale}=useI18n(),origin=useMemo(()=>({}),[api,scope,recovery]),active=useRef<object>(),busy=useRef<object>()
 const toast=useToast()
 const [state,setState]=useState<{origin:object;loading:boolean;impact?:TeamPurgeImpact|undefined;status?:TeamPurgeStatus;request?:TeamPurgeRequest|undefined;error?:string|undefined;blockers?:string[]}>()
 const [confirmed,setConfirmed]=useState(false)
 active.current=origin;useEffect(()=>{active.current=origin;return()=>{if(active.current===origin)active.current=undefined}},[origin])
 const current=state?.origin===origin?state:undefined
 const update=(patch:Partial<NonNullable<typeof state>>)=>{
  if(active.current===origin)setState(before=>({...before?.origin===origin?before:{origin,loading:false},...patch}))
 }
 const complete=async(receipt:TeamPurgeReceipt)=>{
  update({status:receipt,request:undefined,impact:undefined,error:undefined})
  if(active.current!==origin)return
  toast.show({message:t('teamConfiguration.purge.completed')})
  await changed?.(receipt)
 }
 const inspect=async()=>{
  if(busy.current===origin)return
  busy.current=origin;setConfirmed(false);setState({origin,loading:true})
  try{
   const status=await api.status?.(scope)
   if(status?.state==='completed'){await complete(status);return}
   if(status){update({status});return}
   const saved=api.pending?.()
   if(saved?.scope===scope){update({request:saved});return}
   if(!recovery)update({impact:await api.inspect(scope)})
  }catch(error){update({error:localizeWorkError(locale,error)})}finally{if(busy.current===origin)busy.current=undefined;update({loading:false})}
 }
 const value=current?.impact
 const retainsMethodSource=value?.retained.some(row=>row.kind==='method-references'&&row.count>0)
 const retainsSecurityHistory=value?.retained.some(row=>row.kind==='security-references'&&row.count>0)
 const hasSecurityHistory=value?.affected.some(row=>row.kind==='security-actions'&&row.count>0)
 const run=async()=>{
  if(!api.confirm||busy.current===origin)return
  const pending=current?.status
  const input=current?.request??(pending&&pending.state!=='completed'
   ?{scope:pending.scope,requestId:pending.requestId,archiveRequestId:pending.archiveRequestId,impactHash:pending.impactHash}
   :value&&confirmed?{scope,requestId:crypto.randomUUID(),archiveRequestId:value.archiveRequestId,impactHash:value.impactHash}:undefined)
  if(!input)return
  busy.current=origin;update({loading:true,request:input,error:undefined,blockers:[]})
  try{
   const status=await api.confirm(input)
   await complete(status)
  }catch(error){
   const failure=error as {code?:string;details?:{areas?:unknown;reason?:unknown}}
   const areas=failure.details?.areas,blockers=Array.isArray(areas)?areas.filter((area):area is string=>typeof area==='string'):[]
   update({error:localizeWorkError(locale,error),blockers})
   try{
    const status=await api.status?.(scope)
    if(status?.state==='completed')await complete(status)
    else if(status){
     if(status.requestId!==input.requestId)api.discardUnstarted?.(input)
     update({status,request:undefined})
    }
    else if(failure.code==='teloa/version-conflict'||failure.code==='teloa/dependency-unavailable'||failure.details?.reason==='team-purge-work-outstanding'){
     api.discardUnstarted?.(input);update({request:undefined,impact:undefined})
    }
   }catch{/* 保留当前请求，在原业务中重试。 */}
  }finally{if(busy.current===origin)busy.current=undefined;update({loading:false})}
 }
 const pending=current?.status&&current.status.state!=='completed'||!!current?.request
 return <details className={css.panel} open={recovery||undefined}><summary>{t(recovery?'teamConfiguration.purge.recoveryTitle':'teamConfiguration.purge.title')}</summary>
  <p>{t(recovery?'teamConfiguration.purge.pendingRequest':'teamConfiguration.purge.note')}</p><button type="button" disabled={current?.loading} onClick={()=>void inspect()}>{t(recovery?'teamConfiguration.purge.checkResult':'teamConfiguration.purge.inspect')}</button>
  {current?.error&&<p role="alert">{current.error}</p>}
  {!!current?.blockers?.length&&<ul className={css.changes}>{[...new Set(current.blockers.map(purgeAreaLabel))].map(area=><li key={area??'other'}>{t(area?`teamConfiguration.purge.kind.${area}`:'teamConfiguration.purge.unresolvedRecords')}</li>)}</ul>}
  {current?.status?.state==='completed'&&<p role="status">{t('teamConfiguration.purge.completed')}</p>}
  {pending&&<><p role="status">{t('teamConfiguration.purge.pendingRequest')}</p><button type="button" disabled={current?.loading} onClick={()=>void run()}>{t('teamConfiguration.purge.recover')}</button></>}
  {value&&<>
   <section aria-label={t('teamConfiguration.purge.affected')}><h3>{t('teamConfiguration.purge.affected')}</h3><ul className={css.changes}>{value.affected.filter(r=>r.count>0).map(r=><li key={r.kind}>{t(`teamConfiguration.purge.kind.${r.kind}`)}：{r.count}</li>)}</ul></section>
   <section aria-label={t('teamConfiguration.purge.retained')}><h3>{t('teamConfiguration.purge.retained')}</h3><p>{t('teamConfiguration.purge.retainedNote')}</p><ul className={css.changes}>{value.retained.filter(r=>r.count>0).map(r=><li key={r.kind}>{t(`teamConfiguration.purge.kind.${r.kind}`)}：{r.count}</li>)}</ul></section>
   <section aria-label={t('teamConfiguration.purge.recoveries')}><h3>{t('teamConfiguration.purge.recoveries')}</h3><p>{t('teamConfiguration.purge.recoveryCount',{count:value.recoveryPoints.total})}</p><details><summary>{t('teamConfiguration.purge.recent')}</summary><ul className={css.changes}>{value.recoveryPoints.items.map(point=><li key={point.version}>{t('teamConfiguration.purge.revision',{version:point.version})} · <time dateTime={point.createdAt}>{new Date(point.createdAt).toLocaleString(locale)}</time></li>)}</ul></details>{history&&<button type="button" onClick={history}>{t('teamConfiguration.title')}</button>}</section>
   <p>{t('teamConfiguration.purge.references',{shares:value.references.projectShares,points:value.references.otherTeamRecoveryPoints})}</p>
   <section aria-label={t('teamConfiguration.purge.native.title')}><h3>{t('teamConfiguration.purge.native.title')}</h3>
    {value.native.state==='unavailable'?<p>{t(`teamConfiguration.purge.native.${value.native.reason}`)}</p>:<>
     <p>{t('teamConfiguration.purge.native.note')}</p>
     <ul className={css.changes}>{(['direct','descendants','shared','unresolved','stored','attached','missing','unsupported','independentForks','unknownBytes'] as const).map(key=><li key={key}>{t(`teamConfiguration.purge.native.${key}`)}：{value.native.state==='observed'?value.native[key]:0}</li>)}</ul>
     <p>{t('teamConfiguration.purge.native.bytes',{bytes:value.native.bytes.toLocaleString(locale)})}</p>
    </>}
   </section>
   {Object.values(value.pending).some(n=>n>0)&&<section aria-label={t('teamConfiguration.purge.pending')}><h3>{t('teamConfiguration.purge.pending')}</h3><ul className={css.changes}>{Object.entries(value.pending).filter(([,n])=>n>0).map(([key,n])=><li key={key}>{t(`teamConfiguration.purge.pending.${key as keyof TeamPurgeImpact['pending']}`)}：{n}</li>)}</ul></section>}
   <p className={css.notice}>{t('teamConfiguration.purge.external')}</p>
   {retainsMethodSource&&<p className={css.notice}>{t('teamConfiguration.purge.methodReferences')}</p>}
   {retainsSecurityHistory&&<p className={css.notice}>{t('teamConfiguration.purge.securityReferences')}</p>}
   {hasSecurityHistory&&!retainsSecurityHistory&&value.pending.securityActions===0&&<p className={css.notice}>{t('teamConfiguration.purge.securityNote')}</p>}
   {api.confirm&&!pending&&!retainsMethodSource&&!retainsSecurityHistory&&value.pending.securityActions===0&&<>
    <label><input type="checkbox" checked={confirmed} disabled={current?.loading} onChange={event=>setConfirmed(event.target.checked)}/>{t('teamConfiguration.purge.confirmCheck')}</label>
    <button type="button" disabled={!confirmed||current?.loading} onClick={()=>void run()}>{t('teamConfiguration.purge.confirm')}</button>
   </>}
  </>}
 </details>
}
