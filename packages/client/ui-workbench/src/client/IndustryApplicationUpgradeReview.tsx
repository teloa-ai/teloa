import {ValueChange} from './ValueChange.js'
import {useState} from 'react'
import type {IndustryApplicationUpgradePreview} from '@teloa/contract'
import {useI18n} from './i18n/provider.js'
import css from './KnowledgeAdoptionPanel.module.css'
export function IndustryApplicationUpgradeReview({preview,busy,confirm,cancel}:{preview:IndustryApplicationUpgradePreview;busy?:boolean;confirm?:()=>void;cancel?:()=>void}){
 const {t}=useI18n(),[limit,setLimit]=useState(20)
 return <section className={css.notice} aria-label={t('teamConfiguration.appAdoption.upgrade')}><h4>{t('teamConfiguration.appAdoption.upgrade')}</h4><p>{t('teamConfiguration.appAdoption.boundary')}</p>
  <ul className={css.list}>{preview.items.slice(0,limit).map(item=><li key={item.itemInstanceId}><strong>{item.title}</strong><span><ValueChange before={item.current.definition.version} after={item.target?.definition.version??t('teamConfiguration.appAdoption.removed')}/></span><span>{t(item.action==='keep'?'market.industry.update.keepResource':item.action==='candidate'?'market.industry.update.useCandidate':'market.industry.update.skip')}</span></li>)}</ul>
  {limit<preview.items.length&&<button type="button" onClick={()=>setLimit(v=>v+20)}>{t('teamConfiguration.restore.moreChanges')}</button>}
  {confirm&&<div className={css.actions}><button type="button" disabled={busy} onClick={cancel}>{t('knowledge.manager.cancel')}</button><button type="button" disabled={busy} onClick={confirm}>{t('teamConfiguration.appAdoption.confirmUpgrade')}</button></div>}
 </section>
}
