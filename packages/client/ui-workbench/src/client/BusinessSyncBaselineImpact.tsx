import type {BusinessSyncBaselinePlan} from '@teloa/contract'
import {useState} from 'react'
import {useI18n} from './i18n/provider.js'

export function BusinessSyncBaselineImpact({plan}:{plan:BusinessSyncBaselinePlan}){
 const {locale}=useI18n(),cn=locale==='zh-CN',tw=locale==='zh-TW'||locale==='zh-HK',[open,setOpen]=useState(false),[limit,setLimit]=useState(20)
 if(!plan.changes.length)return null
 const title=cn?'数据采集变化':tw?'資料收集變更':'Data collection changes'
 const actions=cn?{create:'建立采集基线',restart:'建立新基线，旧进度留存',retain:'沿用当前基线和进度',retire:'停止采集，保留历史'}:tw?{create:'建立收集基線',restart:'建立新基線，保留舊進度',retain:'沿用目前基線和進度',retire:'停止收集，保留歷史'}:{create:'Start a collection baseline',restart:'Start a new baseline; retain previous progress',retain:'Keep the current baseline and progress',retire:'Stop collection; retain history'}
 return <section aria-label={title} style={{minWidth:0,overflowWrap:'anywhere'}}>
  <p>{cn?'来源变化会保留旧记录；新来源没有返回的旧记录不会因此归档。下列规则采用后保持暂停，需核对连接和账号后再启用。':tw?'來源變更會保留舊記錄；新來源未傳回的舊記錄不會因此歸檔。以下規則採用後保持暫停，須核對連線和帳號後再啟用。':'Previous records are retained. Absence from a new source does not archive them. The rules below stay paused after adoption; check their connections and accounts before enabling them.'}</p>
  <details onToggle={event=>setOpen(event.currentTarget.open)}><summary>{title} · {plan.changes.length}</summary>
   {open&&<><ul>{plan.changes.slice(0,limit).map(row=><li key={row.mappingId}><strong>{row.mappingId}</strong> — {actions[row.action]}<p>{cn?'已登记采集记录：':tw?'已登記收集記錄：':'Registered collected records: '}{row.observedRecords} · {row.hasCursor?(cn?'已有增量游标':tw?'已有增量游標':'Has an incremental cursor'):(cn?'无增量游标':tw?'無增量游標':'No incremental cursor')}</p></li>)}</ul>{limit<plan.changes.length&&<button type="button" onClick={()=>setLimit(n=>n+20)}>{cn?'查看更多采集变化':tw?'檢視更多收集變更':'Show more collection changes'}</button>}</>}
  </details>
 </section>
}
