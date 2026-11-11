import {useEffect,useState} from 'react'
import type {BusinessObjectReference,BusinessRecordActions as ActionDirectory} from '@teloa/contract'
import {persistentBusinessTaskAssignees} from './business-task-presentation.js'
import type {BusinessTaskApi,BusinessTaskRequest,BusinessTaskResult} from './business-task-api.js'
import type {PreviewRole} from './role-preview.js'
import {useI18n} from './i18n/provider.js'
import {localizeWorkError} from './i18n/errors.js'
import base from './TaskPage.module.css'
import css from './BusinessPage.module.css'

/** 建任务只认固定快照引用：对象类型来自声明的块，其余三项逐字来自台账里那一条对象。 */
export function BusinessTaskCreateForm({reference,actionId,actionDefinitionHash,roles,api,create,onPendingChange}:{reference:{scope:string;type:string;id:string;version:number;snapshotHash:string};actionId:string;actionDefinitionHash?:string;roles:readonly PreviewRole[];api:BusinessTaskApi;create:(request:BusinessTaskRequest)=>Promise<BusinessTaskResult>;onPendingChange:()=>void}){
 const {t}=useI18n()
 const [goal,setGoal]=useState(''),[assignee,setAssignee]=useState(''),[error,setError]=useState(''),[busy,setBusy]=useState(false)
 const candidates=persistentBusinessTaskAssignees(roles,reference.scope).filter(role=>!actionDefinitionHash||role.kind==='employee')
 const submit=async(event:React.FormEvent)=>{
  event.preventDefault()
  const selected=candidates.find(role=>role.id===assignee)
  if((actionDefinitionHash||assignee)&&!selected)return
  setBusy(true);setError('')
  try{
   await create({requestId:crypto.randomUUID(),reference,goal,actionId,...(actionDefinitionHash?{actionDefinitionHash}:{}),
    ...(selected?{assignee:{roleId:selected.id,expectedVersion:selected.version}}:{})})
  }catch{setError(t('business.task.failed'))}finally{setBusy(false);onPendingChange()}
 }
 return <section className={css.realDataDetail} aria-label={t('business.task.create')}>
  <header><div><span>{t('business.real.pinnedSnapshotPrefix')} {reference.type}</span><h3>{t('business.task.create')}</h3></div></header>
  {error&&<p className={base.error} role="alert">{error}{api.pending()&&<> {t('business.task.recoverable')}</>}</p>}
  <form className={base.form} onSubmit={event=>void submit(event)}>
   <label>{t('business.task.goal')}<textarea required rows={3} maxLength={8000} value={goal} placeholder={t('business.task.goalPlaceholder')} onChange={event=>setGoal(event.target.value)}/></label>
   <label>{t(actionDefinitionHash?'continuous.form.selectSavedRole':'business.task.assignee')}
    <select required={!!actionDefinitionHash} value={assignee} onChange={event=>setAssignee(event.target.value)}>
     <option value="">{t(actionDefinitionHash?'continuous.form.selectRole':'business.task.self')}</option>
     {candidates.map(role=><option key={role.id} value={role.id}>{role.name}</option>)}
    </select>
    {!actionDefinitionHash&&!candidates.length&&<small>{t('business.task.noAgent')}</small>}
   </label>
   <footer className={base.buttons}><button type="submit" disabled={busy||!goal.trim()||!!actionDefinitionHash&&!candidates.some(role=>role.id===assignee)}>{t('business.task.create')}</button></footer>
  </form>
 </section>
}

export function BusinessTaskRecovery({pending,recover,onPendingChange,onError}:{pending:BusinessTaskRequest|undefined;recover:()=>Promise<BusinessTaskResult>;onPendingChange:()=>void;onError:(message:string)=>void}){
 const {t}=useI18n()
 const [busy,setBusy]=useState(false)
 if(!pending)return null
 const resume=async()=>{setBusy(true);onError('');try{await recover()}catch{onError(t('business.task.failed'))}finally{setBusy(false);onPendingChange()}}
 return <section className={css.realDataDetail} aria-label={t('business.task.recover')}><p>{t('business.task.recoveryPending',{type:pending.reference.type,id:pending.reference.id,version:pending.reference.version})}</p><div className={base.buttons}><button type="button" disabled={busy} onClick={()=>void resume()}>{t('business.task.recover')}</button></div></section>
}

export type BusinessRecordActionServices={
 api:BusinessTaskApi;roles:readonly PreviewRole[];
 create:(request:BusinessTaskRequest)=>Promise<BusinessTaskResult>;recover:()=>Promise<BusinessTaskResult>;
}
export function BusinessRecordActions({services,reference}:{services:BusinessRecordActionServices;reference:BusinessObjectReference}){
 const {t,locale}=useI18n(),{api}=services,{scope,type}=reference
 const [items,setItems]=useState<ActionDirectory['items']>([]),[error,setError]=useState<unknown>(),[selected,setSelected]=useState<string>(),[attempt,setAttempt]=useState(0),[,changed]=useState(0)
 useEffect(()=>{
  let live=true
  setItems([]);setError(undefined);setSelected(undefined)
  void api.actions(scope,type).then(value=>{if(live)setItems(value)},error=>{if(live)setError(error)})
  return()=>{live=false}
 },[api,scope,type,attempt])
 const action=items.find(item=>item.id===selected&&item.available)
 const pending=api.pending()
 const recovery=pending?.reference.scope===scope&&pending.reference.type===type&&pending.reference.id===reference.id?pending:undefined
 if(!items.length&&!recovery&&error===undefined)return null
 const update=()=>changed(value=>value+1)
 return <section aria-label={t('market.industry.resource.business-action')}>
  {error!==undefined&&<p role="alert">{localizeWorkError(locale,error)} <button type="button" onClick={()=>setAttempt(value=>value+1)}>{t('business.records.retry')}</button></p>}
  <div className={base.buttons}>{items.map(item=>
   <button key={item.id} type="button" disabled={!item.available||!!pending} aria-expanded={action?.id===item.id} onClick={()=>setSelected(previous=>previous===item.id?undefined:item.id)}>
    {item.title}{!item.available&&<> · {t('market.industry.directory.needsSetup')}</>}
   </button>)}</div>
  {recovery?<BusinessTaskRecovery pending={recovery} recover={services.recover} onPendingChange={update} onError={value=>setError(value||undefined)}/>
   :action&&<BusinessTaskCreateForm key={reference.snapshotHash+action.definitionHash} reference={reference} actionId={action.id} actionDefinitionHash={action.definitionHash} roles={services.roles} api={api} create={async input=>{const result=await services.create(input);setSelected(undefined);return result}} onPendingChange={update}/>}
 </section>
}
