import {useEffect,useState} from 'react'
import {RefreshCw} from 'lucide-react'
import type {BusinessSyncStatus,BusinessSyncRuleView,BusinessSyncSchedule,BusinessRuntimeState} from '@teloa/contract'
import type {BusinessDashboardApi} from './business-dashboard-api.js'
import {widgetFailure} from './business-widget-presentation.js'
import {useI18n} from './i18n/provider.js'
import css from './BusinessDashboardPage.module.css'
import {businessDashboardReadFailure} from './business-dashboard-errors.js'

type ReadFailure=ReturnType<typeof businessDashboardReadFailure>
type RuleState={status:'loading'}|{status:'failed';failure:ReadFailure}|{status:'ready';rows:BusinessSyncRuleView[];runtime:BusinessRuntimeState}

function ruleSchedule(schedule:BusinessSyncSchedule,t:ReturnType<typeof useI18n>['t'],number:ReturnType<typeof useI18n>['number']):string{
 if(schedule.kind==='every')return t('business.dashboards.sync.rule.every',{seconds:number(schedule.seconds)})
 if(schedule.kind==='hourly')return t('business.dashboards.sync.rule.hourly',{minute:number(schedule.minute)})
 if(schedule.kind==='daily')return t('business.dashboards.sync.rule.daily',{time:schedule.time,timezone:schedule.timezone})
 return t('business.dashboards.sync.rule.cron',{expression:schedule.expression,timezone:schedule.timezone})
}

/** 数据同步一行默认在无配置时隐藏；完整设置页可显式展示空态。 */
export function BusinessSyncControls({scope,api,visible=true,mappingId,showEmpty=false}:{scope:string;api:BusinessDashboardApi;visible?:boolean;mappingId?:string;showEmpty?:boolean}){
 const {t,number,dateTime}=useI18n()
 const [statuses,setStatuses]=useState<BusinessSyncStatus[]>(),[statusError,setStatusError]=useState<ReadFailure>(),[running,setRunning]=useState(false),[revision,setRevision]=useState(0),[error,setError]=useState<ReturnType<typeof widgetFailure>|undefined>(undefined)
 const [rules,setRules]=useState<RuleState>({status:'loading'}),[ruleRevision,setRuleRevision]=useState(0),[ruleBusy,setRuleBusy]=useState<string|undefined>(),[scopeBusy,setScopeBusy]=useState(false),[ruleError,setRuleError]=useState(false)
 const selectedRules=(rows:BusinessSyncRuleView[])=>mappingId===undefined?rows:rows.filter(row=>row.mappingId===mappingId)
 const retryReads=()=>{setRevision(value=>value+1);setRuleRevision(value=>value+1)}
 useEffect(()=>{
  if(!visible)return
  const controller=new AbortController()
  setStatuses(undefined);setStatusError(undefined)
  void api.syncStatus({scope},controller.signal).then(value=>{if(!controller.signal.aborted)setStatuses(mappingId===undefined?value:value.filter(row=>row.mappingId===mappingId))},error=>{if(!controller.signal.aborted)setStatusError(businessDashboardReadFailure(error,'business.dashboards.sync.status.readFailed'))})
  return ()=>controller.abort()
 },[api,scope,revision,visible,mappingId])
 useEffect(()=>{
  if(!visible)return
  const controller=new AbortController()
  setRules({status:'loading'})
  void Promise.all([api.syncRules({scope},controller.signal),api.syncRuntime({scope},controller.signal)]).then(([rows,runtime])=>{if(!controller.signal.aborted)setRules({status:'ready',rows:selectedRules(rows),runtime})},error=>{if(!controller.signal.aborted)setRules({status:'failed',failure:businessDashboardReadFailure(error,'business.dashboards.sync.rule.readFailed')})})
  return ()=>controller.abort()
 },[api,scope,ruleRevision,visible,mappingId])
 const empty=statuses!==undefined&&!statuses.length&&rules.status==='ready'&&!rules.rows.length
 if(empty&&!showEmpty)return null
 const last=statuses?.map(status=>status.lastRun?.finishedAt).filter((value):value is string=>!!value).sort().at(-1)
 const failures=statuses?.reduce((sum,status)=>sum+status.consecutiveFailures,0)??0
 const statusByMapping=new Map(statuses?.map(status=>[status.mappingId,status]))
 const run=async()=>{
  if(!statuses?.length)return
  setRunning(true);setError(undefined)
  try{for(const status of statuses)await api.syncRun({requestId:crypto.randomUUID(),scope,mappingId:status.mappingId})}
  catch(failure){setError(widgetFailure(failure))}
  finally{setRunning(false);setRevision(value=>value+1)}
 }
 const changeRule=async(rule:BusinessSyncRuleView)=>{
  setRuleBusy(rule.mappingId);setRuleError(false)
  try{
   await api.setSyncRule({scope,mappingId:rule.mappingId,enabled:!rule.enabled,expectedRevision:rule.revision,requestId:crypto.randomUUID()})
   const [rows,runtime]=await Promise.all([api.syncRules({scope}),api.syncRuntime({scope})]);setRules({status:'ready',rows:selectedRules(rows),runtime})
  }catch{
   setRuleError(true)
   try{const [rows,runtime]=await Promise.all([api.syncRules({scope}),api.syncRuntime({scope})]);setRules({status:'ready',rows:selectedRules(rows),runtime})}catch(error){setRules({status:'failed',failure:businessDashboardReadFailure(error,'business.dashboards.sync.rule.readFailed')})}
  }finally{setRuleBusy(undefined);setRevision(value=>value+1)}
 }
 const changeScope=async(runtime:BusinessRuntimeState)=>{
  setScopeBusy(true);setRuleError(false)
  try{
   await api.setSyncRuntime({scope,enabled:!runtime.syncEnabled,expectedRevision:runtime.revision,requestId:crypto.randomUUID()})
   const [rows,current]=await Promise.all([api.syncRules({scope}),api.syncRuntime({scope})]);setRules({status:'ready',rows,runtime:current})
  }catch{
   setRuleError(true)
   try{const [rows,current]=await Promise.all([api.syncRules({scope}),api.syncRuntime({scope})]);setRules({status:'ready',rows,runtime:current})}catch(error){setRules({status:'failed',failure:businessDashboardReadFailure(error,'business.dashboards.sync.rule.readFailed')})}
  }finally{setScopeBusy(false);setRevision(value=>value+1)}
 }
 return <section className={css.sync} aria-label={t('business.dashboards.sync.title')}>
  <strong>{t('business.dashboards.sync.title')}</strong>
  <span>{t('business.dashboards.sync.mappings',{count:statuses===undefined?'—':number(statuses.length)})}</span>
  {empty&&<p className={css.syncRules}>{t('business.dashboards.sync.empty')}</p>}
  {last&&<span>{t('business.dashboards.sync.lastRun',{time:dateTime(new Date(last),{dateStyle:'medium',timeStyle:'short'})})}</span>}
  {failures>0&&<span data-failed>{t('business.dashboards.sync.failed',{count:number(failures)})}</span>}
  {error&&<span data-failed role="alert">{t(error.key,error.params)}</span>}
  {statuses!==undefined&&statuses.length>0&&<button type="button" disabled={running} onClick={()=>void run()}><RefreshCw size={14}/>{t(running?'business.dashboards.refreshing':'business.dashboards.sync.run')}</button>}
  {statusError&&rules.status!=='failed'&&<span data-failed role="alert">{t(statusError.key,'params' in statusError?statusError.params:undefined)}{statusError.retryable&&<button type="button" onClick={retryReads}>{t('business.ledger.retry')}</button>}</span>}
  {rules.status==='loading'&&<span role="status">{t('business.dashboards.sync.rule.loading')}</span>}
  {rules.status==='failed'&&<span data-failed role="alert">{t(rules.failure.key,'params' in rules.failure?rules.failure.params:undefined)}{rules.failure.retryable&&<button type="button" onClick={retryReads}>{t('business.ledger.retry')}</button>}</span>}
  {ruleError&&<span data-failed role="alert">{t('business.dashboards.sync.rule.updateUnknown')}</span>}
  {mappingId===undefined&&rules.status==='ready'&&rules.rows.length>0&&rules.runtime.managed&&<div className={css.syncRule}>
   <span><strong>{t('business.dashboards.sync.scope.title')}</strong><small>{t(rules.runtime.syncEnabled?'business.dashboards.sync.scope.running':'business.dashboards.sync.scope.paused')}</small></span>
   <button type="button" disabled={scopeBusy||ruleBusy!==undefined} onClick={()=>void changeScope(rules.runtime)}>{t(rules.runtime.syncEnabled?'business.dashboards.sync.scope.pause':'business.dashboards.sync.scope.start')}</button>
  </div>}
  {rules.status==='ready'&&rules.rows.length>0&&<div className={css.syncRules}>
   {rules.rows.map(rule=>{
    const status=statusByMapping.get(rule.mappingId),recovery=status?.recovery
    return <div className={css.syncRule} key={rule.mappingId}>
    <span><strong>{rule.title}</strong><small>{ruleSchedule(rule.schedule,t,number)}</small>
     {status?.lastRun?.error?.code==='teloa/source-conflict'&&
      <small>{t('business.dashboards.sync.rule.sourceConflict')}</small>}
     {recovery&&recovery.pausedAt<recovery.resumedAt&&<small>{t('business.dashboards.sync.rule.suspension',{from:dateTime(recovery.pausedAt),through:dateTime(recovery.resumedAt)})}</small>}
     {recovery&&rule.running&&status?.nextRunAt&&<small>{t('business.dashboards.sync.rule.next',{time:dateTime(status.nextRunAt)})}</small>}
    </span>
    <span>{t(rule.running?'business.dashboards.sync.rule.running':rule.enabled?'business.dashboards.sync.rule.scopePaused':'business.dashboards.sync.rule.paused')}</span>
    <button type="button" disabled={scopeBusy||ruleBusy!==undefined} onClick={()=>void changeRule(rule)}>{t(rule.enabled?'business.dashboards.sync.rule.pause':'business.dashboards.sync.rule.enable')}</button>
   </div>})}
  </div>}
 </section>
}
