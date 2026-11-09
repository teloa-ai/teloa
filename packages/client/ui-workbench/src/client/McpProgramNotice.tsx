import type {ManagedMcpProgram} from '@teloa/contract'
import {useI18n} from './i18n/provider.js'
import css from './McpConnectionView.module.css'
import programCss from './McpProgramNotice.module.css'

export function McpProgramNotice({value,busy,revoke}:{value:ManagedMcpProgram;busy:boolean;revoke:(()=>void)|undefined}){
 const {t}=useI18n()
 return <section className={programCss.notice} aria-label={t('market.catalog.connector.programTitle')}>
  <h3>{t('market.catalog.connector.programTitle')}</h3>
  <p>{value.package} · {value.version}</p><p>{t('market.catalog.connector.programEntry',{entry:value.bin})}</p>
  <p className={css.reason}>{t('market.catalog.connector.programBoundary')}</p>
  {!!value.args.length&&<details><summary>{t('market.catalog.connector.programArguments')}</summary><ul>{value.args.map((arg,i)=><li key={i}><code>{arg}</code></li>)}</ul></details>}
  <p role="status">{t(value.permission==='granted'?'market.catalog.connector.programGranted':'market.catalog.connector.programRequired')}</p>
  {revoke&&<button type="button" className={css.btn} disabled={busy} onClick={revoke}>{t('market.catalog.connector.programRevoke')}</button>}
 </section>
}
