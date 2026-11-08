import type {IndustrySkillUpgradePreview} from '@teloa/contract'
import {useI18n} from './i18n/provider.js'
import css from './KnowledgeDocument.module.css'
import layout from './IndustrySkillUpgradeReview.module.css'

export function IndustrySkillUpgradeReview({preview,busy,confirm,cancel}:{preview:IndustrySkillUpgradePreview;busy?:boolean;confirm?:()=>void;cancel?:()=>void}){
 const {t}=useI18n()
 return <section className={`${css.resetConfirmation} ${layout.review}`} aria-label={t('market.industry.skills.title')}><h4>{t('market.industry.skills.title')}</h4>
 <p>{t('market.industry.skills.help')}</p><ul>{preview.items.map(item=><li key={item.localId}><strong>{item.title}</strong><span>{item.nativeName} · {t('market.industry.skills.actual',{version:item.resourceVersion})} · {t('market.industry.skills.baseline',{version:item.packageVersion})}</span><span>{t(item.action==='keep'?'market.industry.skills.keep':item.action==='candidate'?'market.industry.skills.candidate':'market.industry.skills.skip')}</span>{item.availability==='disabled'&&<span>{t('market.industry.skills.disabled')}</span>}</li>)}</ul>
 {!!preview.roleChanges?.length&&<><h4>{t('market.industry.skills.employees')}</h4><p>{t(confirm?'market.industry.skills.employeesHelp':'market.industry.skills.employeesHistory')}</p><ul>{preview.roleChanges.map(role=><li key={role.roleId}><strong>{role.name}</strong><span>{t('market.industry.skills.before',{names:role.before.join('、')||t('market.industry.skills.none')})}</span><span>{t('market.industry.skills.after',{names:role.after.join('、')||t('market.industry.skills.none')})}</span></li>)}</ul></>}
 {confirm&&<div className={css.documentActions}><button type="button" disabled={busy} onClick={cancel}>{t('knowledge.manager.cancel')}</button><button type="button" className={css.save} disabled={busy} onClick={confirm}>{t('market.industry.skills.confirm')}</button></div>}</section>
}
