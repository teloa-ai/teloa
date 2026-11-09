import {useState} from 'react'
import type {PlanConfigurationRestoration,TeamConfigurationComparison,TeamConfigurationRestoreAutomations} from '@teloa/contract'
import {useI18n} from './i18n/provider.js'
import {triggerLabel} from './continuous-preview.js'
import css from './PlanRestorationPanel.module.css'

export function PlanRestorationPanel({value,busy,allowed,enable}:{value:PlanConfigurationRestoration;busy:boolean;allowed:boolean;enable:()=>void}){
 const {t}=useI18n(),target=value.configuration
 return <section className={css.panel} aria-label={t('teamConfiguration.restore.automations')}>
  <h3>{t(target?'teamConfiguration.restore.automationPending':'teamConfiguration.restore.automationDetached')}</h3>
  <p>{t('teamConfiguration.restore.automationBoundary')}</p>
  {target&&<><h4>{target.fields.title}</h4><dl>
   <dt>{t('teamConfiguration.restore.automationGoal')}</dt><dd>{target.fields.goal}</dd>
   <dt>{t('teamConfiguration.restore.automationData')}</dt><dd>{target.fields.dataScope}</dd>
   <dt>{t('teamConfiguration.restore.automationDelivery')}</dt><dd>{target.fields.delivery}</dd>
   <dt>{t('teamConfiguration.restore.automationSchedule')}</dt><dd>{target.work&&!target.work.triggers.some(v=>v.kind==='schedule')?t('planWork.waitingEvent'):triggerLabel(target.fields.trigger,t)}</dd>
   {target.work&&<><dt>{t('teamConfiguration.restore.automationBudget')}</dt><dd>{t('teamConfiguration.restore.automationBudgetValue',{rounds:target.work.budget.maxGoalRounds??t('planWork.budget.unlimited'),tokens:target.work.budget.maxTokens??t('planWork.budget.unlimited')})}</dd></>}
  </dl><button type="button" disabled={busy||!allowed} onClick={enable}>{t(busy?'continuous.common.saving':'teamConfiguration.restore.automationEnable')}</button></>}
 </section>
}

export function AutomationRestoration({value,comparison}:{value:TeamConfigurationRestoreAutomations;comparison:TeamConfigurationComparison}){
 const {t}=useI18n(),[open,setOpen]=useState(false),[limit,setLimit]=useState(20)
 const names=new Map([...('plans'in comparison.current?comparison.current.plans:[]),...('plans'in comparison.target.snapshot?comparison.target.snapshot.plans:[])].map(p=>[p.planId,p.fields.title]))
 return <section className={css.panel} aria-label={t('teamConfiguration.restore.automations')}><h4>{t('teamConfiguration.restore.automations')}</h4><p>{t('teamConfiguration.restore.automationBoundary')}</p>
  <details onToggle={e=>setOpen(e.currentTarget.open)}><summary>{t('teamConfiguration.restore.automationChanges',{count:value.plans.length})}</summary>{open&&<><ul>{value.plans.slice(0,limit).map(p=><li key={p.planId}>{names.get(p.planId)??p.planId} · {t(p.action==='detach'?'teamConfiguration.restore.automationDetached':'teamConfiguration.restore.automationPending')}</li>)}</ul>{limit<value.plans.length&&<button type="button" onClick={()=>setLimit(n=>n+20)}>{t('teamConfiguration.restore.moreChanges')}</button>}</>}</details>
 </section>
}
