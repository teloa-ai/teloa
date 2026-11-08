import {useState} from 'react'
import type {ManagedMcpImpact} from '@teloa/contract'
import {useI18n} from './i18n/provider.js'
import css from './McpConnectionImpact.module.css'

/** 展示实际引用，不显示摘要、凭据或任务正文；摘要由用户正在查看的记录随动作提交。 */
export function McpConnectionImpact({impact}:{impact?:ManagedMcpImpact|undefined}){
 return impact?<ImpactDetails key={impact.digest} impact={impact}/>:null
}
function ImpactDetails({impact}:{impact:ManagedMcpImpact}){
 const {locale}=useI18n(),[limit,setLimit]=useState(50)
 const copy=(cn:string,tw:string,en:string)=>locale==='en'?en:locale==='zh-CN'?cn:tw
 const labels={team:copy('团队','團隊','Team'),employee:copy('员工','員工','Employee'),run:copy('进行中的工作','進行中的工作','Work in progress'),sync:copy('数据同步','資料同步','Data sync'),automation:copy('自动化','自動化','Automation')}
 return <section className={css.impact} aria-label={copy('连接使用范围','連線使用範圍','Connection usage')}>
  <strong>{copy('连接使用范围','連線使用範圍','Connection usage')} · {impact.usages.length}</strong>
  <p>{impact.usages.length?copy('修改地址、认证、连接状态或删除连接会影响以下使用方。各员工的工具权限仍分别管理。','修改位址、認證、連線狀態或刪除連線會影響以下使用者。各員工的工具權限仍分別管理。','Changes to the address, authentication or connection state, and deletion affect these users. Employee tool permissions remain separate.'):copy('尚无团队、员工、进行中的工作、自动化或同步配置引用此连接。','尚無團隊、員工、進行中的工作、自動化或同步設定引用此連線。','No team, employee, ongoing work, automation or sync configuration currently references this connection.')}</p>
  {!!impact.usages.length&&<ul>{impact.usages.slice(0,limit).map(use=><li key={JSON.stringify([use.kind,use.id,use.scope])}><span>{labels[use.kind]} · {use.scope}</span><span>{use.title}</span></li>)}</ul>}
  {limit<impact.usages.length&&<button type="button" onClick={()=>setLimit(value=>value+50)}>{copy('显示更多','顯示更多','Show more')} ({impact.usages.length-limit})</button>}
 </section>
}
