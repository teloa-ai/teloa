import {useState} from 'react'
import {industryConfigurationUpgradeCanApply,type IndustryConfigurationChoices,type IndustryConfigurationUpgradePreview} from '@teloa/contract'
import {BusinessTemplateUpgradeImpact} from './BusinessTemplateUpgradeImpact.js'
import {BusinessSyncBaselineImpact} from './BusinessSyncBaselineImpact.js'
import {ValueChange} from './ValueChange.js'
import {useI18n} from './i18n/provider.js'
import css from './MarketPage.module.css'

export function IndustryConfigurationUpgradeReview({preview,busy,review,confirm,cancel}:{
 preview:IndustryConfigurationUpgradePreview;busy:boolean;review:(choices:IndustryConfigurationChoices)=>void;confirm:()=>void;cancel:()=>void
}){
 const {t}=useI18n(),[choices,setChoices]=useState(preview.choices),[conflictLimit,setConflictLimit]=useState(20),[changeLimit,setChangeLimit]=useState(20)
 const complete=preview.conflicts.every(item=>Object.hasOwn(choices,item.key))
 const reviewed=complete&&preview.conflicts.every(item=>choices[item.key]===preview.choices[item.key])
 const show=(value:string|null)=>value??t('teamConfiguration.absent')
 const title=(key:string)=>{
  const [section,kind,id]=key.split(':')
  return section==='metadata'?t('teamConfiguration.configurationUpgrade.homePage'):
   t(`teamConfiguration.configurationUpgrade.entity.${section==='page'?'page':kind}`)+(id||kind?' · '+(id??kind):'')
 }
 return <section className={css.sheet} aria-label={t('teamConfiguration.configurationUpgrade.title')}>
  <h4>{t('teamConfiguration.configurationUpgrade.title')}</h4>
  <p>{t(`teamConfiguration.configurationUpgrade.${preview.mode}`,{version:preview.currentVersion})}</p>
  {!!preview.conflicts.length&&<p>{t('teamConfiguration.configurationUpgrade.conflict')}</p>}
  {preview.conflicts.slice(0,conflictLimit).map(item=><div className={css.component} key={item.key}>
   <label>{title(item.key)} <select disabled={busy} value={choices[item.key]??''} onChange={event=>{
    const choice=event.target.value
    if(choice==='keep-local'||choice==='use-incoming')setChoices(previous=>({...previous,[item.key]:choice}))
   }}>
    <option value="" disabled>{t('market.industry.update.unselected')}</option>
    <option value="keep-local">{t('market.industry.update.keepLocal')}</option>
    <option value="use-incoming">{t('market.industry.update.useCandidate')}</option>
   </select></label>
   <details><summary>{t('teamConfiguration.configurationUpgrade.values')}</summary><dl>
    <dt>{t('teamConfiguration.configurationUpgrade.before')}</dt><dd><pre>{show(item.before)}</pre></dd>
    <dt>{t('teamConfiguration.configurationUpgrade.local')}</dt><dd><pre>{show(item.local)}</pre></dd>
    <dt>{t('teamConfiguration.configurationUpgrade.incoming')}</dt><dd><pre>{show(item.incoming)}</pre></dd>
   </dl></details>
  </div>)}
  {preview.conflicts.length>conflictLimit&&<button type="button" onClick={()=>setConflictLimit(limit=>limit+20)}>{t('teamConfiguration.configurationUpgrade.moreConflicts')}</button>}
  {reviewed&&preview.blockers.map(blocker=><p key={blocker} role="alert">{t(`teamConfiguration.configurationUpgrade.blocker.${blocker}`)}</p>)}
  {reviewed&&preview.impact&&(preview.impact.blocked||preview.impact.fields.length>0||!!preview.impact.warnings?.length)&&<BusinessTemplateUpgradeImpact impact={preview.impact} pageSize={20}/>}
  {reviewed&&preview.synchronization&&<BusinessSyncBaselineImpact key={preview.synchronization.hash} plan={preview.synchronization}/>}
  {reviewed&&!!preview.changes?.rows.length&&<details>
   <summary>{t('teamConfiguration.configurationUpgrade.changes')}</summary>
   <ul>{preview.changes.rows.slice(0,changeLimit).map(change=><li key={change.path}><strong>{change.path}</strong> <ValueChange before={show(change.before)} after={show(change.after)}/></li>)}</ul>
   {preview.changes.rows.length>changeLimit&&<button type="button" onClick={()=>setChangeLimit(limit=>limit+20)}>{t('teamConfiguration.restore.moreChanges')}</button>}
   {preview.changes.truncated&&<p>{t('teamConfiguration.configurationUpgrade.truncated')}</p>}
  </details>}
  <div>
   <button type="button" disabled={busy} onClick={cancel}>{t('knowledge.manager.cancel')}</button>
   {reviewed?<button type="button" disabled={busy||!industryConfigurationUpgradeCanApply(preview)} onClick={confirm}>{t('teamConfiguration.configurationUpgrade.confirm')}</button>:
    <button type="button" disabled={busy||!complete} onClick={()=>review(choices)}>{t('teamConfiguration.configurationUpgrade.review')}</button>}
  </div>
 </section>
}
