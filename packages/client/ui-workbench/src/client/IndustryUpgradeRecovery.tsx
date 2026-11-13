import {useState} from 'react'
import type {IndustryLoadApi,IndustryLoadUpgradeResult} from './industry-load-api.js'
import {useI18n} from './i18n/provider.js'
import {localizeWorkError} from './i18n/errors.js'
import css from './MarketPage.module.css'

export function IndustryUpgradeRecovery({api,onRecovered}:{
 api:Pick<IndustryLoadApi,'upgradePending'|'upgradeRecoveryMessage'|'recoverUpgrade'|'discardUpgrade'>|undefined
 onRecovered?:(result:IndustryLoadUpgradeResult)=>Promise<unknown>
}){
 const {locale,t}=useI18n()
 const [busy,setBusy]=useState(false),[error,setError]=useState(''),[notice,setNotice]=useState('')
 const pending=api?.upgradePending?.(),storageError=api?.upgradeRecoveryMessage?.()
 if(!api||pending?.connectorAdoption||!pending&&!storageError&&!error&&!notice)return null
 const recover=async()=>{
  setBusy(true);setError('');setNotice('')
  try{
   const receipt=await api.recoverUpgrade()
   setNotice(t(receipt.historical?'market.industry.updatePreview.recoveredHistorical':'market.industry.updatePreview.recovered',{
    title:receipt.successor.templateTitle,version:receipt.successor.templateVersion,
   }))
   await onRecovered?.(receipt)
  }catch(reason){setError(localizeWorkError(locale,reason)||t('market.industry.update.saveFailed'))}
  finally{setBusy(false)}
 }
 return <section className={css.sheet} aria-label={t('market.industry.updatePreview.recoveryTitle')}>
  {pending&&<p role="status">{t('market.industry.updatePreview.recoveryTitle')}</p>}
  {(error||storageError)&&<p role="alert">{error||localizeWorkError(locale,storageError)}</p>}
  {notice&&<p role="status">{notice}</p>}
  {pending&&<button type="button" disabled={busy} onClick={()=>void recover()}>{t('market.industry.updatePreview.recover')}</button>}
  {(storageError||pending&&error)&&<>
   <p>{t('recovery.nextStep')}</p>
   <button type="button" disabled={busy} onClick={()=>{
    try{api.discardUpgrade();setError('');setNotice(t('recovery.discarded'))}
    catch(reason){setError(localizeWorkError(locale,reason))}
   }}>{t('recovery.discard')}</button>
  </>}
 </section>
}
