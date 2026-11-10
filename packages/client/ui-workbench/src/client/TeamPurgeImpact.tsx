import {useEffect,useMemo,useRef,useState} from 'react'
import type {TeamPurgeImpact} from '@teloa/contract'
import type {TeamPurgeImpactApi} from './team-purge-impact-api.js'
import {useI18n} from './i18n/provider.js'
import {localizeWorkError} from './i18n/errors.js'
import css from './TeamConfigurationHistory.module.css'

/** 独立的只读盘点入口；展开和重渲染不读取全部历史，不提供假清除按钮。 */
export function TeamPurgeImpactPanel({api,scope,history}:{api:TeamPurgeImpactApi;scope:string;history?:()=>void}){
 const {t,locale}=useI18n(),origin=useMemo(()=>({}),[api,scope]),active=useRef<object>(),busy=useRef<object>()
 const [state,setState]=useState<{origin:object;loading:boolean;impact?:TeamPurgeImpact|undefined;error?:string|undefined}>()
 active.current=origin;useEffect(()=>{active.current=origin;return()=>{if(active.current===origin)active.current=undefined}},[origin])
 const current=state?.origin===origin?state:undefined
 const inspect=async()=>{
  if(busy.current===origin)return
  busy.current=origin;setState({origin,loading:true})
  try{const impact=await api.inspect(scope);if(active.current===origin)setState({origin,loading:false,impact})}catch(error){if(active.current===origin)setState({origin,loading:false,error:localizeWorkError(locale,error)})}finally{if(busy.current===origin)busy.current=undefined}
 }
 const value=current?.impact
 return <details className={css.panel}><summary>{t('teamConfiguration.purge.title')}</summary>
  <p>{t('teamConfiguration.purge.note')}</p><button type="button" disabled={current?.loading} onClick={()=>void inspect()}>{t('teamConfiguration.purge.inspect')}</button>
  {current?.error&&<p role="alert">{current.error}</p>}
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
  </>}
 </details>
}
