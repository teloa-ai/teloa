import {ValueChange} from './ValueChange.js'
import {useEffect,useRef,useState} from 'react'
import {knowledgeAdoptionKey,type KnowledgeAdoptionDirectory,type KnowledgeAdoptionPreview,type KnowledgeAdoptionReceipt,type KnowledgeAdoptionSource} from '@teloa/contract'
import type {KnowledgeAdoptionApi} from './knowledge-adoption-api.js'
import {useI18n} from './i18n/provider.js'
import {localizeWorkError} from './i18n/errors.js'
import css from './KnowledgeAdoptionPanel.module.css'

/** 进入业务页不读取候选；首次展开后保留内容和选择，折叠再展开不重复请求。 */
export function KnowledgeAdoptionPanel({api,loadId,onChanged}:{api:KnowledgeAdoptionApi;loadId:string;onChanged:()=>void}){
 const {t}=useI18n(),[opened,setOpened]=useState(false)
 return <details className={css.panel} onToggle={event=>{if(event.currentTarget.open)setOpened(true)}}><summary>{t('teamConfiguration.adoption.title')}</summary>{opened&&<KnowledgeAdoptionContents key={loadId} api={api} loadId={loadId} onChanged={onChanged}/>}</details>
}
function KnowledgeAdoptionContents({api,loadId,onChanged}:{api:KnowledgeAdoptionApi;loadId:string;onChanged:()=>void}){
 const {t,locale,dateTime}=useI18n(),[directory,setDirectory]=useState<KnowledgeAdoptionDirectory>(),[choices,setChoices]=useState<Record<string,string>>({}),[preview,setPreview]=useState<KnowledgeAdoptionPreview>(),[history,setHistory]=useState<KnowledgeAdoptionReceipt[]>(),[error,setError]=useState(''),[busy,setBusy]=useState(false),[loading,setLoading]=useState(true),[visible,setVisible]=useState(20),[saved,setSaved]=useState(false),[confirmed,setConfirmed]=useState(false),[discarded,setDiscarded]=useState(false)
 const mounted=useRef(true),operation=useRef(false),generation=useRef(0)
 const reload=async()=>{const token=++generation.current;setLoading(true);try{const value=await api.directory(loadId);if(mounted.current&&token===generation.current){setDirectory(value);setChoices({});setPreview(undefined);setConfirmed(false)}}finally{if(mounted.current&&token===generation.current)setLoading(false)}}
 useEffect(()=>{mounted.current=true;void reload().catch(cause=>{if(mounted.current)setError(localizeWorkError(locale,cause))});return()=>{mounted.current=false;generation.current++}},[api,loadId])
 const run=async(action:()=>Promise<void>)=>{if(operation.current)return;operation.current=true;setBusy(true);setError('');setDiscarded(false);try{await action()}catch(cause){if(mounted.current)setError(localizeWorkError(locale,cause))}finally{operation.current=false;if(mounted.current)setBusy(false)}}
 const pending=api.pending(),pendingHere=pending?.loadId===loadId,recoveryError=api.recoveryMessage(),blocked=busy||loading||!!pending||!!recoveryError,versions=new Map(directory?.versions.map(v=>[v.resourceId,v.version])),resources=new Map(directory?.candidates.map(r=>[r.id,r]))
 const changes=directory?.items.flatMap(s=>{const id=choices[knowledgeAdoptionKey(s)];return id&&id!==s.current.id?[{loadId:s.loadId,itemInstanceId:s.itemInstanceId,targetResourceId:id}]:[]})??[]
 const prepare=(source:KnowledgeAdoptionSource)=>run(async()=>{setSaved(false);setPreview(undefined);setConfirmed(false);const result=await api.preview(loadId,source);if(mounted.current)setPreview(result)})
 const apply=(recover=false)=>run(async()=>{if(!recover&&!confirmed)return;await(recover?api.recover():api.change(loadId,preview!));if(!mounted.current)return;setSaved(true);setPreview(undefined);setConfirmed(false);setHistory(undefined);onChanged();await reload()})
 return <div className={css.contents}>
  <p>{t('teamConfiguration.adoption.boundary')}</p>
  {error&&<p role="alert">{error}</p>}{loading&&<p role="status">{t('teamConfiguration.adoption.loading')}</p>}{saved&&<p role="status">{t('teamConfiguration.adoption.saved')}</p>}
  {(pending||recoveryError)&&<div className={css.notice}>
   <p>{t('teamConfiguration.adoption.pending')}</p>{pendingHere&&<button type="button" disabled={busy||!!recoveryError} onClick={()=>void apply(true)}>{t('teamConfiguration.restore.recover')}</button>}
   {pending&&!pendingHere&&<p>{t('teamConfiguration.adoption.otherPending')}</p>}
   {recoveryError&&<p role="alert">{localizeWorkError(locale,recoveryError)} {t('recovery.nextStep')}</p>}
   <details><summary>{t('teamConfiguration.restore.discard')}</summary><p>{t('market.skill.adoption.discardBoundary')}</p><button type="button" disabled={busy} onClick={()=>void run(async()=>{api.discard();setPreview(undefined);setConfirmed(false);setSaved(false);setDiscarded(true)})}>{t('recovery.discard')}</button></details>
  </div>}
  {discarded&&<p role="status">{t('recovery.discarded')}</p>}
  <div className={css.actions}><button type="button" disabled={busy||loading} onClick={()=>void run(reload)}>{t('teamConfiguration.adoption.refresh')}</button><button type="button" disabled={blocked||!changes.length} onClick={()=>void prepare({kind:'select',changes})}>{t('teamConfiguration.adoption.preview',{count:changes.length})}</button></div>
  {directory&&<>
   {!directory.items.length&&<p>{t('teamConfiguration.adoption.empty')}</p>}
   <ul className={css.list}>{directory.items.slice(0,visible).map(s=>{const key=knowledgeAdoptionKey(s),targets=directory.targets.find(row=>knowledgeAdoptionKey(row)===key)?.resourceIds??[];return <li key={key}>
    <strong>{s.title}</strong><p>{t('teamConfiguration.adoption.current',{version:versions.get(s.current.id)??s.current.sourceVersion.slice(0,12)})}</p>
    <label><span>{t('teamConfiguration.adoption.target')}</span><select disabled={blocked} value={choices[key]??s.current.id} onChange={event=>{setChoices(value=>({...value,[key]:event.target.value}));setPreview(undefined);setConfirmed(false)}}>{targets.map(id=><option key={id} value={id}>{resources.get(id)?.title} · {versions.get(id)}{id===s.current.id?' · '+t('teamConfiguration.current'):''}</option>)}</select></label>
   </li>})}</ul>{visible<directory.items.length&&<button type="button" onClick={()=>setVisible(v=>v+20)}>{t('teamConfiguration.restore.moreChanges')}</button>}
  </>}
  {preview&&<section className={css.notice} aria-label={t('teamConfiguration.adoption.impact')}>
   <h5>{t('teamConfiguration.adoption.impact')}</h5><p>{t('teamConfiguration.adoption.effects',{follow:preview.changes.flatMap(c=>c.employees).filter(e=>e.action==='follow').length,preserve:preview.changes.flatMap(c=>c.employees).filter(e=>e.action==='preserve').length})}</p>
   {preview.changes.some(c=>!c.available)&&<p role="status">{t('teamConfiguration.restore.knowledgeUnavailable')}</p>}
   <ul className={css.list}>{preview.changes.map(c=><li key={knowledgeAdoptionKey(c)}><strong>{c.title}</strong><p><ValueChange before={c.currentPublishedVersion} after={c.targetPublishedVersion}/></p>{!!c.employees.length&&<details><summary>{t('teamConfiguration.adoption.employees')}</summary><ul>{c.employees.map(e=><li key={e.roleId+':'+e.originResourceId}>{e.name} · {t(e.action==='follow'?'teamConfiguration.adoption.follow':'teamConfiguration.adoption.preserve')}</li>)}</ul></details>}</li>)}</ul>
   <label className={css.confirm}><input type="checkbox" disabled={blocked} checked={confirmed} onChange={event=>setConfirmed(event.target.checked)}/><span>{t('teamConfiguration.adoption.confirm')}</span></label><button type="button" disabled={blocked||!confirmed} onClick={()=>void apply()}>{t('teamConfiguration.adoption.apply')}</button>
  </section>}
  <details onToggle={event=>{if(event.currentTarget.open&&history===undefined&&!operation.current)void run(async()=>{const rows=await api.history(loadId);if(mounted.current)setHistory(rows)})}}><summary>{t('teamConfiguration.adoption.history')}</summary>
   {history?.length===0&&<p>{t('teamConfiguration.adoption.historyEmpty')}</p>}<ul className={css.list}>{history?.map(row=><li key={row.requestId}><span>{dateTime(row.createdAt)} · {row.results.length}</span><button type="button" disabled={blocked} onClick={()=>void prepare({kind:'restore',requestId:row.requestId})}>{t('teamConfiguration.adoption.restoreBatch')}</button></li>)}</ul>
  </details>
 </div>
}
