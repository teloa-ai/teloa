import {ValueChange} from './ValueChange.js'
import {useEffect,useRef,useState} from 'react'
import {skillAdoptionKey,type SkillAdoptionState,type SkillAdoptionPreview,type SkillAdoptionReceipt} from '@teloa/contract'
import type {SkillAdoptionApi} from './skill-adoption-api.js'
import type {SkillInstallationRecord} from './skill-install-api.js'
import {useI18n} from './i18n/provider.js'
import {localizeWorkError} from './i18n/errors.js'
import css from './SkillAdoptionPanel.module.css'

export function SkillAdoptionPanel({api,record,onChanged}:{api:SkillAdoptionApi;record:SkillInstallationRecord;onChanged:()=>void}){
 const {t,locale,dateTime}=useI18n(),[rows,setRows]=useState<SkillAdoptionState[]>([]),[selected,setSelected]=useState<Set<string>>(new Set()),[plan,setPlan]=useState<SkillAdoptionPreview>(),[history,setHistory]=useState<SkillAdoptionReceipt[]>(),[loading,setLoading]=useState(true),[busy,setBusy]=useState(false),[error,setError]=useState(''),[revision,setRevision]=useState(0),[visible,setVisible]=useState(20),[settled,setSettled]=useState(false),[discarded,setDiscarded]=useState(false)
 const generation=useRef(0),operation=useRef(false),mounted=useRef(true)
 useEffect(()=>{mounted.current=true;return()=>{mounted.current=false}},[])
 useEffect(()=>{
  const token=++generation.current;setLoading(true);setError('');setPlan(undefined)
  void api.directory(record).then(items=>{if(token!==generation.current)return;setRows(items);setSelected(current=>new Set([...current].filter(id=>items.some(item=>skillAdoptionKey(item)===id&&item.current.installationId!==record.id))))},cause=>{if(token===generation.current)setError(localizeWorkError(locale,cause))}).finally(()=>{if(token===generation.current)setLoading(false)})
  return()=>{generation.current++}
 },[api,record.id,record.ownerId,record.version,record.bundleHash,revision,locale])
 const run=async(action:(current:()=>boolean)=>Promise<void>)=>{if(operation.current)return;const token=generation.current;operation.current=true;setBusy(true);setError('');setDiscarded(false);try{await action(()=>mounted.current&&token===generation.current)}catch(cause){if(mounted.current&&token===generation.current)setError(localizeWorkError(locale,cause))}finally{operation.current=false;if(mounted.current)setBusy(false)}}
 const pending=api.pending(),pendingHere=pending?.ownerId===record.ownerId&&pending.recordId===record.id,recoveryError=api.recoveryMessage(),blocked=busy||!!pending||!!recoveryError
 const apply=(recover=false)=>run(async current=>{
  const result=recover?await api.recover(record):await api.change(record,plan!)
  if(!current())return
  if(!recover)setRows(items=>items.map(item=>{const change=result.preview.changes.find(change=>skillAdoptionKey(change)===skillAdoptionKey(item)),applied=result.results.find(row=>skillAdoptionKey(row)===skillAdoptionKey(item));return change&&applied?{...item,current:change.target,revision:applied.revision}:item}))
  setHistory(previous=>previous?[result,...previous.filter(item=>item.requestId!==result.requestId)].slice(0,20):undefined);setPlan(undefined);setSelected(new Set());setSettled(true);onChanged()
  // 原请求可能早已完成且后续又修改过；成功回执后再读取当前采用，不把历史结果当成现状。
  const items=await api.directory(record);if(current())setRows(items)
 })
 const choose=(id:string,checked:boolean)=>{setSelected(previous=>{const next=new Set(previous);if(checked)next.add(id);else next.delete(id);return next});setPlan(undefined);setSettled(false)}
 return <section className={css.panel} aria-label={t('market.skill.adoption.title')}>
  <div className={css.heading}><h3>{t('market.skill.adoption.title')}</h3><button type="button" disabled={busy||loading} onClick={()=>{setRevision(value=>value+1);setHistory(undefined)}}>{t('market.skill.adoption.refresh')}</button></div>
  <p>{t('market.skill.adoption.boundary')}</p>
  {loading&&<p role="status">{t('market.skill.adoption.loading')}</p>}
  {(error||recoveryError)&&<p role="alert">{error||localizeWorkError(locale,recoveryError)}</p>}
  {recoveryError&&<p>{t('recovery.nextStep')}</p>}
  {discarded&&<p role="status">{t('recovery.discarded')}</p>}
  {settled&&<p role="status">{t('market.skill.adoption.saved')}</p>}
  {pending&&!pendingHere&&<p role="status">{t('market.skill.adoption.otherPending')}</p>}
  {pendingHere&&<p role="status">{t('market.skill.adoption.pending')}</p>}
  {!loading&&!rows.length&&!error&&<p>{t('market.skill.adoption.empty')}</p>}
  {!!rows.length&&!plan&&<>
   <div className={css.buttons}><button type="button" disabled={blocked||loading} onClick={()=>{setSelected(new Set(rows.filter(row=>row.current.installationId!==record.id).map(skillAdoptionKey)));setSettled(false)}}>{t('market.skill.adoption.selectAll')}</button><span>{t('market.skill.adoption.selected',{count:selected.size})}</span></div>
   <div className={css.list}>{rows.slice(0,visible).map(row=>{const id=skillAdoptionKey(row),already=row.current.installationId===record.id;return <label key={id} className={css.row}><input type="checkbox" checked={selected.has(id)} disabled={already||blocked||loading} onChange={event=>choose(id,event.target.checked)}/><span><strong>{row.teamTitle} · {row.title}</strong><span>{t('market.skill.adoption.version',{version:row.current.resourceVersion})}{already?' · '+t('market.skill.adoption.current'):''}</span>{row.employees.length>0&&<small>{t('market.skill.adoption.employees',{names:row.employees.map(e=>e.name).join('、')})}</small>}</span></label>})}</div>
   {rows.length>visible&&<button type="button" onClick={()=>setVisible(count=>count+20)}>{t('market.skill.adoption.more')}</button>}
   <button type="button" disabled={blocked||loading||!selected.size} onClick={()=>void run(async current=>{const source={kind:'select' as const,changes:rows.filter(row=>selected.has(skillAdoptionKey(row))).map(row=>({loadId:row.loadId,itemInstanceId:row.itemInstanceId,targetInstallationId:record.id}))},result=await api.preview(record,source);if(current()){setPlan(result);setSettled(false)}})}>{t('market.skill.adoption.preview')}</button>
  </>}
  {plan&&<section className={css.preview} aria-label={t('market.skill.adoption.previewTitle')}><h4>{t('market.skill.adoption.previewTitle')}</h4><p>{t('market.skill.adoption.changes',{count:plan.changes.length})}</p><ul>{plan.changes.map(change=><li key={skillAdoptionKey(change)}><strong>{change.teamTitle} · {change.title}</strong><span><ValueChange before={change.current.resourceVersion} after={change.target.resourceVersion}/></span><small>{t('market.skill.adoption.publisher',{publisher:change.target.publisher??t('market.skill.selection.undeclared')})}</small><details><summary>{t('market.skill.adoption.details')}</summary><p><ValueChange before={change.current.resourceId} after={change.target.resourceId}/></p><p>{change.target.bundleHash}</p></details></li>)}</ul><div className={css.buttons}><button type="button" disabled={blocked} onClick={()=>void apply()}>{t('market.skill.adoption.apply')}</button><button type="button" disabled={busy||!!pending} onClick={()=>setPlan(undefined)}>{t('market.skill.adoption.cancel')}</button></div></section>}
  <div className={css.buttons}>
   {pendingHere&&<button type="button" disabled={busy||!!recoveryError} onClick={()=>void apply(true)}>{t('market.skill.adoption.recover')}</button>}
   {(pendingHere||recoveryError)&&<button type="button" disabled={busy} onClick={()=>void run(async current=>{api.discard(record);if(current()){setPlan(undefined);setSettled(false);setDiscarded(true)}})}>{t('recovery.discard')}</button>}
   <button type="button" disabled={busy} onClick={()=>void run(async current=>{const result=await api.history(record);if(current())setHistory(result)})}>{t('market.skill.adoption.history')}</button>
  </div>
  {(pendingHere||recoveryError)&&<p>{t('market.skill.adoption.discardBoundary')}</p>}
  {history&&<section aria-label={t('market.skill.adoption.history')}><h4>{t('market.skill.adoption.history')}</h4>{!history.length&&<p>{t('market.skill.adoption.noHistory')}</p>}<ul className={css.history}>{history.map(item=><li key={item.requestId}><span>{dateTime(item.createdAt)} · {t('market.skill.adoption.changes',{count:item.preview.changes.length})}</span><button type="button" disabled={blocked} onClick={()=>void run(async current=>{const result=await api.preview(record,{kind:'restore',requestId:item.requestId});if(current()){setPlan(result);setSettled(false)}})}>{t('market.skill.adoption.restore')}</button></li>)}</ul></section>}
 </section>
}
