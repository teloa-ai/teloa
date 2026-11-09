import {isIndustryManifest} from './industry-manifest.ts'
import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { Download } from 'lucide-react'
import type { MarketItem } from './market-preview.js'
import { exportIndustryArchive } from './industry-export.js'
import css from './MarketPage.module.css'
import {useI18n} from './i18n/provider.js'
import {localizeWorkError} from './i18n/errors.js'

export function IndustryExport({item}:{item:MarketItem}){
 const {t,locale}=useI18n()
 const alive=useRef(true),running=useRef(false),generation=useRef(0),current=useRef(item)
 current.current=item
 const [busy,setBusy]=useState(false),[error,setError]=useState(''),[notice,setNotice]=useState('')
 useLayoutEffect(()=>{alive.current=true;return()=>{alive.current=false;generation.current++}},[])
 useEffect(()=>{generation.current++;running.current=false;setBusy(false);setError('');setNotice('')},[item])
 if(!isIndustryManifest(item.manifest)||!item.packageContent)return null
 const download=async()=>{
  if(running.current)return
  const token=++generation.current,source=item,isCurrent=()=>alive.current&&current.current===source&&generation.current===token
  running.current=true;setBusy(true);setError('');setNotice('')
  try{
   const result=await exportIndustryArchive(item)
   if(!isCurrent())return
   const url=URL.createObjectURL(new Blob([Uint8Array.from(result.bytes)],{type:'application/zip'})),anchor=document.createElement('a')
   anchor.href=url;anchor.download=result.name;document.body.append(anchor);anchor.click();anchor.remove()
   setTimeout(()=>URL.revokeObjectURL(url),10000)
   setNotice(t('market.industry.export.done'))
  }catch(error){if(isCurrent())setError(error&&typeof error==='object'&&'code'in error?localizeWorkError(locale,error):t('market.industry.export.failed'))}
  finally{if(isCurrent()){running.current=false;setBusy(false)}}
 }
 return <section className={css.sheet} aria-label={t('market.industry.export.aria')}><h3>{t('market.industry.export.title')}</h3><p>{t('market.industry.export.description')}</p><button type="button" disabled={busy} onClick={()=>void download()}><Download size={16}/>{busy?t('market.industry.export.generating'):t('market.industry.export.download')}</button>{error&&<p role="alert">{error}</p>}{notice&&<p role="status">{notice}</p>}</section>
}
