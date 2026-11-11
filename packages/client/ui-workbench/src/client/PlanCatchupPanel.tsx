import {useEffect,useRef,useState} from 'react'
import type {PlanCatchupPreview,PlanCatchupProgress,PlanCatchupHistory,PlanMissedWork} from '@teloa/contract'
import type {SavedPlan} from './plan-api.js'
import type {PlanCatchupApi} from './plan-catchup-api.js'
import {useI18n} from './i18n/provider.js'
import {localizeWorkError} from './i18n/errors.js'
import {taskStates} from './task-preview.js'
import css from './PlanCatchupPanel.module.css'
import taskCss from './TaskPage.module.css'

const runStates={prepared:'plan.run.prepared',submitting:'plan.run.submitting',accepted:'plan.run.accepted',active:'plan.run.active',ended:'plan.run.ended',withdrawn:'plan.run.withdrawn',configuration_failed:'plan.run.configurationFailed',submission_unknown:'taskExecution.phase.submissionUnknown'} as const
const local=(iso:string)=>{const d=new Date(iso);return new Date(d.getTime()-d.getTimezoneOffset()*60000).toISOString().slice(0,-1)}
type Props={plan:SavedPlan;api:PlanCatchupApi;missed:PlanMissedWork|undefined;enabled:boolean;changed:()=>void;openTask:(id:string)=>void;openPlan?:(id:string)=>void}

/** 按需读取目录与真实调度结果，确认保留原请求。 */
export function PlanCatchupPanel({plan,api,missed,enabled,changed,openTask,openPlan}:Props){
 const {locale,t,dateTime}=useI18n(),stamp=(s:string)=>dateTime(s,{year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit'})
 const [open,setOpen]=useState(false),[busy,setBusy]=useState(false),[error,setError]=useState(''),[discarded,setDiscarded]=useState(false),[kind,setKind]=useState<'schedule'|'event'>(missed?.schedule?'schedule':'event')
 const initial=missed?.schedule??missed?.events
 const [from,setFrom]=useState(initial?local(initial.fromAt):''),[through,setThrough]=useState(initial?local(initial.throughAt):''),[limit,setLimit]=useState('20'),[tokens,setTokens]=useState('100000'),[rounds,setRounds]=useState('8'),[minutes,setMinutes]=useState('30'),[concurrent,setConcurrent]=useState('1')
 const [preview,setPreview]=useState<PlanCatchupPreview>(),[selected,setSelected]=useState<string[]>([]),[history,setHistory]=useState<PlanCatchupHistory>(),[progress,setProgress]=useState<PlanCatchupProgress>()
 const live=useRef(true),working=useRef(false),historyLoaded=useRef(false)
 useEffect(()=>{live.current=true;return()=>{live.current=false}},[])
 useEffect(()=>{const range=missed?.schedule??missed?.events;if(range&&!from&&!through){setKind(missed?.schedule?'schedule':'event');setFrom(local(range.fromAt));setThrough(local(range.throughAt))}},[missed?.schedule?.fromAt,missed?.schedule?.throughAt,missed?.events?.fromAt,missed?.events?.throughAt])
 const perform=async(operation:()=>Promise<void>)=>{if(working.current)return;working.current=true;setBusy(true);setError('');setDiscarded(false);try{await operation()}catch(cause){if(live.current)setError(localizeWorkError(locale,cause))}finally{working.current=false;if(live.current)setBusy(false)}}
 const refreshHistory=async()=>{const result=await api.history(plan.id);if(live.current){setHistory(result);historyLoaded.current=true}}
 useEffect(()=>{if(open&&!historyLoaded.current)void perform(refreshHistory)},[open,api,plan.id])
 useEffect(()=>{setPreview(undefined);setSelected([])},[plan.version,plan.configVersion])
 const invalidate=()=>{setPreview(undefined);setSelected([])}
 const pending=api.pending(),recovery=api.recoveryMessage(),locked=busy||!!pending||!!recovery||!enabled||plan.state!=='active'
 const chooseKind=(next:'schedule'|'event')=>{setKind(next);const range=next==='schedule'?missed?.schedule:missed?.events;setFrom(range?local(range.fromAt):'');setThrough(range?local(range.throughAt):'');invalidate()}
 const inspect=()=>perform(async()=>{invalidate();const result=await api.preview({planId:plan.id,kind,fromAt:new Date(from).toISOString(),throughAt:new Date(through).toISOString(),limit:Number(limit),limits:{maxTokens:Number(tokens),maxGoalRounds:Number(rounds),maxElapsedMs:Number(minutes)*60000,maxConcurrent:Number(concurrent)}});if(live.current)setPreview(result)})
 const confirm=(retry=false)=>perform(async()=>{
  const receipt=retry?await api.recover(plan.ownerId,plan.id):await api.confirm(plan.ownerId,preview!,selected)
  if(!live.current)return
  setPreview(undefined);setSelected([]);changed()
  setHistory(current=>({items:[{id:receipt.id,createdAt:receipt.createdAt,count:receipt.items.length},...current?.items.filter(i=>i.id!==receipt.id)??[]],cursor:current?.cursor??null}))
  const current=await api.progress(plan.ownerId,plan.id,receipt.id);if(live.current)setProgress(current)
 })
 return <details className={css.panel} onToggle={event=>setOpen(event.currentTarget.open)}>
  <summary>{t('plan.catchup.title')}</summary>
  {missed?.schedule&&<p>{t('plan.schedule.missedSchedule',{count:missed.schedule.windows,from:stamp(missed.schedule.fromAt),through:stamp(missed.schedule.throughAt)})}</p>}
  {missed?.events&&<p>{t('plan.schedule.missedEvents',{count:missed.events.count,from:stamp(missed.events.fromAt),through:stamp(missed.events.throughAt)})}</p>}
  {open&&<div className={css.body}>
   <p>{t('plan.catchup.explanation')}</p>
   {(error||recovery)&&<p role="alert">{error||localizeWorkError(locale,recovery)}</p>}
   {recovery&&<p>{t('recovery.nextStep')}</p>}
   {discarded&&<p role="status">{t('recovery.discarded')}</p>}
   {pending&&<p role="alert">{t('plan.catchup.unknown')}{pending.request.request.planId===plan.id&&pending.ownerId===plan.ownerId&&<button type="button" disabled={busy} onClick={()=>void confirm(true)}>{t('plan.catchup.recover')}</button>}</p>}
   {pending&&pending.ownerId===plan.ownerId&&pending.request.request.planId!==plan.id&&openPlan&&<button type="button" disabled={busy} onClick={()=>openPlan(pending.request.request.planId)}>{t('plan.catchup.openOriginal')}</button>}
   {(pending||recovery)&&<><p>{t('plan.catchup.discard')}</p><button type="button" disabled={busy} onClick={()=>void perform(async()=>{api.discard();invalidate();setDiscarded(true)})}>{t('recovery.discard')}</button></>}
   {plan.state!=='active'&&<p>{t('plan.catchup.inactive')}</p>}
   <form className={taskCss.form} onSubmit={event=>{event.preventDefault();void inspect()}} onChange={invalidate}>
    <fieldset disabled={locked} className={css.fields}>
     <label>{t('plan.catchup.kind')}<select value={kind} onChange={e=>chooseKind(e.target.value as 'schedule'|'event')}><option value="schedule">{t('plan.catchup.schedule')}</option><option value="event">{t('plan.catchup.event')}</option></select></label>
     <label>{t('plan.catchup.from')}<input type="datetime-local" step="0.001" required value={from} onChange={e=>setFrom(e.target.value)}/></label>
     <label>{t('plan.catchup.through')}<input type="datetime-local" step="0.001" required value={through} onChange={e=>setThrough(e.target.value)}/></label>
     <label>{t('plan.catchup.limit')}<input type="number" min="1" max="100" step="1" required value={limit} onChange={e=>setLimit(e.target.value)}/></label>
     <label>{t('plan.catchup.tokens')}<input type="number" min="1" step="1" required value={tokens} onChange={e=>setTokens(e.target.value)}/></label>
     <label>{t('plan.catchup.rounds')}<input type="number" min="1" step="1" required value={rounds} onChange={e=>setRounds(e.target.value)}/></label>
     <label>{t('plan.catchup.minutes')}<input type="number" min="1" step="1" required value={minutes} onChange={e=>setMinutes(e.target.value)}/></label>
     <label>{t('plan.catchup.concurrent')}<input type="number" min="1" max={plan.workDefinition?.overlap==='independent'?Math.min(100,Number(limit)):1} step="1" required value={concurrent} onChange={e=>setConcurrent(e.target.value)}/></label>
     <button type="submit">{t('plan.catchup.preview')}</button>
    </fieldset>
   </form>
   {preview&&<section aria-label={t('plan.catchup.preview')}>
    {!preview.items.length&&<p>{t('plan.catchup.empty')}</p>}
    {preview.hasMore&&<p>{t('plan.catchup.more')}</p>}
    <ul className={css.items}>{preview.items.map(item=><li key={item.key}><label><input type="checkbox" checked={selected.includes(item.key)} disabled={locked||item.state!=='available'} onChange={event=>setSelected(keys=>event.target.checked?[...keys,item.key]:keys.filter(k=>k!==item.key))}/><span>{stamp(item.scheduledAt)}<small>{t(`plan.catchup.${item.state}`)}</small></span></label></li>)}</ul>
    <button type="button" disabled={locked||!selected.length} onClick={()=>void confirm()}>{t('plan.catchup.confirm',{count:selected.length})}</button>
   </section>}
   <section aria-label={t('plan.catchup.history')}><h4>{t('plan.catchup.history')}</h4>
    <button type="button" disabled={busy} onClick={()=>void perform(refreshHistory)}>{t('plan.catchup.refresh')}</button>
    {history&&!history.items.length&&<p>{t('plan.catchup.noHistory')}</p>}
    <ul className={css.items}>{history?.items.map(batch=><li key={batch.id}><button type="button" disabled={busy} onClick={()=>void perform(async()=>{const value=await api.progress(plan.ownerId,plan.id,batch.id);if(live.current)setProgress(value)})}>{t('plan.catchup.batch',{time:stamp(batch.createdAt),count:batch.count})}</button></li>)}</ul>
    {history?.cursor&&<button type="button" disabled={busy} onClick={()=>void perform(async()=>{const value=await api.history(plan.id,history.cursor);if(live.current)setHistory({items:[...history.items,...value.items.filter(i=>!history.items.some(v=>v.id===i.id))],cursor:value.cursor})})}>{t('plan.catchup.older')}</button>}
   </section>
   {progress&&<section aria-label={t('plan.catchup.progress')}>
    <h4>{t('plan.catchup.progress')}</h4><p role="status">{t('plan.catchup.completed',{count:progress.items.filter(i=>i.task?.state==='completed').length,total:progress.items.length})}</p>
    <p>{t('plan.catchup.batch',{time:stamp(progress.receipt.createdAt),count:progress.items.length})}</p>
    <dl className={css.limits}>{Object.entries(progress.receipt.limits).map(([key,value])=><div key={key}><dt>{t(({maxTokens:'plan.catchup.tokens',maxGoalRounds:'plan.catchup.rounds',maxElapsedMs:'plan.catchup.minutes',maxConcurrent:'plan.catchup.concurrent'} as const)[key as keyof typeof progress.receipt.limits])}</dt><dd>{key==='maxElapsedMs'?value/60000:value}</dd></div>)}</dl>
    <p>{t('plan.catchup.progressNotice')}</p>
    <button type="button" disabled={busy} onClick={()=>void perform(async()=>{const value=await api.progress(plan.ownerId,plan.id,progress.receipt.id);if(live.current)setProgress(value)})}>{t('plan.catchup.refresh')}</button>
    <ul className={css.items}>{progress.items.map((item,index)=><li key={item.claimId}>
     <span>{stamp(progress.receipt.items[index]!.scheduledAt)}
      {item.task&&<small>{t(taskStates[item.task.state])}</small>}
      {item.run&&<small>{t(runStates[item.run.state])}</small>}
      {item.failure&&<small>{t('plan.catchup.failure',{reason:localizeWorkError(locale,item.failure)})}</small>}
      {!item.task&&!item.failure&&<small>{t(item.invalidated?'plan.catchup.invalidated':'plan.catchup.queued')}</small>}
     </span>
     {item.task&&<button type="button" onClick={()=>openTask(item.task!.id)}>{t('plan.execution.openTask')}</button>}
    </li>)}</ul>
   </section>}
  </div>}
 </details>
}
